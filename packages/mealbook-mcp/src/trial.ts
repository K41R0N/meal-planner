/**
 * Try the tools from an assistant on this computer, over standard input and output:
 *
 *   corepack pnpm exec tsx packages/mealbook-mcp/src/trial.ts [exported-book.json]
 *
 * It starts from the supplied recipes, or from a book exported in the app. Nothing is saved: the
 * file is only read, and every change is gone when the assistant disconnects.
 */
import { readFileSync } from 'node:fs';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  MealbookApplication,
  createInMemoryRepository,
  createSnapshot,
  upgradeLibrary,
  validateRecipes,
  validateState,
} from '../../meal-domain/src/index';
import { emptyNutrition } from '../../meal-domain/src/types';
import { createMealbookServer, localDate } from './server';

const data = new URL('../../../apps/web/public/data/', import.meta.url);
const json = (file: URL | string) => JSON.parse(readFileSync(file, 'utf8'));
const bank = validateRecipes(json(new URL('recipe-bank.json', data)));
const file = process.argv[2];
const state = upgradeLibrary(
  file
    ? validateState(json(file))
    : {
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
  json(new URL('first-edition.json', data)),
);
const server = createMealbookServer({
  application: new MealbookApplication(createInMemoryRepository(createSnapshot(state))),
  today: () => localDate(Intl.DateTimeFormat().resolvedOptions().timeZone),
});
await server.connect(new StdioServerTransport());
