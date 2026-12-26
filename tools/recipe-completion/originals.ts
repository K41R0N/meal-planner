// Writes the print of every recipe in the first bank, so a saved book can tell a supplied recipe
// from one its owner edited. Run: corepack pnpm exec tsx tools/recipe-completion/originals.ts
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { suppliedPrint, validateRecipes } from '../../packages/meal-domain/src/index';

const first = JSON.parse(
  execFileSync('git', ['show', 'd05121f:apps/web/public/data/recipe-bank.json'], {
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  }),
);
const prints = Object.fromEntries(
  validateRecipes(first).map((recipe) => [recipe.id, suppliedPrint(recipe)]),
);
fs.writeFileSync(
  new URL('../../apps/web/public/data/first-edition.json', import.meta.url),
  `${JSON.stringify(prints, null, 2)}\n`,
);
console.log(`${Object.keys(prints).length} prints`);
