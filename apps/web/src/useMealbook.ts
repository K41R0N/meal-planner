import { useEffect, useMemo, useRef, useState } from 'react';
import { dayPlan, shoppingWeek, validateRecipes, validateState, weekCalendar } from '@domain/index';
import { defaultFilters, type AppState } from '@domain/types';
import { experienceEngine as food } from '@domain/experience';
import { purchasePlanning as purchases } from '@domain/purchase-list';
import { activeWeek, emptyLedger, executeCommand, previewSwap } from '@domain/application-commands';
import type {
  ApplicationCommand,
  CommandOutcome,
  OperationLedger,
} from '@domain/application-contracts';
import type {
  EatRequest,
  MealbookAction,
  MealbookPage,
  PurchaseList,
  SwapPreview,
} from '@domain/experience-types';
import { extractYouTubeReference, parseYouTubeReference } from '@domain/youtube';
import { downloadCalendar, downloadJson, loadState, saveState } from './storage';
import { localDate, makeId } from './components/shared';
import { RECIPE_JSON_SIZE_MESSAGE, recipeJsonFileFits } from './import-limits';
import type { MealbookModel } from './mealbook-contract';
import { useAsk } from './experience/confirm';

const pages = new Set<MealbookPage>([
  'today',
  'week',
  'recipes',
  'shopping',
  'kitchen',
  'log',
  'settings',
  'import',
]);
// Some hosts keep #settings for themselves, so the app writes #backup and still reads both.
const hashFromPage = (page: MealbookPage): string => (page === 'settings' ? 'backup' : page);
const pageFromHash = (): MealbookPage => {
  const hash = window.location.hash.slice(1);
  if (hash === 'backup') return 'settings';
  return pages.has(hash as MealbookPage) ? (hash as MealbookPage) : 'today';
};

function sharedSource(): { url: string | null; hasShare: boolean } {
  const location = new URL(window.location.href);
  const url = location.searchParams.get('sharedUrl');
  const text = location.searchParams.get('sharedText');
  let reference: ReturnType<typeof parseYouTubeReference> | null = null;
  try {
    if (url) reference = parseYouTubeReference(url);
  } catch {
    /* Try text, never arbitrary URL. */
  }
  if (!reference && text) reference = extractYouTubeReference(text);
  return { url: reference?.url ?? null, hasShare: url !== null || text !== null };
}

