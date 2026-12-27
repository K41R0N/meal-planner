import { emptyNutrition, mealTypes, type AppState, type MealType, type Recipe } from './types';
import type { BatchWeek, SwapPreview, SwapRequest } from './experience-types';
import { experienceEngine as food } from './experience';
import { batchPlanning as planning, habitRequest, withPlanningDate } from './batch-planner';
import { fingerprint } from './fingerprint';
import { purchasePlanning as purchases, unitInfo } from './purchase-list';
import { kitchenMatches, shoppingWeek, weekOn } from './household';
import { createConsumption } from './nutrition';
import { validateRecipes, validateState } from './validation';
import {
  validateHousehold,
  validateIngredientRule,
  validateKitchenItem,
  validateRating,
} from './experience-validation';
import { reconcileToday, resolveCookingContext } from './today-reconciliation';
import {
  ApplicationError,
  type ApplicationCommand,
  type ApplicationSnapshot,
  type CommandEnvelope,
  type CommandOf,
  type CommandOutcome,
  type CommandType,
  type LedgerEntry,
  type OperationLedger,
  type ResultOf,
} from './application-contracts';

export { fingerprint };

/** How many applied operations a snapshot remembers for replay. */
export const LEDGER_LIMIT = 500;

export const emptyLedger = (): OperationLedger => ({ entries: [] });

export const createSnapshot = (state: AppState): ApplicationSnapshot => ({
  state,
  ledger: emptyLedger(),
  revision: 0,
});

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date in YYYY-MM-DD form (rejects shapes such as 2026-13-45). */
const isCalendarDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
};

export const activeWeek = (state: AppState): BatchWeek | null =>
  state.experience?.weeks.find((week) => week.id === state.experience?.activeWeekId) ?? null;

const requireWeek = (state: AppState): BatchWeek => {
  const week = activeWeek(state);
  if (!week)
    throw new ApplicationError('NOT_FOUND', 'Choose a week first, or shop a single recipe.');
  return week;
};

const putWeek = (state: AppState, week: BatchWeek): AppState => {
  const experience = state.experience!;
  const exists = experience.weeks.some((item) => item.id === week.id);
  const weeks = exists
    ? experience.weeks.map((item) => (item.id === week.id ? week : item))
    : [...experience.weeks, week];
  const planned = new Set(weeks.flatMap((item) => item.uses.map((use) => use.id)));
  return {
    ...state,
    experience: {
      ...experience,
      weeks,
      activeWeekId: week.id,
      // A meal the new plan dropped is chosen again, unless it was already cooked or eaten.
      dailyChoices: experience.dailyChoices.flatMap((daily) => {
        if (daily.useId === null || planned.has(daily.useId)) return [daily];
        return daily.sessionId || daily.batchId || daily.logId ? [{ ...daily, useId: null }] : [];
      }),
    },
  };
};

/** Today's untouched meals let go of a planned meal that was moved away from them. */
const followMoves = (state: AppState, before: BatchWeek, after: BatchWeek): AppState => {
  const place = (week: BatchWeek, id: string | null) => {
    const use = week.uses.find((item) => item.id === id);
    return use && `${use.date} ${use.slot}`;
  };
  return {
    ...state,
    experience: {
      ...state.experience!,
      dailyChoices: state.experience!.dailyChoices.filter(
        (daily) =>
          daily.sessionId ||
          daily.batchId ||
          daily.logId ||
          place(before, daily.useId) !== `${daily.date} ${daily.slot}` ||
          place(after, daily.useId) === place(before, daily.useId),
      ),
    },
  };
};

/**
 * After the plan for one of today's meals changed, Today picks it up again. Only a meal that is
 * eaten or on the stove stays; ready food is let go of, not thrown away.
 */
const freeToday = (state: AppState, date: string, slots: MealType[]): AppState => {
  const experience = state.experience!;
  const freed = new Set(
    experience.dailyChoices
      .filter(
        (daily) =>
          daily.date === date &&
          slots.includes(daily.slot) &&
          daily.logId === null &&
          !experience.sessions.some(
            (session) => session.id === daily.sessionId && session.finishedAt === null,
          ),
      )
      .map((daily) => daily.id),
  );
  if (freed.size === 0) return state;
  const detach = <T extends { choiceId: string | null }>(item: T): T =>
    item.choiceId !== null && freed.has(item.choiceId) ? { ...item, choiceId: null } : item;
  return {
    ...state,
    experience: {
      ...experience,
      dailyChoices: experience.dailyChoices.filter((daily) => !freed.has(daily.id)),
      sessions: experience.sessions.map(detach),
      batches: experience.batches.map(detach),
    },
  };
};

const ingredientSignature = (recipe: Recipe): string =>
  JSON.stringify(
    recipe.ingredients.map((item) => [
      item.name.trim().toLocaleLowerCase(),
      item.quantity,
      item.unit?.trim().toLocaleLowerCase() ?? null,
    ]),
  );

