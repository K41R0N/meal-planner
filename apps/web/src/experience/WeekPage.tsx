import {
  ArrowRight,
  CalendarDays,
  ChevronDown,
  Lock,
  LockOpen,
  Minus,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { mealTypes, type MealType, type Recipe } from '@domain/types';
import type { BatchChoice, BatchPlanRequest, BatchUse, BatchWeek } from '@domain/experience-types';
import type { MealbookUIProps } from '../mealbook-contract';
import { displayNumber, humanRole, localDate } from '../components/shared';
import { AppDialog, LabelledButton, RecipeVisual } from './controls';
import { countUnits, dayName, weekName } from './presentation';
import { RecipePicker } from './RecipePicker';
import { StartCookDialog } from './StartCookDialog';
import { WindowEntry as WindowEditor } from './WindowEntry';

type PageProps = Pick<MealbookUIProps, 'model' | 'dispatch'>;

function nextWeekStart(start: string, days: number) {
  const date = new Date(`${start}T12:00:00`);
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function Stepper({
  label,
  value,
  max = 99,
  disabled = false,
  onChange,
}: {
  label: string;
  value: number;
  max?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const set = (next: number) => onChange(Math.min(max, Math.max(1, Math.round(next))));
  return (
    <div className="mb-stepper">
      <button
        type="button"
        onClick={() => set(value - 1)}
        disabled={disabled || value <= 1}
        aria-label={`Fewer: ${label}`}
      >
        <Minus size={18} aria-hidden="true" />
      </button>
      <input
        type="number"
        min="1"
        max={max}
        step="1"
        inputMode="numeric"
        aria-label={label}
        value={text}
        disabled={disabled}
        onChange={(event) => {
          setText(event.target.value);
          const next = Number(event.target.value);
          if (Number.isFinite(next) && next >= 1 && next <= max) set(next);
        }}
        onBlur={() => setText(String(value))}
      />
      <button
        type="button"
        onClick={() => set(value + 1)}
        disabled={disabled || value >= max}
        aria-label={`More: ${label}`}
      >
        <Plus size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

/** Sides, drinks and condiments are filed under their own role but are rarely planned as meals. */
const mainMeals: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];

const listWords = (values: string[]): string =>
  values.length < 2 ? values.join('') : `${values.slice(0, -1).join(', ')} and ${values.at(-1)}`;

function WeekRequestForm({
  model,
  dispatch,
  onBack,
}: PageProps & {
  /** Set when a week already exists and this form plans another one. */
  onBack?: () => void;
}) {
  const saved = model.state.experience?.lastPlanRequest;
  const [useBookFilters, setUseBookFilters] = useState(false);
  const [request, setRequest] = useState<BatchPlanRequest>(() =>
    saved
      ? {
          ...saved,
          ...(onBack
            ? {
                weekStart:
                  model.date > (model.week?.weekStart ?? '')
                    ? model.date
                    : nextWeekStart(model.week?.weekStart ?? model.date, model.week?.days ?? 7),
                windows: [],
              }
            : {}),
        }
      : {
          weekStart: model.date || localDate(),
          days: 7,
          people: 1,
          slots: ['lunch', 'dinner'],
          distinctRecipes: 3,
          // Most saved recipes serve four, so three of them make twelve without odd scaling.
          targetPortions: 12,
          windows: [],
          filters: {
            ...model.filters,
            search: '',
            role: 'all',
            tags: [],
            categories: [],
            includeIngredients: [],
            excludeIngredients: [],
            favoritesOnly: false,
            minMealPrep: undefined,
            ranges: {},
          },
          strictTiming: false,
          reuseReady: true,
          reuseOneOffs: true,
        },
  );
  const patch = (changes: Partial<BatchPlanRequest>) =>
    setRequest((current) => ({ ...current, ...changes }));
  const toggleSlot = (slot: MealType) =>
    patch({
      slots: request.slots.includes(slot)
        ? request.slots.filter((value) => value !== slot)
        : mealTypes.filter((value) => value === slot || request.slots.includes(value)),
    });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    dispatch({
      type: 'MAKE_WEEK',
      request: { ...request, filters: useBookFilters ? model.filters : request.filters },
    });
  };
  const perDay = request.slots.length * request.people;
  const coverage = perDay ? Math.min(request.days, request.targetPortions / perDay) : 0;
  return (
    <section className="mb-week-builder" aria-labelledby="build-week-heading">
      <header className="mb-page-header">
        <div>
          <h1 id="build-week-heading">Plan your week</h1>
          <p>Mealbook suggests a few recipes to batch cook. You swap and confirm.</p>
        </div>
        {onBack && (
          <LabelledButton className="mb-button--quiet" onClick={onBack}>
            Back to my week
          </LabelledButton>
        )}
      </header>
      <form onSubmit={submit}>
        <div className="mb-plan-row">
          <span>Portions to have ready</span>
          <Stepper
            label="Portions to have ready"
            value={request.targetPortions}
            onChange={(targetPortions) => patch({ targetPortions })}
          />
        </div>
        <div className="mb-plan-row">
          <span>Recipes to cook</span>
          <Stepper
            label="Recipes to cook"
            value={request.distinctRecipes}
            max={14}
            onChange={(distinctRecipes) => patch({ distinctRecipes })}
          />
        </div>
        <fieldset className="mb-fieldset mb-plan-row">
          <legend>For which meals?</legend>
          <div className="mb-chip-row">
            {mealTypes
              .filter((slot) => mainMeals.includes(slot) || request.slots.includes(slot))
              .map((slot) => (
                <button
                  type="button"
                  className={request.slots.includes(slot) ? 'is-active' : ''}
                  aria-pressed={request.slots.includes(slot)}
                  key={slot}
                  onClick={() => toggleSlot(slot)}
                >
                  {humanRole(slot)}
                </button>
              ))}
          </div>
        </fieldset>
        <p className="mb-quiet" role="status">
          {perDay
            ? `Covers ${listWords(request.slots)} for ${request.people === 1 ? 'one person' : `${request.people} people`} on about ${displayNumber(coverage)} of ${request.days} days, from ${dayName(request.weekStart)}.`
            : 'Choose at least one meal.'}
        </p>
        <LabelledButton type="submit" className="mb-button--wide" disabled={!request.slots.length}>
          <CalendarDays size={18} aria-hidden="true" /> Suggest a week
        </LabelledButton>
        <details className="mb-detail">
          <summary>Dates, people and what to reuse</summary>
          <div className="mb-detail__grid">
            <label className="mb-field">
              <span>Week starts</span>
              <input
                type="date"
                value={request.weekStart}
                onChange={(event) => {
                  if (event.target.value) patch({ weekStart: event.target.value });
                }}
              />
            </label>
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
              <span>People</span>
              <Stepper
                label="People"
                value={request.people}
                max={20}
                onChange={(people) => patch({ people })}
              />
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
              <b>Only recipes that match my recipe book filters</b>
            </span>
          </label>
        </details>
        <details className="mb-detail" open={request.windows.length > 0 || undefined}>
          <summary>Fit it to the time I have to cook</summary>
          <p className="mb-quiet">
            Add the times you can cook. Mealbook compares them with cooking times you have
            confirmed.
          </p>
          {request.windows.length > 0 && (
            <ul className="mb-window-chips">
              {request.windows.map((window) => (
                <li key={window.id}>
                  <span>
                    {dayName(window.date)}, {window.startTime},{' '}
                    {displayNumber(window.availableMinutes, 0)} min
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
          <WindowEditor onAdd={(window) => patch({ windows: [...request.windows, window] })} />
          <label className="mb-check-row">
            <input
              type="checkbox"
              checked={request.strictTiming}
              onChange={(event) => patch({ strictTiming: event.target.checked })}
            />
            <span>
              <b>Only recipes with a confirmed time that fits</b>
              <small>Leave this off until you have timed a few recipes.</small>
            </span>
          </label>
        </details>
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
    return model.state.recipes
      .filter(
        (recipe) =>
          !used.has(recipe.id) &&
          (recipe.favorite || recipe.roles.some((role) => week.slots.includes(role as MealType))),
      )
      .sort(
        (a, b) =>
          Number(b.favorite) - Number(a.favorite) ||
          Number(b.baseServings !== null) - Number(a.baseServings !== null),
      );
  }, [model.state.recipes, week]);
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
          recipes={model.state.recipes}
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
  const minutes = model.state.experience?.recipeProfiles[choice.recipeId]?.elapsedMinutes;
  const timing = choice.readyBatchId
    ? choice.reuseReady
      ? 'Already cooked'
      : 'Cooked'
    : choice.timingFit === 'confirmed'
      ? `Fits your cooking time${minutes ? `, ${displayNumber(minutes)} min` : ''}`
      : choice.timingFit === 'over_budget'
        ? 'Longer than the time you have'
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
                    choiceId: choice.id,
                  })
            }
          >
            Cook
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

function Schedule({
  week,
  dispatch,
  nameOf,
  onReplace,
}: {
  week: BatchWeek;
  dispatch: MealbookUIProps['dispatch'];
  nameOf: (choiceId: string) => string;
  onReplace: (use: BatchUse) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const days = useMemo(() => {
    const byDate = new Map<string, BatchUse[]>();
    for (const use of [...week.uses].sort(
      (a, b) =>
        a.date.localeCompare(b.date) || mealTypes.indexOf(a.slot) - mealTypes.indexOf(b.slot),
    ))
      byDate.set(use.date, [...(byDate.get(use.date) ?? []), use]);
    return [...byDate];
  }, [week.uses]);
  if (!days.length) return null;
  return (
    <section className="mb-schedule" aria-labelledby="schedule-heading">
      <h2 id="schedule-heading">Day by day</h2>
      <ol>
        {days.map(([date, uses]) => (
          <li key={date}>
            <h3>{dayName(date)}</h3>
            <ul>
              {uses.map((use) => (
                <li key={use.id} className={use.skipped ? 'is-skipped' : ''}>
                  <button
                    type="button"
                    aria-expanded={editing === use.id}
                    onClick={() => setEditing(editing === use.id ? null : use.id)}
                  >
                    <span>{humanRole(use.slot)}</span>
                    <strong>{nameOf(use.choiceId)}</strong>
                    {use.skipped ? (
                      <small>Skipped</small>
                    ) : use.portions !== 1 ? (
                      <small>{displayNumber(use.portions)} portions</small>
                    ) : null}
                    <ChevronDown size={18} aria-hidden="true" />
                  </button>
                  {editing === use.id && (
                    <div className="mb-schedule__edit">
                      <label className="mb-field">
                        <span>Day</span>
                        <input
                          type="date"
                          value={use.date}
                          onChange={(event) => {
                            if (event.target.value)
                              dispatch({
                                type: 'MOVE_USE',
                                useId: use.id,
                                date: event.target.value,
                                slot: use.slot,
                              });
                          }}
                        />
                      </label>
                      <label className="mb-field">
                        <span>Meal</span>
                        <select
                          value={use.slot}
                          onChange={(event) =>
                            dispatch({
                              type: 'MOVE_USE',
                              useId: use.id,
                              date: use.date,
                              slot: event.target.value as MealType,
                            })
                          }
                        >
                          {mealTypes.map((slot) => (
                            <option key={slot} value={slot}>
                              {humanRole(slot)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <LabelledButton
                        className="mb-button--quiet mb-button--small"
                        onClick={() => onReplace(use)}
                      >
                        Replace
                      </LabelledButton>
                      <LabelledButton
                        className="mb-button--quiet mb-button--small"
                        onClick={() =>
                          dispatch({ type: 'SKIP_USE', useId: use.id, skipped: !use.skipped })
                        }
                      >
                        {use.skipped ? 'Put it back' : 'Skip'}
                      </LabelledButton>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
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
  const swapChoice = week.choices.find((choice) => choice.id === swap?.choiceId);
  return (
    <section className="mb-page mb-week" aria-labelledby="week-heading">
      <header className="mb-page-header">
        <div>
          <h1 id="week-heading">My week</h1>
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
      <Schedule
        week={week}
        dispatch={dispatch}
        nameOf={(choiceId) => {
          const choice = week.choices.find((item) => item.id === choiceId);
          return (choice && recipeFor(choice)?.name) || 'Saved recipe';
        }}
        onReplace={(use) => setSwap({ choiceId: use.choiceId, useId: use.id })}
      />
      {week.windows.length > 0 && (
        <section className="mb-week-windows" aria-labelledby="windows-heading">
          <h2 id="windows-heading">Time to cook</h2>
          <ul>
            {week.windows.map((window) => (
              <li key={window.id}>
                <label>
                  <span>
                    {dayName(window.date)}, {window.startTime}
                  </span>
                  <input
                    type="number"
                    min="1"
                    defaultValue={window.availableMinutes}
                    onBlur={(event) => {
                      const minutes = Number(event.target.value);
                      if (minutes > 0 && minutes !== window.availableMinutes)
                        dispatch({
                          type: 'MOVE_WINDOW',
                          windowId: window.id,
                          date: window.date,
                          startTime: window.startTime,
                          availableMinutes: minutes,
                        });
                    }}
                  />
                  <small>minutes</small>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}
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
          context={{ weekId: week.id, choiceId: yieldChoice.id }}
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
