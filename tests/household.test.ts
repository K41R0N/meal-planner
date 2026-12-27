import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  LIBRARY_EDITION,
  activeWeek,
  createSnapshot,
  dayPlan,
  executeCommand,
  fitsTime,
  habitRequest,
  mealsBeforeCooking,
  missingDetails,
  namesFood,
  planningHabits,
  recipeMinutes,
  sameFood,
  shoppingWeek,
  standingOf,
  suggestRecipes,
  suppliedPrint,
  upgradeLibrary,
  usableRecipes,
  validateRecipes,
  validateState,
  weekCalendar,
  type ApplicationCommand,
  type ApplicationSnapshot,
} from '../packages/meal-domain/src/index';
import { experienceEngine as food } from '../packages/meal-domain/src/experience';
import { purchasePlanning } from '../packages/meal-domain/src/purchase-list';
import { defaultFilters, emptyNutrition, type AppState } from '../packages/meal-domain/src/types';
import type { BatchPlanRequest } from '../packages/meal-domain/src/experience-types';

const DATE = '2026-11-02';
const bank = validateRecipes(
  JSON.parse(fs.readFileSync('apps/web/public/data/recipe-bank.json', 'utf8')),
);
const book = (): AppState =>
  food.ensureDay(
    {
      version: 1,
      recipes: bank,
      plans: [],
      activePlanId: null,
      logs: [],
      targets: emptyNutrition(),
      shoppingChecks: {},
      manualShopping: {},
    },
    DATE,
  );
let counter = 0;
const send = <C extends ApplicationCommand>(snapshot: ApplicationSnapshot, command: C) =>
  executeCommand(snapshot, {
    operationId: `op-${(counter += 1)}`,
    command,
    context: { date: DATE },
  });
const run = (snapshot: ApplicationSnapshot, ...commands: ApplicationCommand[]) =>
  commands.reduce((next, command) => send(next, command).snapshot, snapshot);

const request = (patch: Partial<BatchPlanRequest> = {}): BatchPlanRequest => ({
  weekStart: DATE,
  days: 7,
  people: 2,
  slots: ['breakfast', 'lunch'],
  distinctRecipes: 5,
  targetPortions: 28,
  windows: [
    { id: 'sun', date: DATE, startTime: '11:00', availableMinutes: 150 },
    { id: 'wed', date: '2026-11-05', startTime: '11:00', availableMinutes: 90 },
  ],
  filters: defaultFilters(),
  strictTiming: false,
  reuseReady: false,
  reuseOneOffs: false,
  ...patch,
});

test('every supplied recipe is complete, and every estimate names similar recipes', () => {
  for (const recipe of bank) {
    assert.deepEqual(missingDetails(recipe), [], recipe.name);
    assert.ok(recipeMinutes(null, recipe)!.total > 0, recipe.name);
    const { calories, protein, carbs, fat } = recipe.nutrition;
    const fromMacros = protein! * 4 + carbs! * 4 + fat! * 9;
    // Creators round, and fibre counts for less, so a quarter is the most that still makes sense.
    assert.ok(Math.abs(fromMacros - calories!) / calories! < 0.25, `${recipe.name}: ${fromMacros}`);
    const from = recipe.estimates!;
    if (from.nutrition === 'estimated' || from.time === 'estimated')
      assert.ok(from.similar.length >= 2, `${recipe.name} rests on fewer than two recipes`);
    assert.ok(from.similar.every((item) => item.url.startsWith('https://')));
  }
});

test('a new book has breakfast and a late lunch for two, each with its own meal', () => {
  const day = dayPlan(book(), DATE);
  assert.deepEqual(
    day.meals.map(({ time }) => [time.name, time.startTime]),
    [
      ['Breakfast', '10:00'],
      ['Late lunch', '15:00'],
    ],
  );
  assert.ok(day.meals.every(({ context }) => context.recipe && context.portions === 2));
  assert.ok(day.meals.every(({ context }) => context.plannedSourceServings === 2));
  assert.notEqual(day.meals[0].context.recipe!.id, day.meals[1].context.recipe!.id);
});

