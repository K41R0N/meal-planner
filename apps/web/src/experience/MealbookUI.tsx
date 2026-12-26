import {
  AlertCircle,
  BookOpen,
  CalendarDays,
  Check,
  ChefHat,
  ChevronDown,
  ExternalLink,
  Heart,
  ListChecks,
  Settings,
  ShoppingBasket,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import type { PreparedBatch, RecipeProfile } from '@domain/experience-types';
import { defaultRecipeProfile, type MealbookUIProps } from '../mealbook-contract';
import {
  allMacros,
  displayNumber,
  humanRole,
  localDate,
  macroLabels,
  macroUnits,
} from '../components/shared';
import './mealbook-ui.css';
import './surfaces.css';
import {
  AppDialog,
  DialogFeedbackContext,
  LabelledButton,
  RecipeVisual,
  cookTime,
  macroFacts,
} from './controls';
import { CookSurface } from './CookSurface';
import { countUnits, ingredientAmount } from './presentation';
import { EnhancedRecipeBook, RecipeEditForm, RecipeProfileForm } from './RecipeWorkspace';
import { EnhancedHistory } from './HistoryWorkspace';
import { ShoppingPage } from './ShopPage';
import { StartCookDialog } from './StartCookDialog';
import { KitchenTimers } from './timers';
import { TodayPage } from './TodayPage';
import { WeekCounts } from './WeekCounts';
import { WeekPage } from './WeekPage';

const RecipeImport = lazy(() =>
  import('../components/RecipeImport').then((module) => ({ default: module.RecipeImport })),
);

const NAV_ITEMS: Array<{
  page: 'today' | 'week' | 'recipes' | 'shopping';
  label: string;
  icon: typeof CalendarDays;
}> = [
  { page: 'today', label: 'Today', icon: UtensilsCrossed },
  { page: 'week', label: 'My week', icon: CalendarDays },
  { page: 'recipes', label: 'Recipe book', icon: BookOpen },
  { page: 'shopping', label: 'Shop', icon: ShoppingBasket },
];

function numberFrom(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function profileFor(
  recipeId: string,
  profiles: Record<string, RecipeProfile> | undefined,
): RecipeProfile {
  return profiles?.[recipeId] ?? defaultRecipeProfile();
}

function PrimaryNav({
  page,
  dispatch,
  variant = 'desktop',
}: Pick<MealbookUIProps, 'dispatch'> & {
  page: MealbookUIProps['model']['page'];
  variant?: 'desktop' | 'mobile';
}) {
  return (
    <nav
      className={variant === 'desktop' ? 'mb-rail__nav' : 'mb-mobile-nav'}
      aria-label="Primary navigation"
    >
      {NAV_ITEMS.map(({ page: itemPage, label, icon: Icon }) => (
        <button
          key={itemPage}
          type="button"
          className={page === itemPage ? 'is-active' : ''}
          aria-current={page === itemPage ? 'page' : undefined}
          onClick={() => dispatch({ type: 'NAVIGATE', page: itemPage })}
        >
          <Icon size={19} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}

const unitName = (batch: PreparedBatch | undefined): string => {
  const name = countUnits(2, batch?.yieldUnit ?? 'portion').slice(2);
  return name.slice(0, 1).toUpperCase() + name.slice(1);
};

function EatDialog({
  request,
  availableUnits,
  batch,
  dispatch,
}: {
  request: NonNullable<MealbookUIProps['model']['eating']>;
  availableUnits: number;
  batch?: PreparedBatch;
  dispatch: MealbookUIProps['dispatch'];
}) {
  const [units, setUnits] = useState(String(request.units));
  const [date, setDate] = useState(localDate());
  const submit = (event: FormEvent) => {
    event.preventDefault();
    dispatch({ type: 'EAT_CONFIRM', units: numberFrom(units, request.units), date });
  };
  return (
    <AppDialog open onClose={() => dispatch({ type: 'EAT_CANCEL' })} labelledBy="eat-confirm-title">
      <form className="mb-dialog__surface" onSubmit={submit}>
        <header>
          <h2 id="eat-confirm-title">Have a portion</h2>
          <button
            type="button"
            className="mb-icon-button"
            onClick={() => dispatch({ type: 'EAT_CANCEL' })}
            aria-label="Close"
          >
            <X size={19} />
          </button>
        </header>
        <p>
          {batch &&
            `${batch.recipeSnapshot.name}: ${countUnits(availableUnits, batch.yieldUnit)} left. `}
          {batch?.storage === 'freezer' &&
            (batch.reheatNotes
              ? `It is frozen. Your note: ${batch.reheatNotes}`
              : 'It is frozen, and you saved no defrosting or reheating note.')}
        </p>
        <div className="mb-two-fields">
          <label className="mb-field">
            <span>{unitName(batch)} eaten</span>
            <input
              type="number"
              min="0.0001"
              step="any"
              inputMode="decimal"
              max={availableUnits}
              value={units}
              onChange={(event) => setUnits(event.target.value)}
              required
            />
          </label>
          <label className="mb-field">
            <span>Date</span>
            <input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              required
            />
          </label>
        </div>
        <footer>
          <LabelledButton
            className="mb-button--quiet"
            onClick={() => dispatch({ type: 'EAT_CANCEL' })}
          >
            Not yet
          </LabelledButton>
          <LabelledButton type="submit">
            <Check size={17} /> I ate this
          </LabelledButton>
        </footer>
      </form>
    </AppDialog>
  );
}

const basisWords = (basis: string): string =>
  basis === 'per_serving'
    ? 'per serving'
    : basis === 'per_recipe'
      ? 'for the whole recipe'
      : 'without saying what amount they are for';

function RecipeDetail({ model, dispatch }: Pick<MealbookUIProps, 'model' | 'dispatch'>) {
  const recipe = model.selectedRecipe;
  const [editing, setEditing] = useState(false);
  const [addToWeek, setAddToWeek] = useState(false);
  const [startPrompt, setStartPrompt] = useState(false);
  const [sourceServings, setSourceServings] = useState(
    recipe?.baseServings ? String(recipe.baseServings) : '',
  );
  const [portions, setPortions] = useState('1');
  useEffect(() => {
    setEditing(false);
    setAddToWeek(model.selectedIntent === 'week');
    setStartPrompt(model.selectedIntent === 'cook' && recipe?.baseServings === null);
    setSourceServings(recipe?.baseServings ? String(recipe.baseServings) : '');
    setPortions(
      recipe?.baseServings
        ? String(
            recipe.baseServings /
              profileFor(recipe.id, model.state.experience?.recipeProfiles).sourceUnitsPerPortion,
          )
        : '1',
    );
    if (recipe && model.selectedIntent === 'cook' && recipe.baseServings !== null)
      dispatch({ type: 'START_COOK', recipeId: recipe.id, sourceServings: recipe.baseServings });
  }, [recipe?.id, model.selectedIntent, model.selectedBatch?.id]);
  if (!recipe) return null;
  const profile = profileFor(recipe.id, model.state.experience?.recipeProfiles);
  const sourceAmount = numberFrom(sourceServings, recipe.baseServings ?? 1);
  const startRecipeCooking = () => {
    if (recipe.baseServings === null) {
      setStartPrompt(true);
      return;
    }
    dispatch({ type: 'START_COOK', recipeId: recipe.id, sourceServings: sourceAmount });
  };
  return (
    <>
      <AppDialog
        open
        onClose={() => dispatch({ type: 'CLOSE_RECIPE' })}
        labelledBy="recipe-detail-title"
        className="mb-recipe-dialog"
      >
        <section className="mb-recipe-detail">
          <header className="mb-recipe-detail__header">
            <div>
              <h2 id="recipe-detail-title">{recipe.name}</h2>
              <p>{recipe.creatorCredit || recipe.sourceName || 'Personal recipe'}</p>
            </div>
            <button
              type="button"
              className="mb-icon-button"
              onClick={() => dispatch({ type: 'CLOSE_RECIPE' })}
              aria-label={`Close ${recipe.name}`}
            >
              <X size={20} />
            </button>
          </header>
          <div className="mb-recipe-detail__scroll">
            <RecipeVisual recipe={recipe} large />
            {model.selectedBatch ? (
              <div className="mb-recipe-detail__actions">
                <p className="mb-callout">
                  This is the recipe as you cooked it (
                  {countUnits(model.selectedBatch.actualYield, model.selectedBatch.yieldUnit)}).
                  Editing your book does not change it.
                </p>
                <LabelledButton
                  className="mb-button--quiet"
                  onClick={() => dispatch({ type: 'OPEN_RECIPE', recipeId: recipe.id })}
                >
                  Open the version in my book
                </LabelledButton>
              </div>
            ) : (
              <div className="mb-recipe-detail__actions">
                <LabelledButton onClick={startRecipeCooking}>
                  <ChefHat size={17} aria-hidden="true" /> Cook today
                </LabelledButton>
                <LabelledButton
                  className="mb-button--quiet"
                  onClick={() =>
                    dispatch({
                      type: 'SHOP_RECIPE',
                      recipeId: recipe.id,
                      sourceServings: sourceAmount,
                    })
                  }
                >
                  <ShoppingBasket size={17} aria-hidden="true" /> Shop for it
                </LabelledButton>
                <LabelledButton
                  className="mb-button--quiet"
                  aria-expanded={addToWeek}
                  onClick={() => setAddToWeek((value) => !value)}
                >
                  <CalendarDays size={17} aria-hidden="true" /> Add to my week
                </LabelledButton>
                <LabelledButton
                  className="mb-button--quiet"
                  aria-pressed={recipe.favorite}
                  onClick={() =>
                    dispatch({
                      type: 'UPDATE_RECIPE',
                      recipe: { ...recipe, favorite: !recipe.favorite },
                    })
                  }
                >
                  <Heart
                    size={17}
                    fill={recipe.favorite ? 'currentColor' : 'none'}
                    aria-hidden="true"
                  />{' '}
                  Favorite
                </LabelledButton>
              </div>
            )}
            {addToWeek && !model.selectedBatch && !editing && (
              <div className="mb-add-week">
                <div className="mb-two-fields mb-two-fields--always">
                  <label className="mb-field">
                    <span>Portions to plan</span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      inputMode="numeric"
                      value={portions}
                      onChange={(event) => setPortions(event.target.value)}
                    />
                  </label>
                  <label className="mb-field">
                    <span>Recipe servings to cook</span>
                    <input
                      type="number"
                      min="0.25"
                      step="any"
                      inputMode="decimal"
                      value={sourceServings}
                      onChange={(event) => setSourceServings(event.target.value)}
                    />
                  </label>
                </div>
                <LabelledButton
                  onClick={() =>
                    dispatch({
                      type: 'ADD_TO_WEEK',
                      recipeId: recipe.id,
                      sourceServings: numberFrom(sourceServings, recipe.baseServings ?? 1),
                      portions: numberFrom(portions, 1),
                    })
                  }
                >
                  Add it
                </LabelledButton>
              </div>
            )}
            {editing ? (
              <RecipeEditForm
                recipe={recipe}
                dispatch={dispatch}
                onClose={() => setEditing(false)}
              />
            ) : (
              <>
                <p className="mb-meta-row">
                  <span>
                    {cookTime(recipe, model.state.experience?.recipeProfiles[recipe.id]) ??
                      'Cooking time not stated'}
                  </span>
                  <span>
                    {recipe.baseServings !== null
                      ? `Serves ${displayNumber(recipe.baseServings)}`
                      : 'Servings not stated'}
                  </span>
                  {macroFacts(recipe).map((fact) => (
                    <span key={fact.label}>{fact.value} per serving</span>
                  ))}
                </p>
                <section className="mb-detail-section">
                  <header>
                    <h3>Ingredients</h3>
                    {recipe.baseServings !== null && (
                      <label className="mb-serving-field">
                        <span>for</span>
                        <input
                          type="number"
                          min="0.25"
                          step="any"
                          inputMode="decimal"
                          value={sourceServings}
                          onChange={(event) => setSourceServings(event.target.value)}
                        />
                        <span>servings</span>
                      </label>
                    )}
                  </header>
                  {recipe.baseServings === null && (
                    <p className="mb-quiet">
                      Amounts are as written, because the recipe does not say how many it serves.
                    </p>
                  )}
                  <ul className="mb-ingredient-list">
                    {recipe.ingredients.map((item) => {
                      const amount = ingredientAmount(
                        item,
                        recipe.baseServings ? sourceAmount / recipe.baseServings : null,
                      );
                      return (
                        <li key={item.id}>
                          <span>{item.name}</span>
                          {amount && <b>{amount}</b>}
                        </li>
                      );
                    })}
                  </ul>
                </section>
                <section className="mb-detail-section">
                  <h3>Method</h3>
                  {recipe.steps.length ? (
                    <ol className="mb-method-list">
                      {recipe.steps.map((step, index) => (
                        <li key={`${index}-${step}`}>{step}</li>
                      ))}
                    </ol>
                  ) : (
                    <p className="mb-quiet">No cooking method has been saved yet.</p>
                  )}
                </section>
                <section className="mb-detail-section">
                  <h3>Nutrition</h3>
                  <p className="mb-quiet">
                    Per{' '}
                    {model.selectedBatch
                      ? countUnits(1, model.selectedBatch.yieldUnit).slice(2)
                      : 'serving'}
                    . Anything the source did not state stays unknown.
                  </p>
                  <dl className="mb-all-macros">
                    {allMacros.map((key) => {
                      const value = (model.selectedBatch?.nutritionPerUnit ?? recipe.nutrition)[
                        key
                      ];
                      return (
                        <div key={key}>
                          <dt>{macroLabels[key]}</dt>
                          <dd className={value === null ? 'is-unknown' : ''}>
                            {value === null
                              ? 'Unknown'
                              : `${displayNumber(value)} ${macroUnits[key]}`}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                  <details className="mb-detail">
                    <summary>What the source said</summary>
                    <p>
                      Values are given {basisWords(recipe.nutritionBasis)}: calories{' '}
                      {recipe.reportedNutrition.calories === null
                        ? 'unknown'
                        : `${displayNumber(recipe.reportedNutrition.calories)} kcal`}
                      , protein{' '}
                      {recipe.reportedNutrition.protein === null
                        ? 'unknown'
                        : `${displayNumber(recipe.reportedNutrition.protein)} g`}
                      .
                    </p>
                    {recipe.nutritionEvidence && (
                      <p className="mb-evidence">{recipe.nutritionEvidence}</p>
                    )}
                  </details>
                </section>
                {(recipe.mealPrepRating !== null || recipe.mealPrepNotes) && (
                  <section className="mb-detail-section">
                    <h3>Your notes</h3>
                    {recipe.mealPrepRating !== null && (
                      <p>Meal prep rating: {recipe.mealPrepRating} out of 5</p>
                    )}
                    {recipe.mealPrepNotes && <p>{recipe.mealPrepNotes}</p>}
                  </section>
                )}
                {recipe.tags.length > 0 && (
                  <section className="mb-detail-section">
                    <h3>Labels</h3>
                    <div className="mb-chip-row">
                      {[...recipe.roles.map(humanRole), ...recipe.tags].map((tag) => (
                        <span key={tag}>{tag}</span>
                      ))}
                    </div>
                  </section>
                )}
                <section className="mb-detail-section">
                  <h3>Source</h3>
                  <p>
                    {recipe.sourceName || 'Personal recipe'}
                    {recipe.creatorCredit ? ` · ${recipe.creatorCredit}` : ''}
                  </p>
                  {recipe.sourceUrl && (
                    <a
                      className="mb-source-link"
                      href={recipe.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open original source <ExternalLink size={15} />
                    </a>
                  )}
                  {recipe.sourceEvidence && (
                    <details className="mb-detail">
                      <summary>Original text from the source</summary>
                      <p>{recipe.sourceEvidence.description}</p>
                    </details>
                  )}
                </section>
                {!model.selectedBatch && (
                  <details className="mb-detail">
                    <summary>Your portion size, times and storage notes</summary>
                    <RecipeProfileForm recipe={recipe} profile={profile} dispatch={dispatch} />
                  </details>
                )}
                {recipe.dataGaps.length > 0 && (
                  <details className="mb-detail">
                    <summary>What the source left out</summary>
                    <ul>
                      {recipe.dataGaps.map((gap) => (
                        <li key={gap}>{gap}</li>
                      ))}
                    </ul>
                  </details>
                )}
                {!model.selectedBatch && (
                  <LabelledButton className="mb-button--quiet" onClick={() => setEditing(true)}>
                    Edit recipe
                  </LabelledButton>
                )}
              </>
            )}
          </div>
        </section>
      </AppDialog>
      {startPrompt && (
        <StartCookDialog
          recipe={recipe}
          sourceServings={sourceAmount}
          context={{}}
          dispatch={dispatch}
          onClose={() => setStartPrompt(false)}
        />
      )}
    </>
  );
}

function SettingsPage({
  model,
  dispatch,
  onRestore,
  onBankImport,
}: Pick<MealbookUIProps, 'model' | 'dispatch' | 'onRestore' | 'onBankImport'>) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<'restore' | 'bank' | null>(null);
  const choose = async (event: ChangeEvent<HTMLInputElement>, type: 'restore' | 'bank') => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(type);
    setMessage('');
    try {
      if (type === 'restore') await onRestore(file);
      else await onBankImport(file);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'The file could not be processed.');
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="mb-page mb-settings" aria-labelledby="settings-heading">
      <header className="mb-page-header">
        <div>
          <h1 id="settings-heading">Settings & backup</h1>
          <p>Everything stays in this browser. There is no account.</p>
        </div>
      </header>
      {message && (
        <p className="mb-form-error" role="alert">
          {message}
        </p>
      )}
      <section>
        <h2>What you ate</h2>
        <p>See your food log, take an entry back and set daily goals.</p>
        <LabelledButton
          className="mb-button--quiet"
          onClick={() => dispatch({ type: 'NAVIGATE', page: 'log' })}
        >
          History & goals
        </LabelledButton>
      </section>
      <section>
        <h2>Backup</h2>
        <p>
          Clearing browser data deletes your book. Download a backup first, or to move to another
          device.
        </p>
        <div>
          <LabelledButton onClick={() => dispatch({ type: 'EXPORT_BACKUP' })}>
            Download backup
          </LabelledButton>
          <label
            className={`mb-button mb-button--quiet mb-file-button ${busy ? 'is-disabled' : ''}`}
          >
            Restore backup
            <input
              type="file"
              accept="application/json,.json"
              disabled={busy !== null}
              onChange={(event) => void choose(event, 'restore')}
            />
          </label>
        </div>
      </section>
      <section>
        <h2>Import recipes from a file</h2>
        <p>Add a Mealbook recipe file (JSON). You are asked before anything is replaced.</p>
        <label className={`mb-button mb-button--quiet mb-file-button ${busy ? 'is-disabled' : ''}`}>
          Choose a file
          <input
            type="file"
            accept="application/json,.json"
            disabled={busy !== null}
            onChange={(event) => void choose(event, 'bank')}
          />
        </label>
        <p className="mb-quiet">Current book: {model.state.recipes.length} recipes.</p>
      </section>
      <WeekCounts state={model.state} />
    </section>
  );
}

function ImportPage({
  model,
  dispatch,
  onOpenExistingSource,
}: Pick<MealbookUIProps, 'model' | 'dispatch' | 'onOpenExistingSource'>) {
  return (
    <Suspense
      fallback={
        <section className="mb-page">
          <div className="mb-loading">
            <span>Loading import review…</span>
          </div>
        </section>
      }
    >
      <RecipeImport
        initialUrl={model.initialSharedUrl}
        onBack={() => dispatch({ type: 'NAVIGATE', page: 'recipes' })}
        onOpenExisting={onOpenExistingSource}
        onSaveRecipe={(recipe) => dispatch({ type: 'ADD_RECIPE', recipe })}
        onOpenSaved={(recipe, intent) =>
          dispatch({ type: 'OPEN_RECIPE', recipeId: recipe.id, intent: intent ?? 'view' })
        }
      />
    </Suspense>
  );
}

export function MealbookUI({
  model,
  dispatch,
  onRestore,
  onBankImport,
  onOpenExistingSource,
}: MealbookUIProps) {
  const page = model.page;
  const cookMode = Boolean(model.cookSession);
  const view = cookMode ? 'cook' : page;
  const lastView = useRef(view);
  // A new page starts at its top, with focus where a screen reader expects it.
  useEffect(() => {
    if (lastView.current === view) return;
    lastView.current = view;
    window.scrollTo(0, 0);
    document.getElementById('mealbook-main')?.focus({ preventScroll: true });
  }, [view]);
  return (
    <DialogFeedbackContext.Provider value={{ text: model.notice, isError: model.noticeIsError }}>
      <div className={`mealbook-ui ${cookMode ? 'is-cooking' : ''}`}>
        <a className="mb-skip-link" href="#mealbook-main">
          Skip to main content
        </a>
        <aside className="mb-rail">
          <button
            type="button"
            className="mb-wordmark"
            onClick={() => dispatch({ type: 'NAVIGATE', page: 'today' })}
          >
            Mealbook
          </button>
          <PrimaryNav page={page} dispatch={dispatch} />
          <div className="mb-rail__utility">
            <button
              type="button"
              className={page === 'log' ? 'is-active' : ''}
              onClick={() => dispatch({ type: 'NAVIGATE', page: 'log' })}
            >
              <ListChecks size={17} /> History & goals
            </button>
            <button
              type="button"
              className={page === 'settings' ? 'is-active' : ''}
              onClick={() => dispatch({ type: 'NAVIGATE', page: 'settings' })}
            >
              <Settings size={17} /> Settings & backup
            </button>
            <span>Private to this device</span>
          </div>
        </aside>
        {!cookMode && (
          <header className="mb-mobile-header">
            <button
              type="button"
              className="mb-wordmark"
              onClick={() => dispatch({ type: 'NAVIGATE', page: 'today' })}
            >
              Mealbook
            </button>
            <button
              type="button"
              className="mb-icon-button"
              onClick={() => dispatch({ type: 'NAVIGATE', page: 'settings' })}
              aria-label="Open settings"
            >
              <Settings size={20} />
            </button>
          </header>
        )}
        <main id="mealbook-main" className="mb-main" tabIndex={-1}>
          {model.persistenceError && (
            <p className="mb-notice mb-notice--error" role="alert">
              <AlertCircle size={17} /> {model.persistenceError}
            </p>
          )}
          <KitchenTimers
            sessions={model.state.experience?.sessions ?? []}
            visible={!cookMode}
            dispatch={dispatch}
          />
          {cookMode ? (
            <CookSurface model={model} dispatch={dispatch} />
          ) : page === 'today' ? (
            <TodayPage model={model} dispatch={dispatch} />
          ) : page === 'week' ? (
            <WeekPage model={model} dispatch={dispatch} />
          ) : page === 'recipes' ? (
            <EnhancedRecipeBook model={model} dispatch={dispatch} />
          ) : page === 'shopping' ? (
            <ShoppingPage model={model} dispatch={dispatch} />
          ) : page === 'log' ? (
            <EnhancedHistory model={model} dispatch={dispatch} />
          ) : page === 'settings' ? (
            <SettingsPage
              model={model}
              dispatch={dispatch}
              onRestore={onRestore}
              onBankImport={onBankImport}
            />
          ) : (
            <ImportPage
              model={model}
              dispatch={dispatch}
              onOpenExistingSource={onOpenExistingSource}
            />
          )}
        </main>
        <div className="mb-toast-area" role={model.noticeIsError ? 'alert' : 'status'}>
          {model.notice && (
            <div className={`mb-toast ${model.noticeIsError ? 'mb-toast--error' : ''}`}>
              <span>{model.notice}</span>
              {model.undoLogId && (
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'UNDO_LOG', logId: model.undoLogId! })}
                >
                  Undo
                </button>
              )}
            </div>
          )}
        </div>
        {!cookMode && <PrimaryNav page={page} dispatch={dispatch} variant="mobile" />}
        {model.eating && (
          <EatDialog
            request={model.eating}
            availableUnits={model.today.availableUnits}
            batch={model.state.experience?.batches.find(
              (batch) => batch.id === model.eating!.batchId,
            )}
            dispatch={dispatch}
          />
        )}
        {model.selectedRecipe && !cookMode && <RecipeDetail model={model} dispatch={dispatch} />}
      </div>
    </DialogFeedbackContext.Provider>
  );
}
