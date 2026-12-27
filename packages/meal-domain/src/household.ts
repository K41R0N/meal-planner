import type { AppState, MealType, Recipe, TimeFilter } from './types';
import type {
  BatchWeek,
  ExperienceState,
  Household,
  IngredientRule,
  KitchenItem,
  MealTime,
  PlanningHabits,
  RecipeRating,
} from './experience-types';
import { perServingNutrition } from './nutrition';
import { isSeasoning } from './seasonings';

const everyDay = (): number[] => [0, 1, 2, 3, 4, 5, 6];

/** Two meals a day for two people: breakfast and a late lunch. Every part can be changed. */
export const defaultHousehold = (): Household => ({
  people: 2,
  mealTimes: [
    { slot: 'breakfast', name: 'Breakfast', startTime: '10:00', minutes: 45, weekdays: everyDay() },
    { slot: 'lunch', name: 'Late lunch', startTime: '15:00', minutes: 60, weekdays: everyDay() },
  ],
});

/** The current edition of the supplied recipe bank; see `library.ts`. */
export const LIBRARY_EDITION = 2;

export const emptyExperience = (): ExperienceState => ({
  version: 1,
  dailyChoices: [],
  sessions: [],
  batches: [],
  weeks: [],
  activeWeekId: null,
  oneOffs: [],
  recipeProfiles: {},
  purchaseMatches: [],
  groceryCoverage: {},
  purchases: [],
  manualItems: [],
  lastPlanRequest: null,
  groceryChanges: {},
  aisleOverrides: {},
  preferredSlot: 'lunch',
  household: defaultHousehold(),
  ingredientRules: [],
  kitchen: [],
  ratings: {},
  libraryEdition: 1,
});

const weekdayOf = (date: string): number => {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
};

/** The household's meals on a date, in the order they are eaten. */
export const mealTimesOn = (state: AppState, date: string): MealTime[] =>
  (state.experience?.household ?? defaultHousehold()).mealTimes
    .filter((item) => item.weekdays.includes(weekdayOf(date)))
    .slice()
    .sort((left, right) => left.startTime.localeCompare(right.startTime));

export const planningHabits = (state: AppState): PlanningHabits =>
  state.experience?.household.planning ?? { recipes: 5, time: null, prep: [], useReady: true };

const lastDay = (week: BatchWeek): string => {
  const [year, month, day] = week.weekStart.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + week.days - 1)).toISOString().slice(0, 10);
};
export const coversDate = (week: BatchWeek, date: string): boolean =>
  week.weekStart <= date && date <= lastDay(week);

/**
 * The week a date belongs to. A confirmed plan holds until another is confirmed for that date, so
 * drafting or looking at next week never takes today's meals away.
 */
export const weekOn = (experience: ExperienceState, date: string): BatchWeek | null => {
  const covering = experience.weeks.filter((week) => coversDate(week, date));
  const active = covering.find((week) => week.id === experience.activeWeekId);
  if (active?.confirmed) return active;
  return covering.filter((week) => week.confirmed).at(-1) ?? active ?? null;
};

/**
 * The week to shop for: the current one, or, while that is still a draft, the confirmed week under
 * way or next. Drafting a week never replaces the list someone is shopping from.
 */
export const shoppingWeek = (state: AppState, date: string): BatchWeek | null => {
  const experience = state.experience;
  if (!experience) return null;
  const active = experience.weeks.find((week) => week.id === experience.activeWeekId) ?? null;
  if (active?.confirmed) return active;
  const confirmed = experience.weeks
    .filter((week) => week.confirmed && lastDay(week) >= date)
    .sort((left, right) => left.weekStart.localeCompare(right.weekStart));
  return confirmed[0] ?? active;
};

export const peopleAtHome = (state: AppState): number =>
  (state.experience?.household ?? defaultHousehold()).people;

// --- Ingredient names -------------------------------------------------------------------------

const singular = (word: string): string => {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(oes|ches|shes|xes|sses)$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
};
const words = (name: string): string[] =>
  name
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map(singular);

/**
 * Whether an ingredient line names the given food, comparing whole words in order: "egg" is in
 * "2 large eggs" but not in "eggplant". It reads names only, so it is not an allergy check.
 */