test('meal times, weekdays and people are the household’s own and survive a restore', () => {
  const snapshot = run(createSnapshot(book()), {
    type: 'household.set',
    household: {
      people: 3,
      mealTimes: [
        { slot: 'dinner', name: 'Supper', startTime: '20:30', minutes: 45, weekdays: [1, 3] },
        { slot: 'breakfast', name: 'Brunch', startTime: '11:00', minutes: 60, weekdays: [0, 6] },
      ],
    },
  });
  // 2 November 2026 is a Monday.
  assert.deepEqual(
    dayPlan(snapshot.state, DATE).meals.map((meal) => [meal.time.name, meal.context.portions]),
    [['Supper', 3]],
  );
  const restored = validateState(JSON.parse(JSON.stringify(snapshot.state)));
  assert.deepEqual(restored.experience!.household, snapshot.state.experience!.household);
  assert.throws(
    () => run(snapshot, { type: 'household.set', household: { people: 2, mealTimes: [] } }),
    /at least one meal time/,
  );
});

test('a version-one backup without any of the new fields still restores', () => {
  const old = JSON.parse(JSON.stringify(book()));
  for (const key of ['household', 'ingredientRules', 'kitchen', 'ratings', 'libraryEdition'])
    delete old.experience[key];
  const restored = validateState(old);
  assert.equal(restored.experience!.household.people, 2);
  assert.deepEqual(restored.experience!.kitchen, []);
  assert.equal(restored.experience!.libraryEdition, 1);
});

test('food names match whole words, and look-alikes are not the same food at home', () => {
  assert.ok(namesFood('2 large eggs', 'egg'));
  assert.ok(!namesFood('eggplant', 'egg'));
  assert.ok(namesFood('Tinned chopped tomatoes', 'tomato'));
  assert.ok(namesFood('coconut milk', 'milk'), 'a never-use food is matched broadly');
  assert.ok(!sameFood('coconut milk', 'milk'));
  assert.ok(!sameFood('sweet potatoes', 'potato'));
  assert.ok(sameFood('chicken breast', 'chicken'));
});

test('a never-use food keeps its recipes out of suggestions and plans', () => {
  const snapshot = run(createSnapshot(book()), {
    type: 'ingredients.setRule',
    ruleId: 'r1',
    name: 'chicken',
    rule: 'never',
  });
  const blocked = snapshot.state.recipes.filter((recipe) =>
    recipe.ingredients.some((line) => namesFood(line.name, 'chicken')),
  );
  assert.ok(blocked.length > 5);
  assert.ok(blocked.every((recipe) => standingOf(snapshot.state, recipe) === 'blocked'));
  const ids = new Set(blocked.map((recipe) => recipe.id));
  assert.ok(suggestRecipes(snapshot.state, 'lunch').every((recipe) => !ids.has(recipe.id)));
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const week = activeWeek(
      run(snapshot, { type: 'week.propose', weekId: 'w', request: request() }).state,
    )!;
    assert.ok(week.choices.every((choice) => !ids.has(choice.recipeId)));
  }
  const back = run(snapshot, { type: 'ingredients.removeRule', ruleId: 'r1' });
  assert.equal(usableRecipes(back.state).length, bank.length);
});

test('ratings steer how often a recipe is planned, and "never" is reversible', () => {
  const lunches = usableRecipes(book()).filter((recipe) => recipe.roles.includes('lunch'));
  const [loved, removed] = lunches;
  const snapshot = run(
    createSnapshot(book()),
    { type: 'recipe.rate', recipeId: loved.id, stars: 5, frequency: 'more' },
    { type: 'recipe.rate', recipeId: removed.id, stars: 1, frequency: 'never' },
  );
  assert.equal(standingOf(snapshot.state, removed), 'removed');
  const picks = new Map<string, number>();
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const week = activeWeek(
      run(snapshot, {
        type: 'week.propose',
        weekId: 'w',
        request: request({ slots: ['lunch'], distinctRecipes: 3, targetPortions: 14 }),
      }).state,
    )!;
    for (const choice of week.choices)
      picks.set(choice.recipeId, (picks.get(choice.recipeId) ?? 0) + 1);
  }
  assert.equal(picks.get(removed.id), undefined);
  const others = [...picks].filter(([id]) => id !== loved.id).map(([, count]) => count);
  const average = others.reduce((sum, count) => sum + count, 0) / (lunches.length - 2);
  assert.ok(picks.get(loved.id)! > average * 3, `${picks.get(loved.id)} against ${average}`);
  const back = run(snapshot, {
    type: 'recipe.rate',
    recipeId: removed.id,
    stars: null,
    frequency: 'normal',
  });
  assert.equal(standingOf(back.state, removed), 'ready');
  assert.equal(back.state.experience!.ratings[removed.id], undefined);
});

