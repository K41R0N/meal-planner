import { z } from 'zod';
import {
  ApplicationError,
  activeWeek,
  filterRecipes,
  habitRequest,
  openMeals,
  planningHabits,
  previewSwap,
  withPlanningDate,
  standingOf,
  sumNutrition,
  shoppingWeek,
  suggestRecipes,
  kitchenFit,
  weekCalendar,
  usableRecipes,
  type ApplicationCommand,
  type ApplicationSnapshot,
  type ResultOf,
} from '../../meal-domain/src/index';
import { mealsPerSlot } from '../../meal-domain/src/batch-planner';
import { purchasePlanning } from '../../meal-domain/src/purchase-list';
import {
  defaultFilters,
  emptyNutrition,
  mealTypes,
  timeFilters,
  type AppState,
  type MealType,
  type Recipe,
} from '../../meal-domain/src/types';
import type { BatchPlanRequest, RecipeProfile } from '../../meal-domain/src/experience-types';
import {
  dayView,
  kitchenView,
  recipeDetail,
  recipeSummary,
  shoppingItemView,
  weekView,
} from './views';

/** One tool call: reads the book, sends commands, and names new records. */
export interface ToolContext {
  /** The person's local date. */
  today: string;
  read(): Promise<ApplicationSnapshot>;
  send<C extends ApplicationCommand>(command: C): Promise<ResultOf<C['type']>>;
  /** A new record ID, unique to this call and prefix. */
  newId(prefix: string): string;
}

/** `read` looks; `change` can be undone in the app; `record` says something really happened. */
export type ToolKind = 'read' | 'change' | 'record' | 'remove';
export interface MealbookTool {
  name: string;
  title: string;
  description: string;
  kind: ToolKind;
  input: z.ZodRawShape;
  run(input: never, context: ToolContext): Promise<unknown>;
}

const tool = <Shape extends z.ZodRawShape>(
  definition: Omit<MealbookTool, 'input' | 'run'> & {
    input: Shape;
    run(input: z.infer<z.ZodObject<Shape>>, context: ToolContext): Promise<unknown>;
  },
): MealbookTool => definition as unknown as MealbookTool;

const meal = z.enum(mealTypes as [MealType, ...MealType[]]);
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe('YYYY-MM-DD');
const time = z
  .string()
  .regex(/^\d{2}:\d{2}$/)
  .describe('24-hour local time, HH:MM');
const amount = z.number().positive().max(100_000);
const withinTime = z
  .enum(timeFilters as [(typeof timeFilters)[number], ...typeof timeFilters])
  .describe('Start-to-plate time. within30 includes the 15-minute meals.');
const nutritionInput = z.object({
  calories: z.number().min(0),
  protein: z.number().min(0),
  carbs: z.number().min(0),
  fat: z.number().min(0),
  fiber: z.number().min(0).nullish(),
  sugar: z.number().min(0).nullish(),
  sodium: z.number().min(0).nullish(),
});

const stateOf = async (context: ToolContext): Promise<AppState> => (await context.read()).state;
const recipeIn = (state: AppState, id: string): Recipe => {
  const recipe = state.recipes.find((item) => item.id === id);
  if (!recipe) throw new ApplicationError('NOT_FOUND', 'No recipe in the book has that ID.');
  return recipe;
};
const weekIn = (state: AppState, id?: string) => {
  const week = id ? state.experience!.weeks.find((item) => item.id === id) : activeWeek(state);
  if (!week)
    throw new ApplicationError('NOT_FOUND', 'There is no week plan yet. Use plan_week first.');
  return week;
};
const addDays = (from: string, days: number): string => {
  const [year, month, day] = from.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
};
const today = async (context: ToolContext) => dayView(await stateOf(context), context.today);
const currentWeek = async (context: ToolContext) => {
  const state = await stateOf(context);
  return weekView(state, weekIn(state));
};
const shopping = (state: AppState, date: string) => {
  const list = purchasePlanning.buildList(state, shoppingWeek(state, date));
  const open = list.items.filter((item) => !item.covered);
  const home = (item: (typeof open)[number]) =>
    item.atHome?.kind === 'staple' || item.atHome?.kind === 'enough';
  return {
    toBuy: open.filter((item) => !home(item)).map(shoppingItemView),
    alreadyAtHome: open.filter(home).map(shoppingItemView),
    done: list.items.filter((item) => item.covered).map(shoppingItemView),
    possibleMatches: list.matches,
    recipesAddedOnTheirOwn: state
      .experience!.oneOffs.filter((intent) => !intent.fulfilled)
      .map((intent) => ({
        intentId: intent.id,
        recipe: intent.recipeSnapshot.name,
        servings: intent.sourceServings,
      })),
  };
};

