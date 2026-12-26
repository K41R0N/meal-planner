import { ArrowRight, CalendarDays, Lock, LockOpen, RefreshCw, X } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { mealsPerSlot } from '@domain/batch-planner';
import { suggestRecipes, usableRecipes } from '@domain/household';
import { defaultFilters, mealTypes, type MealType, type Recipe } from '@domain/types';
import type { BatchChoice, BatchPlanRequest, BatchUse, BatchWeek } from '@domain/experience-types';
import type { MealbookUIProps } from '../mealbook-contract';
import { displayNumber, humanRole, localDate } from '../components/shared';
import {
  AppDialog,
  LabelledButton,
  RecipeVisual,
  Stepper,
  TimeChips,
  cookTime,
  minutesText,
} from './controls';
import { countUnits, dayName, weekName } from './presentation';
import { RecipePicker } from './RecipePicker';
import { StartCookDialog } from './StartCookDialog';
import { WeekCalendar } from './WeekCalendar';
import { WindowEntry as WindowEditor } from './WindowEntry';

type PageProps = Pick<MealbookUIProps, 'model' | 'dispatch'>;

const nextWeekStart = (start: string, days: number): string => {
  const date = new Date(`${start}T12:00:00`);
  date.setDate(date.getDate() + days);
  return localDate(date);
};