test('time bands are cumulative and use your own timed cook when there is one', () => {
  assert.ok(fitsTime(15, 'within15') && fitsTime(15, 'within30') && !fitsTime(16, 'within15'));
  assert.ok(fitsTime(61, 'over60') && !fitsTime(60, 'over60') && !fitsTime(null, 'over60'));
  const quick = suggestRecipes(book(), 'lunch', { time: 'within30' });
  assert.ok(quick.length > 5);
  assert.ok(quick.every((recipe) => recipeMinutes(null, recipe)!.total <= 30));
  let snapshot = createSnapshot(book());
  for (let step = 0; step < 4; step += 1) {
    snapshot = run(snapshot, { type: 'today.next', slot: 'lunch', time: 'within30' });
    const recipe = food.today(snapshot.state, DATE, 'lunch').recipe!;
    assert.ok(recipeMinutes(snapshot.state, recipe)!.total <= 30, recipe.name);
  }
});

test('a week fills both meals of every day and puts prep in the cooking windows', () => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const { state } = run(createSnapshot(book()), {
      type: 'week.propose',
      weekId: 'w',
      request: request(),
    });
    const week = activeWeek(state)!;
    for (const slot of ['breakfast', 'lunch'] as const)
      assert.ok(
        week.uses.some((use) => use.slot === slot),
        `${slot} is planned`,
      );
    for (const choice of week.choices) {
      assert.equal(choice.portions % 2, 0, 'a batch feeds both people each time');
      const window = week.windows.find((item) => item.id === choice.windowId);
      if (window)
        assert.ok(
          week.uses
            .filter((use) => use.choiceId === choice.id)
            .every((use) => use.date >= window.date),
          'food is not eaten before it is cooked',
        );
    }
  }
});

test('a prep day shows the batches to cook beside that day’s meals, and cooking one leaves them', () => {
  let snapshot = run(createSnapshot(book()), {
    type: 'week.propose',
    weekId: 'w',
    request: request(),
  });
  snapshot = run(snapshot, { type: 'week.confirm' });
  const day = dayPlan(snapshot.state, DATE);
  assert.equal(day.meals.length, 2);
  assert.ok(day.ahead.length > 0, 'the first cooking window has batches');
  const mealIds = day.meals.map((meal) => meal.context.recipe!.id);
  const item = day.ahead.find((batch) => !mealIds.includes(batch.recipe.id)) ?? day.ahead[0];
  snapshot = run(snapshot, {
    type: 'cook.start',
    sessionId: 'ahead-1',
    recipeId: item.recipe.id,
    sourceServings: item.choice.sourceServings,
    weekId: item.weekId,
    ahead: true,
  });
  assert.equal(
    dayPlan(snapshot.state, DATE).ahead.find((batch) => batch.recipe.id === item.recipe.id)!.session
      ?.id,
    'ahead-1',
  );
  snapshot = run(snapshot, {
    type: 'cook.finish',
    sessionId: 'ahead-1',
    batchId: 'ready-1',
    actualYield: item.choice.portions,
    yieldUnit: 'box',
    storage: 'fridge',
    storageNotes: '',
    reheatNotes: '',
  });
  const after = dayPlan(snapshot.state, DATE);
  assert.deepEqual(
    after.meals.map((meal) => meal.context.recipe!.id),
    mealIds,
    'today’s meals are untouched',
  );
  assert.equal(
    after.ahead.find((batch) => batch.recipe.id === item.recipe.id)!.batch?.id,
    'ready-1',
  );
  assert.doesNotThrow(() => validateState(JSON.parse(JSON.stringify(snapshot.state))));
});

test('portions can change on the day, and a planned batch and its groceries follow', () => {
  let snapshot = run(
    createSnapshot(book()),
    { type: 'week.propose', weekId: 'w', request: request({ windows: [] }) },
    { type: 'week.confirm' },
  );
  const before = food.today(snapshot.state, DATE, 'lunch');
  const batchOf = (state: AppState) =>
    activeWeek(state)!.choices.find((choice) => choice.id === before.use!.choiceId)!;
  const planned = batchOf(snapshot.state);
  snapshot = run(snapshot, { type: 'today.setPortions', slot: 'lunch', portions: 5 });
  const after = food.today(snapshot.state, DATE, 'lunch');
  assert.equal(after.portions, 5);
  assert.equal(batchOf(snapshot.state).portions, planned.portions + 3);
  assert.equal(after.plannedSourceServings, planned.sourceServings + 3);
  assert.equal(
    food.today(snapshot.state, DATE, 'breakfast').portions,
    2,
    'other meals keep their number',
  );

  // A meal that is not in a week is simply cooked for that many.
  let single = createSnapshot(book());
  single = run(single, { type: 'today.setPortions', slot: 'breakfast', portions: 1 });
  assert.equal(food.today(single.state, DATE, 'breakfast').plannedSourceServings, 1);
  assert.throws(
    () => run(single, { type: 'today.setPortions', slot: 'breakfast', portions: 0 }),
    /positive|greater/i,
  );
});

