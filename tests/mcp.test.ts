import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  MealbookApplication,
  createInMemoryRepository,
  createSnapshot,
  upgradeLibrary,
  validateRecipes,
  validateState,
  type CommandType,
} from '../packages/meal-domain/src/index';
import { emptyNutrition } from '../packages/meal-domain/src/types';
import { createMealbookServer, localDate } from '../packages/mealbook-mcp/src/server';
import { createMealbookHandler } from '../packages/mealbook-mcp/src/http';
import { mealbookTools } from '../packages/mealbook-mcp/src/tools';

const DATE = '2026-11-02';
const bank = validateRecipes(
  JSON.parse(fs.readFileSync('apps/web/public/data/recipe-bank.json', 'utf8')),
);
const newBook = () =>
  createInMemoryRepository(
    createSnapshot(
      upgradeLibrary(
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
        bank,
        {},
      ),
    ),
  );

const connect = async () => {
  const repository = newBook();
  const application = new MealbookApplication(repository);
  const server = createMealbookServer({ application, today: () => DATE });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (name: string, input: Record<string, unknown> = {}): Promise<any> => {
    const result = (await client.callTool({ name, arguments: input })) as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  return { client, call, application, repository };
};

const recipeInput = {
  name: 'Lentil soup',
  meals: ['lunch'],
  servings: 4,
  ingredients: [{ name: 'Red lentils', quantity: 300, unit: 'g' }],
  steps: ['Simmer everything.'],
  prepMinutes: 10,
  cookMinutes: 30,
  perServing: { calories: 320, protein: 20, carbs: 45, fat: 6 },
  basis: { nutrition: 'stated', time: 'stated' },
  sourceUrl: null,
  sourceName: 'Family',
};

test('an assistant can do everything the app can: every command is reachable', async () => {
  const { call, application } = await connect();
  const week = await call('plan_week', {
    weekStart: DATE,
    cookingWindows: [{ date: DATE, startTime: '11:00', minutes: 240 }],
  });
  assert.equal(week.confirmed, false);
  assert.deepEqual(week.meals, ['breakfast', 'lunch']);
  await call('confirm_week');
  const change = (value: unknown) => call('change_week', { change: value });
  let now = await change({
    action: 'add_cooking_window',
    date: '2026-11-05',
    startTime: '12:00',
    minutes: 60,
  });
  const added = now.cookingWindows.at(-1);
  await change({
    action: 'move_cooking_window',
    windowId: added.id,
    date: '2026-11-06',
    startTime: '13:00',
    minutes: 90,
  });
  const loose = now.batches.at(-1);
  await change({ action: 'cook_in_window', batchId: loose.id, windowId: added.id });
  now = await change({ action: 'remove_cooking_window', windowId: added.id });
  assert.equal(now.batches.find((batch: { id: string }) => batch.id === loose.id).windowId, null);
  await change({ action: 'keep_batch', batchId: loose.id });
  await change({ action: 'keep_batch', batchId: loose.id, keep: false });
  now = await change({ action: 'set_portions', batchId: loose.id, portions: 6 });
  const late = now.plannedMeals.at(-1);
  await change({ action: 'skip_meal', plannedMealId: late.id });
  await change({
    action: 'move_meal',
    plannedMealId: late.id,
    date: late.date,
    meal: late.meal,
  });
  const inWeek = new Set(now.batches.map((batch: { recipeId: string }) => batch.recipeId));
  const { recipes } = await call('search_recipes', { meal: 'lunch', limit: 50 });
  const spare = recipes.filter((recipe: { id: string }) => !inWeek.has(recipe.id));
  await call('preview_swap', { scope: 'batch', targetId: loose.id, recipeId: spare[0].id });
  await change({ action: 'swap', scope: 'batch', targetId: loose.id, recipeId: spare[0].id });
  await change({ action: 'add_recipe', recipeId: spare[1].id, portions: 2 });
  await change({ action: 'switch_week', weekId: week.id });
  await change({ action: 'fresh_ideas' });
  now = (await call('get_week')).week;
  const last = now.plannedMeals.at(-1);
  now = await change({ action: 'take_off', plannedMealId: last.id });
  assert.ok(!now.plannedMeals.some((item: { id: string }) => item.id === last.id));
  assert.ok((await call('get_week')).openMeals.length > 0);
  const planned = new Set(now.batches.map((batch: { recipeId: string }) => batch.recipeId));
  const unused = spare.filter((recipe: { id: string }) => !planned.has(recipe.id));
  now = await change({
    action: 'put_on',
    recipeId: unused[0].id,
    date: last.date,
    meal: last.meal,
  });
  const put = now.plannedMeals.find(
    (item: { date: string; meal: string }) => item.date === last.date && item.meal === last.meal,
  );
  now = await change({ action: 'set_meal_portions', plannedMealId: put.id, portions: 5 });
  assert.equal(now.batches.find((batch: { id: string }) => batch.id === put.batchId).portions, 5);
  await change({ action: 'start_empty', weekStart: '2026-11-09' });
  now = await change({ action: 'fill_open_meals' });
  assert.equal(now.plannedMeals.length, 14);
  await change({ action: 'switch_week', weekId: week.id });
  assert.match((await call('export_week_calendar')).content, /BEGIN:VCALENDAR/);

  await call('choose_meal', { meal: 'lunch' });
  await call('choose_meal', { meal: 'lunch', recipeId: unused[1].id });
  const day = await call('set_portions', { meal: 'lunch', portions: 3 });
  assert.equal(day.meals[1].portions, 3);
  const cooking = await call('start_cooking', { meal: 'lunch' });
  assert.equal(cooking.recipe.ingredientsFor, 3);
  await call('update_cooking', {
    sessionId: cooking.sessionId,
    step: 1,
    timers: [{ label: 'Rice', minutes: 12 }],
  });
  assert.equal((await call('get_cooking')).length, 1);
  await call('update_kitchen', {
    items: [{ name: cooking.recipe.ingredients[0].name, place: 'fridge' }],
  });
  const done = await call('finish_cooking', { sessionId: cooking.sessionId, made: 3 });
  await call('use_ingredients_for_batch', { batchId: done.batchId });
  const eaten = await call('log_food', {
    food: { kind: 'ready', batchId: done.batchId, portions: 1, meal: 'lunch' },
  });
  assert.equal((await call('get_kitchen')).readyFood[0].left, 2);
  await call('undo_log', { logId: eaten.logId });
  assert.equal((await call('get_kitchen')).readyFood[0].left, 3);
  await call('log_food', { food: { kind: 'recipe', recipeId: spare[0].id, servings: 1 } });
  await call('log_food', { food: { kind: 'other', name: 'Banana', calories: 105 } });
  assert.equal((await call('get_food_log')).entries.length, 2);

  await call('rate_recipe', { recipeId: spare[0].id, stars: 5, frequency: 'more' });
  const soup = await call('add_recipe', recipeInput);
  await call('add_recipes', { recipes: [{ ...recipeInput, name: 'Second soup' }] });
  await call('edit_recipe', { ...recipeInput, recipeId: soup.id, servings: 2 });
  await call('set_recipe_notes', { recipeId: soup.id, minutes: 35, notes: 'Double the cumin.' });

  const rules = await call('set_ingredient_rule', { name: 'Tuna', rule: 'never' });
  await call('remove_ingredient_rule', { ruleId: rules.neverUse[0].id });
  const kitchen = await call('get_kitchen');
  await call('remove_from_kitchen', { itemIds: [kitchen.items[0].id] });
  const settings = await call('get_settings');
  await call('set_household', {
    people: 2,
    mealTimes: settings.household.mealTimes.map(({ slot, ...rest }: { slot: string }) => ({
      meal: slot,
      ...rest,
    })),
    planning: {
      ...settings.household.planning,
      prep: [{ weekday: 0, startTime: '11:00', minutes: 120 }],
    },
  });
  const usual = await call('plan_week', { weekStart: '2026-11-16' });
  assert.deepEqual(
    usual.cookingWindows.map((item: { date: string }) => item.date),
    ['2026-11-22'],
  );
  await change({ action: 'switch_week', weekId: week.id });
  await call('set_daily_targets', { calories: 2000, protein: null, carbs: null, fat: null });

  const shop = (value: unknown) => call('change_shopping_list', { change: value });
  let list = await shop({ action: 'add_recipe', recipeId: spare[3].id, servings: 2 });
  await shop({ action: 'remove_recipe', intentId: list.recipesAddedOnTheirOwn[0].intentId });
  list = await shop({ action: 'add_item', name: 'Foil' });
  await shop({ action: 'tick_item', itemId: list.handWritten[0].id });
  await shop({ action: 'remove_item', itemId: list.handWritten[0].id });
  const line = (await call('get_shopping_list')).toBuy[0];
  await shop({ action: 'set_aisle', key: line.key, aisle: 'Market' });
  await shop({ action: 'mark', key: line.key, as: 'bought' });
  await assert.rejects(
    shop({ action: 'match', names: ['Onion', 'Beef'], purchaseName: 'Onion', prepNote: 'Chop' }),
    /same food stem/,
  );
  await call('suggest_meals', { meal: 'breakfast', time: 'within30' });
  await call('get_recipe', { recipeId: spare[0].id, servings: 1 });
  await call('get_week');

  const snapshot = await application.read();
  assert.doesNotThrow(() => validateState(JSON.parse(JSON.stringify(snapshot.state))));
  assert.equal((await call('export_book')).recipes.length, snapshot.state.recipes.length);

  const used = new Set<string>(snapshot.ledger.entries.map((entry) => entry.type));
  // `shop.match` was reached above and refused; `today.setSlot` only moves the app's own screen.
  const elsewhere = new Set<CommandType>(['shop.match', 'today.setSlot']);
  const source = fs.readFileSync('packages/meal-domain/src/application-contracts.ts', 'utf8');
  const union = source.slice(
    source.indexOf('export type ApplicationCommand'),
    source.indexOf('export type CommandType'),
  );
  const all = [...union.matchAll(/type: '([a-z]+\.[a-zA-Z]+)'/g)].map((match) => match[1]);
  assert.ok(all.length > 40);
  assert.deepEqual(
    all.filter((type) => !used.has(type) && !elsewhere.has(type as CommandType)),
    [],
  );
});

test('kitchen items read from a photo replace earlier ones with the same name', async () => {
  const { call } = await connect();
  await call('update_kitchen', {
    items: [
      { name: 'Eggs', quantity: 6, place: 'fridge' },
      { name: 'Oats', quantity: 1, unit: 'kg', place: 'pantry' },
    ],
  });
  const next = await call('update_kitchen', {
    items: [{ name: 'eggs', quantity: 0, place: 'fridge' }],
  });
  assert.deepEqual([next.added, next.updated], [0, 1]);
  assert.deepEqual(
    next.kitchen.items.map((item: { name: string; quantity: number }) => [
      item.name,
      item.quantity,
    ]),
    [
      ['eggs', 0],
      ['Oats', 1],
    ],
  );
});

test('a recipe without its numbers, or with an unbacked estimate, is refused', async () => {
  const { call } = await connect();
  const { cookMinutes: _time, ...untimed } = recipeInput;
  await assert.rejects(call('add_recipe', untimed), /cookMinutes/);
  const guess = { ...recipeInput, basis: { nutrition: 'estimated', time: 'stated' } };
  await assert.rejects(call('add_recipe', guess), /two similar recipes/);
  const similar = (name: string) => ({ name, url: 'https://example.com/soup', calories: 300 });
  const backed = await call('add_recipe', {
    ...guess,
    basis: { ...guess.basis, similarRecipes: [similar('One'), similar('Two')] },
  });
  assert.equal(backed.nutritionBasis, 'estimated');
  assert.equal(backed.similarRecipes.length, 2);
});

test('repeating a call with its requestId does not do it twice', async () => {
  const { call } = await connect();
  const input = { food: { kind: 'other', name: 'Apple', calories: 95 }, requestId: 'retry-0001' };
  const first = await call('log_food', input);
  const second = await call('log_food', input);
  assert.equal(first.logId, second.logId);
  assert.equal((await call('get_food_log')).entries.length, 1);
});

test('reading changes nothing, and tools say whether they write', async () => {
  const { client, call, repository } = await connect();
  const before = await repository.read();
  const { tools } = await client.listTools();
  for (const tool of mealbookTools.filter((item) => item.kind === 'read')) {
    const input: Record<string, unknown> =
      tool.name === 'get_recipe'
        ? { recipeId: bank[0].id }
        : tool.name === 'suggest_meals'
          ? { meal: 'lunch' }
          : {};
    await call(tool.name, input).catch(() => undefined);
  }
  assert.deepEqual(await repository.read(), before);
  for (const tool of tools) {
    const kind = mealbookTools.find((item) => item.name === tool.name)!.kind;
    assert.equal(tool.annotations?.readOnlyHint, kind === 'read', tool.name);
  }
});

test('the web handler refuses requests without credentials and serves signed-in ones', async () => {
  const repository = newBook();
  const handler = createMealbookHandler({
    authorize: async (request) =>
      request.headers.get('authorization') === 'Bearer good'
        ? { repository, timeZone: 'Europe/Paris' }
        : null,
  });
  const ask = (token: string, body: unknown) =>
    handler(
      new Request('https://mealbook.test/mcp', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify(body),
      }),
    );
  const body = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'set_ingredient_rule', arguments: { name: 'Olives', rule: 'never' } },
  };
  assert.equal((await ask('bad', body)).status, 401);
  assert.equal((await repository.read()).revision, 0);
  const good = await ask('good', body);
  assert.equal(good.status, 200);
  assert.ok(!(await good.json()).result.isError);
  assert.equal((await repository.read()).state.experience!.ingredientRules[0].name, 'Olives');
});

test('the date follows the household’s own clock', () => {
  const late = new Date('2026-11-02T23:30:00Z');
  assert.equal(localDate('Europe/Paris', late), '2026-11-03');
  assert.equal(localDate('America/New_York', late), '2026-11-02');
});
