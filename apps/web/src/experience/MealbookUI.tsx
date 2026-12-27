import {
  AlertCircle,
  BookOpen,
  CalendarDays,
  Check,
  ChefHat,
  ChevronRight,
  ChevronDown,
  ExternalLink,
  Heart,
  ListChecks,
  Refrigerator,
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
import {
  blockedBy,
  kitchenFit,
  missingDetails,
  ratingOf,
  recipeMinutes,
  standingOf,
} from '@domain/household';
import { perServingNutrition } from '@domain/nutrition';
import type { MealType } from '@domain/types';
import type { PreparedBatch, RecipeProfile } from '@domain/experience-types';
import { experienceEngine as food } from '@domain/experience';
import { defaultRecipeProfile, type MealbookUIProps } from '../mealbook-contract';
import {
  allMacros,
  displayNumber,
  humanRole,
  localDate,
  macroLabels,
  macroUnits,
  makeId,
} from '../components/shared';
import './mealbook-ui.css';
import './surfaces.css';
import './day.css';
import './kitchen.css';
import './calendar.css';
import {
  AppDialog,
  DialogFeedbackContext,
  LabelledButton,
  RecipeVisual,
  Macros,
  cookTime,
  timeParts,
} from './controls';
import { CookSurface } from './CookSurface';
import { addDays, countUnits, dayName, ingredientAmount, toBuy, weekDates } from './presentation';
import { SlotPicker } from './SlotPicker';
import { placeOn } from './week-placing';
import { EnhancedRecipeBook, RecipeEditForm, RecipeProfileForm } from './RecipeWorkspace';
import { EnhancedHistory } from './HistoryWorkspace';
import { HouseholdForm } from './HouseholdForm';
import { KitchenPage } from './KitchenPage';
import { RatingControl } from './RatingControl';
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
  page: 'today' | 'week' | 'recipes' | 'shopping' | 'kitchen';
  label: string;
  icon: typeof CalendarDays;
}> = [
  { page: 'today', label: 'Today', icon: UtensilsCrossed },
  { page: 'week', label: 'Week', icon: CalendarDays },
  { page: 'recipes', label: 'Recipes', icon: BookOpen },
  { page: 'shopping', label: 'Shop', icon: ShoppingBasket },
  { page: 'kitchen', label: 'Kitchen', icon: Refrigerator },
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
  left,
  dispatch,
  variant = 'desktop',
}: Pick<MealbookUIProps, 'dispatch'> & {
  page: MealbookUIProps['model']['page'];
  /** Things still to buy for a confirmed week. */
  left: number;
  variant?: 'desktop' | 'mobile';
}) {
  return (
    <nav
      className={variant === 'desktop' ? 'mb-bar__nav' : 'mb-mobile-nav'}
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
          {itemPage === 'shopping' && left > 0 && (
            <span className="mb-count" aria-label={`${left} to buy`}>
              {left}
            </span>
          )}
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
  people,
  batch,
  dispatch,
}: {
  request: NonNullable<MealbookUIProps['model']['eating']>;
  availableUnits: number;
  people: number;
  batch?: PreparedBatch;
  dispatch: MealbookUIProps['dispatch'];
}) {
  const [units, setUnits] = useState(String(request.units));
  const [yours, setYours] = useState(String(Math.min(1, request.units)));
  const [date, setDate] = useState(localDate());
  const shared = people > 1;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const eaten = numberFrom(units, request.units);
    dispatch({
      type: 'EAT_CONFIRM',
      units: eaten,
      ...(shared ? { yours: Math.min(eaten, numberFrom(yours, 1)) } : {}),
      date,
    });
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
          {shared && (
            <label className="mb-field">
              <span>
                Yours <small>for your own food log</small>
              </span>
              <input
                type="number"
                min="0.0001"
                step="any"
                inputMode="decimal"
                max={units}
                value={yours}
                onChange={(event) => setYours(event.target.value)}
                required
              />
            </label>
          )}
        </div>
        <details className="mb-detail">
          <summary>Eaten another day?</summary>
          <label className="mb-field">
            <span>Date</span>
            <input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              required
            />
          </label>
        </details>
        <footer>
          <LabelledButton
            className="mb-button--quiet"
            onClick={() => dispatch({ type: 'EAT_CANCEL' })}
          >
            Not yet
          </LabelledButton>
          <LabelledButton type="submit">
            <Check size={17} /> {shared ? 'We ate this' : 'I ate this'}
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
  /** What the person is deciding about: which meal to cook it for, or which day to plan it. */
  const [deciding, setDeciding] = useState<'cook' | 'plan' | null>(null);
  const [planFrom, setPlanFrom] = useState(model.date);
  const [startPrompt, setStartPrompt] = useState(false);
  const [cookContext, setCookContext] = useState<{ slot?: MealType; ahead?: boolean }>({
    ahead: true,
  });
  const [sourceServings, setSourceServings] = useState(
    recipe?.baseServings ? String(recipe.baseServings) : '',
  );
  useEffect(() => {
    setEditing(false);
    setDeciding(model.selectedIntent === 'week' ? 'plan' : null);
    setPlanFrom(model.date);
    setStartPrompt(model.selectedIntent === 'cook' && recipe?.baseServings === null);
    setSourceServings(recipe?.baseServings ? String(recipe.baseServings) : '');
    if (recipe && model.selectedIntent === 'cook' && recipe.baseServings !== null)
      dispatch({ type: 'START_COOK', recipeId: recipe.id, sourceServings: recipe.baseServings });
  }, [recipe?.id, model.selectedIntent, model.selectedBatch?.id]);
  if (!recipe) return null;
  const profile = profileFor(recipe.id, model.state.experience?.recipeProfiles);
  const sourceAmount = numberFrom(sourceServings, recipe.baseServings ?? 1);
  const openMeals = model.day.meals.filter(
    ({ context }) => context.status === 'uncooked' || context.status === 'empty',
  );
  const cookFor = (slot: MealType | null) => {
    const context = slot ? { slot } : { ahead: true };
    setCookContext(context);
    if (recipe.baseServings === null) return setStartPrompt(true);
    dispatch({
      type: 'START_COOK',
      recipeId: recipe.id,
      sourceServings: sourceAmount,
      ...context,
    });
  };
  const planOn = (date: string, slot: MealType) => {
    const name = model.state.experience!.household.mealTimes.find(
      (time) => time.slot === slot,
    )?.name;
    if (
      dispatch({
        type: 'DO',
        commands: placeOn(model.state, recipe.id, date, slot, model.date, () => makeId('week')),
        done: `${recipe.name} is on ${dayName(date)}, ${(name ?? slot).toLowerCase()}.`,
        next: { label: 'See week', page: 'week' },
      })
    )
      dispatch({ type: 'CLOSE_RECIPE' });
  };
  const standing = standingOf(model.state, recipe);
  const minutes = recipeMinutes(model.state, recipe);
  const fit = kitchenFit(model.state, recipe);
  const estimates = recipe.estimates;
  const estimated = [
    estimates?.nutrition === 'estimated' ? 'Nutrition' : '',
    estimates?.time === 'estimated' ? (estimates.nutrition === 'estimated' ? 'time' : 'Time') : '',
  ].filter(Boolean);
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
            {!model.selectedBatch && (
              <button
                type="button"
                className="mb-icon-button mb-favorite"
                aria-pressed={recipe.favorite}
                aria-label="Favorite"
                onClick={() =>
                  dispatch({
                    type: 'UPDATE_RECIPE',
                    recipe: { ...recipe, favorite: !recipe.favorite },
                  })
                }
              >
                <Heart size={20} fill={recipe.favorite ? 'currentColor' : 'none'} />
              </button>
            )}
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
            <div className="mb-recipe-facts">
              <Macros
                nutrition={model.selectedBatch?.nutritionPerUnit ?? perServingNutrition(recipe)}
                per={
                  model.selectedBatch
                    ? countUnits(1, model.selectedBatch.yieldUnit).slice(2)
                    : recipe.servingUnit
                      ? `serving (${recipe.servingUnit})`
                      : 'serving'
                }
              />
              <p className="mb-meta-row">
                <span>
                  <b>
                    {cookTime(recipe, model.state.experience?.recipeProfiles[recipe.id]) ??
                      'No time yet'}
                  </b>
                  {minutes && ` (${timeParts(recipe)})`}
                </span>
                {recipe.baseServings !== null && (
                  <span>Serves {displayNumber(recipe.baseServings)}</span>
                )}
              </p>
            </div>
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
              <>
                <div className="mb-recipe-detail__actions">
                  <LabelledButton
                    aria-expanded={openMeals.length ? deciding === 'cook' : undefined}
                    onClick={() =>
                      openMeals.length
                        ? setDeciding(deciding === 'cook' ? null : 'cook')
                        : cookFor(null)
                    }
                  >
                    <ChefHat size={18} aria-hidden="true" /> Cook now
                  </LabelledButton>
                  <LabelledButton
                    className="mb-button--quiet"
                    aria-expanded={deciding === 'plan'}
                    onClick={() => setDeciding(deciding === 'plan' ? null : 'plan')}
                  >
                    <CalendarDays size={18} aria-hidden="true" /> Plan it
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
                    <ShoppingBasket size={18} aria-hidden="true" /> Shop for it
                  </LabelledButton>
                </div>
                {deciding === 'cook' && (
                  <div className="mb-decide">
                    <h3>Cook it for</h3>
                    <div className="mb-choice-row">
                      {openMeals.map(({ time }) => (
                        <button key={time.slot} type="button" onClick={() => cookFor(time.slot)}>
                          Today’s {time.name.toLowerCase()}
                        </button>
                      ))}
                      <button type="button" onClick={() => cookFor(null)}>
                        Later
                      </button>
                    </div>
                  </div>
                )}
                {deciding === 'plan' && !editing && (
                  <div className="mb-decide">
                    <header>
                      <h3>Pick a day and meal</h3>
                      <button
                        type="button"
                        className="mb-link-button"
                        onClick={() =>
                          setPlanFrom(planFrom === model.date ? addDays(model.date, 7) : model.date)
                        }
                      >
                        {planFrom === model.date ? 'The week after' : 'The coming days'}
                      </button>
                    </header>
                    <SlotPicker state={model.state} dates={weekDates(planFrom)} onPick={planOn} />
                  </div>
                )}
              </>
            )}
            {editing ? (
              <RecipeEditForm
                recipe={recipe}
                dispatch={dispatch}
                onClose={() => setEditing(false)}
              />
            ) : (
              <>
                {!model.selectedBatch && standing !== 'ready' && (
                  <p className="mb-callout">
                    {standing === 'removed'
                      ? 'You took this off your list, so it is never planned or suggested. Change how often it comes up to bring it back.'
                      : standing === 'blocked'
                        ? `Never planned or suggested: it uses ${blockedBy(model.state, recipe).join(', ')}, which you never use.`
                        : `Not planned or suggested until it has its ${missingDetails(recipe).join(', ')}. Use Edit recipe to add what is missing.`}
                  </p>
                )}
                {estimated.length > 0 && estimates && (
                  <details className="mb-detail">
                    <summary>
                      {estimated.join(' and ')} estimated from {estimates.similar.length} similar
                      recipe{estimates.similar.length === 1 ? '' : 's'}
                    </summary>
                    {estimates.note && <p className="mb-quiet">{estimates.note}</p>}
                    <ul className="mb-similar">
                      {estimates.similar.map((item) => (
                        <li key={item.url}>
                          <a href={item.url} target="_blank" rel="noreferrer">
                            {item.name}
                          </a>
                          <span>
                            {[
                              item.calories === null
                                ? ''
                                : `${displayNumber(item.calories, 0)} kcal`,
                              item.prepMinutes === null && item.cookMinutes === null
                                ? ''
                                : `${displayNumber((item.prepMinutes ?? 0) + (item.cookMinutes ?? 0), 0)} min`,
                            ]
                              .filter(Boolean)
                              .join(', ')}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {!model.selectedBatch && (
                  <RatingControl
                    key={recipe.id}
                    recipeId={recipe.id}
                    rating={ratingOf(model.state, recipe.id)}
                    dispatch={dispatch}
                  />
                )}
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
                          <span>
                            {item.name}
                            {fit.have.includes(item.name) && !model.selectedBatch && (
                              <small>At home</small>
                            )}
                          </span>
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
                    . Fiber, sugar and sodium show only when they are known.
                  </p>
                  <dl className="mb-all-macros">
                    {allMacros.map((key) => {
                      const value = (model.selectedBatch?.nutritionPerUnit ??
                        perServingNutrition(recipe))[key];
                      return (
                        <div key={key}>
                          <dt>{macroLabels[key]}</dt>
                          <dd className={value === null ? 'is-unknown' : ''}>
                            {value === null
                              ? 'Not known'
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
          context={cookContext}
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
  const { household } = model.state.experience!;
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
      <button
        type="button"
        className="mb-setting"
        onClick={() => dispatch({ type: 'NAVIGATE', page: 'log' })}
      >
        <span>
          <strong>What you ate</strong>
          <small>Your food log and daily goals</small>
        </span>
        <ChevronRight size={20} aria-hidden="true" />
      </button>
      <details className="mb-setting">
        <summary>
          <span>
            <strong>Meal times and people</strong>
            <small>
              {countUnits(household.people, 'person').replace('persons', 'people')},{' '}
              {household.mealTimes
                .map((time) => `${time.name.toLowerCase()} at ${time.startTime}`)
                .join(', ')}
            </small>
          </span>
          <ChevronRight size={20} aria-hidden="true" />
        </summary>
        <HouseholdForm household={household} dispatch={dispatch} />
      </details>
      <details className="mb-setting" open>
        <summary>
          <span>
            <strong>Backup</strong>
            <small>Clearing browser data deletes your book, so keep a copy</small>
          </span>
          <ChevronRight size={20} aria-hidden="true" />
        </summary>
        <div className="mb-setting__actions">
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
      </details>
      <details className="mb-setting">
        <summary>
          <span>
            <strong>Import recipes from a file</strong>
            <small>{model.state.recipes.length} recipes in your book</small>
          </span>
          <ChevronRight size={20} aria-hidden="true" />
        </summary>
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
      </details>
      <details className="mb-setting">
        <summary>
          <span>
            <strong>Your weeks</strong>
            <small>How often a plan was confirmed, shopped and cooked</small>
          </span>
          <ChevronRight size={20} aria-hidden="true" />
        </summary>
        <WeekCounts state={model.state} />
      </details>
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
  const left = model.shoppingWeek?.confirmed ? toBuy(model.shopping.items).length : 0;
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
        {!cookMode && (
          <header className="mb-bar">
            <button
              type="button"
              className="mb-wordmark"
              onClick={() => dispatch({ type: 'NAVIGATE', page: 'today' })}
            >
              Mealbook
            </button>
            <PrimaryNav page={page} left={left} dispatch={dispatch} />
            <div className="mb-bar__more">
              {(
                [
                  ['log', 'History and goals', ListChecks],
                  ['settings', 'Settings and backup', Settings],
                ] as const
              ).map(([target, label, Icon]) => (
                <button
                  key={target}
                  type="button"
                  className={`mb-icon-button ${page === target ? 'is-active' : ''}`}
                  aria-current={page === target ? 'page' : undefined}
                  onClick={() => dispatch({ type: 'NAVIGATE', page: target })}
                  aria-label={label}
                  title={label}
                >
                  <Icon size={21} />
                </button>
              ))}
            </div>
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
          ) : page === 'kitchen' ? (
            <KitchenPage model={model} dispatch={dispatch} />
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
              {model.noticeNext && (
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'NAVIGATE', page: model.noticeNext!.page })}
                >
                  {model.noticeNext.label}
                </button>
              )}
              {model.canUndo && (
                <button type="button" onClick={() => dispatch({ type: 'UNDO' })}>
                  Undo
                </button>
              )}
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
        {!cookMode && <PrimaryNav page={page} left={left} dispatch={dispatch} variant="mobile" />}
        {model.eating && (
          <EatDialog
            request={model.eating}
            availableUnits={food.availableUnits(model.state, model.eating.batchId)}
            people={model.state.experience?.household.people ?? 1}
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