test('the kitchen list and staples show what is at home without marking it bought', () => {
  const recipe = bank.find((item) =>
    item.ingredients.some(
      (line) => line.quantity !== null && line.quantity > 50 && line.unit === 'g',
    ),
  )!;
  const line = recipe.ingredients.find(
    (item) => item.quantity !== null && item.quantity > 50 && item.unit === 'g',
  )!;
  const other = recipe.ingredients.find((item) => !sameFood(item.name, line.name))!;
  const base = run(createSnapshot(book()), {
    type: 'shop.addRecipe',
    intentId: 'i1',
    recipeId: recipe.id,
    sourceServings: recipe.baseServings!,
  });
  const listed = (snapshot: ApplicationSnapshot, name: string) =>
    purchasePlanning.buildList(snapshot.state, null).items.find((item) => item.name === name)!;
  assert.equal(listed(base, line.name).atHome, null);
  const stock = (quantity: number | null) =>
    run(base, {
      type: 'kitchen.save',
      items: [
        {
          id: 'k1',
          name: line.name,
          quantity,
          unit: 'g',
          place: 'fridge',
          useBy: null,
          note: '',
        },
      ],
    });
  assert.equal(listed(stock(100_000), line.name).atHome?.kind, 'enough');
  assert.match(listed(stock(10), line.name).atHome!.text, /You have 10 g, buy /);
  assert.equal(listed(stock(null), line.name).atHome?.kind, 'some');
  assert.equal(listed(stock(0), line.name).atHome, null, 'used up means buy it');
  assert.equal(listed(stock(100_000), line.name).covered, false);
  const staple = run(base, {
    type: 'ingredients.setRule',
    ruleId: 's1',
    name: other.name,
    rule: 'staple',
  });
  assert.equal(listed(staple, other.name).atHome?.kind, 'staple');
});

test('cooking can take what it used off the kitchen list', () => {
  const recipe = bank.find((item) =>
    item.ingredients.some(
      (line) => line.quantity !== null && line.quantity > 50 && line.unit === 'g',
    ),
  )!;
  const line = recipe.ingredients.find(
    (item) => item.quantity !== null && item.quantity > 50 && item.unit === 'g',
  )!;
  const snapshot = run(
    createSnapshot(book()),
    {
      type: 'kitchen.save',
      items: [
        {
          id: 'k1',
          name: line.name,
          quantity: 10,
          unit: 'kg',
          place: 'freezer',
          useBy: null,
          note: '',
        },
      ],
    },
    {
      type: 'cook.start',
      sessionId: 'c1',
      recipeId: recipe.id,
      sourceServings: recipe.baseServings! * 2,
      ahead: true,
    },
    {
      type: 'cook.finish',
      sessionId: 'c1',
      batchId: 'b1',
      actualYield: 4,
      yieldUnit: 'box',
      storage: 'fridge',
      storageNotes: '',
      reheatNotes: '',
    },
  );
  const used = send(snapshot, { type: 'kitchen.useForBatch', batchId: 'b1' });
  const left = used.snapshot.state.experience!.kitchen[0].quantity!;
  assert.ok(left <= 10 - (line.quantity! * 2) / 1000 + 0.001, String(left));
  assert.deepEqual(used.outcome.result.used, [line.name]);
});

test('a week exports as a calendar with meal times and prep', () => {
  const { state } = run(createSnapshot(book()), {
    type: 'week.propose',
    weekId: 'w',
    request: request(),
  });
  const week = activeWeek(state)!;
  const text = weekCalendar(state, week, new Date('2026-11-01T00:00:00Z'));
  assert.equal(text.match(/BEGIN:VEVENT/g)!.length, week.uses.length + week.windows.length);
  assert.match(text, /DTSTART:20261102T100000/);
  assert.match(text, /DTSTART:20261102T150000/);
  assert.match(text, /SUMMARY:Meal prep/);
  assert.ok(text.split('\r\n').every((line) => Buffer.byteLength(line) <= 75));
});

