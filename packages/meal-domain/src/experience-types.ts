import type {
  ConsumptionEntry,
  Filters,
  ManualShoppingItem,
  MealType,
  Nutrition,
  Recipe,
  TimeFilter,
} from './types';
import type { ApplicationCommand } from './application-contracts';

export type FoodStorage = 'unconfirmed' | 'fridge' | 'freezer' | 'other';
/** A time of day the household eats. One entry per meal type; the hours are the household's own. */
export interface MealTime {
  slot: MealType;
  name: string;
  startTime: string;
  minutes: number;
  /** 0 is Sunday, 6 is Saturday. */
  weekdays: number[];
}
/** What every suggested week starts from, so planning one needs no questions. */
export interface PlanningHabits {
  /** How many different recipes in seven days. */
  recipes: number;
  /** The longest recipe to suggest, or null for any. */
  time: TimeFilter | null;
  /** Weekly times set aside to cook ahead. */
  prep: Array<{ weekday: number; startTime: string; minutes: number }>;
  /** Plan food that is already cooked before cooking more. */
  useReady: boolean;
}
export interface Household {
  people: number;
  mealTimes: MealTime[];
  /** Absent until the person changes one; `planningHabits` fills in the usual ones. */
  planning?: PlanningHabits;
}
/** `never` keeps recipes with the ingredient out of the book and plans; `staple` is always at home. */
export interface IngredientRule {
  id: string;
  name: string;
  rule: 'never' | 'staple';
  addedAt: string;
}
export type KitchenPlace = 'fridge' | 'freezer' | 'pantry';
export interface KitchenItem {
  id: string;
  name: string;
  quantity: number | null;
  unit: string | null;
  place: KitchenPlace;
  /** Date the person wrote down. Never worked out by the app. */
  useBy: string | null;
  note: string;
  updatedAt: string;
}
export type RecipeFrequency = 'more' | 'normal' | 'less' | 'never';
export interface RecipeRating {
  stars: number | null;
  /** How often the planner should pick it; `never` takes it off the list until put back. */
  frequency: RecipeFrequency;
  updatedAt: string;
}
export interface CookingWindow {
  id: string;
  date: string;
  startTime: string;
  availableMinutes: number;
}
export interface RecipeProfile {
  yieldUnit: string;
  sourceUnitsPerPortion: number;
  portionSizeConfirmed: boolean;
  activeMinutes: number | null;
  elapsedMinutes: number | null;
  reheatMinutes: number | null;
  equipment: string[];
  equipmentConfirmed: boolean;
  reheatNotes: string;
  notes: string;
  /** Recipe-serving amount that `elapsedMinutes` was measured or entered for; absent or null means the published recipe amount. */
  timingSourceServings?: number | null;
  /** When `elapsedMinutes` came from a finished cooking session; absent or null means it was entered by hand. */
  timingObservedAt?: string | null;
  /** When the confirmed portion size (`yieldUnit`, `sourceUnitsPerPortion`) came from a finished cook; absent or null means it was entered by hand. */
  portionObservedAt?: string | null;
}
export interface CookingTimer {
  id: string;
  label: string;
  durationSeconds: number;
  endsAt: number | null;
  remainingSeconds: number;
}
export interface CookingSession {
  id: string;
  recipeId: string;
  recipeSnapshot: Recipe;
  sourceServings: number;
  stepIndex: number;
  checkedIngredientIds: string[];
  timers: CookingTimer[];
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  weekId: string | null;
  choiceId: string | null;
}
export interface PreparedBatch {
  id: string;
  sessionId: string;
  recipeId: string;
  recipeSnapshot: Recipe;
  preparedSourceServings: number;
  actualYield: number;
  yieldUnit: string;
  nutritionPerUnit: Nutrition;
  madeAt: string;
  storage: FoodStorage;
  storageNotes: string;
  reheatNotes: string;
  weekId: string | null;
  choiceId: string | null;
}
export interface DailyChoice {
  id: string;
  date: string;
  slot: MealType;
  recipeId: string;
  origin: 'week' | 'pinned' | 'book' | 'ready';
  useId: string | null;
  batchId: string | null;
  sessionId: string | null;
  logId: string | null;
  /** Portions wanted for this meal when it is not the usual number. */
  portions?: number;
}
export interface BatchChoice {
  id: string;
  recipeId: string;
  sourceServings: number;
  portions: number;
  sourceUnitsPerPortion: number;
  windowId: string | null;
  locked: boolean;
  readyBatchId: string | null;
  reuseReady: boolean;
  shoppingIntentId: string | null;
  explanations: string[];
  /** `estimated` uses the recipe's stated or estimated time; `confirmed` uses your own timed cook. */
  timingFit: 'confirmed' | 'estimated' | 'unknown' | 'over_budget';
}
export interface BatchUse {
  id: string;
  choiceId: string;
  date: string;
  slot: MealType;
  portions: number;
  locked: boolean;
  skipped: boolean;
}
export interface BatchWeek {
  id: string;
  label: string;
  weekStart: string;
  days: number;
  people: number;
  slots: MealType[];
  windows: CookingWindow[];
  choices: BatchChoice[];
  uses: BatchUse[];
  confirmed: boolean;
  createdAt: string;
  legacyPlanId: string | null;
}
export interface ShoppingIntent {
  id: string;
  recipeId: string;
  recipeSnapshot: Recipe;
  sourceServings: number;
  createdAt: string;
  fulfilled: boolean;
}
export interface PurchaseMatch {
  id: string;
  names: string[];
  purchaseName: string;
  prepNote: string;
  confirmedAt: string;
}
export interface GroceryCoverage {
  ownedQuantity: number | null;
  boughtQuantity: number | null;
  ownedUnspecified: boolean;
  boughtUnspecified: boolean;
  requiredAtCheck: number | null;
  intentionIds: string[];
  scopeId: string;
  updatedAt: string;
}
export interface PurchaseRecord {
  id: string;
  itemKey: string;
  name: string;
  quantity: number | null;
  unit: string | null;
  intentionIds: string[];
  scopeId: string;
  purchasedAt: string;
}
export interface BatchPlanRequest {
  weekStart: string;
  days: number;
  people: number;
  slots: MealType[];
  distinctRecipes: number;
  targetPortions: number;
  windows: CookingWindow[];
  filters: Filters;
  strictTiming: boolean;
  reuseReady: boolean;
  reuseOneOffs: boolean;
}
export interface ExperienceState {
  version: 1;
  dailyChoices: DailyChoice[];
  sessions: CookingSession[];
  batches: PreparedBatch[];
  weeks: BatchWeek[];
  activeWeekId: string | null;
  oneOffs: ShoppingIntent[];
  recipeProfiles: Record<string, RecipeProfile>;
  purchaseMatches: PurchaseMatch[];
  groceryCoverage: Record<string, GroceryCoverage>;
  purchases: PurchaseRecord[];
  manualItems: ManualShoppingItem[];
  lastPlanRequest: BatchPlanRequest | null;
  groceryChanges: Record<string, string>;
  aisleOverrides: Record<string, string>;
  preferredSlot: MealType;
  household: Household;
  ingredientRules: IngredientRule[];
  kitchen: KitchenItem[];
  ratings: Record<string, RecipeRating>;
  /** Which edition of the supplied recipe bank this book was last matched to. */
  libraryEdition: number;
}
export interface TodayContext {
  choice: DailyChoice | null;
  recipe: Recipe | null;
  session: CookingSession | null;
  batch: PreparedBatch | null;
  availableUnits: number;
  use: BatchUse | null;
  status: 'uncooked' | 'cooking' | 'ready' | 'eaten' | 'empty';
  reason: string;
  /** How many portions this meal is for. */
  portions: number;
  /** What to cook: this meal, plus any other days its batch covers. */
  plannedSourceServings: number;
}
export interface PurchaseContribution {
  intentionId: string;
  recipeId: string;
  recipeName: string;
  quantity: number | null;
  sourceText: string;
  prepNote: string;
}
export interface PurchaseItem {
  key: string;
  name: string;
  aisle: string;
  quantity: number | null;
  unit: string | null;
  displayQuantity: string;
  remainingQuantity: number | null;
  remainingText: string;
  covered: boolean;
  needsReview: boolean;
  changedFrom: string | null;
  coverage: GroceryCoverage | null;
  /** What the kitchen list and staples say; never counted as a confirmed purchase. */
  atHome: { kind: 'staple' | 'enough' | 'some'; text: string } | null;
  contributions: PurchaseContribution[];
  intentionIds: string[];
  notes: string[];
}
export interface PurchaseList {
  scopeId: string;
  items: PurchaseItem[];
  shared: PurchaseItem[];
  excluded: PurchaseItem[];
  matches: Array<{ names: string[]; purchaseName: string; prepNote: string }>;
}
export interface EatRequest {
  batchId: string;
  logId: string;
  units: number;
  useId: string | null;
  /** The meal it was opened from, if any. */
  slot?: MealType;
}
export interface SwapRequest {
  scope: 'batch' | 'meal';
  weekId: string;
  targetId: string;
  recipeId: string;
}
export interface SwapPreview {
  request: SwapRequest;
  proposedWeek: BatchWeek;
  changes: Array<{ name: string; before: string; after: string }>;
}
export type MealbookPage =
  | 'today'
  | 'week'
  | 'recipes'
  | 'shopping'
  | 'kitchen'
  | 'log'
  | 'settings'
  | 'import';