export const namesFood = (ingredient: string, food: string): boolean => {
  const line = words(ingredient);
  const wanted = words(food);
  if (wanted.length === 0) return false;
  return line.some((_, start) => wanted.every((word, offset) => line[start + offset] === word));
};

/** Words that make a longer name a different food: coconut milk is not milk. */
const changesFood = new Set(
  (
    'almond broth butter coconut condensed cracker cream evaporated extract flour gravy juice ' +
    'ketchup noodle oat oil paper paste peanut powder puree sauce seed soy spray spring stock ' +
    'sweet syrup tortilla vinegar zest'
  ).split(' '),
);

/** Whether two names are the same food to have at home; stricter than `namesFood`. */
export const sameFood = (left: string, right: string): boolean => {
  if (!namesFood(left, right) && !namesFood(right, left)) return false;
  const first = words(left);
  const second = words(right);
  return ![
    ...first.filter((word) => !second.includes(word)),
    ...second.filter((word) => !first.includes(word)),
  ].some((word) => changesFood.has(word));
};

const rulesOf = (state: AppState, rule: IngredientRule['rule']): IngredientRule[] =>
  (state.experience?.ingredientRules ?? []).filter((item) => item.rule === rule);

export const isStaple = (state: AppState, ingredient: string): boolean =>
  rulesOf(state, 'staple').some((rule) => sameFood(ingredient, rule.name));

/** The never-use foods this recipe calls for. */
export const blockedBy = (state: AppState, recipe: Recipe): string[] =>
  rulesOf(state, 'never')
    .filter((rule) => recipe.ingredients.some((line) => namesFood(line.name, rule.name)))
    .map((rule) => rule.name);

// --- Ratings ----------------------------------------------------------------------------------

export const ratingOf = (state: AppState, recipeId: string): RecipeRating | null =>
  state.experience?.ratings[recipeId] ?? null;

const starWeight: Record<number, number> = { 1: 0.2, 2: 0.5, 3: 1, 4: 1.6, 5: 2.5 };
const frequencyWeight: Record<RecipeRating['frequency'], number> = {
  more: 3,
  normal: 1,
  less: 0.3,
  never: 0,
};
/** How much likelier than an unrated recipe the planner is to pick this one. */
export const ratingWeight = (state: AppState, recipeId: string): number => {
  const rating = ratingOf(state, recipeId);
  if (!rating) return 1;
  return frequencyWeight[rating.frequency] * (rating.stars === null ? 1 : starWeight[rating.stars]);
};

// --- Time -------------------------------------------------------------------------------------

export interface RecipeMinutes {
  /** Start to plate, including any hands-off wait. */
  total: number;
  prep: number | null;
  cook: number | null;
  wait: number;
  /** Where the total comes from: your timed cook, the recipe itself, or similar recipes. */
  source: 'yours' | 'stated' | 'estimated';
}

export const recipeMinutes = (state: AppState | null, recipe: Recipe): RecipeMinutes | null => {
  const wait = recipe.waitMinutes ?? 0;
  const yours = state?.experience?.recipeProfiles[recipe.id]?.elapsedMinutes ?? null;
  const known = recipe.prepMinutes !== null && recipe.cookMinutes !== null;
  if (yours === null && !known) return null;
  return {
    total: yours ?? recipe.prepMinutes! + recipe.cookMinutes! + wait,
    prep: recipe.prepMinutes,
    cook: recipe.cookMinutes,
    wait,
    source:
      yours !== null ? 'yours' : recipe.estimates?.time === 'estimated' ? 'estimated' : 'stated',
  };
};

export const fitsTime = (minutes: number | null, filter: TimeFilter): boolean => {
  if (minutes === null) return false;
  if (filter === 'within15') return minutes <= 15;
  if (filter === 'within30') return minutes <= 30;
  if (filter === 'within60') return minutes <= 60;
  return minutes > 60;
};

/** The one band a recipe belongs to, for labels and grouping. */
export const timeBand = (minutes: number): TimeFilter =>
  minutes <= 15 ? 'within15' : minutes <= 30 ? 'within30' : minutes <= 60 ? 'within60' : 'over60';