test('an older saved book takes the completed recipes and keeps everything its owner touched', () => {
  const prints = JSON.parse(fs.readFileSync('apps/web/public/data/first-edition.json', 'utf8'));
  assert.equal(Object.keys(prints).length, 119);
  // Two stand-ins for recipes as the first bank supplied them.
  const old = { ...bank[0], cookMinutes: null, favorite: true, tags: ['ours'] };
  const cut = { ...bank[1], id: 'cut-one', cookMinutes: null };
  const planned = { ...bank[2], id: 'cut-two', cookMinutes: null };
  const edited = { ...bank[3], name: 'Our version' };
  const first = {
    ...prints,
    [old.id]: suppliedPrint(old),
    [cut.id]: suppliedPrint(cut),
    [planned.id]: suppliedPrint(planned),
  };
  const state = food.ensureState({
    ...book(),
    experience: undefined,
    recipes: [old, cut, planned, edited],
  });
  state.experience!.ratings = {
    [planned.id]: { stars: 4, frequency: 'normal', updatedAt: '2026-11-01T00:00:00.000Z' },
  };
  const next = upgradeLibrary(state, bank, first);
  assert.equal(next.experience!.libraryEdition, LIBRARY_EDITION);
  assert.deepEqual(
    next.recipes.map((recipe) => recipe.id),
    [old.id, planned.id, edited.id],
  );
  assert.equal(next.recipes[0].cookMinutes, bank[0].cookMinutes);
  assert.equal(next.recipes[0].favorite, true);
  assert.deepEqual(next.recipes[0].tags, ['ours']);
  assert.equal(next.recipes[2].name, 'Our version');
  assert.deepEqual(upgradeLibrary(next, [], first), next, 'it runs once');
});

test('a meal skipped on some weekdays is not planned there, and the rest is still covered', () => {
  // 2 November 2026 is a Monday; the weekend has no breakfast.
  const { household } = book().experience!;
  const snapshot = run(
    createSnapshot(book()),
    {
      type: 'household.set',
      household: {
        ...household,
        mealTimes: household.mealTimes.map((time) =>
          time.slot === 'breakfast' ? { ...time, weekdays: [1, 2, 3, 4, 5] } : time,
        ),
      },
    },
    {
      type: 'week.propose',
      weekId: 'week',
      request: request({ targetPortions: (5 + 7) * 2, windows: [] }),
    },
  );
  const { uses } = activeWeek(snapshot.state)!;
  assert.equal(uses.filter((use) => use.slot === 'breakfast').length, 5);
  assert.ok(uses.every((use) => use.slot !== 'breakfast' || use.date < '2026-11-07'));
  assert.equal(uses.filter((use) => use.slot === 'lunch').length, 7);
});

test('eating together takes everyone’s portions from the batch and logs only your own', () => {
  let snapshot = run(createSnapshot(book()), {
    type: 'cook.start',
    sessionId: 'cook',
    recipeId: bank[0].id,
    sourceServings: 4,
    slot: 'lunch',
  });
  snapshot = run(
    snapshot,
    {
      type: 'cook.finish',
      sessionId: 'cook',
      batchId: 'batch',
      actualYield: 4,
      yieldUnit: 'portion',
      storage: 'fridge',
      storageNotes: '',
      reheatNotes: '',
    },
    { type: 'food.consume', logId: 'log', batchId: 'batch', units: 2, yours: 1, date: DATE },
  );
  const [log] = snapshot.state.logs;
  assert.equal(food.availableUnits(snapshot.state, 'batch'), 2);
  assert.equal(log.servings, 1);
  assert.equal(log.nutritionSnapshot.calories, bank[0].nutrition.calories);
  assert.doesNotThrow(() => validateState(JSON.parse(JSON.stringify(snapshot.state))));
});