const similarInput = z.object({
  name: z.string().min(1),
  url: z.url(),
  prepMinutes: z.number().min(0).nullish(),
  cookMinutes: z.number().min(0).nullish(),
  waitMinutes: z.number().min(0).nullish(),
  calories: z.number().min(0).nullish(),
  protein: z.number().min(0).nullish(),
  carbs: z.number().min(0).nullish(),
  fat: z.number().min(0).nullish(),
});
const recipeShape = {
  name: z.string().min(1).max(200),
  meals: z.array(meal).min(1),
  servings: z.number().positive().max(100),
  oneServing: z.string().min(1).max(80).optional().describe('Such as "2 tacos"'),
  ingredients: z
    .array(
      z.object({
        name: z.string().min(1),
        quantity: z.number().min(0).nullable(),
        unit: z.string().nullable(),
        asWritten: z.string().default(''),
        aisle: z.string().default('Other'),
      }),
    )
    .min(1),
  steps: z.array(z.string().min(1)).min(1),
  prepMinutes: z.number().min(0),
  cookMinutes: z.number().min(0),
  waitMinutes: z.number().min(0).default(0).describe('Hands-off chilling, resting, marinating'),
  perServing: nutritionInput,
  basis: z
    .object({
      nutrition: z.enum(['stated', 'estimated']),
      time: z.enum(['stated', 'estimated']),
      note: z.string().default(''),
      similarRecipes: z.array(similarInput).default([]),
    })
    .describe(
      'Say what the source states and what you estimated. An estimate needs at least two real, similar recipes whose pages state those numbers. Never invent one.',
    ),
  sourceUrl: z.url().nullable(),
  sourceName: z.string().min(1),
  creator: z.string().nullable().default(null),
  tags: z.array(z.string().min(1)).default([]),
};
const toRecipe = (
  input: z.infer<z.ZodObject<typeof recipeShape>>,
  id: string,
  today: string,
  previous?: Recipe,
): Recipe => {
  const { basis } = input;
  const backed = (keys: Array<'calories' | 'cookMinutes' | 'prepMinutes'>) =>
    basis.similarRecipes.filter((item) => keys.some((key) => typeof item[key] === 'number')).length;
  if (basis.nutrition === 'estimated' && backed(['calories']) < 2)
    throw new ApplicationError(
      'INVALID_INPUT',
      'Estimated nutrition needs at least two similar recipes that state their calories.',
    );
  if (basis.time === 'estimated' && backed(['cookMinutes', 'prepMinutes']) < 2)
    throw new ApplicationError(
      'INVALID_INPUT',
      'Estimated time needs at least two similar recipes that state their time.',
    );
  const nutrition = {
    ...emptyNutrition(),
    ...input.perServing,
    fiber: input.perServing.fiber ?? null,
    sugar: input.perServing.sugar ?? null,
    sodium: input.perServing.sodium ?? null,
  };
  return {
    id,
    name: input.name,
    roles: input.meals,
    tags: input.tags,
    categories: previous?.categories ?? [],
    ingredients: input.ingredients.map((line, index) => ({
      id: previous?.ingredients[index]?.id ?? `${id}:i${index + 1}`,
      name: line.name,
      quantity: line.quantity,
      unit: line.unit,
      quantityText:
        line.asWritten || (line.quantity === null ? '' : `${line.quantity}${line.unit ?? ''}`),
      aisle: line.aisle,
    })),
    steps: input.steps,
    baseServings: input.servings,
    ...(input.oneServing ? { servingUnit: input.oneServing } : {}),
    nutrition,
    reportedNutrition:
      previous?.reportedNutrition ??
      (basis.nutrition === 'stated' ? { ...nutrition } : emptyNutrition()),
    nutritionBasis: 'per_serving',
    sourceUrl: input.sourceUrl,
    sourceName: input.sourceName,
    creatorCredit: input.creator,
    viewCount: previous?.viewCount ?? null,
    viewCountAt: previous?.viewCountAt ?? null,
    image: previous?.image ?? null,
    prepMinutes: input.prepMinutes,
    cookMinutes: input.cookMinutes,
    waitMinutes: input.waitMinutes,
    estimates: {
      nutrition: basis.nutrition,
      time: basis.time,
      note: basis.note,
      observedAt: today,
      similar: basis.similarRecipes.map((item) => ({
        name: item.name,
        url: item.url,
        prepMinutes: item.prepMinutes ?? null,
        cookMinutes: item.cookMinutes ?? null,
        waitMinutes: item.waitMinutes ?? null,
        calories: item.calories ?? null,
        protein: item.protein ?? null,
        carbs: item.carbs ?? null,
        fat: item.fat ?? null,
      })),
    },
    mealPrepRating: previous?.mealPrepRating ?? null,
    mealPrepNotes: previous?.mealPrepNotes ?? '',
    dataGaps: [],
    favorite: previous?.favorite ?? false,
    addedAt: previous?.addedAt ?? new Date().toISOString(),
    ...(previous?.sourceEvidence ? { sourceEvidence: previous.sourceEvidence } : {}),
  };
};