function WeekRequestForm({
  model,
  dispatch,
  onBack,
}: PageProps & {
  /** Set when a week already exists and this form plans another one. */
  onBack?: () => void;
}) {
  const { household, lastPlanRequest: saved } = model.state.experience!;
  const [request, setRequest] = useState<BatchPlanRequest>(() => ({
    weekStart:
      model.week && model.week.weekStart >= model.date
        ? nextWeekStart(model.week.weekStart, model.week.days)
        : model.date,
    days: 7,
    people: household.people,
    slots: household.mealTimes.map((item) => item.slot),
    distinctRecipes: Math.min(saved?.distinctRecipes ?? 5, 14),
    targetPortions: 0,
    windows: [],
    filters: { ...defaultFilters(), time: saved?.filters.time },
    strictTiming: false,
    reuseReady: true,
    reuseOneOffs: true,
  }));
  /** Set only when the person wants fewer or more portions than every meal needs. */
  const [ownTotal, setOwnTotal] = useState<number | null>(null);
  const [useBookFilters, setUseBookFilters] = useState(false);
  const patch = (changes: Partial<BatchPlanRequest>) =>
    setRequest((current) => ({ ...current, ...changes }));
  const mealName = (slot: MealType) =>
    household.mealTimes.find((item) => item.slot === slot)?.name ?? humanRole(slot);
  const offered = mealTypes.filter(
    (slot) =>
      household.mealTimes.some((item) => item.slot === slot) ||
      ['breakfast', 'lunch', 'dinner'].includes(slot),
  );
  const toggleSlot = (slot: MealType) =>
    patch({
      slots: request.slots.includes(slot)
        ? request.slots.filter((value) => value !== slot)
        : mealTypes.filter((value) => value === slot || request.slots.includes(value)),
    });
  const meals = [...mealsPerSlot(model.state, request).values()].reduce((sum, n) => sum + n, 0);
  const total = ownTotal ?? meals * request.people;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    dispatch({
      type: 'MAKE_WEEK',
      request: {
        ...request,
        targetPortions: total,
        distinctRecipes: Math.min(request.distinctRecipes, meals),
        filters: useBookFilters
          ? { ...model.filters, time: request.filters.time ?? model.filters.time }
          : request.filters,
      },
    });
  };
  return (
    <section className="mb-week-builder" aria-labelledby="build-week-heading">
      <header className="mb-page-header">
        <div>
          <h1 id="build-week-heading">Plan a week</h1>
          <p>Say what you need, then swap anything you do not fancy.</p>
        </div>
        {onBack && (
          <LabelledButton className="mb-button--quiet" onClick={onBack}>
            Back to my week
          </LabelledButton>
        )}
      </header>
      <form onSubmit={submit}>
        <div className="mb-plan-row">
          <label htmlFor="week-start">Starts</label>
          <input
            id="week-start"
            type="date"
            value={request.weekStart}
            onChange={(event) => {
              if (event.target.value) patch({ weekStart: event.target.value, windows: [] });
            }}
          />
        </div>
        <fieldset className="mb-fieldset mb-plan-row">
          <legend>Which meals?</legend>
          <div className="mb-chip-row">
            {offered.map((slot) => (
              <button
                type="button"
                className={request.slots.includes(slot) ? 'is-active' : ''}
                aria-pressed={request.slots.includes(slot)}
                key={slot}
                onClick={() => toggleSlot(slot)}
              >
                {mealName(slot)}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="mb-plan-row">
          <span>People</span>
          <Stepper
            label="People"
            value={request.people}
            max={20}
            onChange={(people) => patch({ people })}
          />
        </div>
        <div className="mb-plan-row">
          <span>Different recipes</span>
          <Stepper
            label="Different recipes"
            value={request.distinctRecipes}
            max={14}
            onChange={(distinctRecipes) => patch({ distinctRecipes })}
          />
        </div>
        <div className="mb-plan-row">
          <TimeChips
            label="Longest recipe"
            value={request.filters.time}
            onChange={(time) => patch({ filters: { ...request.filters, time } })}
          />
        </div>
        <section className="mb-plan-windows" aria-labelledby="plan-windows">
          <h2 id="plan-windows">When can you cook ahead?</h2>
          <p className="mb-quiet">
            Recipes are cooked in these times and eaten later. Without any, each one is cooked on
            the day.
          </p>
          {request.windows.length > 0 && (
            <ul className="mb-window-chips">
              {request.windows.map((window) => (
                <li key={window.id}>
                  <span>
                    {dayName(window.date)}, {window.startTime},{' '}
                    {minutesText(window.availableMinutes)}
                  </span>
                  <button
                    type="button"
                    className="mb-icon-button"
                    aria-label={`Remove cooking time on ${dayName(window.date)}`}
                    onClick={() =>
                      patch({ windows: request.windows.filter((item) => item.id !== window.id) })
                    }
                  >
                    <X size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <WindowEditor
            key={request.weekStart}
            weekStart={request.weekStart}
            days={request.days}
            onAdd={(window) => patch({ windows: [...request.windows, window] })}
          />
        </section>
        <details className="mb-detail">
          <summary>More options</summary>
          <div className="mb-detail__grid">
            <div className="mb-field">
              <span>Days</span>
              <Stepper
                label="Days"
                value={request.days}
                max={7}
                onChange={(days) => patch({ days })}
              />
            </div>
            <div className="mb-field">
              <span>Portions to make</span>
              <Stepper label="Portions to make" value={total} max={300} onChange={setOwnTotal} />
            </div>
          </div>
          <label className="mb-check-row">
            <input
              type="checkbox"
              checked={request.reuseReady}
              onChange={(event) => patch({ reuseReady: event.target.checked })}
            />
            <span>
              <b>Use up ready food first</b>
            </span>
          </label>
          <label className="mb-check-row">
            <input
              type="checkbox"
              checked={request.reuseOneOffs}
              onChange={(event) => patch({ reuseOneOffs: event.target.checked })}
            />
            <span>
              <b>Include recipes I am already shopping for</b>
            </span>
          </label>
          <label className="mb-check-row">
            <input
              type="checkbox"
              checked={useBookFilters}
              onChange={(event) => setUseBookFilters(event.target.checked)}
            />
            <span>
              <b>Only recipes that match my recipe filters</b>
            </span>
          </label>
          <label className="mb-check-row">
            <input
              type="checkbox"
              checked={request.strictTiming}
              disabled={request.windows.length === 0}
              onChange={(event) => patch({ strictTiming: event.target.checked })}
            />
            <span>
              <b>Only recipes that fit my cooking times</b>
            </span>
          </label>
        </details>
        <p className="mb-quiet" role="status">
          {request.slots.length
            ? `${countUnits(total, 'portion')} for ${request.people === 1 ? 'one person' : `${request.people} people`}, ${dayName(request.weekStart)} to ${dayName(nextWeekStart(request.weekStart, request.days - 1))}.`
            : 'Choose at least one meal.'}
        </p>
        <LabelledButton type="submit" className="mb-button--wide" disabled={!meals}>
          <CalendarDays size={18} aria-hidden="true" /> Suggest a week
        </LabelledButton>
      </form>
    </section>
  );
}

function SwapDialog({
  model,
  dispatch,
  week,
  choice,
  use,
  onClose,
}: PageProps & {
  week: BatchWeek;
  choice: BatchChoice;
  /** Set to replace one planned meal instead of the whole batch. */
  use?: BatchUse;
  onClose: () => void;
}) {
  const current = model.state.recipes.find((recipe) => recipe.id === choice.recipeId);
  const suggestions = useMemo(() => {
    const used = new Set(week.choices.map((item) => item.recipeId));
    const slots = use
      ? [use.slot]
      : [
          ...new Set(
            week.uses.filter((item) => item.choiceId === choice.id).map((item) => item.slot),
          ),
        ];
    return [
      ...new Set(
        (slots.length ? slots : week.slots).flatMap((slot) =>
          suggestRecipes(model.state, slot, { exclude: used }),
        ),
      ),
    ];
  }, [choice.id, model.state, use, week]);
  return (
    <AppDialog open onClose={onClose} labelledBy="swap-title">
      <section className="mb-dialog__surface mb-dialog__surface--tall">
        <header>
          <h2 id="swap-title">
            {use
              ? `Replace ${humanRole(use.slot).toLowerCase()} on ${dayName(use.date)}`
              : `Swap ${current?.name ?? 'this recipe'}`}
          </h2>
          <button type="button" className="mb-icon-button" onClick={onClose} aria-label="Close">
            <X size={19} />
          </button>
        </header>
        <RecipePicker
          recipes={usableRecipes(model.state)}
          profiles={model.state.experience?.recipeProfiles}
          excludeId={choice.recipeId}
          suggestions={suggestions}
          onPick={(recipe) => {
            if (
              dispatch({
                type: 'PREVIEW_SWAP',
                request: {
                  scope: use ? 'meal' : 'batch',
                  weekId: week.id,
                  targetId: use ? use.id : choice.id,
                  recipeId: recipe.id,
                },
              })
            )
              onClose();
          }}
        />
      </section>
    </AppDialog>
  );
}

function SwapPreviewDialog({
  model,
  preview,
  dispatch,
}: PageProps & { preview: NonNullable<MealbookUIProps['model']['swapPreview']> }) {
  const cancel = () => dispatch({ type: 'CANCEL_SWAP' });
  const previousUse = model.week?.uses.find((use) => use.id === preview.request.targetId);
  const previousChoice = model.week?.choices.find(
    (choice) =>
      choice.id ===
      (preview.request.scope === 'batch' ? preview.request.targetId : previousUse?.choiceId),
  );
  const name = (id: string | undefined, fallback: string) =>
    model.state.recipes.find((recipe) => recipe.id === id)?.name ?? fallback;
  return (
    <AppDialog open onClose={cancel} labelledBy="swap-preview-title">
      <section className="mb-dialog__surface mb-dialog__surface--sticky">
        <header>
          <h2 id="swap-preview-title">
            {preview.request.scope === 'batch' ? 'Swap this recipe?' : 'Swap this meal?'}
          </h2>
          <button type="button" className="mb-icon-button" onClick={cancel} aria-label="Close">
            <X size={19} />
          </button>
        </header>
        <div className="mb-dialog__body">
          <p className="mb-swap-recipes">
            <span>{name(previousChoice?.recipeId, 'Current recipe')}</span>
            <ArrowRight size={18} aria-label="becomes" />
            <strong>{name(preview.request.recipeId, 'Replacement')}</strong>
          </p>
          {preview.changes.length === 0 ? (
            <p className="mb-quiet">No measured shopping amounts change.</p>
          ) : (
            <details className="mb-detail">
              <summary>
                {preview.changes.length} shopping change{preview.changes.length === 1 ? '' : 's'}
              </summary>
              <ul className="mb-change-list">
                {preview.changes.map((change) => (
                  <li key={`${change.name}-${change.before}`}>
                    <strong>{change.name}</strong>
                    <span>{change.before}</span>
                    <ArrowRight size={15} aria-label="becomes" />
                    <b>{change.after}</b>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <footer>
          <LabelledButton className="mb-button--quiet" onClick={cancel}>
            Keep current
          </LabelledButton>
          <LabelledButton onClick={() => dispatch({ type: 'APPLY_SWAP' })}>Swap</LabelledButton>
        </footer>
      </section>
    </AppDialog>
  );
}

function BatchCard({
  model,
  dispatch,
  week,
  choice,
  recipe,
  onSwap,
  onAskYield,
}: PageProps & {
  week: BatchWeek;
  choice: BatchChoice;
  recipe: Recipe | undefined;
  onSwap: () => void;
  onAskYield: () => void;
}) {
  const again = week.choices.some(
    (item) => item.id !== choice.id && item.recipeId === choice.recipeId && item.readyBatchId,
  );
  const timing = choice.readyBatchId
    ? choice.reuseReady
      ? 'Already cooked'
      : 'Cooked'
    : choice.windowId && choice.timingFit === 'over_budget'
      ? 'Needs more time than you set aside'
      : again
        ? 'A fresh batch, on top of what is ready'
        : null;
  return (
    <article className="mb-batch-card">
      {recipe && <RecipeVisual recipe={recipe} thumbnail />}
      <div className="mb-batch-card__main">
        <h2>
          {recipe ? (
            <button
              type="button"
              onClick={() =>
                dispatch({
                  type: 'OPEN_RECIPE',
                  recipeId: recipe.id,
                  batchId: choice.readyBatchId ?? undefined,
                })
              }
            >
              {recipe.name}
            </button>
          ) : (
            'Saved recipe unavailable'
          )}
        </h2>
        {recipe && (
          <p className="mb-fit-status">
            {cookTime(recipe, model.state.experience?.recipeProfiles[recipe.id])}
          </p>
        )}
        {timing && <p className={`mb-fit-status is-${choice.timingFit}`}>{timing}</p>}
        <div className="mb-batch-card__portions">
          <Stepper
            label={`Portions of ${recipe?.name ?? 'this recipe'}`}
            value={choice.portions}
            disabled={choice.locked}
            onChange={(portions) =>
              dispatch({ type: 'CHANGE_PORTIONS', choiceId: choice.id, portions })
            }
          />
          <span>portion{choice.portions === 1 ? '' : 's'}</span>
        </div>
        {!choice.readyBatchId && (
          <label className="mb-batch-card__when">
            <span>Cook</span>
            <select
              value={choice.windowId ?? ''}
              onChange={(event) =>
                dispatch({
                  type: 'RUN',
                  command: {
                    type: 'week.assignWindow',
                    choiceId: choice.id,
                    windowId: event.target.value || null,
                  },
                })
              }
            >
              <option value="">on the day</option>
              {week.windows.map((window) => (
                <option key={window.id} value={window.id}>
                  {dayName(window.date)}, {window.startTime}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="mb-batch-card__actions">
        <button
          type="button"
          aria-pressed={choice.locked}
          onClick={() =>
            dispatch({ type: 'LOCK_CHOICE', choiceId: choice.id, locked: !choice.locked })
          }
        >
          {choice.locked ? (
            <Lock size={16} aria-hidden="true" />
          ) : (
            <LockOpen size={16} aria-hidden="true" />
          )}
          {choice.locked ? 'Kept' : 'Keep'}
        </button>
        {!choice.locked && (
          <button type="button" onClick={onSwap}>
            <RefreshCw size={16} aria-hidden="true" /> Swap
          </button>
        )}
        {recipe && !choice.readyBatchId && week.confirmed && (
          <button
            type="button"
            onClick={() =>
              recipe.baseServings === null
                ? onAskYield()
                : dispatch({
                    type: 'START_COOK',
                    recipeId: recipe.id,
                    sourceServings: choice.sourceServings,
                    weekId: week.id,
                    ahead: true,
                  })
            }
          >
            Cook now
          </button>
        )}
      </div>
      {choice.explanations.length > 0 && (
        <details className="mb-detail">
          <summary>Why this one?</summary>
          <ul className="mb-explanations">
            {choice.explanations.map((explanation) => (
              <li key={explanation}>{explanation}</li>
            ))}
            <li>Cooks {displayNumber(choice.sourceServings)} recipe servings.</li>
          </ul>
        </details>
      )}
    </article>
  );
}

export function WeekPage({ model, dispatch }: PageProps) {
  const week = model.week;
  const [planning, setPlanning] = useState(false);
  const [swap, setSwap] = useState<{ choiceId: string; useId?: string } | null>(null);
  const [yieldFor, setYieldFor] = useState<string | null>(null);
  useEffect(() => {
    setPlanning(false);
    setSwap(null);
    setYieldFor(null);
  }, [week?.id]);
  const recipesById = useMemo(
    () => new Map(model.state.recipes.map((recipe) => [recipe.id, recipe])),
    [model.state.recipes],
  );
  if (!week || planning)
    return (
      <section className="mb-page mb-week">
        <WeekRequestForm
          model={model}
          dispatch={dispatch}
          onBack={week ? () => setPlanning(false) : undefined}
        />
      </section>
    );
  const weeks = model.state.experience?.weeks ?? [];
  const recipeFor = (choice: BatchChoice) =>
    model.state.experience?.batches.find((batch) => batch.id === choice.readyBatchId)
      ?.recipeSnapshot ?? recipesById.get(choice.recipeId);
  const portions = week.choices.reduce((total, choice) => total + choice.portions, 0);
  const recipeCount = new Set(week.choices.map((choice) => choice.recipeId)).size;
  const yieldChoice = week.choices.find((choice) => choice.id === yieldFor);
  const yieldRecipe = yieldChoice && recipesById.get(yieldChoice.recipeId);
  const nameOf = (choiceId: string) => {
    const choice = week.choices.find((item) => item.id === choiceId);
    return (choice && recipeFor(choice)?.name) || 'Saved recipe';
  };
  const swapChoice = week.choices.find((choice) => choice.id === swap?.choiceId);
  return (
    <section className="mb-page mb-week" aria-labelledby="week-heading">
      <header className="mb-page-header">
        <div>
          <h1 id="week-heading">Week</h1>
          <p>
            {weekName(week)}: {countUnits(portions, 'portion')} from {recipeCount} recipe
            {recipeCount === 1 ? '' : 's'}
            {week.confirmed ? '' : '. Not confirmed yet'}
          </p>
        </div>
        <div className="mb-header-actions">
          {weeks.length > 1 && (
            <label className="mb-slot-select">
              <span className="sr-only">Saved week</span>
              <select
                value={week.id}
                onChange={(event) => dispatch({ type: 'SELECT_WEEK', weekId: event.target.value })}
              >
                {weeks.map((item) => (
                  <option key={item.id} value={item.id}>
                    {weekName(item)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <LabelledButton className="mb-button--quiet" onClick={() => setPlanning(true)}>
            Plan another week
          </LabelledButton>
        </div>
      </header>
      <WeekCalendar
        model={model}
        dispatch={dispatch}
        week={week}
        nameOf={nameOf}
        onReplace={(use) => setSwap({ choiceId: use.choiceId, useId: use.id })}
      />
      <h2 className="mb-batches-heading">Recipes to cook</h2>
      <section className="mb-batch-list" aria-label="Recipes this week">
        {week.choices.map((choice) => (
          <BatchCard
            key={choice.id}
            model={model}
            dispatch={dispatch}
            week={week}
            choice={choice}
            recipe={recipeFor(choice)}
            onSwap={() => setSwap({ choiceId: choice.id })}
            onAskYield={() => setYieldFor(choice.id)}
          />
        ))}
      </section>
      <footer className="mb-week-actions">
        {week.confirmed ? (
          <LabelledButton onClick={() => dispatch({ type: 'NAVIGATE', page: 'shopping' })}>
            Open shopping list
          </LabelledButton>
        ) : (
          <>
            <LabelledButton onClick={() => dispatch({ type: 'CONFIRM_WEEK' })}>
              Confirm my week
            </LabelledButton>
            <LabelledButton
              className="mb-button--quiet"
              onClick={() => dispatch({ type: 'REROLL_WEEK' })}
              disabled={week.choices.every((choice) => choice.locked)}
            >
              <RefreshCw size={17} aria-hidden="true" /> New suggestions
            </LabelledButton>
          </>
        )}
      </footer>
      {swap && swapChoice && (
        <SwapDialog
          model={model}
          dispatch={dispatch}
          week={week}
          choice={swapChoice}
          use={week.uses.find((use) => use.id === swap.useId)}
          onClose={() => setSwap(null)}
        />
      )}
      {yieldChoice && yieldRecipe && (
        <StartCookDialog
          recipe={yieldRecipe}
          sourceServings={yieldChoice.sourceServings}
          context={{ weekId: week.id, ahead: true }}
          dispatch={dispatch}
          onClose={() => setYieldFor(null)}
        />
      )}
      {model.swapPreview && (
        <SwapPreviewDialog model={model} preview={model.swapPreview} dispatch={dispatch} />
      )}
    </section>
  );
}