test('prepped food is only planned for meals after the prep, and earlier meals are cooked fresh', () => {
  // Breakfast is at 10:00, and the prep starts at 11:00 on the first day.
  const snapshot = run(createSnapshot(book()), {
    type: 'week.propose',
    weekId: 'week',
    request: request(),
  });
  const week = activeWeek(snapshot.state)!;
  assert.equal(mealsBeforeCooking(snapshot.state, week).size, 0);
  assert.equal(week.uses.length, 14, 'every breakfast and lunch is still covered');
  const first = week.uses.find((use) => use.date === DATE && use.slot === 'breakfast')!;
  assert.equal(week.choices.find((choice) => choice.id === first.choiceId)!.windowId, null);

  const prepped = week.choices.find((choice) => choice.windowId !== null)!;
  const use = week.uses.find((item) => item.choiceId === prepped.id)!;
  const moved = {
    ...week,
    uses: week.uses.map((item) =>
      item.id === use.id ? { ...item, date: DATE, slot: 'breakfast' as const } : item,
    ),
    windows: week.windows.map((window) => ({ ...window, date: '2026-11-08' })),
  };
  assert.ok(mealsBeforeCooking(snapshot.state, moved).has(use.id));
});

test('food at home is promised to one line of the shopping list, not to each of them', () => {
  const base = book();
  const withEggs = bank.filter((recipe) =>
    recipe.ingredients.some((item) => namesFood(item.name, 'eggs')),
  );
  let snapshot = run(createSnapshot(base), {
    type: 'kitchen.save',
    items: [
      { id: 'eggs', name: 'Eggs', quantity: 3, unit: null, place: 'fridge', useBy: null, note: '' },
    ],
  });
  for (const [index, recipe] of withEggs.slice(0, 8).entries())
    snapshot = run(snapshot, {
      type: 'shop.addRecipe',
      intentId: `intent-${index}`,
      recipeId: recipe.id,
      sourceServings: recipe.baseServings!,
    });
  const list = purchasePlanning.buildList(snapshot.state, activeWeek(snapshot.state));
  const lines = list.items.filter((item) => item.atHome);
  const promised = lines.reduce((sum, item) => {
    const have = Number(/^You have ([\d.]+)/.exec(item.atHome!.text)![1]);
    const buy = Number(/buy ([\d.]+)/.exec(item.atHome!.text)?.[1] ?? 0);
    return sum + (buy > 0 ? have : Math.min(have, item.quantity ?? 0));
  }, 0);
  assert.ok(lines.length > 0);
  assert.ok(promised <= 3, `promised ${promised} of 3 eggs`);
});

test('moving a meal onto another trades their places, and Today follows', () => {
  let snapshot = run(
    createSnapshot(book()),
    { type: 'week.propose', weekId: 'week', request: request({ windows: [] }) },
    { type: 'week.confirm' },
  );
  const lunch = (state: AppState, date: string) =>
    activeWeek(state)!.uses.find((use) => use.date === date && use.slot === 'lunch')!;
  const today = lunch(snapshot.state, DATE);
  const other = activeWeek(snapshot.state)!.uses.find(
    (use) => use.slot === 'lunch' && use.choiceId !== today.choiceId,
  )!;
  snapshot = run(snapshot, {
    type: 'week.moveUse',
    useId: today.id,
    date: other.date,
    slot: 'lunch',
  });
  assert.equal(lunch(snapshot.state, DATE).id, other.id);
  assert.equal(lunch(snapshot.state, other.date).id, today.id);
  const meal = dayPlan(snapshot.state, DATE).meals.find((item) => item.time.slot === 'lunch')!;
  assert.equal(meal.context.use?.id, other.id);
  assert.doesNotThrow(() => validateState(JSON.parse(JSON.stringify(snapshot.state))));
});

test('food cooked for one of today’s meals is not planned for another', () => {
  const lunches = bank.filter((recipe) => recipe.roles.includes('lunch')).slice(0, 3);
  const planned = (made: number) => {
    const snapshot = run(
      createSnapshot(food.ensureDay({ ...book(), recipes: lunches, experience: undefined }, DATE)),
      {
        type: 'cook.start',
        sessionId: 'cook',
        recipeId: lunches[0].id,
        sourceServings: made,
        slot: 'lunch',
      },
      {
        type: 'cook.finish',
        sessionId: 'cook',
        batchId: 'batch',
        actualYield: made,
        yieldUnit: 'portion',
        storage: 'fridge',
        storageNotes: '',
        reheatNotes: '',
      },
      {
        type: 'week.propose',
        weekId: 'week',
        request: request({
          slots: ['lunch'],
          distinctRecipes: 3,
          targetPortions: 14,
          windows: [],
          reuseReady: true,
        }),
      },
    );
    return activeWeek(snapshot.state)!
      .choices.filter((choice) => choice.readyBatchId === 'batch')
      .reduce((sum, choice) => sum + choice.portions, 0);
  };
  assert.equal(planned(2), 0, 'both portions are for today’s lunch');
  assert.equal(planned(4), 2, 'only what today’s lunch leaves over');
});