export type MealbookAction =
  | { type: 'NAVIGATE'; page: MealbookPage }
  | { type: 'OPEN_RECIPE'; recipeId: string; intent?: 'view' | 'cook' | 'week'; batchId?: string }
  | { type: 'CLOSE_RECIPE' }
  | { type: 'SET_FILTERS'; filters: Filters }
  | { type: 'CHOOSE_TODAY'; recipeId: string; batchId?: string; useId?: string; slot?: MealType }
  | { type: 'NEXT_MEAL'; slot?: MealType; time?: TimeFilter }
  | {
      type: 'START_COOK';
      recipeId: string;
      sourceServings: number;
      sourceYield?: number;
      weekId?: string;
      choiceId?: string;
      extraBatch?: boolean;
      slot?: MealType;
      /** Meal prep for later: today's meals stay as they are. */
      ahead?: boolean;
    }
  | {
      type: 'UPDATE_COOK';
      sessionId: string;
      patch: Partial<Pick<CookingSession, 'stepIndex' | 'checkedIngredientIds' | 'timers'>>;
    }
  | {
      type: 'FINISH_COOK';
      sessionId: string;
      actualYield: number;
      yieldUnit: string;
      storage: FoodStorage;
      storageNotes: string;
      reheatNotes: string;
      preparedSourceServings?: number;
      elapsedMinutes?: number | null;
      rememberTiming?: boolean;
      rememberPortion?: boolean;
    }
  | { type: 'OPEN_COOK'; sessionId: string }
  | { type: 'EXIT_COOK' }
  | { type: 'EAT_OPEN'; batchId: string; units?: number; useId?: string; slot?: MealType }
  | { type: 'EAT_CANCEL' }
  | { type: 'EAT_CONFIRM'; units: number; yours?: number; date: string }
  | { type: 'UNDO_LOG'; logId: string }
  | { type: 'UPDATE_PROFILE'; recipeId: string; profile: RecipeProfile }
  | { type: 'UPDATE_RECIPE'; recipe: Recipe; nutritionConfirmed?: boolean }
  | { type: 'ADD_RECIPE'; recipe: Recipe }
  | { type: 'SELECT_WEEK'; weekId: string }
  | { type: 'LOCK_CHOICE'; choiceId: string; locked: boolean }
  | { type: 'CHANGE_PORTIONS'; choiceId: string; portions: number }
  | { type: 'PREVIEW_SWAP'; request: SwapRequest }
  | { type: 'APPLY_SWAP' }
  | { type: 'CANCEL_SWAP' }
  | { type: 'SHOP_RECIPE'; recipeId: string; sourceServings: number; sourceYield?: number }
  | { type: 'REMOVE_SHOP_INTENT'; intentId: string }
  | { type: 'COVER_ITEM'; itemKey: string; kind: 'owned' | 'bought' | 'clear'; quantity?: number }
  | { type: 'MATCH_PURCHASE'; names: string[]; purchaseName: string; prepNote: string }
  | { type: 'SET_AISLE'; itemKey: string; aisle: string }
  | { type: 'ADD_MANUAL_ITEM'; name: string; quantityText: string }
  | { type: 'TOGGLE_MANUAL_ITEM'; id: string }
  | { type: 'REMOVE_MANUAL_ITEM'; id: string }
  | { type: 'ADD_RECIPE_LOG'; recipeId: string; servings: number; date: string }
  | { type: 'ADD_MANUAL_LOG'; entry: ConsumptionEntry }
  | { type: 'SET_TARGETS'; targets: Nutrition }
  /** Sends one shared application command as it is; `done` is the message shown afterwards. */
  | { type: 'RUN'; command: ApplicationCommand; done?: string }
  /**
   * One gesture of the person's, as one or more commands. The message names it and offers Undo and,
   * where there is an obvious next step, the page it happens on.
   */
  | {
      type: 'DO';
      commands: ApplicationCommand[];
      done: string;
      next?: { label: string; page: MealbookPage };
    }
  | { type: 'UNDO' }
  | { type: 'EXPORT_CALENDAR' }
  | { type: 'EXPORT_BACKUP' };