/** Remembers the amount a grocery line showed before a change, so the list can flag it. */
function preserveGroceryChanges(previous: AppState, next: AppState, date: string): AppState {
  if (!previous.experience || !next.experience) return next;
  const before = purchases.buildList(previous, shoppingWeek(previous, date));
  const after = purchases.buildList(next, shoppingWeek(next, date));
  if (before.scopeId !== after.scopeId) return next;
  const previousItems = new Map(before.items.map((item) => [item.key, item]));
  const changes = { ...next.experience.groceryChanges };
  for (const item of after.items) {
    const old = previousItems.get(item.key);
    if (old && old.displayQuantity !== item.displayQuantity && !changes[item.key])
      changes[item.key] = old.displayQuantity;
  }
  return { ...next, experience: { ...next.experience, groceryChanges: changes } };
}

/** Swap proposal and its grocery differences, without changing anything. */
export function previewSwap(state: AppState, request: SwapRequest, date: string): SwapPreview {
  const week = state.experience?.weeks.find((item) => item.id === request.weekId);
  if (!week) throw new ApplicationError('NOT_FOUND', 'That week could not be found.');
  const proposedWeek = withPlanningDate(date, () => planning.swap(state, week, request));
  const before = purchases.buildList(state, week);
  const after = purchases.buildList(putWeek(state, proposedWeek), proposedWeek);
  const oldItems = new Map(before.items.map((item) => [item.key, item]));
  const newItems = new Map(after.items.map((item) => [item.key, item]));
  const changes: SwapPreview['changes'] = [];
  for (const key of new Set([...oldItems.keys(), ...newItems.keys()])) {
    const old = oldItems.get(key),
      next = newItems.get(key);
    if (old?.displayQuantity !== next?.displayQuantity)
      changes.push({
        name: next?.name ?? old!.name,
        before: old?.displayQuantity ?? 'Not needed',
        after: next?.displayQuantity ?? 'No longer needed',
      });
  }
  return { request, proposedWeek, changes };
}

interface Applied<T extends CommandType> {
  state: AppState;
  result: ResultOf<T>;
}
type Handler<T extends CommandType> = (
  state: AppState,
  command: CommandOf<T>,
  date: string,
) => Applied<T>;

const changed = <T extends CommandType>(state: AppState): Applied<T> => ({
  state,
  result: {} as ResultOf<T>,
});
const slotOf = (state: AppState, slot?: MealType): MealType => {
  if (slot === undefined) return state.experience!.preferredSlot;
  if (!mealTypes.includes(slot))
    throw new ApplicationError('INVALID_INPUT', 'That is not a supported meal.');
  return slot;
};
const withExperience = (
  state: AppState,
  patch: Partial<NonNullable<AppState['experience']>>,
): AppState => ({ ...state, experience: { ...state.experience!, ...patch } });

/**
 * Today and the calendar are one plan: a recipe picked for one of today's meals goes on the
 * confirmed week as well, so the shopping list and the portions follow it.
 */
const planToday = (state: AppState, date: string, slot: MealType, recipeId: string): AppState => {
  const week = weekOn(state.experience!, date);
  if (!week?.confirmed || !week.slots.includes(slot)) return state;
  let planned: BatchWeek;
  try {
    planned = planning.placeRecipe(state, week, recipeId, date, slot);
  } catch {
    // The planned meal is kept, cooking or eaten. The choice then holds for today only.
    return state;
  }
  const use = planned.uses.find((item) => item.date === date && item.slot === slot)!;
  const batchId = planned.choices.find((choice) => choice.id === use.choiceId)?.readyBatchId;
  const next = withExperience(putWeek(state, planned), {
    activeWeekId: state.experience!.activeWeekId,
  });
  return food.chooseToday(next, date, slot, recipeId, {
    useId: use.id,
    ...(batchId ? { batchId } : {}),
  });
};