test('an empty week is filled by hand, one meal at a time, and only its open meals are suggested', () => {
  const [first, second] = bank.filter((recipe) => recipe.roles.includes('lunch'));
  let snapshot = run(
    createSnapshot(book()),
    { type: 'week.start', weekId: 'w', weekStart: DATE },
    { type: 'week.placeRecipe', recipeId: first.id, date: '2026-11-04', slot: 'lunch' },
    { type: 'week.placeRecipe', recipeId: first.id, date: '2026-11-05', slot: 'lunch' },
  );
  // The same dish again is one bigger batch, not a second cook.
  let week = activeWeek(snapshot.state)!;
  assert.deepEqual([week.choices.length, week.choices[0].portions, week.uses.length], [1, 4, 2]);
  assert.equal(week.choices[0].sourceServings, 4 * week.choices[0].sourceUnitsPerPortion);

  // Another recipe on a taken meal replaces it, and the batch gives those portions back.
  snapshot = run(snapshot, {
    type: 'week.placeRecipe',
    recipeId: second.id,
    date: '2026-11-05',
    slot: 'lunch',
  });
  week = activeWeek(snapshot.state)!;
  assert.deepEqual(
    week.choices.map((choice) => [choice.recipeId, choice.portions]),
    [
      [first.id, 2],
      [second.id, 2],
    ],
  );

  const filled = activeWeek(run(snapshot, { type: 'week.fill' }).state)!;
  assert.equal(new Set(filled.uses.map((use) => `${use.date} ${use.slot}`)).size, 14);
  for (const use of week.uses)
    assert.deepEqual(
      filled.uses.find((item) => item.id === use.id),
      use,
    );
  assert.ok(filled.choices.every((choice) => !choice.locked));

  // Taking the last meal of a batch off the plan takes the batch off the list.
  snapshot = run(
    snapshot,
    ...week.uses.map((use): ApplicationCommand => ({ type: 'week.clearMeal', useId: use.id })),
  );
  assert.deepEqual(activeWeek(snapshot.state)!.choices, []);
  assert.equal(
    purchasePlanning.buildList(snapshot.state, activeWeek(snapshot.state)).items.length,
    0,
  );
  assert.throws(
    () => run(snapshot, { type: 'week.start', weekId: 'again', weekStart: DATE }),
    /already a week/,
  );
});

test('today and the week are one plan, whichever of them is changed', () => {
  let snapshot = run(
    createSnapshot(book()),
    { type: 'week.propose', weekId: 'w', request: request() },
    { type: 'week.confirm' },
  );
  const planned = (slot: string) => {
    const week = activeWeek(snapshot.state)!;
    const use = week.uses.find((item) => item.date === DATE && item.slot === slot);
    return week.choices.find((choice) => choice.id === use?.choiceId)?.recipeId;
  };
  const now = (index: number) => dayPlan(snapshot.state, DATE).meals[index].context;
  const inWeek = new Set(activeWeek(snapshot.state)!.choices.map((choice) => choice.recipeId));
  const [spare, other] = bank.filter(
    (recipe) => recipe.roles.includes('lunch') && !inWeek.has(recipe.id),
  );
  snapshot = run(snapshot, { type: 'today.choose', recipeId: spare.id, slot: 'lunch' });
  assert.equal(planned('lunch'), spare.id);
  assert.equal(now(1).recipe!.id, spare.id);
  // Chosen by hand before, and still replaced when the calendar changes.
  snapshot = run(snapshot, {
    type: 'week.placeRecipe',
    recipeId: other.id,
    date: DATE,
    slot: 'lunch',
  });
  assert.equal(now(1).recipe!.id, other.id);
  snapshot = run(snapshot, { type: 'today.next', slot: 'lunch' });
  assert.equal(planned('lunch'), now(1).recipe!.id);
  assert.notEqual(now(1).recipe!.id, other.id);

  // Drafting next week leaves today's plan alone.
  const lunch = now(1).recipe!.id;
  snapshot = run(snapshot, {
    type: 'week.propose',
    weekId: 'next',
    request: request({ weekStart: '2026-11-09', windows: [] }),
  });
  assert.equal(activeWeek(snapshot.state)!.id, 'next');
  assert.equal(now(1).recipe!.id, lunch);
  assert.equal(now(1).use?.date, DATE);
  assert.doesNotThrow(() => validateState(JSON.parse(JSON.stringify(snapshot.state))));
});

