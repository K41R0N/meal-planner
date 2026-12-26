import type { AppState, Recipe } from './types';
import { experienceEngine } from './experience';
import { fingerprint } from './fingerprint';
import { LIBRARY_EDITION } from './household';

/**
 * A recipe as the bank supplied it, without the parts a person organizes (favourite, labels,
 * meals). Two equal prints mean the recipe itself was never edited.
 */
export const suppliedPrint = (recipe: Recipe): string => {
  const { favorite, tags, categories, roles, addedAt, ...content } = recipe;
  return fingerprint(content);
};

/** Recipe ID to the print of the first edition, before the bank was completed. */
export type SuppliedPrints = Record<string, string>;

/**
 * Brings a saved book from the first bank to the completed one, once. Untouched supplied recipes
 * take the completed version; untouched recipes that left the bank leave the book when nothing
 * refers to them. Anything edited, planned, cooked or added by the person stays as it is.
 */
export function upgradeLibrary(
  state: AppState,
  bank: readonly Recipe[],
  firstEdition: SuppliedPrints,
): AppState {
  const working = experienceEngine.ensureState(state);
  const experience = working.experience!;
  if (experience.libraryEdition >= LIBRARY_EDITION) return working;
  const current = new Map(bank.map((recipe) => [recipe.id, recipe]));
  const inUse = new Set([
    ...working.plans.flatMap((plan) => plan.meals.map((meal) => meal.recipeId)),
    ...experience.weeks.flatMap((week) => week.choices.map((choice) => choice.recipeId)),
    ...experience.dailyChoices.map((choice) => choice.recipeId),
    ...experience.sessions.map((session) => session.recipeId),
    ...experience.batches.map((batch) => batch.recipeId),
    ...experience.oneOffs.map((intent) => intent.recipeId),
    ...Object.keys(experience.recipeProfiles),
    ...Object.keys(experience.ratings),
  ]);
  const recipes = working.recipes.flatMap((recipe) => {
    const untouched = firstEdition[recipe.id] === suppliedPrint(recipe);
    if (!untouched) return [recipe];
    const completed = current.get(recipe.id);
    if (completed)
      return [
        {
          ...completed,
          favorite: recipe.favorite,
          tags: recipe.tags,
          categories: recipe.categories,
          roles: [...new Set([...recipe.roles, ...completed.roles])],
          addedAt: recipe.addedAt,
        },
      ];
    return inUse.has(recipe.id) || recipe.favorite ? [recipe] : [];
  });
  return {
    ...working,
    recipes,
    experience: { ...experience, libraryEdition: LIBRARY_EDITION },
  };
}
