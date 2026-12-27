import type { AppState, MealType, TimeFilter } from './types';
import type {
  BatchPlanRequest,
  BatchWeek,
  CookingSession,
  CookingWindow,
  DailyChoice,
  FoodStorage,
  PurchaseItem,
  PurchaseList,
  RecipeProfile,
  SwapRequest,
  TodayContext,
} from './experience-types';

export interface ExperienceEngine {
  ensureState(state: AppState): AppState;
  ensureToday(state: AppState, date: string, slot: MealType): AppState;
  today(state: AppState, date: string, slot: MealType): TodayContext;
  chooseToday(
    state: AppState,
    date: string,
    slot: MealType,
    recipeId: string,
    context?: { batchId?: string; useId?: string },
  ): AppState;
  /** Fills every meal of the household's day that has nothing chosen yet. */
  ensureDay(state: AppState, date: string): AppState;
  setPortions(state: AppState, date: string, slot: MealType, portions: number): AppState;
  nextMeal(state: AppState, date: string, slot: MealType, time?: TimeFilter): AppState;
  /** Starts a batch that is not one of today's meals. */
  startAhead(
    state: AppState,
    recipeId: string,
    sourceServings: number,
    context: { id: string; weekId: string | null },
  ): AppState;
  startCook(
    state: AppState,
    recipeId: string,
    sourceServings: number,
    context: {
      id: string;
      date: string;
      slot: MealType;
      sourceYield?: number;
      weekId?: string;
      choiceId?: string;
    },
  ): AppState;
  updateCook(
    state: AppState,
    sessionId: string,
    patch: Partial<Pick<CookingSession, 'stepIndex' | 'checkedIngredientIds' | 'timers'>>,
  ): AppState;
  finishCook(
    state: AppState,
    sessionId: string,
    input: {
      id: string;
      actualYield: number;
      yieldUnit: string;
      storage: FoodStorage;
      storageNotes: string;
      reheatNotes: string;
      preparedSourceServings?: number;
      /** Confirmed start-to-ready minutes for this cook; stored on the recipe profile only when `rememberTiming` is true. */
      elapsedMinutes?: number | null;
      rememberTiming?: boolean;
      /** The person confirmed that one unit of this cook (`yieldUnit`) is one meal. */
      rememberPortion?: boolean;
    },
  ): AppState;
  availableUnits(state: AppState, batchId: string): number;
  consume(
    state: AppState,
    batchId: string,
    units: number,
    date: string,
    logId: string,
    context?: { dailyChoiceId?: string; useId?: string; yours?: number },
  ): AppState;
  undoConsumption(state: AppState, logId: string): AppState;
  updateProfile(state: AppState, recipeId: string, profile: RecipeProfile): AppState;
}
export interface BatchPlanningAPI {
  proposeWeek(state: AppState, request: BatchPlanRequest, id: string): BatchWeek;
  rerollWeek(state: AppState, week: BatchWeek, request: BatchPlanRequest): BatchWeek;
  changePortions(state: AppState, week: BatchWeek, choiceId: string, portions: number): BatchWeek;
  changeUse(
    state: AppState,
    week: BatchWeek,
    useId: string,
    patch: { date?: string; slot?: MealType; skipped?: boolean },
  ): BatchWeek;
  /** Changes how many eat one planned meal; its batch and groceries grow or shrink to match. */
  changeUsePortions(state: AppState, week: BatchWeek, useId: string, portions: number): BatchWeek;
  assignWindow(
    state: AppState,
    week: BatchWeek,
    choiceId: string,
    windowId: string | null,
  ): BatchWeek;
  addWindow(state: AppState, week: BatchWeek, window: CookingWindow): BatchWeek;
  removeWindow(state: AppState, week: BatchWeek, windowId: string): BatchWeek;
  moveWindow(
    state: AppState,
    week: BatchWeek,
    windowId: string,
    patch: { date: string; startTime: string; availableMinutes: number },
  ): BatchWeek;
  swap(state: AppState, week: BatchWeek, request: SwapRequest): BatchWeek;
  /** An empty week for the household's meals, to fill by hand. */
  startWeek(state: AppState, weekStart: string, id: string, days?: number): BatchWeek;
  /** Suggestions for the meals still open; everything already in the week stays as it is. */
  fillWeek(state: AppState, week: BatchWeek): BatchWeek;
  /** Puts a recipe on one meal, replacing what was there. A batch of it still to cook grows. */
  placeRecipe(
    state: AppState,
    week: BatchWeek,
    recipeId: string,
    date: string,
    slot: MealType,
  ): BatchWeek;
  /** Takes one meal off the plan, with the portions that were to be cooked for it. */
  clearUse(state: AppState, week: BatchWeek, useId: string): BatchWeek;
  addRecipe(
    state: AppState,
    week: BatchWeek | null,
    recipeId: string,
    sourceServings: number,
    portions: number,
    id: string,
    date: string,
  ): BatchWeek;
}
export interface PurchasePlanningAPI {
  buildList(state: AppState, week?: BatchWeek | null): PurchaseList;
  addIntent(
    state: AppState,
    recipeId: string,
    sourceServings: number,
    id: string,
    sourceYield?: number,
  ): AppState;
  cover(
    state: AppState,
    item: PurchaseItem,
    input: { kind: 'owned' | 'bought' | 'clear'; quantity?: number },
    id: string,
  ): AppState;
  approveMatch(
    state: AppState,
    names: string[],
    purchaseName: string,
    prepNote: string,
    id: string,
  ): AppState;
}