// --- Completeness -----------------------------------------------------------------------------

/** What a recipe still needs before the book will plan or suggest it. */
export const missingDetails = (recipe: Recipe): string[] => {
  const nutrition = perServingNutrition(recipe);
  const missing: string[] = [];
  for (const [key, label] of [
    ['calories', 'calories'],
    ['protein', 'protein'],
    ['carbs', 'carbs'],
    ['fat', 'fat'],
  ] as const)
    if (nutrition[key] === null) missing.push(label);
  if (recipe.baseServings === null) missing.push('servings');
  if (recipe.prepMinutes === null) missing.push('prep time');
  if (recipe.cookMinutes === null) missing.push('cook time');
  if (recipe.steps.length === 0) missing.push('method');
  return missing;
};

export type RecipeStanding = 'ready' | 'needs-details' | 'blocked' | 'removed';
export const standingOf = (state: AppState, recipe: Recipe): RecipeStanding => {
  if (ratingOf(state, recipe.id)?.frequency === 'never') return 'removed';
  if (blockedBy(state, recipe).length > 0) return 'blocked';
  return missingDetails(recipe).length > 0 ? 'needs-details' : 'ready';
};

/** Recipes the book may plan or suggest: complete, not removed, free of never-use foods. */
export const usableRecipes = (state: AppState): Recipe[] =>
  state.recipes.filter((recipe) => standingOf(state, recipe) === 'ready');

// --- Kitchen ----------------------------------------------------------------------------------

/** Every kitchen entry for one food: an open bag and a new one can both be listed. */
export const kitchenMatches = (state: AppState, ingredient: string): KitchenItem[] =>
  (state.experience?.kitchen ?? []).filter((item) => sameFood(ingredient, item.name));

/** Whether some of it is at home. An item recorded as 0 is used up, even for a staple. */
export const atHome = (state: AppState, ingredient: string): boolean => {
  const items = kitchenMatches(state, ingredient);
  return items.length > 0 ? items.some((item) => item.quantity !== 0) : isStaple(state, ingredient);
};

export interface KitchenFit {
  have: string[];
  missing: string[];
}
/** Which of a recipe's main ingredients are in the kitchen or always kept; seasonings are left out. */
export const kitchenFit = (state: AppState, recipe: Recipe): KitchenFit => {
  const have: string[] = [];
  const missing: string[] = [];
  for (const line of recipe.ingredients) {
    if (isSeasoning(line.name, line.aisle)) continue;
    (atHome(state, line.name) ? have : missing).push(line.name);
  }
  return { have, missing };
};

/**
 * Recipes for one meal, best first: what the kitchen already covers and how you rated it. The
 * order is fixed for a given state, so the same screen never reshuffles by itself.
 */
export const suggestRecipes = (
  state: AppState,
  slot: MealType,
  options: { time?: TimeFilter; exclude?: ReadonlySet<string> } = {},
): Recipe[] => {
  const lastEaten = new Map<string, string>();
  for (const log of state.logs)
    if (log.recipeId && (lastEaten.get(log.recipeId) ?? '') < log.date)
      lastEaten.set(log.recipeId, log.date);
  const score = (recipe: Recipe): number => {
    const fit = kitchenFit(state, recipe);
    const main = fit.have.length + fit.missing.length;
    return (
      ratingWeight(state, recipe.id) * 2 +
      (recipe.favorite ? 2 : 0) +
      (main > 0 ? (fit.have.length / main) * 4 : 0)
    );
  };
  return usableRecipes(state)
    .filter(
      (recipe) =>
        recipe.roles.includes(slot) &&
        !options.exclude?.has(recipe.id) &&
        (!options.time || fitsTime(recipeMinutes(state, recipe)?.total ?? null, options.time)),
    )
    .map((recipe) => ({ recipe, score: score(recipe), eaten: lastEaten.get(recipe.id) ?? '' }))
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.eaten.localeCompare(right.eaten) ||
        (right.recipe.viewCount ?? -1) - (left.recipe.viewCount ?? -1) ||
        left.recipe.id.localeCompare(right.recipe.id),
    )
    .map((item) => item.recipe);
};
