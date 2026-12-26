import type { AppState, Recipe } from '../../meal-domain/src/types';
import type { BatchWeek, PurchaseItem, TodayContext } from '../../meal-domain/src/experience-types';
import {
  blockedBy,
  dayPlan,
  mealsBeforeCooking,
  kitchenFit,
  missingDetails,
  perServingNutrition,
  ratingOf,
  recipeMinutes,
  standingOf,
  timeBand,
} from '../../meal-domain/src/index';
import { experienceEngine } from '../../meal-domain/src/experience';

/** Compact, honest shapes for an assistant: IDs, amounts with units, and where figures come from. */

const tidy = (value: number): number => Math.round(value * 100) / 100;

export const recipeSummary = (state: AppState, recipe: Recipe) => {
  const minutes = recipeMinutes(state, recipe);
  const { calories, protein, carbs, fat } = perServingNutrition(recipe);
  const rating = ratingOf(state, recipe.id);
  const standing = standingOf(state, recipe);
  return {
    id: recipe.id,
    name: recipe.name,
    meals: recipe.roles,
    minutes: minutes?.total ?? null,
    timeBand: minutes ? timeBand(minutes.total) : null,
    perServing: { calories, protein, carbs, fat },
    ...(recipe.servingUnit ? { oneServing: recipe.servingUnit } : {}),
    favorite: recipe.favorite,
    ...(rating ? { stars: rating.stars, frequency: rating.frequency } : {}),
    ...(standing === 'ready' ? {} : { standing }),
    ...(standing === 'blocked' ? { neverUseFoods: blockedBy(state, recipe) } : {}),
    ...(standing === 'needs-details' ? { missing: missingDetails(recipe) } : {}),
  };
};

const scaledIngredients = (recipe: Recipe, servings: number) =>
  recipe.ingredients.map((line) => ({
    name: line.name,
    quantity:
      line.quantity === null || recipe.baseServings === null
        ? line.quantity
        : tidy((line.quantity * servings) / recipe.baseServings),
    unit: line.unit,
    ...(line.quantity === null ? { asWritten: line.quantityText || 'amount not stated' } : {}),
  }));

export const recipeDetail = (state: AppState, recipe: Recipe, servings: number) => {
  const minutes = recipeMinutes(state, recipe);
  return {
    ...recipeSummary(state, recipe),
    recipeServes: recipe.baseServings,
    ingredientsFor: recipe.baseServings === null ? null : servings,
    ingredients: scaledIngredients(recipe, servings),
    steps: recipe.steps,
    time: minutes && {
      prep: minutes.prep,
      cook: minutes.cook,
      handsOffWait: minutes.wait,
      basis: minutes.source,
    },
    kitchen: kitchenFit(state, recipe),
    nutritionBasis: recipe.estimates?.nutrition ?? 'as stated by the source',
    ...(recipe.estimates
      ? { estimateNote: recipe.estimates.note, similarRecipes: recipe.estimates.similar }
      : {}),
    source: { name: recipe.sourceName, creator: recipe.creatorCredit, url: recipe.sourceUrl },
    gaps: recipe.dataGaps,
    tags: recipe.tags,
    categories: recipe.categories,
    profile: state.experience!.recipeProfiles[recipe.id] ?? null,
  };
};

const mealView = (state: AppState, context: TodayContext) => ({
  status: context.status,
  recipe: context.recipe && recipeSummary(state, context.recipe),
  portions: context.portions,
  ...(context.status === 'uncooked' || context.status === 'cooking'
    ? { cookServings: context.plannedSourceServings }
    : {}),
  ...(context.batch
    ? {
        ready: {
          batchId: context.batch.id,
          left: tidy(context.availableUnits),
          unit: context.batch.yieldUnit,
          storage: context.batch.storage,
        },
      }
    : {}),
  ...(context.session && !context.session.finishedAt ? { sessionId: context.session.id } : {}),
  ...(context.use ? { plannedMealId: context.use.id } : {}),
  ...(context.choice?.logId ? { logId: context.choice.logId } : {}),
});

export const dayView = (state: AppState, date: string) => {
  const day = dayPlan(state, date);
  return {
    date,
    meals: day.meals.map(({ time, context }) => ({
      meal: time.slot,
      name: time.name,
      at: time.startTime,
      minutes: time.minutes,
      ...mealView(state, context),
    })),
    mealPrep: day.ahead.map((item) => ({
      batchChoiceId: item.choice.id,
      weekId: item.weekId,
      recipe: recipeSummary(state, item.recipe),
      cookServings: item.choice.sourceServings,
      portions: item.choice.portions,
      window: item.window && {
        id: item.window.id,
        at: item.window.startTime,
        minutes: item.window.availableMinutes,
      },
      for: item.uses.map((use) => ({ date: use.date, meal: use.slot, portions: use.portions })),
      status: item.batch ? 'ready' : item.session ? 'cooking' : 'to cook',
      ...(item.session ? { sessionId: item.session.id } : {}),
      ...(item.batch ? { batchId: item.batch.id } : {}),
    })),
  };
};

export const weekView = (state: AppState, week: BatchWeek) => {
  const early = mealsBeforeCooking(state, week);
  const nameOf = (recipeId: string) =>
    state.recipes.find((recipe) => recipe.id === recipeId)?.name ?? recipeId;
  return {
    id: week.id,
    label: week.label,
    weekStart: week.weekStart,
    days: week.days,
    people: week.people,
    meals: week.slots,
    confirmed: week.confirmed,
    cookingWindows: week.windows,
    batches: week.choices.map((choice) => ({
      id: choice.id,
      recipeId: choice.recipeId,
      recipe: nameOf(choice.recipeId),
      portions: choice.portions,
      cookServings: choice.sourceServings,
      windowId: choice.windowId,
      timeFit: choice.timingFit,
      locked: choice.locked,
      readyBatchId: choice.readyBatchId,
      notes: choice.explanations,
    })),
    plannedMeals: week.uses.map((use) => ({
      id: use.id,
      date: use.date,
      meal: use.slot,
      batchId: use.choiceId,
      recipe: nameOf(week.choices.find((choice) => choice.id === use.choiceId)?.recipeId ?? ''),
      portions: use.portions,
      skipped: use.skipped,
      ...(early.has(use.id) ? { problem: 'This meal comes before its food is cooked.' } : {}),
    })),
  };
};

export const shoppingItemView = (item: PurchaseItem) => ({
  key: item.key,
  name: item.name,
  aisle: item.aisle,
  amount: item.displayQuantity,
  covered: item.covered,
  ...(item.covered ? {} : { remaining: item.remainingText }),
  ...(item.atHome ? { atHome: item.atHome } : {}),
  for: item.contributions.map((line) => line.recipeName),
  ...(item.notes.length ? { notes: item.notes } : {}),
});

export const kitchenView = (state: AppState) => {
  const experience = state.experience!;
  return {
    items: experience.kitchen,
    staples: experience.ingredientRules.filter((rule) => rule.rule === 'staple'),
    neverUse: experience.ingredientRules.filter((rule) => rule.rule === 'never'),
    readyFood: experience.batches
      .map((batch) => ({
        batchId: batch.id,
        name: batch.recipeSnapshot.name,
        left: tidy(experienceEngine.availableUnits(state, batch.id)),
        unit: batch.yieldUnit,
        perUnit: batch.nutritionPerUnit,
        madeAt: batch.madeAt,
        storage: batch.storage,
        storageNotes: batch.storageNotes,
        reheatNotes: batch.reheatNotes,
      }))
      .filter((batch) => batch.left > 0),
  };
};
