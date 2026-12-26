import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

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
  page.getByRole('navigation').getByRole('button', { name: destination, exact: true }).click();

/** Phone has a header settings button; the wider layout lists Settings & backup in its navigation. */
const openSettings = (page: Page) =>
  page
    .getByRole('button', { name: /^(Open settings|Settings & backup)$/ })
    .filter({ visible: true })
    .first()
    .click();

/** The first meal of the day; the household starts with breakfast and a late lunch. */
const breakfast = (page: Page) =>
  page.getByRole('list', { name: 'Today’s meals' }).getByRole('listitem').first();

const leftCount = async (page: Page): Promise<number> =>
  Number((await page.getByText(/^\d+(\.\d+)? left$/).innerText()).replace(' left', ''));

const confirmWeek = async (page: Page): Promise<string[]> => {
  await go(page, 'Week');
  const main = page.locator('main');
  await main.getByLabel('Different recipes', { exact: true }).fill('3');
  await main.getByRole('button', { name: 'Suggest a week' }).click();
  const names = await main.locator('.mb-batch-card h2').allInnerTexts();
  // Food that is already ready gets its own card beside a fresh batch of the same recipe.
  expect(new Set(names).size).toBe(3);
  await main.getByRole('button', { name: 'Confirm my week' }).click();
  await expect(page.getByText('Week confirmed.')).toBeVisible();
  return names;
};

test('Today → cook → ready food → eat → Undo → week → shop, surviving reloads', async ({
  page,
}) => {
  const problems = watch(page);
  await page.goto('/');
  await expect(breakfast(page).getByRole('heading', { name: 'Breakfast' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start cooking' })).toHaveCount(2);
  // Every meal states its calories, macros and time.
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
  await page.locator('main').getByRole('button', { name: 'History & goals' }).click();
  await expect(page.getByRole('button', { name: 'Undo / remove log' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo / remove log' }).click();
  await expect(page.getByRole('button', { name: 'Undo / remove log' })).toHaveCount(0);
  await go(page, 'Today');
  expect(await leftCount(page)).toBe(made);

  // A confirmed week keeps its choices across a reload.
  const week = await confirmWeek(page);
  await page.reload();
  await go(page, 'Week');
  await expect(page.locator('main .mb-batch-card h2')).toHaveText(week);

  // A shopping purchase survives a reload.
  await go(page, 'Shop');
  const remaining = page.getByText(/^\d+ items? remaining$/);
  const before = Number((await remaining.innerText()).split(' ')[0]);
  await page.locator('main').getByRole('checkbox').first().check();
  await expect(remaining).toHaveText(
    `${before - 1} ${before - 1 === 1 ? 'item' : 'items'} remaining`,
  );
  await page.reload();
  await go(page, 'Shop');
  await expect(remaining).toHaveText(
    `${before - 1} ${before - 1 === 1 ? 'item' : 'items'} remaining`,
  );

  // Settings counts the week from the record: confirmed and shopped, not yet cooked.
  await openSettings(page);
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
  const portion = finish.getByRole('checkbox', { name: /is one meal/ });
  await expect(portion).not.toBeChecked();
  await expect(finish.getByText(/recipe servings?\)\. Leave this off for pieces/)).toBeVisible();
  await portion.check();
  await finish.getByRole('button', { name: 'Confirm ready food' }).click();
  await expect(page.getByText(/^40 min for .* · timed when you cooked it$/)).toBeVisible();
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
  await expect(fresh.getByText(/^40 min for .* · timed when you cooked it$/).first()).toBeVisible();
  await go(fresh, 'Week');
  await expect(fresh.locator('main .mb-batch-card h2')).toHaveText(week);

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
  await expect(fresh.getByText(/Current book: 1 recipe/)).toBeVisible();
  await go(fresh, 'Today');
  await expect(fresh.getByRole('heading', { name: lunch.name })).toBeVisible();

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
  const portions = page.getByLabel('Portions for breakfast', { exact: true });
  await page.getByRole('button', { name: 'More: Portions for breakfast' }).click();
  await expect(portions).toHaveValue('3');
  await expect(page.getByLabel('Portions for late lunch', { exact: true })).toHaveValue('2');

  // Little time today: suggested meals move to recipes that fit it.
  await page.getByRole('button', { name: '30 min', exact: true }).click();
  for (const time of await page.locator('.mb-meal__time').allInnerTexts())
    expect(Number(/(\d+) min/.exec(time)![1])).toBeLessThanOrEqual(30);

  // A never-use food takes its recipes out of the book, and removing the rule brings them back.
  await go(page, 'Recipes');
  const count = page.getByText(/^\d+ to cook from/);
  const all = parseInt(await count.innerText(), 10);
  await go(page, 'Kitchen');
  await page.getByLabel('Add to never use').fill('eggs');
  await page.keyboard.press('Enter');
  await go(page, 'Recipes');
  expect(parseInt(await count.innerText(), 10)).toBeLessThan(all);
  await go(page, 'Kitchen');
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

  // Something at home shows on the shopping list and survives a reload.
  await go(page, 'Kitchen');
  await page.getByLabel('What is at home?').fill('Rice');
  await page.getByLabel('Amount', { exact: true }).fill('500');
  await page.getByLabel('Unit', { exact: true }).fill('g');
  await page.getByRole('button', { name: 'Add', exact: true }).first().click();
  await page.reload();
  await go(page, 'Kitchen');
  await expect(page.getByRole('button', { name: /^Rice\s*500 g$/ })).toBeVisible();
  expect(problems).toEqual([]);
});

test('a prep day shows its batches with their recipes beside the day’s meals', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/');
  await go(page, 'Week');
  const main = page.locator('main');
  await main.getByRole('button', { name: 'Add', exact: true }).click();
  await main.getByRole('button', { name: 'Suggest a week' }).click();
  await main.getByRole('button', { name: 'Confirm my week' }).click();
  // The calendar holds both meals of all seven days and the prep.
  await expect(main.locator('.mb-event--meal')).toHaveCount(14);
  await expect(main.locator('.mb-event--prep')).toHaveCount(1);
  await main.locator('.mb-event--prep').click();
  const prep = page.getByRole('dialog');
  await prep.getByLabel('Starts').fill('12:00');
  await prep.getByRole('button', { name: 'Save' }).click();
  await expect(main.locator('.mb-event--prep')).toContainText('12:00');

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