const handlers: { [T in CommandType]: Handler<T> } = {
  'today.setSlot': (state, command) =>
    changed({ ...state, experience: { ...state.experience!, preferredSlot: command.slot } }),

  'today.choose': (state, command, date) => {
    const slot = slotOf(state, command.slot);
    const chosen = food.chooseToday(state, date, slot, command.recipeId, {
      batchId: command.batchId,
      useId: command.useId,
    });
    return changed(
      command.batchId || command.useId ? chosen : planToday(chosen, date, slot, command.recipeId),
    );
  },

  'today.next': (state, command, date) => {
    const slot = slotOf(state, command.slot);
    const next = food.nextMeal(state, date, slot, command.time);
    const recipeId = food.today(next, date, slot).choice?.recipeId;
    return changed(recipeId ? planToday(next, date, slot, recipeId) : next);
  },

  'today.setPortions': (state, command, date) => {
    const slot = slotOf(state, command.slot);
    const today = food.today(state, date, slot);
    const linked = state.experience!.weeks.find((week) =>
      week.uses.some((use) => use.id === today.use?.id),
    );
    // A meal from the week shares its batch with other days, so the batch and its groceries
    // follow. Food that is already cooking or cooked keeps its real amount.
    const next =
      linked && today.use && today.status === 'uncooked'
        ? putWeek(state, planning.changeUsePortions(state, linked, today.use.id, command.portions))
        : state;
    return changed(
      withExperience(food.setPortions(next, date, slot, command.portions), {
        activeWeekId: state.experience!.activeWeekId,
      }),
    );
  },

  'household.set': (state, command) => {
    const household = validateHousehold(command.household, 'Household');
    // Changing meal times alone keeps the planning habits.
    household.planning ??= state.experience!.household.planning;
    if (!household.planning) delete household.planning;
    const slots = household.mealTimes.map((item) => item.slot);
    const current = state.experience!.preferredSlot;
    return changed(
      withExperience(state, {
        household,
        preferredSlot: slots.includes(current) ? current : slots[0],
      }),
    );
  },

  'ingredients.setRule': (state, command) => {
    const rule = validateIngredientRule(
      {
        id: command.ruleId,
        name: command.name,
        rule: command.rule,
        addedAt: new Date().toISOString(),
      },
      'Ingredient',
    );
    const name = rule.name.toLocaleLowerCase();
    // One rule per food: marking a staple as never replaces the staple.
    const others = state.experience!.ingredientRules.filter(
      (item) => item.id !== rule.id && item.name.toLocaleLowerCase() !== name,
    );
    return changed(withExperience(state, { ingredientRules: [...others, rule] }));
  },

  'ingredients.removeRule': (state, command) => {
    if (!state.experience!.ingredientRules.some((item) => item.id === command.ruleId))
      throw new ApplicationError('NOT_FOUND', 'That ingredient rule is already gone.');
    return changed(
      withExperience(state, {
        ingredientRules: state.experience!.ingredientRules.filter(
          (item) => item.id !== command.ruleId,
        ),
      }),
    );
  },

  'kitchen.save': (state, command) => {
    if (!Array.isArray(command.items) || command.items.length === 0)
      throw new ApplicationError('INVALID_INPUT', 'Name at least one kitchen item.');
    const updatedAt = new Date().toISOString();
    const kitchen = new Map(state.experience!.kitchen.map((item) => [item.id, item]));
    let updated = 0;
    command.items.forEach((raw, index) => {
      const item = validateKitchenItem({ ...raw, updatedAt }, `Kitchen item ${index + 1}`);
      if (kitchen.has(item.id)) updated += 1;
      kitchen.set(item.id, item);
    });
    return {
      state: withExperience(state, { kitchen: [...kitchen.values()] }),
      result: { added: command.items.length - updated, updated },
    };
  },

  'kitchen.remove': (state, command) => {
    const gone = new Set(command.itemIds);
    const kitchen = state.experience!.kitchen.filter((item) => !gone.has(item.id));
    if (kitchen.length === state.experience!.kitchen.length)
      throw new ApplicationError('NOT_FOUND', 'Those items are not in the kitchen list.');
    return changed(withExperience(state, { kitchen }));
  },

  'kitchen.useForBatch': (state, command) => {
    const batch = state.experience!.batches.find((item) => item.id === command.batchId);
    if (!batch) throw new ApplicationError('NOT_FOUND', 'That cooked batch could not be found.');
    const kitchen = new Map(state.experience!.kitchen.map((item) => [item.id, item]));
    const scale = batch.preparedSourceServings / (batch.recipeSnapshot.baseServings ?? 1);
    const updatedAt = new Date().toISOString();
    const used = new Set<string>();
    const check = new Set<string>();
    for (const line of batch.recipeSnapshot.ingredients) {
      const need = unitInfo(line.unit);
      let wanted = (line.quantity ?? 0) * scale * need.factor;
      for (const { id } of kitchenMatches(state, line.name)) {
        const item = kitchen.get(id)!;
        if (item.quantity === 0) continue;
        const stock = unitInfo(item.unit);
        if (line.quantity === null || item.quantity === null || need.key !== stock.key) {
          check.add(item.name);
          continue;
        }
        if (wanted <= 0) break;
        const taken = Math.min(wanted, item.quantity * stock.factor);
        wanted -= taken;
        const left = item.quantity - taken / stock.factor;
        kitchen.set(id, {
          ...item,
          quantity: Math.max(0, Math.round(left * 1000) / 1000),
          updatedAt,
        });
        used.add(item.name);
      }
    }
    return {
      state: withExperience(state, { kitchen: [...kitchen.values()] }),
      result: { used: [...used], check: [...check] },
    };
  },

  'recipe.rate': (state, command) => {
    if (!state.recipes.some((recipe) => recipe.id === command.recipeId))
      throw new ApplicationError('NOT_FOUND', 'That recipe is no longer in your book.');
    const rating = validateRating(
      {
        stars: command.stars,
        frequency: command.frequency,
        updatedAt: new Date().toISOString(),
      },
      'Rating',
    );
    const ratings = { ...state.experience!.ratings, [command.recipeId]: rating };
    if (rating.stars === null && rating.frequency === 'normal') delete ratings[command.recipeId];
    return changed(withExperience(state, { ratings }));
  },

  'cook.start': (state, command, date) => {
    const slot = slotOf(state, command.slot);
    let working = state;
    const recipe = state.recipes.find((item) => item.id === command.recipeId);
    if (!recipe) throw new ApplicationError('NOT_FOUND', 'That recipe is no longer in your book.');
    if (recipe.baseServings === null && command.sourceYield !== undefined) {
      const updated = validateRecipes([{ ...recipe, baseServings: command.sourceYield }])[0];
      working = {
        ...working,
        recipes: working.recipes.map((item) => (item.id === updated.id ? updated : item)),
      };
    }
    if (command.ahead) {
      const week = command.weekId
        ? working.experience!.weeks.find((item) => item.id === command.weekId)
        : activeWeek(working);
      const running = working.experience!.sessions.find(
        (session) => session.recipeId === command.recipeId && !session.finishedAt,
      );
      if (running) return { state: working, result: { sessionId: running.id, resumed: true } };
      return {
        state: food.startAhead(working, command.recipeId, command.sourceServings, {
          id: command.sessionId,
          weekId: week?.choices.some((choice) => choice.recipeId === command.recipeId)
            ? week.id
            : null,
        }),
        result: { sessionId: command.sessionId, resumed: false },
      };
    }
    const alreadyRunning = working.experience!.sessions.some(
      (session) => session.recipeId === command.recipeId && !session.finishedAt,
    );
    if (command.extraBatch && !alreadyRunning) {
      if (!command.intentId)
        throw new ApplicationError('INVALID_INPUT', 'An extra batch needs a shopping intent ID.');
      working = food.chooseToday(working, date, slot, command.recipeId);
      working = {
        ...working,
        experience: {
          ...working.experience!,
          oneOffs: working.experience!.oneOffs.map((intent) => {
            const completed = working.experience!.batches.some(
              (batch) =>
                batch.recipeId === intent.recipeId &&
                batch.preparedSourceServings >= intent.sourceServings &&
                batch.madeAt >= intent.createdAt,
            );
            return intent.recipeId === command.recipeId && completed
              ? { ...intent, fulfilled: true }
              : intent;
          }),
        },
      };
      working = purchases.addIntent(
        working,
        command.recipeId,
        command.sourceServings,
        command.intentId,
        command.sourceYield,
      );
    }
    const resolved = resolveCookingContext(working, {
      recipeId: command.recipeId,
      date,
      slot,
      ...(!command.extraBatch ? { weekId: command.weekId, choiceId: command.choiceId } : {}),
    });
    const next = resolved.sessionId
      ? resolved.state
      : food.startCook(resolved.state, command.recipeId, command.sourceServings, {
          id: command.sessionId,
          date,
          slot,
          sourceYield: command.sourceYield,
          weekId: resolved.weekId ?? undefined,
          choiceId: resolved.dailyChoiceId,
        });
    const session =
      next.experience!.sessions.find(
        (item) => item.id === (resolved.sessionId ?? command.sessionId),
      ) ??
      next.experience!.sessions.find(
        (item) => item.recipeId === command.recipeId && !item.finishedAt,
      );
    if (!session)
      throw new ApplicationError('NOT_FOUND', 'The cooking session could not be opened.');
    return { state: next, result: { sessionId: session.id, resumed: Boolean(resolved.sessionId) } };
  },

  'cook.update': (state, command) =>
    changed(food.updateCook(state, command.sessionId, command.patch)),

  'cook.finish': (state, command, date) => {
    const session = state.experience!.sessions.find((item) => item.id === command.sessionId);
    if (session?.finishedAt) {
      const existing = state.experience!.batches.find((item) => item.sessionId === session.id);
      return { state, result: { batchId: existing?.id ?? null, alreadyFinished: true } };
    }
    let completed = food.finishCook(state, command.sessionId, {
      id: command.batchId,
      actualYield: command.actualYield,
      yieldUnit: command.yieldUnit,
      storage: command.storage,
      storageNotes: command.storageNotes,
      reheatNotes: command.reheatNotes,
      preparedSourceServings: command.preparedSourceServings,
      elapsedMinutes: command.elapsedMinutes,
      rememberTiming: command.rememberTiming,
      rememberPortion: command.rememberPortion,
    });
    const batch = completed.experience!.batches.find(
      (item) => item.sessionId === command.sessionId,
    );
    if (!batch || !session)
      return { state: completed, result: { batchId: batch?.id ?? null, alreadyFinished: false } };
    completed = {
      ...completed,
      experience: {
        ...completed.experience!,
        oneOffs: completed.experience!.oneOffs.map((intent) => {
          const sameDose = Math.abs(intent.sourceServings - session.sourceServings) < 0.000001;
          const sameRecipe =
            intent.recipeId === session.recipeId &&
            intent.recipeSnapshot.baseServings === session.recipeSnapshot.baseServings &&
            ingredientSignature(intent.recipeSnapshot) ===
              ingredientSignature(session.recipeSnapshot);
          return !intent.fulfilled && sameDose && sameRecipe
            ? { ...intent, fulfilled: true }
            : intent;
        }),
      },
    };
    if (session.choiceId === null) {
      // Cooked ahead: only a meal planned from this batch today picks it up.
      const ready = completed
        .experience!.weeks.find((item) => item.id === session.weekId)
        ?.choices.find((choice) => choice.readyBatchId === batch.id);
      const uses = new Set(
        completed
          .experience!.weeks.flatMap((item) => item.uses)
          .filter((use) => use.choiceId === ready?.id)
          .map((use) => use.id),
      );
      for (const daily of completed.experience!.dailyChoices)
        if (
          daily.date === date &&
          daily.useId !== null &&
          uses.has(daily.useId) &&
          daily.batchId === null &&
          daily.logId === null
        )
          completed = food.chooseToday(completed, date, daily.slot, batch.recipeId, {
            batchId: batch.id,
            useId: daily.useId,
          });
      return { state: completed, result: { batchId: batch.id, alreadyFinished: false } };
    }
    const slot =
      state.experience!.dailyChoices.find(
        (choice) => choice.id === session.choiceId && choice.date === date,
      )?.slot ?? slotOf(state);
    const week = completed.experience!.weeks.find((item) => item.id === session.weekId);
    const use = week?.uses.find(
      (item) =>
        item.date === date &&
        item.slot === slot &&
        !item.skipped &&
        week.choices.find((choice) => choice.id === item.choiceId)?.readyBatchId === batch.id,
    );
    return {
      state: food.chooseToday(completed, date, slot, batch.recipeId, {
        batchId: batch.id,
        ...(use ? { useId: use.id } : {}),
      }),
      result: { batchId: batch.id, alreadyFinished: false },
    };
  },

  'food.consume': (state, command, date) => {
    const today = food.today(state, date, slotOf(state, command.slot));
    return {
      state: food.consume(state, command.batchId, command.units, command.date, command.logId, {
        yours: command.yours,
        ...(command.date === date
          ? { dailyChoiceId: today.choice?.id, useId: command.useId ?? undefined }
          : {}),
      }),
      result: { logId: command.logId },
    };
  },

  'food.undo': (state, command) => {
    const entry = state.logs.find((item) => item.id === command.logId);
    return {
      state: food.undoConsumption(state, command.logId),
      result: { logId: command.logId, linkedToBatch: Boolean(entry?.batchId) },
    };
  },

  'recipe.add': (state, command) => {
    const checked = validateRecipes([command.recipe])[0];
    if (state.recipes.some((recipe) => recipe.id === checked.id))
      throw new ApplicationError(
        'ALREADY_EXISTS',
        'This recipe is already in your book. Your version was not overwritten.',
      );
    return changed({ ...state, recipes: [...state.recipes, checked] });
  },

  'recipe.update': (state, command) => {
    const previous = state.recipes.find((recipe) => recipe.id === command.recipe.id);
    if (!previous)
      throw new ApplicationError('NOT_FOUND', 'That recipe is no longer in your book.');
    let candidate = command.recipe;
    const compositionChanged = ingredientSignature(previous) !== ingredientSignature(candidate);
    if (compositionChanged && !command.nutritionConfirmed) {
      candidate = {
        ...candidate,
        nutrition: emptyNutrition(),
        nutritionBasis: 'unspecified',
        dataGaps: [
          ...new Set([...candidate.dataGaps, 'Ingredients changed; nutrition needs your review.']),
        ],
      };
    }
    if (command.nutritionConfirmed)
      candidate = {
        ...candidate,
        nutritionBasis: 'per_serving',
        nutritionEvidence:
          'Per-serving values explicitly reviewed by you after editing. Original written source remains available.',
      };
    if (
      !compositionChanged &&
      !command.nutritionConfirmed &&
      previous.nutritionBasis === 'per_serving' &&
      previous.baseServings &&
      candidate.baseServings &&
      previous.baseServings !== candidate.baseServings
    ) {
      const factor = previous.baseServings / candidate.baseServings;
      candidate = {
        ...candidate,
        nutrition: Object.fromEntries(
          Object.entries(previous.nutrition).map(([key, amount]) => [
            key,
            amount === null ? null : amount * factor,
          ]),
        ) as Recipe['nutrition'],
        nutritionEvidence:
          'Per-serving nutrition adjusted for your changed yield; ingredient totals and original reported values are unchanged.',
      };
    }
    const checked = validateRecipes([candidate])[0];
    return {
      state: {
        ...state,
        recipes: state.recipes.map((recipe) => (recipe.id === checked.id ? checked : recipe)),
      },
      result: { nutritionReset: compositionChanged && !command.nutritionConfirmed },
    };
  },

  'recipe.setProfile': (state, command) =>
    changed(food.updateProfile(state, command.recipeId, command.profile)),

  'recipe.import': (state, command) => {
    const imported = validateRecipes(command.recipes);
    const merged = new Map(state.recipes.map((recipe) => [recipe.id, recipe]));
    const replaced = imported.filter((recipe) => merged.has(recipe.id)).length;
    for (const recipe of imported) merged.set(recipe.id, recipe);
    return {
      state: { ...state, recipes: [...merged.values()] },
      result: { added: imported.length - replaced, replaced },
    };
  },

  'week.addRecipe': (state, command, date) => {
    const week = planning.addRecipe(
      state,
      activeWeek(state),
      command.recipeId,
      command.sourceServings,
      command.portions,
      command.newWeekId,
      date,
    );
    return { state: putWeek(state, week), result: { weekId: week.id } };
  },

  'week.propose': (state, command) => {
    const week = planning.proposeWeek(state, command.request, command.weekId);
    const next = putWeek(state, week);
    return {
      state: { ...next, experience: { ...next.experience!, lastPlanRequest: command.request } },
      result: { weekId: week.id },
    };
  },

  'week.start': (state, command) => {
    const { weeks } = state.experience!;
    if (weeks.some((week) => week.id === command.weekId || week.weekStart === command.weekStart))
      throw new ApplicationError('ALREADY_EXISTS', 'There is already a week that starts then.');
    return changed(
      putWeek(state, planning.startWeek(state, command.weekStart, command.weekId, command.days)),
    );
  },

  'week.fill': (state, _command, date) => {
    const week = requireWeek(state);
    const next = putWeek(state, planning.fillWeek(state, week));
    return changed(week.confirmed ? reconcileToday(next, date, 'confirm') : next);
  },

  'week.placeRecipe': (state, command, date) => {
    const week = planning.placeRecipe(
      state,
      requireWeek(state),
      command.recipeId,
      command.date,
      command.slot,
    );
    const next = putWeek(state, week);
    return changed(command.date === date ? freeToday(next, date, [command.slot]) : next);
  },

  'week.clearMeal': (state, command, date) => {
    const week = requireWeek(state);
    const use = week.uses.find((item) => item.id === command.useId);
    const next = putWeek(state, planning.clearUse(state, week, command.useId));
    return changed(use?.date === date ? freeToday(next, date, [use.slot]) : next);
  },

  'week.setMealPortions': (state, command) =>
    changed(
      putWeek(
        state,
        planning.changeUsePortions(state, requireWeek(state), command.useId, command.portions),
      ),
    ),

  'week.select': (state, command) => {
    if (!state.experience!.weeks.some((week) => week.id === command.weekId))
      throw new ApplicationError('NOT_FOUND', 'That week is not available.');
    return changed({
      ...state,
      experience: { ...state.experience!, activeWeekId: command.weekId },
    });
  },

  'week.confirm': (state, _command, date) => {
    const week = requireWeek(state);
    return changed(reconcileToday(putWeek(state, { ...week, confirmed: true }), date, 'confirm'));
  },

  'week.reroll': (state) => {
    const week = requireWeek(state);
    const request =
      state.experience!.lastPlanRequest ?? habitRequest(state, week.weekStart, () => 'unused');
    return changed(putWeek(state, planning.rerollWeek(state, week, request)));
  },

  'week.lockChoice': (state, command) => {
    const week = requireWeek(state);
    return changed(
      putWeek(state, {
        ...week,
        choices: week.choices.map((choice) =>
          choice.id === command.choiceId ? { ...choice, locked: command.locked } : choice,
        ),
      }),
    );
  },

  'week.changePortions': (state, command) =>
    changed(
      putWeek(
        state,
        planning.changePortions(state, requireWeek(state), command.choiceId, command.portions),
      ),
    ),

  'week.moveUse': (state, command, date) => {
    const week = requireWeek(state);
    const moved = planning.changeUse(state, week, command.useId, {
      date: command.date,
      slot: command.slot,
    });
    // Both ends of the move: the meal itself and the one it traded places with.
    const touched = [week, moved].flatMap((item) =>
      item.uses.filter((use) => use.id === command.useId && use.date === date),
    );
    const next = freeToday(
      followMoves(putWeek(state, moved), week, moved),
      date,
      touched.map((use) => use.slot),
    );
    return changed(moved.confirmed ? reconcileToday(next, date, 'confirm') : next);
  },

  'week.skipUse': (state, command) =>
    changed(
      putWeek(
        state,
        planning.changeUse(state, requireWeek(state), command.useId, { skipped: command.skipped }),
      ),
    ),

  'week.assignWindow': (state, command) =>
    changed(
      putWeek(
        state,
        planning.assignWindow(state, requireWeek(state), command.choiceId, command.windowId),
      ),
    ),

  'week.addWindow': (state, command) =>
    changed(
      putWeek(
        state,
        planning.addWindow(state, requireWeek(state), {
          id: command.windowId,
          date: command.date,
          startTime: command.startTime,
          availableMinutes: command.availableMinutes,
        }),
      ),
    ),

  'week.removeWindow': (state, command) =>
    changed(putWeek(state, planning.removeWindow(state, requireWeek(state), command.windowId))),

  'week.moveWindow': (state, command) =>
    changed(
      putWeek(
        state,
        planning.moveWindow(state, requireWeek(state), command.windowId, {
          date: command.date,
          startTime: command.startTime,
          availableMinutes: command.availableMinutes,
        }),
      ),
    ),

  'week.swap': (state, command, date) => {
    // Recomputed against the current record: a cook or portion change made while a
    // preview was open cannot be overwritten by that stale preview.
    const week = state.experience!.weeks.find((item) => item.id === command.request.weekId);
    if (!week)
      throw new ApplicationError('CONFLICT', 'That week changed while the preview was open.');
    const next = planning.swap(state, week, command.request);
    return changed(reconcileToday(putWeek(state, next), date, 'swap'));
  },

  'shop.addRecipe': (state, command, date) => {
    const recipe = state.recipes.find((item) => item.id === command.recipeId);
    const week = shoppingWeek(state, date);
    const alreadyInWeek = Boolean(
      week?.choices.some((choice) => {
        if (
          choice.recipeId !== command.recipeId ||
          choice.readyBatchId ||
          Math.abs(choice.sourceServings - command.sourceServings) > 0.000001
        )
          return false;
        const running = state.experience!.sessions.find(
          (session) =>
            session.weekId === week.id &&
            session.recipeId === choice.recipeId &&
            !session.finishedAt,
        );
        return (
          recipe &&
          (!running || ingredientSignature(running.recipeSnapshot) === ingredientSignature(recipe))
        );
      }),
    );
    if (alreadyInWeek) return { state, result: { alreadyInWeek } };
    return {
      state: purchases.addIntent(
        state,
        command.recipeId,
        command.sourceServings,
        command.intentId,
        command.sourceYield,
      ),
      result: { alreadyInWeek },
    };
  },

  'shop.removeIntent': (state, command) =>
    changed({
      ...state,
      experience: {
        ...state.experience!,
        oneOffs: state.experience!.oneOffs.map((intent) =>
          intent.id === command.intentId ? { ...intent, fulfilled: true } : intent,
        ),
      },
    }),

  'shop.cover': (state, command, date) => {
    const item = purchases
      .buildList(state, shoppingWeek(state, date))
      .items.find((line) => line.key === command.itemKey);
    if (!item)
      throw new ApplicationError(
        'CONFLICT',
        'That grocery requirement changed. Review the current list.',
      );
    const next = purchases.cover(
      state,
      item,
      { kind: command.kind, quantity: command.quantity },
      command.purchaseId,
    );
    const changes = { ...next.experience!.groceryChanges };
    delete changes[item.key];
    return changed({ ...next, experience: { ...next.experience!, groceryChanges: changes } });
  },

  'shop.match': (state, command) =>
    changed(
      purchases.approveMatch(
        state,
        command.names,
        command.purchaseName,
        command.prepNote,
        command.matchId,
      ),
    ),

  'shop.setAisle': (state, command) => {
    const aisle = command.aisle.trim();
    if (!aisle) throw new ApplicationError('INVALID_INPUT', 'Choose a grocery aisle.');
    return changed({
      ...state,
      experience: {
        ...state.experience!,
        aisleOverrides: { ...state.experience!.aisleOverrides, [command.itemKey]: aisle },
      },
    });
  },

  'shop.addManual': (state, command) => {
    const name = command.name.trim();
    if (!name) throw new ApplicationError('INVALID_INPUT', 'Add an item name.');
    return changed({
      ...state,
      experience: {
        ...state.experience!,
        manualItems: [
          ...state.experience!.manualItems,
          { id: command.itemId, name, quantityText: command.quantityText.trim(), checked: false },
        ],
      },
    });
  },

  'shop.toggleManual': (state, command) => updateManualItems(state, command.itemId, 'toggle'),
  'shop.removeManual': (state, command) => updateManualItems(state, command.itemId, 'remove'),

  'log.addRecipe': (state, command) => {
    const recipe = state.recipes.find((item) => item.id === command.recipeId);
    if (!recipe) throw new ApplicationError('NOT_FOUND', 'Choose a saved recipe to log.');
    if (state.logs.some((entry) => entry.id === command.logId))
      throw new ApplicationError('ALREADY_EXISTS', 'That food log already exists.');
    const entry = {
      ...createConsumption(recipe, command.servings, command.date),
      id: command.logId,
    };
    return { state: { ...state, logs: [...state.logs, entry] }, result: { logId: entry.id } };
  },

  'log.addManual': (state, command) => {
    if (state.logs.some((entry) => entry.id === command.entry.id))
      return { state, result: { logId: command.entry.id, duplicate: true } };
    return {
      state: validateState({ ...state, logs: [...state.logs, command.entry] }),
      result: { logId: command.entry.id, duplicate: false },
    };
  },

  'targets.set': (state, command) => changed(validateState({ ...state, targets: command.targets })),
};

