import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import type { PurchaseItem } from '../packages/meal-domain/src/experience-types';
import type { IngredientLine, Recipe } from '../packages/meal-domain/src/types';
import {
  aisleLabel,
  compareAisles,
  isCupboardCheck,
  readableAmount,
  shopAmount,
  stepIngredients,
  stepTimers,
  weekName,
} from '../apps/web/src/experience/presentation';

const bank: { recipes: Recipe[] } = JSON.parse(
  fs.readFileSync('apps/web/public/data/recipe-bank.json', 'utf8'),
);
const line = (name: string): IngredientLine => ({
  id: name,
  name,
  quantity: 1,
  unit: null,
  quantityText: '1',
  aisle: 'other',
});
const item = (patch: Partial<PurchaseItem>): PurchaseItem => ({
  key: 'k',
  name: 'Cabbage',
  aisle: 'produce',
  quantity: null,
  unit: 'g',
  displayQuantity: '',
  remainingQuantity: null,
  remainingText: '',
  covered: false,
  needsReview: true,
  changedFrom: null,
  coverage: null,
  contributions: [],
  intentionIds: [],
  notes: [],
  ...patch,
});
const contribution = (sourceText: string, quantity: number | null = null) => ({
  intentionId: 'i',
  recipeId: 'r',
  recipeName: 'R',
  quantity,
  sourceText,
  prepNote: '',
});

test('timers come only from durations the step states; a range starts at its shorter end', () => {
  assert.deepEqual(
    stepTimers('Bake at 180 degrees for 20–25 minutes, then rest for 5 minutes.').map((timer) => [
      timer.seconds,
      timer.isRange,
    ]),
    [
      [1200, true],
      [300, false],
    ],
  );
  assert.equal(stepTimers('Rest for 5 to 10 minutes')[0].seconds, 300);
  assert.equal(stepTimers('Refrigerate for 2 hours')[0].seconds, 7200);
  assert.deepEqual(stepTimers('Preheat the oven to 190°C.'), []);
  assert.deepEqual(stepTimers('Let stand for a few minutes before serving'), []);
  assert.deepEqual(stepTimers('Add 200 g beef mince'), []);
});

test('a step shows the ingredients it names, and a shared word alone is not a match', () => {
  const list = [
    'Dry pasta of choice',
    'Chicken breast',
    'Grated mozzarella',
    'Peppers',
    'Low-fat cream cheese',
    'Black pepper',
    'Garlic powder',
    'Garlic',
  ].map(line);
  const names = (step: string) => stepIngredients(step, list).map((entry) => entry.name);
  assert.deepEqual(names('Dice the chicken and slice the peppers.'), ['Chicken breast', 'Peppers']);
  assert.deepEqual(names('Season with salt and black pepper.'), ['Black pepper']);
  assert.deepEqual(names('Stir in the garlic powder.'), ['Garlic powder']);
  assert.deepEqual(names('Add the pasta and cream cheese.'), [
    'Dry pasta of choice',
    'Low-fat cream cheese',
  ]);
  assert.deepEqual(names('Preheat the oven.'), []);
});

test('shopping amounts read like a list and never round down', () => {
  assert.equal(readableAmount(337.5, 'g'), '338 g');
  assert.equal(readableAmount(1500, 'g'), '1.5 kg');
  assert.equal(readableAmount(4.5, 'tsp'), '1½ tbsp');
  assert.equal(readableAmount(0.188, 'cup'), 'about ¼ cup');
  assert.equal(readableAmount(4.5, null), '4½');
  assert.equal(readableAmount(0.95, null), 'about 1');
  assert.equal(readableAmount(2, 'fillets'), '2 fillets');
});

test('an amount that cannot be scaled is shown as the recipe wrote it, not hidden', () => {
  assert.deepEqual(shopAmount(item({ contributions: [contribution('150g')] })), {
    text: '150g',
    asWritten: true,
  });
  assert.deepEqual(
    shopAmount(item({ contributions: [contribution('Salt and black pepper')] })).text,
    '',
  );
  assert.equal(shopAmount(item({ quantity: 80, remainingQuantity: 30 })).text, '30 g');
});

test('only an unmeasured seasoning folds into the cupboard check', () => {
  const salt = { name: 'Salt', aisle: 'spices_herbs', contributions: [contribution('Salt')] };
  assert.equal(isCupboardCheck(item(salt)), true);
  assert.equal(isCupboardCheck(item({ ...salt, covered: true })), false);
  assert.equal(isCupboardCheck(item({ ...salt, contributions: [contribution('1 tsp')] })), false);
  assert.equal(isCupboardCheck(item({ contributions: [contribution('Cabbage')] })), false);
});

test('aisles and weeks have readable names in shop order', () => {
  assert.deepEqual(
    ['spices_herbs', 'other', 'Freezer', 'produce'].sort(compareAisles).map(aisleLabel),
    ['Fruit & vegetables', 'Herbs & spices', 'Freezer', 'Everything else'],
  );
  assert.doesNotMatch(
    weekName({ label: 'Week of 2026-12-26', weekStart: '2026-12-26' }),
    /2026-12-26/,
  );
  assert.equal(weekName({ label: 'Holiday', weekStart: '2026-12-26' }), 'Holiday');
});

test('the seed names the seasoning, not a group of people', () => {
  const text = JSON.stringify(bank);
  assert.equal(/African American/i.test(text), false);
  assert.equal(text.includes('Salt and black pepper'), true);
});