test('food that is ready but not eaten can still move to another day', () => {
  let snapshot = run(
    createSnapshot(book()),
    { type: 'week.propose', weekId: 'w', request: request({ windows: [] }) },
    { type: 'week.confirm' },
  );
  const lunch = dayPlan(snapshot.state, DATE).meals[1].context;
  snapshot = run(
    snapshot,
    {
      type: 'cook.start',
      sessionId: 's',
      recipeId: lunch.recipe!.id,
      sourceServings: lunch.plannedSourceServings,
      weekId: 'w',
      choiceId: lunch.choice!.id,
      slot: 'lunch',
    },
    {
      type: 'cook.finish',
      sessionId: 's',
      batchId: 'b',
      actualYield: lunch.plannedSourceServings,
      yieldUnit: 'serving',
      storage: 'fridge',
      storageNotes: '',
      reheatNotes: '',
    },
  );
  const use = dayPlan(snapshot.state, DATE).meals[1].context.use!;
  snapshot = run(snapshot, {
    type: 'week.moveUse',
    useId: use.id,
    date: '2026-11-04',
    slot: 'lunch',
  });
  const week = activeWeek(snapshot.state)!;
  const moved = week.uses.find((item) => item.id === use.id)!;
  assert.equal(moved.date, '2026-11-04');
  assert.equal(week.choices.find((choice) => choice.id === moved.choiceId)!.readyBatchId, 'b');
  assert.equal(food.availableUnits(snapshot.state, 'b'), lunch.plannedSourceServings);
  // Today shows the meal it traded places with.
  assert.notEqual(dayPlan(snapshot.state, DATE).meals[1].context.use?.id, use.id);
  assert.doesNotThrow(() => validateState(JSON.parse(JSON.stringify(snapshot.state))));
});

test('planning habits stand behind every suggested week and survive a change of meal times', () => {
  const { household } = book().experience!;
  const planning = {
    recipes: 4,
    time: 'within30' as const,
    prep: [{ weekday: 0, startTime: '11:00', minutes: 120 }],
    useReady: true,
  };
  const snapshot = run(
    createSnapshot(book()),
    { type: 'household.set', household: { ...household, planning } },
    { type: 'household.set', household: { ...household, people: 3 } },
  );
  assert.deepEqual(planningHabits(snapshot.state), planning);
  const asked = habitRequest(snapshot.state, DATE, () => 'prep');
  assert.deepEqual([asked.people, asked.distinctRecipes, asked.targetPortions], [3, 4, 42]);
  assert.equal(asked.filters.time, 'within30');
  assert.deepEqual(asked.windows, [
    { id: 'prep', date: '2026-11-08', startTime: '11:00', availableMinutes: 120 },
  ]);
  const week = activeWeek(
    run(snapshot, { type: 'week.propose', weekId: 'w', request: asked }).state,
  )!;
  assert.equal(week.uses.length, 14);
  assert.throws(
    () =>
      run(snapshot, {
        type: 'household.set',
        household: { ...household, planning: { ...planning, recipes: 0 } },
      }),
    /recipes/,
  );
});

test('drafting another week never replaces the list someone is shopping from', () => {
  const lunch = bank.find((recipe) => recipe.roles.includes('lunch'))!;
  const NEXT = '2026-11-09';
  assert.equal(shoppingWeek(book(), DATE), null);
  let snapshot = run(
    createSnapshot(book()),
    { type: 'week.start', weekId: 'now', weekStart: DATE },
    { type: 'week.placeRecipe', recipeId: lunch.id, date: DATE, slot: 'lunch' },
    { type: 'week.confirm' },
    { type: 'week.start', weekId: 'next', weekStart: NEXT },
    { type: 'week.placeRecipe', recipeId: lunch.id, date: NEXT, slot: 'lunch' },
  );
  assert.equal(activeWeek(snapshot.state)!.id, 'next');
  assert.equal(shoppingWeek(snapshot.state, DATE)!.id, 'now');
  // Once this week is over, the draft is what there is to shop for; confirming it says so earlier.
  assert.equal(shoppingWeek(snapshot.state, NEXT)!.id, 'next');
  snapshot = run(snapshot, { type: 'week.confirm' });
  assert.equal(shoppingWeek(snapshot.state, DATE)!.id, 'next');
});
