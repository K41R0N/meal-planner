import { openDB } from 'idb';
import { LIBRARY_EDITION, upgradeLibrary, validateRecipes, validateState } from '@domain/index';
import { emptyNutrition, type AppState, type Recipe } from '@domain/types';
import { assetUrl, isReviewBuild } from './asset-url';
import { selectStorageRecord, wrapStorageRecord } from './storage-records';

const KEY = 'personal-meal-planner-v1';
const dbPromise = Promise.resolve().then(() =>
  openDB('meal-planner-personal', 1, {
    upgrade(database) {
      database.createObjectStore('state');
    },
  }),
);
dbPromise.catch(() => undefined);
let latestStamp = 0;
let saveQueue: Promise<void> = Promise.resolve();

async function loadBank(): Promise<Recipe[]> {
  const response = await fetch(assetUrl('/data/recipe-bank.json'));
  if (!response.ok)
    throw new Error(
      'The recipe bank could not be loaded. Reconnect once to finish the first download.',
    );
  return validateRecipes(await response.json());
}

/** Gives a book saved with the first bank the completed recipes; offline, it waits for next time. */
async function withCurrentLibrary(state: AppState): Promise<AppState> {
  if ((state.experience?.libraryEdition ?? 1) >= LIBRARY_EDITION) return state;
  try {
    const prints = await fetch(assetUrl('/data/first-edition.json'));
    if (!prints.ok) return state;
    return upgradeLibrary(state, await loadBank(), await prints.json());
  } catch {
    return state;
  }
}

export async function loadState(): Promise<AppState> {
  let indexed: unknown;
  try {
    indexed = await (await dbPromise).get('state', KEY);
  } catch {
    /* Same-device fallback below. */
  }
  let fallback: string | null = null;
  try {
    fallback = localStorage.getItem(KEY);
  } catch {
    /* Unavailable storage is surfaced on save. */
  }
  const cached = selectStorageRecord(indexed, fallback);
  if (cached) {
    latestStamp = Math.max(latestStamp, cached.savedAt);
    return withCurrentLibrary(validateState(cached.state));
  }
  const recipes = await loadBank();
  // Nothing to compare in a new book: this only marks it as the current edition.
  const state = upgradeLibrary(
    {
      version: 1,
      recipes,
      plans: [],
      activePlanId: null,
      logs: [],
      targets: emptyNutrition(),
      shoppingChecks: {},
      manualShopping: {},
    },
    recipes,
    {},
  );
  try {
    await saveState(state);
  } catch {
    /* The UI shows the persistent-storage warning. */
  }
  return state;
}

export function saveState(state: AppState): Promise<void> {
  const snapshot = structuredClone(state);
  latestStamp = Math.max(Date.now(), latestStamp + 1);
  const envelope = wrapStorageRecord(snapshot, latestStamp);
  let fallbackSaved = false;
  try {
    localStorage.setItem(KEY, JSON.stringify(envelope));
    fallbackSaved = true;
  } catch {
    // Large books may exceed localStorage. IndexedDB remains the primary store.
  }
  const write = saveQueue
    .catch(() => undefined)
    .then(async () => {
      try {
        await (await dbPromise).put('state', envelope, KEY);
        return;
      } catch {
        /* Fallback remains private on this device. */
      }
      if (fallbackSaved) return;
      try {
        localStorage.setItem(KEY, JSON.stringify(envelope));
      } catch {
        throw new Error(
          'This browser is blocking device storage. Changes are temporary; export a backup before closing.',
        );
      }
    });
  saveQueue = write;
  return write;
}

interface HostDownloads {
  save: (file: { filename: string; data: string }) => Promise<unknown>;
}
interface ReviewHost {
  use?: (capability: 'downloads') => Promise<HostDownloads | null>;
}

export const downloadJson = (data: unknown, filename: string): Promise<void> =>
  downloadText(JSON.stringify(data, null, 2) + '\n', filename, 'application/json');
export const downloadCalendar = (text: string, filename: string): Promise<void> =>
  downloadText(text, filename, 'text/calendar');

async function downloadText(text: string, filename: string, type: string): Promise<void> {
  if (isReviewBuild) {
    // The review page blocks browser downloads and offers its own save instead.
    const host = (window as Window & { claude?: ReviewHost }).claude;
    const downloads = (await host?.use?.('downloads')) ?? null;
    if (downloads) {
      await downloads.save({ filename, data: text });
      return;
    }
    if (window.parent !== window) throw new Error('This test page cannot save files here.');
  }
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
