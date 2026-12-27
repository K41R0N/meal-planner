import type { AppState, Filters, ManualShoppingItem, Recipe } from '@domain/types';
import type { DayPlan } from '@domain/day';
import type {
  BatchWeek,
  CookingSession,
  EatRequest,
  MealbookAction,
  MealbookPage,
  PreparedBatch,
  PurchaseList,
  RecipeProfile,
  SwapPreview,
} from '@domain/experience-types';

export interface MealbookModel {
  state: AppState;
  page: MealbookPage;
  date: string;
  /** Today's meals by time, and any meal prep to cook. */
  day: DayPlan;
  week: BatchWeek | null;
  shopping: PurchaseList;
  /** The week the shopping list belongs to. It stays put while another week is drafted. */
  shoppingWeek: BatchWeek | null;
  cookSession: CookingSession | null;
  selectedRecipe: Recipe | null;
  selectedIntent: 'view' | 'cook' | 'week';
  selectedBatch: PreparedBatch | null;
  eating: EatRequest | null;
  swapPreview: SwapPreview | null;
  filters: Filters;
  initialSharedUrl: string | null;
  notice: string;
  noticeIsError: boolean;
  undoLogId: string | null;
  /** The last gesture can be taken back, as long as nothing else has changed since. */
  canUndo: boolean;
  /** Where the work continues after what the notice says. */
  noticeNext: { label: string; page: MealbookPage } | null;
  persistenceError: string;
  manualItems: ManualShoppingItem[];
}
export interface MealbookUIProps {
  model: MealbookModel;
  dispatch: (action: MealbookAction) => boolean;
  onRestore: (file: File) => Promise<void>;
  onBankImport: (file: File) => Promise<void>;
  onOpenExistingSource: (videoId: string) => boolean;
}
export const defaultRecipeProfile = (): RecipeProfile => ({
  yieldUnit: 'recipe serving',
  sourceUnitsPerPortion: 1,
  portionSizeConfirmed: false,
  activeMinutes: null,
  elapsedMinutes: null,
  reheatMinutes: null,
  equipment: [],
  equipmentConfirmed: false,
  reheatNotes: '',
  notes: '',
});