export function useMealbook() {
  const ask = useAsk();
  const [state, setState] = useState<AppState | null>(null);
  const current = useRef<AppState | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [persistenceError, setPersistenceError] = useState('');
  const [notice, setNotice] = useState('');
  const [noticeIsError, setNoticeIsError] = useState(false);
  const [undoLogId, setUndoLogId] = useState<string | null>(null);
  const [noticeNext, setNoticeNext] = useState<MealbookModel['noticeNext']>(null);
  const [canUndo, setCanUndo] = useState(false);
  /** The book before and after the last gesture. Undo applies only while `after` is still current. */
  const lastGesture = useRef<{ before: AppState; after: AppState } | null>(null);
  const [shared] = useState(sharedSource);
  const [page, setPage] = useState<MealbookPage>(() => (shared.url ? 'import' : pageFromHash()));
  const [date, setDate] = useState(localDate);
  const [filters, setFilters] = useState(defaultFilters);
  const [selectedRecipeId, setSelectedRecipeId] = useState<string | null>(null);
  const [selectedIntent, setSelectedIntent] = useState<'view' | 'cook' | 'week'>('view');
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [cookSessionId, setCookSessionId] = useState<string | null>(null);
  const cookReturn = useRef<MealbookPage>('today');
  const cookReturnRecipe = useRef<string | null>(null);
  const [eating, setEating] = useState<EatRequest | null>(null);
  const eatingRef = useRef<EatRequest | null>(null);
  const [swapPreview, setSwapPreview] = useState<SwapPreview | null>(null);
  const swapRef = useRef<SwapPreview | null>(null);
  const saveTimer = useRef<number | null>(null);
  const saveGeneration = useRef(0);
  const restoring = useRef(false);

  /** One message at a time. Undo is offered only by the message about that log. */
  const announce = (
    message: string,
    isError = false,
    undo: string | null = null,
    next: MealbookModel['noticeNext'] = null,
  ) => {
    setNoticeIsError(isError);
    setUndoLogId(undo);
    setNoticeNext(next);
    setCanUndo(false);
    setNotice(message);
  };
  const navigate = (next: MealbookPage) => {
    if (window.location.hash !== `#${hashFromPage(next)}`)
      window.location.hash = hashFromPage(next);
    else setPage(next);
  };
  // Replay ledger and revision for the shared command boundary. Not part of the
  // saved book or its backups.
  const record = useRef<{ ledger: OperationLedger; revision: number }>({
    ledger: emptyLedger(),
    revision: 0,
  });
  /** Applies one command through the shared domain boundary, then saves and renders. */
  const run = <C extends ApplicationCommand>(command: C): CommandOutcome<C> => {
    const previous = current.current;
    if (!previous) throw new Error('Your recipe book is still opening.');
    const { snapshot, outcome } = executeCommand(
      { state: previous, ledger: record.current.ledger, revision: record.current.revision },
      { operationId: makeId('op'), command, context: { date } },
    );
    record.current = { ledger: snapshot.ledger, revision: snapshot.revision };
    keep(snapshot.state);
    return outcome;
  };
  /** Makes this the book, on screen and on the device. */
  const keep = (next: AppState) => {
    current.current = next;
    saveGeneration.current += 1;
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    void saveState(next)
      .then(() => setPersistenceError(''))
      .catch((error) =>
        setPersistenceError(
          error instanceof Error ? error.message : 'Changes could not be saved to this device.',
        ),
      );
    setState(next);
  };

  useEffect(() => {
    let live = true;
    loadState()
      .then((value) => {
        if (!live) return;
        const migrated = food.ensureState(value);
        const next = food.ensureDay(migrated, localDate());
        current.current = next;
        setState(next);
        setLoaded(true);
      })
      .catch((error) => {
        if (!live) return;
        setLoadError(
          error instanceof Error ? error.message : 'Your saved book could not be opened.',
        );
        setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!shared.hasShare) return;
    const location = new URL(window.location.href);
    location.searchParams.delete('sharedUrl');
    location.searchParams.delete('sharedText');
    if (shared.url) location.hash = 'import';
    window.history.replaceState(
      window.history.state,
      '',
      `${location.pathname}${location.search}${location.hash}`,
    );
    if (!shared.url)
      announce(
        'This share did not contain a supported YouTube link. You can paste one in your recipe book.',
      );
  }, [shared]);

  useEffect(() => {
    const onHash = () => {
      setPage(pageFromHash());
      setSelectedRecipeId(null);
      // Leaving is safe: the session keeps its step, checks and timers for Resume cooking.
      setCookSessionId(null);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (!loaded || !state) return;
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    const generation = saveGeneration.current;
    saveTimer.current = window.setTimeout(() => {
      if (generation !== saveGeneration.current || restoring.current) return;
      saveState(state)
        .then(() => setPersistenceError(''))
        .catch((error) =>
          setPersistenceError(
            error instanceof Error ? error.message : 'Changes could not be saved to this device.',
          ),
        );
    }, 350);
    return () => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    };
  }, [state, loaded]);

  useEffect(() => {
    const flush = () => {
      if (!current.current || !loaded || restoring.current) return;
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      void saveState(current.current)
        .then(() => setPersistenceError(''))
        .catch((error) =>
          setPersistenceError(
            error instanceof Error
              ? error.message
              : 'Export a backup before closing; device storage is unavailable.',
          ),
        );
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
      else {
        const nextDate = localDate();
        if (nextDate !== date) {
          setDate(nextDate);
          const value = current.current;
          if (value?.experience) {
            const next = food.ensureDay(value, nextDate);
            current.current = next;
            setState(next);
          }
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
    };
  }, [loaded, date]);

  useEffect(() => {
    if (!notice) return;
    const lasting = undoLogId || canUndo || noticeNext || noticeIsError;
    const timer = window.setTimeout(() => setNotice(''), lasting ? 12000 : 6500);
    return () => window.clearTimeout(timer);
  }, [notice, noticeIsError, undoLogId, canUndo, noticeNext]);

  const dispatch = (action: MealbookAction): boolean => {
    try {
      if (restoring.current)
        throw new Error('Your backup is restoring. Please wait before making another change.');
      const value = current.current;
      if (!value?.experience) throw new Error('Your recipe book is still opening.');
      const experience = value.experience;
      switch (action.type) {
        case 'NAVIGATE':
          setNotice('');
          setCookSessionId(null);
          setSelectedRecipeId(null);
          navigate(action.page);
          return true;
        case 'OPEN_RECIPE':
          setSelectedIntent(action.intent ?? 'view');
          setSelectedBatchId(action.batchId ?? null);
          setSelectedRecipeId(action.recipeId);
          return true;
        case 'CLOSE_RECIPE':
          setSelectedRecipeId(null);
          return true;
        case 'SET_FILTERS':
          setFilters(action.filters);
          return true;
        case 'RUN':
          run(action.command);
          if (action.done) announce(action.done);
          return true;
        case 'DO': {
          try {
            for (const command of action.commands) run(command);
          } catch (error) {
            // Half a gesture is not a change anyone asked for.
            if (current.current !== value) keep(value);
            throw error;
          }
          lastGesture.current = { before: value, after: current.current! };
          announce(action.done, false, null, action.next ?? null);
          setCanUndo(true);
          return true;
        }
        case 'UNDO': {
          const last = lastGesture.current;
          lastGesture.current = null;
          if (!last || last.after !== current.current)
            throw new Error('Something else changed since, so this can no longer be undone.');
          keep(last.before);
          record.current = { ...record.current, revision: record.current.revision + 1 };
          announce('Undone.');
          return true;
        }
        case 'CHOOSE_TODAY':
          run({
            type: 'today.choose',
            recipeId: action.recipeId,
            batchId: action.batchId,
            useId: action.useId,
            slot: action.slot,
          });
          setSelectedRecipeId(null);
          navigate('today');
          return true;
        case 'NEXT_MEAL':
          run({ type: 'today.next', slot: action.slot, time: action.time });
          return true;
        case 'START_COOK': {
          const { result } = run({
            type: 'cook.start',
            sessionId: makeId('cook'),
            recipeId: action.recipeId,
            sourceServings: action.sourceServings,
            sourceYield: action.sourceYield,
            weekId: action.weekId,
            choiceId: action.choiceId,
            extraBatch: action.extraBatch,
            intentId: action.extraBatch ? makeId('oneoff') : undefined,
            slot: action.slot,
            ahead: action.ahead,
          });
          cookReturn.current = page;
          cookReturnRecipe.current = selectedRecipeId;
          setCookSessionId(result.sessionId);
          setSelectedIntent('view');
          setSelectedRecipeId(null);
          if (result.resumed) announce('Picking up where you left off.');
          return true;
        }
        case 'OPEN_COOK':
          if (!experience.sessions.some((item) => item.id === action.sessionId && !item.finishedAt))
            throw new Error('That cooking session is already finished.');
          cookReturn.current = page;
          cookReturnRecipe.current = null;
          setSelectedRecipeId(null);
          setCookSessionId(action.sessionId);
          return true;
        case 'UPDATE_COOK':
          run({ type: 'cook.update', sessionId: action.sessionId, patch: action.patch });
          return true;
        case 'FINISH_COOK': {
          const batchId = makeId('batch');
          run({
            type: 'cook.finish',
            sessionId: action.sessionId,
            batchId,
            actualYield: action.actualYield,
            yieldUnit: action.yieldUnit,
            storage: action.storage,
            storageNotes: action.storageNotes,
            reheatNotes: action.reheatNotes,
            preparedSourceServings: action.preparedSourceServings,
            elapsedMinutes: action.elapsedMinutes,
            rememberTiming: action.rememberTiming,
            rememberPortion: action.rememberPortion,
          });
          setCookSessionId(null);
          navigate('today');
          const stock =
            experience.kitchen.length > 0 &&
            current.current!.experience!.batches.some((batch) => batch.id === batchId)
              ? run({ type: 'kitchen.useForBatch' as const, batchId }).result
              : { used: [], check: [] };
          announce(
            [
              'Food is ready. Nothing is logged until you confirm what you ate.',
              stock.used.length ? `Taken off your kitchen list: ${stock.used.join(', ')}.` : '',
              stock.check.length ? `Check how much is left: ${stock.check.join(', ')}.` : '',
            ]
              .filter(Boolean)
              .join(' '),
          );
          return true;
        }
        case 'EXIT_COOK':
          setCookSessionId(null);
          navigate(cookReturn.current);
          if (cookReturnRecipe.current)
            window.setTimeout(() => setSelectedRecipeId(cookReturnRecipe.current), 0);
          return true;
        case 'EAT_OPEN': {
          if (eatingRef.current?.batchId === action.batchId) return true;
          const batch = experience.batches.find((item) => item.id === action.batchId);
          if (!batch) throw new Error('That prepared batch could not be found.');
          const available = food.availableUnits(value, batch.id);
          if (available <= 0) throw new Error('There are no portions left in this batch.');
          const slot =
            action.slot ??
            dayPlan(value, date).meals.find((meal) => meal.context.batch?.id === batch.id)?.time
              .slot ??
            experience.preferredSlot;
          const today = food.today(value, date, slot);
          const useWeek = experience.weeks.find((week) =>
            week.uses.some((use) => use.id === action.useId),
          );
          const use = useWeek?.uses.find((item) => item.id === action.useId);
          const plannedChoice = useWeek?.choices.find((item) => item.id === use?.choiceId);
          const compatibleUseId =
            plannedChoice?.readyBatchId === batch.id && use?.date === date && use.slot === slot
              ? action.useId
              : undefined;
          if (
            today.choice?.recipeId !== batch.recipeId ||
            today.choice.batchId !== batch.id ||
            today.choice.logId !== null ||
            today.choice.useId !== (compatibleUseId ?? null)
          ) {
            run({
              type: 'today.choose',
              recipeId: batch.recipeId,
              batchId: batch.id,
              useId: compatibleUseId,
              slot,
            });
          }
          const profile = experience.recipeProfiles[batch.recipeId];
          const plannedActualUnits =
            compatibleUseId && profile?.portionSizeConfirmed && use && plannedChoice
              ? (use.portions * plannedChoice.sourceUnitsPerPortion * batch.actualYield) /
                batch.preparedSourceServings
              : null;
          const units = plannedActualUnits ?? action.units ?? Math.min(1, available);
          const request: EatRequest = {
            batchId: batch.id,
            logId: makeId('eaten'),
            units: Math.min(units, available),
            useId: compatibleUseId ?? null,
            slot,
          };
          eatingRef.current = request;
          setEating(request);
          return true;
        }
        case 'EAT_CANCEL':
          eatingRef.current = null;
          setEating(null);
          return true;
        case 'EAT_CONFIRM': {
          const request = eatingRef.current;
          if (!request) return false;
          run({
            type: 'food.consume',
            logId: request.logId,
            batchId: request.batchId,
            units: action.units,
            yours: action.yours,
            date: action.date,
            useId: request.useId,
            slot: request.slot,
          });
          eatingRef.current = null;
          setEating(null);
          announce('Portion logged and available food updated.', false, request.logId);
          return true;
        }
        case 'UNDO_LOG': {
          const { result } = run({ type: 'food.undo', logId: action.logId });
          announce(
            result.linkedToBatch
              ? 'Undone. The log and available portions are restored.'
              : 'Food log removed. Unrelated prepared portions are unchanged.',
          );
          return true;
        }
        case 'UPDATE_PROFILE':
          run({ type: 'recipe.setProfile', recipeId: action.recipeId, profile: action.profile });
          announce('Your recipe preferences are saved.');
          return true;
        case 'UPDATE_RECIPE': {
          const { result } = run({
            type: 'recipe.update',
            recipe: action.recipe,
            nutritionConfirmed: action.nutritionConfirmed,
          });
          announce(
            result.nutritionReset
              ? 'Recipe updated. Review nutrition for the new ingredients; existing cooked food and logs are unchanged.'
              : 'Recipe updated.',
          );
          return true;
        }
        case 'ADD_RECIPE':
          run({ type: 'recipe.add', recipe: action.recipe });
          announce('Recipe added to your book.');
          return true;
        case 'SELECT_WEEK':
          run({ type: 'week.select', weekId: action.weekId });
          return true;
        case 'LOCK_CHOICE':
          run({ type: 'week.lockChoice', choiceId: action.choiceId, locked: action.locked });
          return true;
        case 'CHANGE_PORTIONS':
          run({
            type: 'week.changePortions',
            choiceId: action.choiceId,
            portions: action.portions,
          });
          return true;
        case 'PREVIEW_SWAP': {
          const preview: SwapPreview = previewSwap(value, action.request, date);
          swapRef.current = preview;
          setSwapPreview(preview);
          return true;
        }
        case 'APPLY_SWAP': {
          const preview = swapRef.current;
          if (!preview) return false;
          run({ type: 'week.swap', request: preview.request });
          swapRef.current = null;
          setSwapPreview(null);
          announce('Recipe swapped. Your shopping list is updated.');
          return true;
        }
        case 'CANCEL_SWAP':
          swapRef.current = null;
          setSwapPreview(null);
          return true;
        case 'SHOP_RECIPE': {
          const { result } = run({
            type: 'shop.addRecipe',
            intentId: makeId('oneoff'),
            recipeId: action.recipeId,
            sourceServings: action.sourceServings,
            sourceYield: action.sourceYield,
          });
          setSelectedRecipeId(null);
          navigate('shopping');
          announce(
            result.alreadyInWeek
              ? 'This recipe is already in your week, so its shopping amounts did not change.'
              : 'Added to your shopping list.',
          );
          return true;
        }
        case 'REMOVE_SHOP_INTENT':
          run({ type: 'shop.removeIntent', intentId: action.intentId });
          return true;
        case 'COVER_ITEM':
          run({
            type: 'shop.cover',
            purchaseId: makeId('purchase'),
            itemKey: action.itemKey,
            kind: action.kind,
            quantity: action.quantity,
          });
          return true;
        case 'MATCH_PURCHASE':
          run({
            type: 'shop.match',
            matchId: makeId('match'),
            names: action.names,
            purchaseName: action.purchaseName,
            prepNote: action.prepNote,
          });
          announce('These now show as one item to buy. The recipes themselves did not change.');
          return true;
        case 'SET_AISLE':
          run({ type: 'shop.setAisle', itemKey: action.itemKey, aisle: action.aisle });
          return true;
        case 'ADD_MANUAL_ITEM':
          run({
            type: 'shop.addManual',
            itemId: makeId('manual'),
            name: action.name,
            quantityText: action.quantityText,
          });
          return true;
        case 'TOGGLE_MANUAL_ITEM':
          run({ type: 'shop.toggleManual', itemId: action.id });
          return true;
        case 'REMOVE_MANUAL_ITEM':
          run({ type: 'shop.removeManual', itemId: action.id });
          return true;
        case 'ADD_RECIPE_LOG': {
          const { result } = run({
            type: 'log.addRecipe',
            logId: makeId('log'),
            recipeId: action.recipeId,
            servings: action.servings,
            date: action.date,
          });
          announce('Food logged. Your ready food is unchanged.', false, result.logId);
          return true;
        }
        case 'ADD_MANUAL_LOG': {
          const { result } = run({ type: 'log.addManual', entry: action.entry });
          if (result.duplicate) return true;
          announce('Food logged.', false, action.entry.id);
          return true;
        }
        case 'SET_TARGETS':
          run({ type: 'targets.set', targets: action.targets });
          return true;
        case 'EXPORT_CALENDAR': {
          const week = activeWeek(value);
          if (!week) throw new Error('Plan a week first.');
          downloadCalendar(weekCalendar(value, week), `meals-${week.weekStart}.ics`)
            .then(() =>
              announce('Saved. Open the file, or import it in Google Calendar’s settings.'),
            )
            .catch((error) =>
              announce(
                error instanceof Error ? error.message : 'The calendar file could not be saved.',
                true,
              ),
            );
          return true;
        }
        case 'EXPORT_BACKUP':
          downloadJson(value, `mealbook-backup-${date}.json`).catch((error) =>
            announce(
              error instanceof Error ? error.message : 'The backup could not be saved.',
              true,
            ),
          );
          return true;
      }
    } catch (error) {
      announce(
        error instanceof Error ? error.message : 'This change could not be completed.',
        true,
      );
      return false;
    }
  };

  const readJson = async (file: File): Promise<unknown> => {
    if (!(file.type === 'application/json' || file.name.toLowerCase().endsWith('.json')))
      throw new Error('Choose a JSON file.');
    if (!recipeJsonFileFits(file.size)) throw new Error(RECIPE_JSON_SIZE_MESSAGE);
    try {
      return JSON.parse(await file.text());
    } catch {
      throw new Error('That file is not valid JSON.');
    }
  };
  const restore = async (file: File) => {
    const restored = validateState(await readJson(file));
    if (
      !(await ask({
        title: 'Restore this backup?',
        body: 'It replaces the recipes, weeks, ready food, shopping, targets and food history on this device.',
        confirmLabel: 'Restore and replace',
      }))
    )
      throw new Error('Restore cancelled.');
    const migrated = food.ensureState(restored);
    const next = food.ensureDay(migrated, date);
    saveGeneration.current += 1;
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    restoring.current = true;
    try {
      await saveState(next);
    } finally {
      restoring.current = false;
    }
    current.current = next;
    // The restored book replaces this one: earlier operations no longer apply to it.
    record.current = { ledger: emptyLedger(), revision: record.current.revision + 1 };
    setState(next);
    setLoadError('');
    setLoaded(true);
    setCookSessionId(null);
    eatingRef.current = null;
    setEating(null);
    swapRef.current = null;
    setSwapPreview(null);
    announce('Backup restored on this device.');
  };
  const importBank = async (file: File) => {
    const imported = validateRecipes(await readJson(file));
    const value = current.current;
    if (!value) throw new Error('Your recipe book is not open yet.');
    const currentIds = new Set(value.recipes.map((recipe) => recipe.id));
    const overlapping = imported.filter((recipe) => currentIds.has(recipe.id));
    if (
      overlapping.length &&
      !(await ask({
        title: `Replace ${overlapping.length} recipe${overlapping.length === 1 ? '' : 's'} you already have?`,
        body: 'The versions in this file replace the ones in your book. Ready food and food history keep the recipe they were made with.',
        confirmLabel: 'Replace and import',
      }))
    )
      throw new Error('Import cancelled.');
    run({ type: 'recipe.import', recipes: imported });
    announce('Recipes imported into your book.');
  };
  const openExistingSource = (videoId: string): boolean => {
    const recipe = current.current?.recipes.find((item) => {
      if (item.id === `youtube:${videoId}`) return true;
      try {
        return Boolean(item.sourceUrl && parseYouTubeReference(item.sourceUrl).videoId === videoId);
      } catch {
        return false;
      }
    });
    if (!recipe) return false;
    navigate('recipes');
    // Hash navigation clears previous overlays. Keep this selected recipe after
    // the navigation event, without forcing another book search.
    window.setTimeout(() => setSelectedRecipeId(recipe.id), 0);
    announce('This source is already in your book. Your saved version is unchanged.');
    return true;
  };

  const model = useMemo<MealbookModel | null>(() => {
    if (!state?.experience) return null;
    const week = activeWeek(state);
    const listWeek = shoppingWeek(state, date);
    const shopping: PurchaseList = purchases.buildList(state, listWeek);
    const legacyManual = listWeek?.legacyPlanId
      ? (state.manualShopping[listWeek.legacyPlanId] ?? [])
      : [];
    const selectedBatch = selectedRecipeId
      ? (state.experience.batches.find((batch) => batch.id === selectedBatchId) ?? null)
      : null;
    const manualIds = new Set(state.experience.manualItems.map((item) => item.id));
    shopping.items = shopping.items.filter(
      (item) => !item.intentionIds.some((id) => manualIds.has(id)),
    );
    return {
      state,
      page,
      date,
      day: dayPlan(state, date),
      week,
      shopping,
      shoppingWeek: listWeek,
      cookSession:
        state.experience.sessions.find((session) => session.id === cookSessionId) ?? null,
      selectedRecipe:
        selectedBatch?.recipeSnapshot ??
        (selectedRecipeId
          ? (state.recipes.find((recipe) => recipe.id === selectedRecipeId) ?? null)
          : null),
      selectedIntent,
      selectedBatch,
      eating,
      swapPreview,
      filters,
      initialSharedUrl: shared.url,
      notice,
      noticeIsError,
      undoLogId,
      canUndo,
      noticeNext,
      persistenceError,
      manualItems: [...state.experience.manualItems, ...legacyManual],
    };
  }, [
    state,
    page,
    date,
    cookSessionId,
    selectedRecipeId,
    selectedBatchId,
    selectedIntent,
    eating,
    swapPreview,
    filters,
    shared.url,
    notice,
    noticeIsError,
    undoLogId,
    canUndo,
    noticeNext,
    persistenceError,
  ]);

  return { loaded, loadError, model, dispatch, restore, importBank, openExistingSource };
}
