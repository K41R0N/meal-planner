import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import type { CookingSession, PurchaseItem } from '../packages/meal-domain/src/experience-types';
import type { IngredientLine, Recipe } from '../packages/meal-domain/src/types';
import {
  aisleLabel,
  countUnits,
  ingredientAmount,
  openTimers,
  compareAisles,
  isCupboardCheck,
  readableAmount,
  shopAmount,
  stepAmounts,
  stepIngredients,
  stepTimers,
  weekName,
  kitchenLines,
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
  atHome: null,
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
  assert.deepEqual(names('Bake to melt and colour the cheese.'), []);
});

test('only food amounts are marked in a scaled step, never times or temperatures', () => {
  const marked = (step: string) =>
    stepAmounts(step)
      .filter((part) => part.amount)
      .map((part) => part.text);
  assert.deepEqual(marked('Bake at 190°C for 20–25 minutes, then add 100ml water.'), ['100']);
  assert.deepEqual(marked('Preheat to 180 degrees or gas mark 4.'), []);
  assert.deepEqual(marked('Divide into 4 bowls with ½ tsp salt.'), ['4', '½']);
  const step = 'Add 200 g pasta, cook 10 min at 180C.';
  assert.equal(
    stepAmounts(step)
      .map((part) => part.text)
      .join(''),
    step,
  );
});

test('away from cooking, running and just-finished timers show; paused, old and finished cooks do not', () => {
  const now = 1_000_000_000;
  const timer = (id: string, endsAt: number | null) => ({
    id,
    label: id,
    durationSeconds: 600,
    endsAt,
    remainingSeconds: 600,
  });
  const session = (timers: ReturnType<typeof timer>[], finishedAt: string | null = null) =>
    ({ id: 's', timers, finishedAt }) as unknown as CookingSession;
  const shown = openTimers(
    [
      session([
        timer('running', now + 90_000),
        timer('done', now - 60_000),
        timer('paused', null),
        timer('yesterday', now - 86_400_000),
      ]),
      session([timer('finished cook', now + 5_000)], '2026-12-26T10:00:00.000Z'),
    ],
    now,
  );
  assert.deepEqual(
    shown.map((item) => [item.timer.id, item.remaining]),
    [
      ['done', 0],
      ['running', 90],
    ],
  );
});

test('yield units are counted in plain words', () => {
  assert.equal(countUnits(4, 'recipe serving'), '4 servings');
  assert.equal(countUnits(1, 'portions'), '1 portion');
  assert.equal(countUnits(2.5, 'wrap'), '2.5 wraps');
});

test('shopping amounts read like a list and never round down', () => {
  assert.equal(readableAmount(337.5, 'g'), '338 g');
  assert.equal(readableAmount(1500, 'g'), '1.5 kg');
  assert.equal(readableAmount(4.5, 'tsp'), '4½ tsp');
  assert.equal(readableAmount(0.188, 'cup'), 'about ¼ cup');
  assert.equal(readableAmount(4.5, null), '4½');
  assert.equal(readableAmount(0.95, null), 'about 1');
  assert.equal(readableAmount(2, 'fillets'), '2 fillets');
});

test('whole things are bought whole; cooking keeps the recipe wording until the batch is scaled', () => {
  const onion = { name: 'Onion', unit: null, quantity: 0.75, remainingQuantity: 0.75 };
  assert.equal(shopAmount(item(onion)).text, '1');
  const tin = { ...line('Tomatoes'), quantity: 400, unit: 'g', quantityText: '1 tin 400g' };
  assert.equal(ingredientAmount(tin, 1), '1 tin 400g');
  assert.equal(ingredientAmount(tin, null), '1 tin 400g');
  assert.equal(ingredientAmount(tin, 0.5), '200 g');
  const courgette = {
    ...line('Courgette'),
    quantity: null,
    unit: null,
    quantityText: '1/2 medium',
  };
  assert.equal(ingredientAmount(courgette, 1), '1/2 medium');
  assert.equal(ingredientAmount(courgette, 2), '1/2 medium (not scaled)');
  assert.equal(ingredientAmount({ ...courgette, quantityText: 'to taste' }, 2), 'to taste');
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
  // Ticking it off must not move it to another group.
  assert.equal(isCupboardCheck(item({ ...salt, covered: true })), true);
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

test('one line of kitchen shorthand becomes separate things at home', () => {
  assert.deepEqual(kitchenLines('6 eggs, 500 g beef mince; milk\n1,5 l stock'), [
    { name: 'eggs', quantity: 6, unit: null },
    { name: 'beef mince', quantity: 500, unit: 'g' },
    { name: 'milk', quantity: null, unit: null },
    { name: 'stock', quantity: 1.5, unit: 'l' },
  ]);
  assert.deepEqual(kitchenLines('2 tins of chopped tomatoes, 3 lemons'), [
    { name: 'chopped tomatoes', quantity: 2, unit: 'tins' },
    // A unit is a whole word: "lemons" is not litres.
    { name: 'lemons', quantity: 3, unit: null },
  ]);
  // An amount it cannot read stays as written.
  assert.deepEqual(kitchenLines('1/2 onion'), [{ name: '1/2 onion', quantity: null, unit: null }]);
  assert.deepEqual(kitchenLines(' , '), []);
});