export const mealbookTools: MealbookTool[] = [
  // --- Looking -------------------------------------------------------------------------------
  tool({
    name: 'get_day',
    title: 'Today or another day',
    description:
      'Start here. The meals of one day in time order with portions and status, plus any meal prep to cook that day. Recipes are summaries; use get_recipe for ingredients and steps.',
    kind: 'read',
    input: { date: date.optional().describe('Defaults to today') },
    run: async (input, context) => dayView(await stateOf(context), input.date ?? context.today),
  }),
  tool({
    name: 'get_week',
    title: 'Week plan',
    description:
      'The week plan: batches to cook, planned meals, cooking windows, and the other saved weeks. IDs here are what change_week needs.',
    kind: 'read',
    input: { weekId: z.string().optional().describe('Defaults to the current week') },
    run: async (input, context) => {
      const state = await stateOf(context);
      return {
        week: weekView(state, weekIn(state, input.weekId)),
        openMeals: withPlanningDate(context.today, () =>
          openMeals(state, weekIn(state, input.weekId)),
        ).map(({ date, slot }) => ({ date, meal: slot })),
        savedWeeks: state.experience!.weeks.map(({ id, label, weekStart, confirmed }) => ({
          id,
          label,
          weekStart,
          confirmed,
        })),
      };
    },
  }),
  tool({
    name: 'search_recipes',
    title: 'Search the recipe book',
    description:
      'Find recipes by words, meal, time, ingredients or macros. Only complete, wanted recipes are returned unless `show` says otherwise. With `fromKitchen`, results are ordered by how much of the recipe is already at home.',
    kind: 'read',
    input: {
      search: z.string().default(''),
      meal: meal.optional(),
      time: withinTime.optional(),
      ingredients: z.array(z.string().min(1)).default([]).describe('All of these are used'),
      without: z.array(z.string().min(1)).default([]),
      maxCalories: z.number().positive().optional(),
      minProtein: z.number().min(0).optional(),
      favoritesOnly: z.boolean().default(false),
      fromKitchen: z.boolean().default(false),
      show: z
        .enum(['usable', 'removed', 'blocked', 'needs-details', 'all'])
        .default('usable')
        .describe('removed: rated never. blocked: uses a never-use food.'),
      limit: z.number().int().min(1).max(50).default(15),
      offset: z.number().int().min(0).default(0),
    },
    run: async (input, context) => {
      const state = await stateOf(context);
      const pool =
        input.show === 'usable'
          ? usableRecipes(state)
          : input.show === 'all'
            ? state.recipes
            : state.recipes.filter((recipe) => standingOf(state, recipe) === input.show);
      let found = filterRecipes(
        pool,
        {
          ...defaultFilters(),
          search: input.search,
          role: input.meal ?? 'all',
          includeIngredients: input.ingredients,
          excludeIngredients: input.without,
          favoritesOnly: input.favoritesOnly,
          ranges: {
            ...(input.maxCalories === undefined ? {} : { calories: { max: input.maxCalories } }),
            ...(input.minProtein === undefined ? {} : { protein: { min: input.minProtein } }),
          },
          ...(input.time ? { time: input.time } : {}),
        },
        state,
      );
      const fit = new Map(found.map((recipe) => [recipe.id, kitchenFit(state, recipe)]));
      if (input.fromKitchen) {
        const share = (recipe: Recipe): number => {
          const { have, missing } = fit.get(recipe.id)!;
          return have.length / Math.max(1, have.length + missing.length);
        };
        found = [...found].sort((left, right) => share(right) - share(left));
      }
      return {
        total: found.length,
        recipes: found.slice(input.offset, input.offset + input.limit).map((recipe) => ({
          ...recipeSummary(state, recipe),
          ...(input.fromKitchen ? { stillNeeded: fit.get(recipe.id)!.missing } : {}),
        })),
      };
    },
  }),
  tool({
    name: 'suggest_meals',
    title: 'Suggest meals',
    description:
      'The best next recipes for one meal, from ratings, what is in the kitchen and what was eaten least recently. Changes nothing; use choose_meal to pick one.',
    kind: 'read',
    input: { meal, time: withinTime.optional(), limit: z.number().int().min(1).max(20).default(5) },
    run: async (input, context) => {
      const state = await stateOf(context);
      return suggestRecipes(state, input.meal, { time: input.time })
        .slice(0, input.limit)
        .map((recipe) => ({
          ...recipeSummary(state, recipe),
          kitchen: kitchenFit(state, recipe),
        }));
    },
  }),
  tool({
    name: 'get_recipe',
    title: 'One recipe in full',
    description:
      'Ingredients scaled to a number of servings, the method, time, nutrition and where every estimate comes from.',
    kind: 'read',
    input: { recipeId: z.string(), servings: z.number().positive().max(100).optional() },
    run: async (input, context) => {
      const state = await stateOf(context);
      const recipe = recipeIn(state, input.recipeId);
      return recipeDetail(state, recipe, input.servings ?? recipe.baseServings ?? 1);
    },
  }),
  tool({
    name: 'get_shopping_list',
    title: 'Shopping list',
    description:
      'What to buy for the current week and any single recipes, with what the kitchen list and staples already cover shown apart.',
    kind: 'read',
    input: {},
    run: async (_input, context) => shopping(await stateOf(context), context.today),
  }),
  tool({
    name: 'get_kitchen',
    title: 'Kitchen',
    description:
      'What is at home: ingredients, staples, never-use foods and cooked food with portions left.',
    kind: 'read',
    input: {},
    run: async (_input, context) => kitchenView(await stateOf(context)),
  }),
  tool({
    name: 'get_cooking',
    title: 'Cooking in progress',
    description: 'Cooking sessions that are not finished, with their steps, amounts and timers.',
    kind: 'read',
    input: {},
    run: async (_input, context) => {
      const state = await stateOf(context);
      return state
        .experience!.sessions.filter((session) => !session.finishedAt)
        .map((session) => ({
          sessionId: session.id,
          startedAt: session.startedAt,
          currentStep: session.stepIndex + 1,
          checkedIngredients: session.checkedIngredientIds,
          timers: session.timers,
          ingredientIds: session.recipeSnapshot.ingredients.map(({ id, name }) => ({ id, name })),
          recipe: recipeDetail(state, session.recipeSnapshot, session.sourceServings),
        }));
    },
  }),
  tool({
    name: 'get_food_log',
    title: 'What was eaten',
    description: 'Logged food for a range of days with totals and the daily targets.',
    kind: 'read',
    input: { from: date.optional(), to: date.optional() },
    run: async (input, context) => {
      const state = await stateOf(context);
      const to = input.to ?? context.today;
      const from = input.from ?? to;
      const entries = state.logs.filter((entry) => entry.date >= from && entry.date <= to);
      return { from, to, entries, totals: sumNutrition(entries), dailyTargets: state.targets };
    },
  }),
  tool({
    name: 'get_settings',
    title: 'Household settings',
    description:
      'How many people eat, the meal times and weekdays, the planning habits, and the daily targets.',
    kind: 'read',
    input: {},
    run: async (_input, context) => {
      const state = await stateOf(context);
      return {
        household: { ...state.experience!.household, planning: planningHabits(state) },
        dailyTargets: state.targets,
      };
    },
  }),
  tool({
    name: 'preview_swap',
    title: 'Preview a swap',
    description:
      'What a recipe swap would do to the groceries, without changing the week. Apply it with change_week.',
    kind: 'read',
    input: {
      scope: z.enum(['batch', 'meal']),
      targetId: z.string().describe('A batch ID or a planned meal ID from get_week'),
      recipeId: z.string(),
    },
    run: async (input, context) => {
      const state = await stateOf(context);
      const week = weekIn(state);
      const preview = previewSwap(state, { ...input, weekId: week.id }, context.today);
      return {
        groceries: preview.changes,
        week: weekView(state, preview.proposedWeek),
      };
    },
  }),
  tool({
    name: 'export_week_calendar',
    title: 'Week as a calendar file',
    description:
      'The current week as .ics text, with each meal and cooking window at its time, for Google Calendar or any other calendar.',
    kind: 'read',
    input: {},
    run: async (_input, context) => {
      const state = await stateOf(context);
      return { filename: 'meals.ics', content: weekCalendar(state, weekIn(state)) };
    },
  }),
  tool({
    name: 'export_book',
    title: 'Full backup',
    description:
      'The whole book as the same JSON the app exports. Large: ask for it only when the person wants a backup.',
    kind: 'read',
    input: {},
    run: async (_input, context) => stateOf(context),
  }),

  // --- Today ---------------------------------------------------------------------------------
  tool({
    name: 'choose_meal',
    title: 'Choose a meal for today',
    description:
      'Puts a recipe, or a portion of ready food, on one of today’s meals. Leave out recipeId to move to the next suggestion.',
    kind: 'change',
    input: {
      meal,
      recipeId: z.string().optional(),
      batchId: z.string().optional().describe('Ready food from get_kitchen'),
      time: withinTime.optional().describe('Only for the next suggestion'),
    },
    run: async (input, context) => {
      await context.send(
        input.recipeId
          ? {
              type: 'today.choose',
              slot: input.meal,
              recipeId: input.recipeId,
              ...(input.batchId ? { batchId: input.batchId } : {}),
            }
          : { type: 'today.next', slot: input.meal, ...(input.time ? { time: input.time } : {}) },
      );
      return today(context);
    },
  }),
  tool({
    name: 'set_portions',
    title: 'Set today’s portions',
    description:
      'How many portions one of today’s meals is for, for guests or a smaller table. A batch planned for several days grows or shrinks with it, and so does the shopping list.',
    kind: 'change',
    input: { meal, portions: z.number().positive().max(50) },
    run: async (input, context) => {
      await context.send({
        type: 'today.setPortions',
        slot: input.meal,
        portions: input.portions,
      });
      return today(context);
    },
  }),

  // --- Week ----------------------------------------------------------------------------------
  tool({
    name: 'plan_week',
    title: 'Plan a week',
    description:
      'Drafts a week from the recipe book. Only weekStart is needed: everything left out follows the household’s planning habits, including the usual times to cook ahead. It becomes the current week but stays a draft until confirm_week. Ratings, never-use foods and ready food are respected.',
    kind: 'change',
    input: {
      weekStart: date,
      days: z.number().int().min(1).max(7).default(7),
      meals: z.array(meal).min(1).optional().describe('Defaults to the household’s meals'),
      people: z.number().positive().max(50).optional(),
      recipes: z.number().int().min(1).max(14).optional().describe('How many different recipes'),
      portions: z.number().positive().optional().describe('Defaults to every meal for everyone'),
      cookingWindows: z
        .array(z.object({ date, startTime: time, minutes: z.number().int().min(10).max(720) }))
        .optional()
        .describe('When there is time to cook ahead. An empty list cooks everything on the day.'),
      time: withinTime.optional(),
      without: z.array(z.string().min(1)).default([]),
      maxCalories: z.number().positive().optional(),
      minProtein: z.number().min(0).optional(),
      onlyWhatFits: z.boolean().default(false).describe('Refuse recipes that miss the windows'),
      useReadyFood: z.boolean().optional(),
    },
    run: async (input, context) => {
      const state = await stateOf(context);
      const { household } = state.experience!;
      const habits = planningHabits(state);
      const usual = habitRequest(state, input.weekStart, (index) =>
        context.newId(`usual${index + 1}`),
      );
      const slots = input.meals ?? household.mealTimes.map((item) => item.slot);
      const people = input.people ?? household.people;
      const meals = [
        ...mealsPerSlot(state, { weekStart: input.weekStart, days: input.days, slots }).values(),
      ].reduce((sum, count) => sum + count, 0);
      const request: BatchPlanRequest = {
        weekStart: input.weekStart,
        days: input.days,
        people,
        slots,
        distinctRecipes: Math.min(input.recipes ?? habits.recipes, meals),
        targetPortions: input.portions ?? meals * people,
        windows: input.cookingWindows
          ? input.cookingWindows.map((window, index) => ({
              id: context.newId(`window${index + 1}`),
              date: window.date,
              startTime: window.startTime,
              availableMinutes: window.minutes,
            }))
          : usual.windows.filter((window) => window.date < addDays(input.weekStart, input.days)),
        filters: {
          ...defaultFilters(),
          excludeIngredients: input.without,
          ranges: {
            ...(input.maxCalories === undefined ? {} : { calories: { max: input.maxCalories } }),
            ...(input.minProtein === undefined ? {} : { protein: { min: input.minProtein } }),
          },
          ...((input.time ?? habits.time) ? { time: (input.time ?? habits.time)! } : {}),
        },
        strictTiming: input.onlyWhatFits,
        reuseReady: input.useReadyFood ?? habits.useReady,
        reuseOneOffs: true,
      };
      await context.send({ type: 'week.propose', weekId: context.newId('week'), request });
      return currentWeek(context);
    },
  }),
  tool({
    name: 'confirm_week',
    title: 'Confirm the week',
    description: 'Makes the current draft the plan, so Today and the shopping list follow it.',
    kind: 'change',
    input: {},
    run: async (_input, context) => {
      await context.send({ type: 'week.confirm' });
      return currentWeek(context);
    },
  }),
  tool({
    name: 'change_week',
    title: 'Change the week',
    description:
      'One change to the current week: put a recipe on a meal or take a meal off, move or skip a meal, change its portions, add or swap a recipe, change a batch’s portions, keep a batch, add, move or remove a cooking window, assign a batch to one, start an empty week, fill the open meals, draw fresh ideas, or switch to another saved week. IDs come from get_week. A meal moved onto another trades places with it.',
    kind: 'change',
    input: {
      change: z.discriminatedUnion('action', [
        z.object({ action: z.literal('start_empty'), weekStart: date }),
        z.object({ action: z.literal('fill_open_meals') }),
        z.object({ action: z.literal('put_on'), recipeId: z.string(), date, meal }),
        z.object({ action: z.literal('take_off'), plannedMealId: z.string() }),
        z.object({
          action: z.literal('set_meal_portions'),
          plannedMealId: z.string(),
          portions: z.number().positive().max(50),
        }),
        z.object({
          action: z.literal('add_recipe'),
          recipeId: z.string(),
          portions: amount,
        }),
        z.object({
          action: z.literal('swap'),
          scope: z.enum(['batch', 'meal']),
          targetId: z.string(),
          recipeId: z.string(),
        }),
        z.object({ action: z.literal('set_portions'), batchId: z.string(), portions: amount }),
        z.object({
          action: z.literal('move_meal'),
          plannedMealId: z.string(),
          date,
          meal,
        }),
        z.object({
          action: z.literal('skip_meal'),
          plannedMealId: z.string(),
          skipped: z.boolean().default(true),
        }),
        z.object({
          action: z.literal('keep_batch'),
          batchId: z.string(),
          keep: z.boolean().default(true),
        }),
        z.object({
          action: z.literal('add_cooking_window'),
          date,
          startTime: time,
          minutes: z.number().int().min(10).max(720),
        }),
        z.object({
          action: z.literal('move_cooking_window'),
          windowId: z.string(),
          date,
          startTime: time,
          minutes: z.number().int().min(10).max(720),
        }),
        z.object({ action: z.literal('remove_cooking_window'), windowId: z.string() }),
        z.object({
          action: z.literal('cook_in_window'),
          batchId: z.string(),
          windowId: z.string().nullable().describe('null: cook it on the day'),
        }),
        z.object({ action: z.literal('fresh_ideas') }),
        z.object({ action: z.literal('switch_week'), weekId: z.string() }),
      ]),
    },
    run: async ({ change }, context) => {
      const state = await stateOf(context);
      switch (change.action) {
        case 'start_empty':
          await context.send({
            type: 'week.start',
            weekId: context.newId('week'),
            weekStart: change.weekStart,
          });
          break;
        case 'fill_open_meals':
          await context.send({ type: 'week.fill' });
          break;
        case 'put_on':
          await context.send({
            type: 'week.placeRecipe',
            recipeId: change.recipeId,
            date: change.date,
            slot: change.meal,
          });
          break;
        case 'take_off':
          await context.send({ type: 'week.clearMeal', useId: change.plannedMealId });
          break;
        case 'set_meal_portions':
          await context.send({
            type: 'week.setMealPortions',
            useId: change.plannedMealId,
            portions: change.portions,
          });
          break;
        case 'add_recipe': {
          const units =
            state.experience!.recipeProfiles[change.recipeId]?.sourceUnitsPerPortion ?? 1;
          await context.send({
            type: 'week.addRecipe',
            newWeekId: context.newId('week'),
            recipeId: change.recipeId,
            portions: change.portions,
            sourceServings: change.portions * units,
          });
          break;
        }
        case 'swap':
          await context.send({
            type: 'week.swap',
            request: {
              scope: change.scope,
              targetId: change.targetId,
              recipeId: change.recipeId,
              weekId: weekIn(state).id,
            },
          });
          break;
        case 'set_portions':
          await context.send({
            type: 'week.changePortions',
            choiceId: change.batchId,
            portions: change.portions,
          });
          break;
        case 'move_meal':
          await context.send({
            type: 'week.moveUse',
            useId: change.plannedMealId,
            date: change.date,
            slot: change.meal,
          });
          break;
        case 'skip_meal':
          await context.send({
            type: 'week.skipUse',
            useId: change.plannedMealId,
            skipped: change.skipped,
          });
          break;
        case 'keep_batch':
          await context.send({
            type: 'week.lockChoice',
            choiceId: change.batchId,
            locked: change.keep,
          });
          break;
        case 'add_cooking_window':
          await context.send({
            type: 'week.addWindow',
            windowId: context.newId('window'),
            date: change.date,
            startTime: change.startTime,
            availableMinutes: change.minutes,
          });
          break;
        case 'move_cooking_window':
          await context.send({
            type: 'week.moveWindow',
            windowId: change.windowId,
            date: change.date,
            startTime: change.startTime,
            availableMinutes: change.minutes,
          });
          break;
        case 'remove_cooking_window':
          await context.send({ type: 'week.removeWindow', windowId: change.windowId });
          break;
        case 'cook_in_window':
          await context.send({
            type: 'week.assignWindow',
            choiceId: change.batchId,
            windowId: change.windowId,
          });
          break;
        case 'fresh_ideas':
          await context.send({ type: 'week.reroll' });
          break;
        case 'switch_week':
          await context.send({ type: 'week.select', weekId: change.weekId });
          break;
      }
      return currentWeek(context);
    },
  }),

  // --- Kitchen and preferences -----------------------------------------------------------------
  tool({
    name: 'update_kitchen',
    title: 'Update the kitchen list',
    description:
      'Records what is at home, for example from a photo of the fridge or a receipt the person sent you. List everything you can identify in one call and tell the person what you were unsure of. An item with a name already on the list replaces it. Use quantity 0 for used up, null when the amount cannot be told. Never guess a use-by date: set it only if the person or a readable label says so.',
    kind: 'change',
    input: {
      items: z
        .array(
          z.object({
            name: z.string().min(1).max(120),
            quantity: z.number().min(0).nullable().default(null),
            unit: z.string().min(1).max(30).nullable().default(null),
            place: z.enum(['fridge', 'freezer', 'pantry']),
            useBy: date.nullable().default(null),
            note: z.string().max(500).default(''),
          }),
        )
        .min(1)
        .max(200),
    },
    run: async (input, context) => {
      const known = (await stateOf(context)).experience!.kitchen;
      const key = (name: string) => name.trim().toLocaleLowerCase();
      const result = await context.send({
        type: 'kitchen.save',
        items: input.items.map((item, index) => ({
          ...item,
          id:
            known.find((saved) => key(saved.name) === key(item.name) && saved.place === item.place)
              ?.id ??
            known.find((saved) => key(saved.name) === key(item.name))?.id ??
            context.newId(`item${index + 1}`),
        })),
      });
      return { ...result, kitchen: kitchenView(await stateOf(context)) };
    },
  }),
  tool({
    name: 'remove_from_kitchen',
    title: 'Remove from the kitchen list',
    description: 'Takes items off the kitchen list by ID.',
    kind: 'remove',
    input: { itemIds: z.array(z.string()).min(1) },
    run: async (input, context) => {
      await context.send({ type: 'kitchen.remove', itemIds: input.itemIds });
      return kitchenView(await stateOf(context));
    },
  }),
  tool({
    name: 'use_ingredients_for_batch',
    title: 'Take a cooked batch off the kitchen list',
    description:
      'After cooking, subtracts what the batch used from the kitchen list where units match, and names the items to check by eye. Run it once per batch.',
    kind: 'change',
    input: { batchId: z.string() },
    run: async (input, context) => {
      const result = await context.send({ type: 'kitchen.useForBatch', batchId: input.batchId });
      return { ...result, kitchen: kitchenView(await stateOf(context)) };
    },
  }),
  tool({
    name: 'set_ingredient_rule',
    title: 'Staple or never-use food',
    description:
      '"never" keeps every recipe naming that food out of plans and suggestions. "staple" means it is always at home, so the shopping list sets it apart. It compares ingredient names only and is not an allergy check.',
    kind: 'change',
    input: { name: z.string().min(1).max(120), rule: z.enum(['never', 'staple']) },
    run: async (input, context) => {
      await context.send({
        type: 'ingredients.setRule',
        ruleId: context.newId('rule'),
        name: input.name,
        rule: input.rule,
      });
      const state = await stateOf(context);
      const { staples, neverUse } = kitchenView(state);
      return { staples, neverUse, recipesLeft: usableRecipes(state).length };
    },
  }),
  tool({
    name: 'remove_ingredient_rule',
    title: 'Remove a staple or never-use food',
    description: 'Removes one rule by ID from get_kitchen.',
    kind: 'remove',
    input: { ruleId: z.string() },
    run: async (input, context) => {
      await context.send({ type: 'ingredients.removeRule', ruleId: input.ruleId });
      const { staples, neverUse } = kitchenView(await stateOf(context));
      return { staples, neverUse };
    },
  }),
  tool({
    name: 'set_household',
    title: 'Meal times, people and planning habits',
    description:
      'Sets how many people eat and the full list of meal times. Send every meal time you want to keep. Planning habits are what every suggested week starts from; left out, they stay as they are. Weekdays: 0 is Sunday.',
    kind: 'change',
    input: {
      people: z.number().positive().max(50),
      mealTimes: z
        .array(
          z.object({
            meal,
            name: z.string().min(1).max(60),
            startTime: time,
            minutes: z.number().int().min(5).max(480),
            weekdays: z.array(z.number().int().min(0).max(6)).min(1).default([0, 1, 2, 3, 4, 5, 6]),
          }),
        )
        .min(1),
      planning: z
        .object({
          recipes: z.number().int().min(1).max(14).describe('Different recipes in a week'),
          time: withinTime.nullable().describe('The longest recipe to suggest, or null for any'),
          prep: z
            .array(
              z.object({
                weekday: z.number().int().min(0).max(6),
                startTime: time,
                minutes: z.number().int().min(10).max(720),
              }),
            )
            .max(14)
            .describe('Weekly times to cook ahead'),
          useReady: z.boolean().describe('Plan ready food before cooking more'),
        })
        .optional(),
    },
    run: async (input, context) => {
      await context.send({
        type: 'household.set',
        household: {
          people: input.people,
          ...(input.planning ? { planning: input.planning } : {}),
          mealTimes: input.mealTimes.map(({ meal: slot, ...rest }) => ({ slot, ...rest })),
        },
      });
      return today(context);
    },
  }),
  tool({
    name: 'set_daily_targets',
    title: 'Daily targets',
    description: 'Sets the person’s own daily targets. Use null for no target. Never suggest one.',
    kind: 'change',
    input: {
      calories: z.number().min(0).nullable(),
      protein: z.number().min(0).nullable(),
      carbs: z.number().min(0).nullable(),
      fat: z.number().min(0).nullable(),
    },
    run: async (input, context) => {
      const { targets } = await stateOf(context);
      await context.send({ type: 'targets.set', targets: { ...targets, ...input } });
      return { dailyTargets: (await stateOf(context)).targets };
    },
  }),

  // --- Recipes -------------------------------------------------------------------------------
  tool({
    name: 'rate_recipe',
    title: 'Rate a recipe',
    description:
      'Stars and how often it should come up. "never" takes it off the list and out of plans; it can be put back with another frequency.',
    kind: 'change',
    input: {
      recipeId: z.string(),
      stars: z.number().int().min(1).max(5).nullable().default(null),
      frequency: z.enum(['more', 'normal', 'less', 'never']).default('normal'),
    },
    run: async (input, context) => {
      await context.send({ type: 'recipe.rate', ...input });
      const state = await stateOf(context);
      return recipeSummary(state, recipeIn(state, input.recipeId));
    },
  }),
  tool({
    name: 'add_recipe',
    title: 'Add a recipe',
    description:
      'Adds a complete recipe. Calories, protein, carbs, fat, servings, prep and cook time are required. If the source leaves one out, look for similar published recipes and cite them; if you cannot, do not add the recipe.',
    kind: 'change',
    input: recipeShape,
    run: async (input, context) => {
      const id = context.newId('recipe');
      await context.send({ type: 'recipe.add', recipe: toRecipe(input, id, context.today) });
      const state = await stateOf(context);
      return recipeDetail(state, recipeIn(state, id), input.servings);
    },
  }),
  tool({
    name: 'add_recipes',
    title: 'Add several recipes',
    description: 'The same as add_recipe for up to 20 recipes at once.',
    kind: 'change',
    input: { recipes: z.array(z.object(recipeShape)).min(1).max(20) },
    run: async (input, context) => {
      const recipes = input.recipes.map((recipe, index) =>
        toRecipe(recipe, context.newId(`recipe${index + 1}`), context.today),
      );
      const result = await context.send({ type: 'recipe.import', recipes });
      const state = await stateOf(context);
      return { ...result, recipes: recipes.map((recipe) => recipeSummary(state, recipe)) };
    },
  }),
  tool({
    name: 'edit_recipe',
    title: 'Edit a recipe',
    description:
      'Replaces a recipe’s content; send the whole recipe. Food already cooked keeps the version it was cooked from.',
    kind: 'change',
    input: { recipeId: z.string(), favorite: z.boolean().optional(), ...recipeShape },
    run: async (input, context) => {
      const previous = recipeIn(await stateOf(context), input.recipeId);
      const recipe = toRecipe(input, previous.id, context.today, previous);
      await context.send({
        type: 'recipe.update',
        recipe: { ...recipe, favorite: input.favorite ?? previous.favorite },
        nutritionConfirmed: true,
      });
      const state = await stateOf(context);
      return recipeDetail(state, recipeIn(state, previous.id), input.servings);
    },
  }),
  tool({
    name: 'set_recipe_notes',
    title: 'Your own notes on a recipe',
    description:
      'How this household makes it: its own cooking time, what one portion is, equipment, reheating and notes. Only what the person tells you.',
    kind: 'change',
    input: {
      recipeId: z.string(),
      minutes: z.number().positive().max(1440).nullable().optional(),
      servingsPerPortion: z.number().positive().max(100).optional(),
      portionName: z.string().min(1).max(60).optional(),
      equipment: z.array(z.string().min(1)).optional(),
      reheatNotes: z.string().max(5000).optional(),
      notes: z.string().max(5000).optional(),
    },
    run: async (input, context) => {
      const state = await stateOf(context);
      recipeIn(state, input.recipeId);
      const previous: RecipeProfile = state.experience!.recipeProfiles[input.recipeId] ?? {
        yieldUnit: 'portion',
        sourceUnitsPerPortion: 1,
        portionSizeConfirmed: false,
        activeMinutes: null,
        elapsedMinutes: null,
        reheatMinutes: null,
        equipment: [],
        equipmentConfirmed: false,
        reheatNotes: '',
        notes: '',
      };
      await context.send({
        type: 'recipe.setProfile',
        recipeId: input.recipeId,
        profile: {
          yieldUnit: input.portionName ?? previous.yieldUnit,
          sourceUnitsPerPortion: input.servingsPerPortion ?? previous.sourceUnitsPerPortion,
          portionSizeConfirmed:
            previous.portionSizeConfirmed || input.servingsPerPortion !== undefined,
          activeMinutes: previous.activeMinutes,
          elapsedMinutes: input.minutes === undefined ? previous.elapsedMinutes : input.minutes,
          reheatMinutes: previous.reheatMinutes,
          equipment: input.equipment ?? previous.equipment,
          equipmentConfirmed: previous.equipmentConfirmed || input.equipment !== undefined,
          reheatNotes: input.reheatNotes ?? previous.reheatNotes,
          notes: input.notes ?? previous.notes,
        },
      });
      const after = await stateOf(context);
      return after.experience!.recipeProfiles[input.recipeId];
    },
  }),

  // --- Cooking and eating ----------------------------------------------------------------------
  tool({
    name: 'start_cooking',
    title: 'Start cooking',
    description:
      'Opens a cooking session. For one of today’s meals give `meal`. For meal prep give `batchChoiceId` from get_day, which leaves today’s meals alone. Otherwise give a recipe and servings.',
    kind: 'change',
    input: {
      meal: meal.optional(),
      batchChoiceId: z.string().optional(),
      recipeId: z.string().optional(),
      servings: amount.optional(),
    },
    run: async (input, context) => {
      const state = await stateOf(context);
      const day = dayView(state, context.today);
      const prep = day.mealPrep.find((item) => item.batchChoiceId === input.batchChoiceId);
      if (input.batchChoiceId && !prep)
        throw new ApplicationError('NOT_FOUND', 'That batch is not planned for today.');
      const own = input.meal && day.meals.find((item) => item.meal === input.meal);
      const recipeId = prep?.recipe.id ?? input.recipeId ?? (own ? own.recipe?.id : undefined);
      if (!recipeId)
        throw new ApplicationError('INVALID_INPUT', 'Name a meal, a prep batch or a recipe.');
      const recipe = recipeIn(state, recipeId);
      const isOwn = Boolean(own && own.recipe?.id === recipeId);
      const result = await context.send({
        type: 'cook.start',
        sessionId: context.newId('cook'),
        recipeId,
        sourceServings:
          input.servings ??
          prep?.cookServings ??
          (isOwn && own && 'cookServings' in own ? own.cookServings : undefined) ??
          recipe.baseServings ??
          1,
        ...(input.meal ? { slot: input.meal } : { ahead: true }),
        ...(prep ? { weekId: prep.weekId } : {}),
      });
      const after = await stateOf(context);
      const session = after.experience!.sessions.find((item) => item.id === result.sessionId)!;
      return {
        ...result,
        recipe: recipeDetail(after, session.recipeSnapshot, session.sourceServings),
      };
    },
  }),
  tool({
    name: 'update_cooking',
    title: 'Update a cooking session',
    description: 'Moves to a step, ticks ingredients, or sets timers in an open session.',
    kind: 'change',
    input: {
      sessionId: z.string(),
      step: z.number().int().min(1).optional(),
      checkedIngredientIds: z.array(z.string()).optional(),
      timers: z
        .array(z.object({ label: z.string().min(1), minutes: z.number().positive().max(1440) }))
        .optional()
        .describe('Replaces the timers and starts them now'),
    },
    run: async (input, context) => {
      await context.send({
        type: 'cook.update',
        sessionId: input.sessionId,
        patch: {
          ...(input.step === undefined ? {} : { stepIndex: input.step - 1 }),
          ...(input.checkedIngredientIds
            ? { checkedIngredientIds: input.checkedIngredientIds }
            : {}),
          ...(input.timers
            ? {
                timers: input.timers.map((timer, index) => ({
                  id: context.newId(`timer${index + 1}`),
                  label: timer.label,
                  durationSeconds: timer.minutes * 60,
                  remainingSeconds: timer.minutes * 60,
                  endsAt: Date.now() + timer.minutes * 60_000,
                })),
              }
            : {}),
        },
      });
      const session = (await stateOf(context)).experience!.sessions.find(
        (item) => item.id === input.sessionId,
      )!;
      return { sessionId: session.id, step: session.stepIndex + 1, timers: session.timers };
    },
  }),
  tool({
    name: 'finish_cooking',
    title: 'Finish cooking',
    description:
      'Records what was really made. Call it only when the person says the food is done, with the amount they divided it into. It does not log eating.',
    kind: 'record',
    input: {
      sessionId: z.string(),
      made: amount.describe('How many portions, boxes or pieces it made'),
      unit: z.string().min(1).max(60).default('portion'),
      storage: z.enum(['unconfirmed', 'fridge', 'freezer', 'other']).default('unconfirmed'),
      storageNotes: z.string().max(2000).default(''),
      reheatNotes: z.string().max(2000).default(''),
      minutesTaken: z.number().positive().max(1440).optional(),
    },
    run: async (input, context) => {
      const result = await context.send({
        type: 'cook.finish',
        sessionId: input.sessionId,
        batchId: context.newId('batch'),
        actualYield: input.made,
        yieldUnit: input.unit,
        storage: input.storage,
        storageNotes: input.storageNotes,
        reheatNotes: input.reheatNotes,
        ...(input.minutesTaken === undefined
          ? {}
          : { elapsedMinutes: input.minutesTaken, rememberTiming: true }),
      });
      return { ...result, readyFood: kitchenView(await stateOf(context)).readyFood };
    },
  }),
  tool({
    name: 'log_food',
    title: 'Log food that was eaten',
    description:
      'Records food the person says they ate: portions of a ready batch, servings of a saved recipe, or anything else with its own numbers. Planned is not eaten. Reverse a mistake with undo_log.',
    kind: 'record',
    input: {
      date: date.optional(),
      food: z.discriminatedUnion('kind', [
        z.object({
          kind: z.literal('ready'),
          batchId: z.string(),
          portions: amount.describe('Eaten by everyone; this much leaves the batch'),
          yours: amount.optional().describe('The person’s own part, for their food log'),
          meal: meal.optional(),
        }),
        z.object({ kind: z.literal('recipe'), recipeId: z.string(), servings: amount }),
        z.object({
          kind: z.literal('other'),
          name: z.string().min(1).max(200),
          calories: z.number().min(0).nullable(),
          protein: z.number().min(0).nullable().default(null),
          carbs: z.number().min(0).nullable().default(null),
          fat: z.number().min(0).nullable().default(null),
        }),
      ]),
    },
    run: async ({ date: on, food }, context) => {
      const logId = context.newId('log');
      const day = on ?? context.today;
      if (food.kind === 'ready')
        await context.send({
          type: 'food.consume',
          logId,
          batchId: food.batchId,
          units: food.portions,
          ...(food.yours === undefined ? {} : { yours: food.yours }),
          date: day,
          ...(food.meal ? { slot: food.meal } : {}),
        });
      else if (food.kind === 'recipe')
        await context.send({
          type: 'log.addRecipe',
          logId,
          recipeId: food.recipeId,
          servings: food.servings,
          date: day,
        });
      else
        await context.send({
          type: 'log.addManual',
          entry: {
            id: logId,
            date: day,
            recipeId: null,
            name: food.name,
            servings: 1,
            nutritionSnapshot: {
              ...emptyNutrition(),
              calories: food.calories,
              protein: food.protein,
              carbs: food.carbs,
              fat: food.fat,
            },
            createdAt: new Date().toISOString(),
          },
        });
      const { logs } = await stateOf(context);
      return { logId, entry: logs.find((entry) => entry.id === logId) };
    },
  }),
  tool({
    name: 'undo_log',
    title: 'Undo a food log',
    description: 'Removes one log entry and puts its portions back.',
    kind: 'remove',
    input: { logId: z.string() },
    run: async (input, context) => context.send({ type: 'food.undo', logId: input.logId }),
  }),

  // --- Shopping ------------------------------------------------------------------------------
  tool({
    name: 'change_shopping_list',
    title: 'Change the shopping list',
    description:
      'One change: add a recipe’s ingredients or remove them again, add, tick or remove a hand-written item, mark an ingredient bought or already owned, clear that mark, move it to another aisle, or treat two names as one purchase. Mark bought or owned only when the person says so. Keys come from get_shopping_list.',
    kind: 'change',
    input: {
      change: z.discriminatedUnion('action', [
        z.object({ action: z.literal('add_recipe'), recipeId: z.string(), servings: amount }),
        z.object({ action: z.literal('remove_recipe'), intentId: z.string() }),
        z.object({
          action: z.literal('add_item'),
          name: z.string().min(1).max(200),
          amount: z.string().max(100).default(''),
        }),
        z.object({ action: z.literal('tick_item'), itemId: z.string() }),
        z.object({ action: z.literal('remove_item'), itemId: z.string() }),
        z.object({
          action: z.literal('mark'),
          key: z.string(),
          as: z.enum(['bought', 'owned', 'clear']),
          quantity: amount.optional(),
        }),
        z.object({
          action: z.literal('set_aisle'),
          key: z.string(),
          aisle: z.string().min(1).max(60),
        }),
        z.object({
          action: z.literal('match'),
          names: z.array(z.string().min(1)).min(2),
          purchaseName: z.string().min(1),
          prepNote: z.string().min(1),
        }),
      ]),
    },
    run: async ({ change }, context) => {
      switch (change.action) {
        case 'add_recipe':
          await context.send({
            type: 'shop.addRecipe',
            intentId: context.newId('shop'),
            recipeId: change.recipeId,
            sourceServings: change.servings,
          });
          break;
        case 'remove_recipe':
          await context.send({ type: 'shop.removeIntent', intentId: change.intentId });
          break;
        case 'add_item':
          await context.send({
            type: 'shop.addManual',
            itemId: context.newId('item'),
            name: change.name,
            quantityText: change.amount,
          });
          break;
        case 'tick_item':
          await context.send({ type: 'shop.toggleManual', itemId: change.itemId });
          break;
        case 'remove_item':
          await context.send({ type: 'shop.removeManual', itemId: change.itemId });
          break;
        case 'mark':
          await context.send({
            type: 'shop.cover',
            purchaseId: context.newId('purchase'),
            itemKey: change.key,
            kind: change.as,
            ...(change.quantity === undefined ? {} : { quantity: change.quantity }),
          });
          break;
        case 'set_aisle':
          await context.send({ type: 'shop.setAisle', itemKey: change.key, aisle: change.aisle });
          break;
        case 'match':
          await context.send({
            type: 'shop.match',
            matchId: context.newId('match'),
            names: change.names,
            purchaseName: change.purchaseName,
            prepNote: change.prepNote,
          });
          break;
      }
      const state = await stateOf(context);
      return {
        ...shopping(state, context.today),
        handWritten: state.experience!.manualItems,
      };
    },
  }),
];