function updateManualItems<T extends CommandType>(
  state: AppState,
  itemId: string,
  mode: 'toggle' | 'remove',
): Applied<T> {
  const update = <I extends { id: string; checked: boolean }>(items: I[]): I[] =>
    mode === 'remove'
      ? items.filter((item) => item.id !== itemId)
      : items.map((item) => (item.id === itemId ? { ...item, checked: !item.checked } : item));
  return changed({
    ...state,
    manualShopping: Object.fromEntries(
      Object.entries(state.manualShopping).map(([key, items]) => [key, update(items)]),
    ),
    experience: { ...state.experience!, manualItems: update(state.experience!.manualItems) },
  });
}

const findEntry = (ledger: OperationLedger, operationId: string): LedgerEntry | undefined => {
  for (let index = ledger.entries.length - 1; index >= 0; index -= 1)
    if (ledger.entries[index].operationId === operationId) return ledger.entries[index];
  return undefined;
};

/**
 * Runs one command against a snapshot. Returns the next snapshot and the outcome, or
 * throws an `ApplicationError` and leaves the snapshot unchanged. A repeated operation
 * ID with the same command and context returns the first result without re-running.
 */
export function executeCommand<C extends ApplicationCommand>(
  snapshot: ApplicationSnapshot,
  envelope: CommandEnvelope<C>,
): { snapshot: ApplicationSnapshot; outcome: CommandOutcome<C> } {
  const { operationId, command, context } = envelope;
  if (typeof operationId !== 'string' || !operationId.trim())
    throw new ApplicationError('INVALID_INPUT', 'Every change needs an operation ID.');
  if (!context || !isCalendarDate(context.date))
    throw new ApplicationError('INVALID_INPUT', 'The change needs today’s date as YYYY-MM-DD.');
  const type = command?.type;
  const handler =
    typeof type === 'string' && Object.prototype.hasOwnProperty.call(handlers, type)
      ? (handlers[type] as Handler<C['type']>)
      : undefined;
  if (!handler) throw new ApplicationError('INVALID_INPUT', 'That change is not supported.');

  const print = fingerprint({ command, context });
  const prior = findEntry(snapshot.ledger, operationId);
  if (prior) {
    if (prior.fingerprint !== print)
      throw new ApplicationError(
        'OPERATION_KEY_REUSED',
        'This operation ID was already used for a different change.',
      );
    return {
      snapshot,
      outcome: {
        operationId,
        status: 'replayed',
        revision: prior.revision,
        result: prior.result as ResultOf<C['type']>,
      },
    };
  }
  if (envelope.baseRevision !== undefined && envelope.baseRevision !== snapshot.revision)
    throw new ApplicationError(
      'CONFLICT',
      'Your book changed since this change was prepared. Review the current version and try again.',
    );

  // Handler and normalization share one translation, so every failure reaches callers coded.
  // The planner uses the command's date, not the wall clock, for ready-food reservations.
  let applied: Applied<C['type']>;
  let next: AppState;
  try {
    [applied, next] = withPlanningDate(context.date, () => {
      const previous = snapshot.state.experience
        ? snapshot.state
        : food.ensureState(snapshot.state);
      const result = handler(previous, command as unknown as CommandOf<C['type']>, context.date);
      let normalized = food.ensureState(result.state);
      normalized = preserveGroceryChanges(previous, normalized, envelope.context.date);
      normalized = food.ensureDay(normalized, context.date);
      return [result, normalized] as const;
    });
  } catch (error) {
    if (error instanceof ApplicationError) throw error;
    throw new ApplicationError(
      'INVALID_INPUT',
      error instanceof Error ? error.message : 'This change could not be completed.',
    );
  }

  const revision = snapshot.revision + 1;
  const entries = [
    ...snapshot.ledger.entries,
    { operationId, fingerprint: print, type: command.type, revision, result: applied.result },
  ];
  return {
    snapshot: {
      state: next,
      ledger: { entries: entries.slice(Math.max(0, entries.length - LEDGER_LIMIT)) },
      revision,
    },
    outcome: { operationId, status: 'applied', revision, result: applied.result },
  };
}
