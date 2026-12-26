import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  activeWeek,
  emptyLedger,
  executeCommand,
} from '../packages/meal-domain/src/application-commands';
import { experienceEngine } from '../packages/meal-domain/src/experience';
import { validateRecipes } from '../packages/meal-domain/src/index';
import { defaultFilters, emptyNutrition, type Recipe } from '../packages/meal-domain/src/types';

const recipes = validateRecipes(
  JSON.parse(fs.readFileSync('apps/web/public/data/recipe-bank.json', 'utf8')),
);

const proposals = (book: Recipe[], runs: number) =>
  Array.from({ length: runs }, (_, run) => {
    const state = experienceEngine.ensureState({
      version: 1,
      recipes: book,
      plans: [],
      activePlanId: null,
      logs: [],
      targets: emptyNutrition(),
      shoppingChecks: {},
      manualShopping: {},
    });
    const { snapshot } = executeCommand(
      { state, ledger: emptyLedger(), revision: 0 },
      {
        operationId: `op-${run}`,
        command: {
          type: 'week.propose',
          weekId: `week-${run}`,
          request: {
            weekStart: '2026-12-26',
            days: 7,
            people: 1,
            slots: ['lunch', 'dinner'],
            distinctRecipes: 3,
            targetPortions: 12,
            windows: [],
            filters: defaultFilters(),
            strictTiming: false,
            reuseReady: true,
            reuseOneOffs: true,
          },
        },
        context: { date: '2026-12-26' },
      },
    );
    return activeWeek(snapshot.state)!.choices;
  }).flat();

test('proposals never use a recipe that is missing its numbers', () => {
  const incomplete = recipes.map((recipe, index) =>
    index % 2 ? recipe : { ...recipe, cookMinutes: null },
  );
  const missing = new Set(
    incomplete.filter((recipe) => recipe.cookMinutes === null).map((recipe) => recipe.id),
  );
  assert.ok(proposals(incomplete, 30).every((choice) => !missing.has(choice.recipeId)));
});

test('sharing a seasoning is not offered as a reason to pick a recipe', () => {
  const reasons = proposals(recipes, 40).flatMap((choice) => choice.explanations);
  assert.ok(
    !reasons.some((reason) => /^Shares (salt|black pepper|pepper|olive oil|water) /i.test(reason)),
  );
});
