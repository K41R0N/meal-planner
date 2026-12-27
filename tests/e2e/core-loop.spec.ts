import fs from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';

// EV-03: the core loop and backup behavior in the production build (roadmap stage 0 gate).

/** Collects anything that should fail the run: errors, failed requests and online-import calls. */
const watch = (page: Page): string[] => {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`failed: ${request.url()}`));
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) problems.push(`api: ${request.url()}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
  });
  // Every question is asked inside the page; a browser prompt would be blocked where it is embedded.
  page.on('dialog', (dialog) => {
    problems.push(`browser prompt: ${dialog.message()}`);
    void dialog.dismiss();
  });
  return problems;
};

const go = (page: Page, destination: string) =>
  page
    .getByRole('navigation')
    .getByRole('button', { name: new RegExp(`^${destination}`) })
    .click();

const openSettings = (page: Page) =>
  page.getByRole('button', { name: 'Settings and backup' }).click();

/** The planned meals in calendar order: day, time and recipe. */
const calendarMeals = async (page: Page): Promise<string[]> => {
  // Reading the blocks does not wait by itself, so the calendar has to be on screen first.
  await expect(page.locator('.mb-cal')).toBeVisible();
  return page
    .locator('.mb-block--meal')
    .evaluateAll((blocks) =>
      blocks.map(
        (block) =>
          `${block.closest('section')!.getAttribute('aria-label')} | ${block.querySelector('strong')!.textContent}`,
      ),
    );
};

/** The first meal of the day; the household starts with breakfast and a late lunch. */
const breakfast = (page: Page) =>
  page.getByRole('list', { name: 'Today’s meals' }).getByRole('listitem').first();

/** One meal is open at a time; which one starts open depends on the time of day. */
const openMeal = async (page: Page, name: string) => {
  const meal = page
    .getByRole('list', { name: 'Today’s meals' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
  await expect(meal).toBeVisible();
  const closed = meal.locator('.mb-meal__open');
  if (await closed.isVisible()) await closed.click();
  await expect(meal.locator('.mb-macros')).toBeVisible();
};

const leftCount = async (page: Page): Promise<number> =>
  Number((await page.getByText(/^\d+(\.\d+)? left$/).innerText()).replace(' left', ''));

const confirmWeek = async (page: Page): Promise<string[]> => {
  await go(page, 'Week');
  await page.getByRole('button', { name: 'Suggest my week' }).click();
  const meals = await calendarMeals(page);
  expect(meals).toHaveLength(14);
  await page.getByRole('button', { name: 'Confirm week' }).click();
  await expect(page.getByText('Week confirmed.')).toBeVisible();
  return meals;
};

test('Today → cook → ready food → eat → Undo → week → shop, surviving reloads', async ({
  page,
}) => {
  const problems = watch(page);
  await page.goto('/');
  await expect(breakfast(page).getByRole('heading', { name: 'Breakfast' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start cooking' })).toHaveCount(2);
  // Every meal states its calories, macros and time.
  await expect(page.getByText(/\d kcal and \d+ g protein each/)).toBeVisible();
  await openMeal(page, 'Breakfast');
  await expect(breakfast(page).getByText('kcal')).toBeVisible();
  await expect(breakfast(page).getByText(/^(About \d|\d+ min for)/)).toBeVisible();

  // A cooking session keeps its step and ingredient checks across a reload.
  await breakfast(page).getByRole('button', { name: 'Start cooking' }).click();
  const firstIngredient = page.locator('main button[aria-pressed]').first();
  const ingredientName = (await firstIngredient.innerText()).trim();
  await firstIngredient.click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText(/^Step 2 of \d+$/)).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Resume cooking' }).click();
  await expect(page.getByText(/^Step 2 of \d+$/)).toBeVisible();
  await expect(page.getByRole('button', { name: ingredientName })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // Finishing creates ready food and logs nothing.
  while (await page.getByRole('button', { name: 'Next', exact: true }).isVisible())
    await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Finish cooking' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm ready food' }).click();
  await expect(page.getByText('Nothing is logged until you confirm what you ate.')).toBeVisible();
  const made = await leftCount(page);

  // Two people eat, one logs their own portion, and stock falls by both; Undo restores it.
  await page.getByRole('button', { name: 'Have a portion' }).click();
  const eat = page.getByRole('dialog');
  const eaten = Number(await eat.getByLabel(/eaten/).inputValue());
  expect(eaten).toBe(2);
  await expect(eat.getByLabel(/^Yours/)).toHaveValue('1');
  await eat.getByRole('button', { name: 'We ate this' }).click();
  await expect(page.getByText('Portion logged and available food updated.')).toBeVisible();
  await expect(breakfast(page).getByText('Eaten', { exact: true })).toBeVisible();
  await openSettings(page);
  await page
    .locator('main')
    .getByRole('button', { name: /^What you ate/ })
    .click();
  await expect(page.getByRole('button', { name: 'Undo / remove log' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo / remove log' }).click();
  await expect(page.getByRole('button', { name: 'Undo / remove log' })).toHaveCount(0);
  await go(page, 'Today');
  expect(await leftCount(page)).toBe(made);

  // A confirmed week keeps its choices across a reload.
  const week = await confirmWeek(page);
  await page.reload();
  await go(page, 'Week');
  expect(await calendarMeals(page)).toEqual(week);

  // A shopping purchase survives a reload.
  await go(page, 'Shop');
  const remaining = page.getByText(/^\d+ to buy$/);
  const before = Number((await remaining.innerText()).split(' ')[0]);
  await page.locator('main').getByRole('checkbox').first().check();
  await expect(remaining).toHaveText(`${before - 1} to buy`);
  await page.reload();
  await go(page, 'Shop');
  await expect(remaining).toHaveText(`${before - 1} to buy`);

  // What was bought goes to the kitchen in one step.
  await page.getByRole('button', { name: 'Put the 1 bought so far in my kitchen' }).click();
  await page.getByRole('button', { name: 'See kitchen' }).click();
  await expect(page.locator('.mb-shelves li')).toHaveCount(1);

  // Settings counts the week from the record: confirmed and shopped, not yet cooked.
  await openSettings(page);
  await page.getByText('How often a plan was confirmed').click();
  const weeks = page.locator('section[aria-labelledby="week-counts-heading"]');
  await expect(weeks.getByText(/plan confirmed · 1 shopping item · 0 cooks/)).toBeVisible();
  await expect(weeks.getByText('1 cook outside a planned week.')).toBeVisible();

  expect(problems).toEqual([]);
});

test('a downloaded backup restores the week, ready food and learned cooking time on a fresh device; a version-one backup imports', async ({
  page,
  browser,
}, testInfo) => {
  const problems = watch(page);
  await page.goto('/');
  await breakfast(page).getByRole('button', { name: 'Start cooking' }).click();
  await page.getByRole('button', { name: /Already made it/ }).click();
  const finish = page.getByRole('dialog');
  await finish.getByLabel(/How long did it take/).fill('40');
  await expect(finish.getByRole('checkbox', { name: /Remember this time/ })).toBeChecked();
  // A meal portion is never implied: the choice starts off and states its arithmetic.
  await finish.getByText('Portions, notes and batch size').click();
  const portion = finish.getByRole('checkbox', { name: /is one meal/ });
  await expect(portion).not.toBeChecked();
  await expect(finish.getByText(/recipe servings?\)\. Leave this off for pieces/)).toBeVisible();
  await portion.check();
  await finish.getByRole('button', { name: 'Confirm ready food' }).click();
  await openMeal(page, 'Breakfast');
  await expect(page.getByText(/^40 min for .* · timed when you cooked it$/).first()).toBeVisible();
  const made = await leftCount(page);
  const week = await confirmWeek(page);

  await openSettings(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download backup' }).click(),
  ]);
  const backup = testInfo.outputPath('backup.json');
  await download.saveAs(backup);
  const saved = JSON.parse(fs.readFileSync(backup, 'utf8'));
  const learned = Object.values(saved.experience.recipeProfiles) as Array<{
    portionSizeConfirmed: boolean;
    portionObservedAt?: string | null;
  }>;
  expect(learned.some((profile) => profile.portionSizeConfirmed && profile.portionObservedAt)).toBe(
    true,
  );

  const freshDevice = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: page.viewportSize(),
  });
  const fresh = await freshDevice.newPage();
  const freshProblems = watch(fresh);
  await fresh.goto('/');
  await openSettings(fresh);
  await fresh.getByLabel('Restore backup').setInputFiles(backup);
  await fresh.getByRole('dialog').getByRole('button', { name: 'Restore and replace' }).click();
  await go(fresh, 'Today');
  expect(await leftCount(fresh)).toBe(made);
  // The same dish may also be planned for the other meal, so the time can show twice.
  await openMeal(fresh, 'Breakfast');
  await expect(fresh.getByText(/^40 min for .* · timed when you cooked it$/).first()).toBeVisible();
  await go(fresh, 'Week');
  expect(await calendarMeals(fresh)).toEqual(week);

  // A version-one backup (no experience records) still restores.
  const bank = JSON.parse(fs.readFileSync('apps/web/public/data/recipe-bank.json', 'utf8'));
  const lunch = bank.recipes.find((recipe: { roles: string[] }) => recipe.roles.includes('lunch'));
  const nutrition = {
    calories: null,
    protein: null,
    carbs: null,
    fat: null,
    fiber: null,
    sugar: null,
    sodium: null,
  };
  const versionOne = testInfo.outputPath('version-one.json');
  fs.writeFileSync(
    versionOne,
    JSON.stringify({
      version: 1,
      recipes: [lunch],
      plans: [],
      activePlanId: null,
      logs: [],
      targets: nutrition,
      shoppingChecks: {},
      manualShopping: {},
    }),
  );
  await openSettings(fresh);
  await fresh.getByLabel('Restore backup').setInputFiles(versionOne);
  await fresh.getByRole('dialog').getByRole('button', { name: 'Restore and replace' }).click();
  await expect(fresh.getByText('1 recipes in your book')).toBeVisible();
  await go(fresh, 'Today');
  await expect(fresh.locator('main').getByText(lunch.name).first()).toBeVisible();

  await freshDevice.close();
  expect(problems).toEqual([]);
  expect(freshProblems).toEqual([]);
});

test('a kitchen timer keeps counting on other screens, rings when it is done and leads back', async ({
  page,
}) => {
  const problems = watch(page);
  await page.clock.install();
  // Counts the tones a finished timer plays, without needing an audio device.
  await page.addInitScript(() => {
    const start = OscillatorNode.prototype.start;
    (window as unknown as { tones: number }).tones = 0;
    OscillatorNode.prototype.start = function (when) {
      (window as unknown as { tones: number }).tones += 1;
      return start.call(this, when);
    };
  });
  const tones = () => page.evaluate(() => (window as unknown as { tones: number }).tones);
  await page.goto('/');
  await breakfast(page).getByRole('button', { name: 'Start cooking' }).click();
  await page.getByRole('button', { name: 'Timer', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Minutes').fill('2');
  await dialog.getByLabel(/What for/).fill('Rice');
  await dialog.getByRole('button', { name: 'Start timer' }).click();
  await page.getByRole('button', { name: /Leave cooking/ }).click();
  await go(page, 'Shop');
  const timers = page.getByRole('list', { name: 'Timers' });
  await expect(timers.getByText(/^(2:00|1:5\d)$/)).toBeVisible();
  expect(await tones()).toBe(0);
  await page.clock.fastForward('02:01');
  await expect(timers.getByRole('alert')).toHaveText('Done');
  expect(await tones()).toBe(3);
  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);
  await timers.getByRole('button', { name: /^Rice: / }).click();
  await expect(page.getByText(/^Step 1 of/)).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss Rice timer' }).click();
  await page.getByRole('button', { name: /Leave cooking/ }).click();
  await expect(timers).toHaveCount(0);
  expect(await tones()).toBe(3);
  expect(problems).toEqual([]);
});

test('kitchen, ratings, time and portions shape what the app offers', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/');

  // Cooking for more people today changes the portions of this meal only.
  await openMeal(page, 'Late lunch');
  const lunch = page.getByLabel('Portions for late lunch', { exact: true });
  await expect(lunch).toHaveValue('2');
  await openMeal(page, 'Breakfast');
  await page.getByRole('button', { name: 'More: Portions for breakfast' }).click();
  await expect(page.getByLabel('Portions for breakfast', { exact: true })).toHaveValue('3');
  await openMeal(page, 'Late lunch');
  await expect(lunch).toHaveValue('2');

  // Little time today: another idea for this meal fits it.
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  const change = page.getByRole('dialog');
  await change.getByRole('button', { name: '30 min', exact: true }).click();
  await change.getByRole('button', { name: 'Pick one for me' }).click();
  const time = await page.locator('.mb-meal__time').innerText();
  expect(Number(/(\d+) min/.exec(time)![1])).toBeLessThanOrEqual(30);

  // A never-use food takes its recipes out of the book, and removing the rule brings them back.
  await go(page, 'Recipes');
  const count = page.getByText(/^\d+ to cook from/);
  const all = parseInt(await count.innerText(), 10);
  await go(page, 'Kitchen');
  await page.getByRole('tab', { name: 'Always and never' }).click();
  await page.getByLabel('Add to never use').fill('eggs');
  await page.keyboard.press('Enter');
  await go(page, 'Recipes');
  expect(parseInt(await count.innerText(), 10)).toBeLessThan(all);
  await go(page, 'Kitchen');
  await page.getByRole('tab', { name: 'Always and never' }).click();
  await page.getByRole('button', { name: 'Remove eggs' }).click();
  await go(page, 'Recipes');
  await expect(count).toHaveText(new RegExp(`^${all} `));

  // "Never" removes a recipe, and it can be brought back from Removed.
  await page.locator('.mb-recipe-card__open').first().click();
  const detail = page.getByRole('dialog');
  await detail.getByRole('button', { name: '4 stars' }).click();
  await detail.getByRole('button', { name: 'Never', exact: true }).click();
  await detail.getByRole('button', { name: /^Close / }).click();
  await expect(count).toHaveText(new RegExp(`^${all - 1} `));
  await page.getByRole('button', { name: 'Removed (1)' }).click();
  await expect(page.locator('.mb-recipe-card')).toHaveCount(1);
  await page.locator('.mb-recipe-card__open').first().click();
  await detail.getByRole('button', { name: 'As usual' }).click();
  await detail.getByRole('button', { name: /^Close / }).click();
  await expect(count).toHaveText(new RegExp(`^${all} `));

  // One line puts several things on a shelf, and they survive a reload.
  await go(page, 'Kitchen');
  await page.getByLabel('Add to the cupboard').fill('500 g rice, 2 tins tomatoes');
  await page.keyboard.press('Enter');
  await page.reload();
  await go(page, 'Kitchen');
  await expect(page.getByRole('button', { name: /^rice\s*500 g$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^tomatoes\s*2 tins$/ })).toBeVisible();
  expect(problems).toEqual([]);
});

test('a prep day shows its batches with their recipes beside the day’s meals', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/');
  await go(page, 'Week');
  const main = page.locator('main');
  await main.getByRole('button', { name: 'Suggest my week' }).click();
  await main.getByRole('button', { name: 'Confirm week' }).click();
  await expect(main.locator('.mb-block--meal')).toHaveCount(14);
  // An empty hour is prep time: tap it, then drop a cooked meal on it.
  await setPrepTime(page);
  const prep = main.locator('.mb-block--prep');
  await expect(prep).toHaveCount(1);
  const lunch = main.locator('.mb-block--meal').nth(1);
  const dish = (await lunch.locator('strong').innerText()).trim();
  await drag(page, lunch, prep);
  await expect(prep).toContainText(dish);

  await go(page, 'Today');
  const slots = main.locator('.mb-slot');
  await expect(slots).toHaveCount(3);
  const section = main.locator('.mb-slot--prep');
  await expect(section.getByRole('heading', { name: 'Meal prep' })).toBeVisible();
  const first = section.locator('.mb-prep__item').first();
  await first.getByText('Ingredients and method').click();
  await expect(first.locator('.mb-ingredient-list li').first()).toBeVisible();
  await expect(first.locator('.mb-method-list li').first()).toBeVisible();
  await first.getByRole('button', { name: 'Start prep' }).click();
  await expect(page.getByText(/^Step 1 of/)).toBeVisible();
  await page.getByRole('button', { name: /Leave cooking/ }).click();
  // Prep does not take the place of today's own meals.
  await expect(section.getByRole('button', { name: 'Resume prep' })).toHaveCount(1);
  await expect(slots).toHaveCount(3);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  expect(problems).toEqual([]);
});

/** Drags as the project's own pointer does: a mouse, or a finger held until the block lifts. */
const drag = async (page: Page, from: Locator, to: Locator) => {
  const centre = async (target: Locator) => {
    const box = (await target.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + Math.min(16, box.height / 2) };
  };
  const start = await centre(from);
  const end = await centre(to);
  const at = (part: number) => ({
    x: start.x + (end.x - start.x) * part,
    y: start.y + (end.y - start.y) * part,
  });
  if (!(await page.evaluate(() => navigator.maxTouchPoints > 0))) {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    for (const part of [0.3, 0.7, 1]) await page.mouse.move(at(part).x, at(part).y);
    return page.mouse.up();
  }
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: object[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points as never });
  await touch('touchStart', [start]);
  await page.waitForTimeout(350);
  for (const part of [0.3, 0.7, 1]) await touch('touchMove', [at(part)]);
  await touch('touchEnd', []);
};

/** Taps the empty hour under today's first meal and sets the time aside. */
const setPrepTime = async (page: Page) => {
  const first = (await page.locator('.mb-block--meal').first().boundingBox())!;
  await page.mouse.click(first.x + first.width / 2, first.y + first.height + 60);
  await page.getByRole('dialog').getByRole('button', { name: 'Set aside' }).click();
};

test('the week is rearranged by dragging, by keyboard and from a recipe, and Undo takes it back', async ({
  page,
}) => {
  const problems = watch(page);
  await page.goto('/');
  await go(page, 'Week');
  await page.getByRole('button', { name: 'Suggest my week' }).click();
  const planned = await calendarMeals(page);
  const name = (meal: string) => meal.split(' | ')[1];

  // Dropped on another meal, the two change places.
  const blocks = page.locator('.mb-block--meal');
  await drag(page, blocks.nth(0), blocks.nth(2));
  const swapped = await calendarMeals(page);
  expect([swapped[0], swapped[2]].map(name)).toEqual([planned[2], planned[0]].map(name));
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  expect(await calendarMeals(page)).toEqual(planned);

  // The same move without a pointer.
  await blocks.nth(0).focus();
  await page.keyboard.press('Shift+ArrowRight');
  expect(await calendarMeals(page)).toEqual(swapped);

  // An idea can be dragged onto a meal.
  await page.getByRole('button', { name: 'Ideas' }).click();
  const idea = page.locator('.mb-ideas li button').first();
  const ideaName = (await idea.locator('strong').innerText()).trim();
  await drag(page, idea, blocks.nth(0));
  await expect(blocks.nth(0)).toContainText(ideaName);

  // Everything that is not the calendar is behind its own tab.
  await expect(page.getByText('How you plan')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Settings' }).click();
  await expect(page.locator('.mb-cal')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Calendar' }).click();

  // A recipe goes on a day from its own page, a week that does not exist yet included.
  await go(page, 'Recipes');
  await page.locator('.mb-recipe-card__open').first().click();
  const recipe = page.getByRole('dialog');
  await recipe.getByRole('button', { name: 'Plan it' }).click();
  await recipe.getByRole('button', { name: 'The week after' }).click();
  await recipe.getByRole('group', { name: 'Day and meal' }).getByRole('button').first().click();
  await page.getByRole('button', { name: 'See week' }).click();
  await expect(blocks).toHaveCount(1);
  expect(problems).toEqual([]);
});

test('the shopping list ends in the kitchen', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/');
  await go(page, 'Shop');
  for (const item of ['Lemons', 'Bread']) {
    await page.getByLabel('Add something to the list').fill(item);
    await page.keyboard.press('Enter');
  }
  await expect(page.getByText('2 to buy')).toBeVisible();
  for (const item of ['Lemons', 'Bread']) await page.getByRole('checkbox', { name: item }).check();
  await expect(page.getByText('All bought', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'See what to cook' }).click();
  await expect(breakfast(page)).toBeVisible();
  expect(problems).toEqual([]);
});
