import { ArrowRight, X } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import type { BatchChoice, BatchUse, BatchWeek, CookingWindow } from '@domain/experience-types';
import type { ApplicationCommand } from '@domain/application-contracts';
import { suggestRecipes, usableRecipes } from '@domain/household';
import { perServingNutrition } from '@domain/nutrition';
import type { MealType, Recipe } from '@domain/types';
import type { MealbookModel, MealbookUIProps } from '../mealbook-contract';
import { humanRole } from '../components/shared';
import {
  AppDialog,
  LabelledButton,
  Macros,
  RecipeVisual,
  Stepper,
  cookTime,
  minutesText,
} from './controls';
import { countUnits, dayName, weekDates } from './presentation';
import { RecipePicker } from './RecipePicker';
import { SlotPicker } from './SlotPicker';
import type { ApplyToWeek } from './WeekCalendar';

type PageProps = Pick<MealbookUIProps, 'model' | 'dispatch'>;

export const slotName = (model: MealbookModel, slot: MealType): string =>
  model.state.experience!.household.mealTimes.find((item) => item.slot === slot)?.name ??
  humanRole(slot);

function SheetHeader({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  return (
    <header>
      <h2 id={id}>{title}</h2>
      <button type="button" className="mb-icon-button" onClick={onClose} aria-label="Close">
        <X size={19} />
      </button>
    </header>
  );
}

/** Everything one planned meal can need: move it, resize it, change it, cook it or drop it. */
export function MealSheet({
  model,
  dispatch,
  week,
  use,
  recipe,
  apply,
  onReplace,
  onCook,
  onClose,
}: PageProps & {
  week: BatchWeek;
  use: BatchUse;
  recipe: Recipe | undefined;
  apply: ApplyToWeek;
  onReplace: () => void;
  /** Absent when there is nothing to cook for it now. */
  onCook?: () => void;
  onClose: () => void;
}) {
  const choice = week.choices.find((item) => item.id === use.choiceId)!;
  const name = recipe?.name ?? 'Saved recipe';
  const settled = model.state.logs.some((log) => log.useId === use.id);
  const past = use.date < model.date;
  return (
    <AppDialog open onClose={onClose} labelledBy="meal-dialog-title">
      <section className="mb-dialog__surface">
        <SheetHeader id="meal-dialog-title" title={name} onClose={onClose} />
        <div className="mb-sheet__recipe">
          {recipe && <RecipeVisual recipe={recipe} thumbnail />}
          <div>
            <p>
              {dayName(use.date)}, {slotName(model, use.slot).toLowerCase()}
              {recipe && (
                <>
                  <br />
                  {cookTime(recipe, model.state.experience?.recipeProfiles[recipe.id])}
                </>
              )}
            </p>
            {recipe && <Macros nutrition={perServingNutrition(recipe)} per="serving" />}
          </div>
        </div>
        <div className="mb-sheet__actions">
          {onCook && <LabelledButton onClick={onCook}>Cook now</LabelledButton>}
          <LabelledButton
            className="mb-button--quiet"
            onClick={() => {
              onClose();
              dispatch({
                type: 'OPEN_RECIPE',
                recipeId: choice.recipeId,
                batchId: choice.readyBatchId ?? undefined,
              });
            }}
          >
            See recipe
          </LabelledButton>
          {!settled && !past && (
            <>
              <LabelledButton className="mb-button--quiet" onClick={onReplace}>
                Replace
              </LabelledButton>
              <LabelledButton
                className="mb-button--quiet"
                onClick={() => {
                  if (
                    apply(
                      [{ type: 'week.clearMeal', useId: use.id }],
                      `${name} is off ${dayName(use.date)}.`,
                    )
                  )
                    onClose();
                }}
              >
                Take off
              </LabelledButton>
            </>
          )}
        </div>
        {!settled && !past && (
          <>
            <div className="mb-sheet__row">
              <span>Portions for this meal</span>
              <Stepper
                label="Portions for this meal"
                value={use.portions}
                max={50}
                onChange={(portions) =>
                  apply(
                    [{ type: 'week.setMealPortions', useId: use.id, portions }],
                    `${countUnits(portions, 'portion')} of ${name} on ${dayName(use.date)}.`,
                  )
                }
              />
            </div>
            <h3 className="mb-sheet__title">Move to</h3>
            <SlotPicker
              state={model.state}
              dates={weekDates(week.weekStart, week.days).filter((date) => date >= model.date)}
              current={{ date: use.date, slot: use.slot }}
              onPick={(date, slot) => {
                if (
                  apply(
                    [{ type: 'week.moveUse', useId: use.id, date, slot }],
                    `${name} moved to ${dayName(date)}, ${slotName(model, slot).toLowerCase()}.`,
                  )
                )
                  onClose();
              }}
            />
          </>
        )}
      </section>
    </AppDialog>
  );
}

const LENGTHS = [60, 90, 120, 180];

/** Time to cook ahead: when, how long, what is cooked in it, and whether it comes back weekly. */
export function PrepSheet({
  model,
  week,
  weekStart,
  days,
  window,
  isNew,
  apply,
  onClose,
}: Pick<PageProps, 'model'> & {
  week: BatchWeek | null;
  weekStart: string;
  days: number;
  window: CookingWindow;
  isNew: boolean;
  apply: ApplyToWeek;
  onClose: () => void;
}) {
  const { household } = model.state.experience!;
  const [date, setDate] = useState(window.date);
  const [startTime, setStartTime] = useState(window.startTime);
  const [minutes, setMinutes] = useState(window.availableMinutes);
  const batches = (week?.choices ?? []).filter((choice) => !choice.readyBatchId);
  const [cooked, setCooked] = useState(
    () =>
      new Set(batches.filter((choice) => choice.windowId === window.id).map((choice) => choice.id)),
  );
  const weekday = new Date(`${date}T12:00:00`).getDay();
  const habits = household.planning ?? { recipes: 5, time: null, prep: [], useReady: true };
  const repeats = habits.prep.some(
    (item) => item.weekday === weekday && item.startTime === startTime,
  );
  const [weekly, setWeekly] = useState(repeats);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const commands: ApplicationCommand[] = [
      {
        type: isNew ? 'week.addWindow' : 'week.moveWindow',
        windowId: window.id,
        date,
        startTime,
        availableMinutes: minutes,
      },
      ...batches
        .filter((choice) => cooked.has(choice.id) !== (choice.windowId === window.id))
        .map(
          (choice): ApplicationCommand => ({
            type: 'week.assignWindow',
            choiceId: choice.id,
            windowId: cooked.has(choice.id) ? window.id : null,
          }),
        ),
    ];
    if (weekly !== repeats)
      commands.push({
        type: 'household.set',
        household: {
          ...household,
          planning: {
            ...habits,
            prep: weekly
              ? [...habits.prep, { weekday, startTime, minutes }]
              : habits.prep.filter(
                  (item) => item.weekday !== weekday || item.startTime !== startTime,
                ),
          },
        },
      });
    if (apply(commands, `${minutesText(minutes)} to cook on ${dayName(date)}, from ${startTime}.`))
      onClose();
  };
  return (
    <AppDialog open onClose={onClose} labelledBy="prep-dialog-title">
      <form className="mb-dialog__surface" onSubmit={submit}>
        <SheetHeader
          id="prep-dialog-title"
          title={isNew ? 'Set aside time to cook' : 'Time to cook ahead'}
          onClose={onClose}
        />
        <div className="mb-two-fields mb-two-fields--always">
          <label className="mb-field">
            <span>Day</span>
            <select value={date} onChange={(event) => setDate(event.target.value)}>
              {weekDates(weekStart, days)
                .filter((day) => day >= model.date || day === window.date)
                .map((day) => (
                  <option key={day} value={day}>
                    {dayName(day)}
                  </option>
                ))}
            </select>
          </label>
          <label className="mb-field">
            <span>Starts</span>
            <input
              type="time"
              value={startTime}
              required
              onChange={(event) => setStartTime(event.target.value)}
            />
          </label>
        </div>
        <div className="mb-choice-row" role="group" aria-label="How long">
          {[...new Set([...LENGTHS, window.availableMinutes])]
            .sort((a, b) => a - b)
            .map((length) => (
              <button
                key={length}
                type="button"
                aria-pressed={minutes === length}
                onClick={() => setMinutes(length)}
              >
                {length % 60 === 0 ? `${length / 60} h` : minutesText(length)}
              </button>
            ))}
        </div>
        {batches.length > 0 && (
          <fieldset className="mb-fieldset">
            <legend>Cook then</legend>
            {batches.map((choice) => {
              const recipe = model.state.recipes.find((item) => item.id === choice.recipeId);
              return (
                <label key={choice.id} className="mb-check-row">
                  <input
                    type="checkbox"
                    checked={cooked.has(choice.id)}
                    onChange={() =>
                      setCooked((current) => {
                        const next = new Set(current);
                        if (!next.delete(choice.id)) next.add(choice.id);
                        return next;
                      })
                    }
                  />
                  <span>
                    <b>{recipe?.name ?? 'Saved recipe'}</b>
                    <small>
                      {countUnits(choice.portions, 'portion')}
                      {recipe &&
                        `, ${cookTime(recipe, model.state.experience?.recipeProfiles[recipe.id])}`}
                    </small>
                  </span>
                </label>
              );
            })}
          </fieldset>
        )}
        <label className="mb-check-row">
          <input
            type="checkbox"
            checked={weekly}
            onChange={(event) => setWeekly(event.target.checked)}
          />
          <span>
            <b>Every week</b>
            <small>New weeks start with this time set aside</small>
          </span>
        </label>
        <footer>
          {!isNew && (
            <LabelledButton
              className="mb-button--quiet"
              onClick={() => {
                if (
                  apply(
                    [{ type: 'week.removeWindow', windowId: window.id }],
                    'Removed. Its recipes are now cooked on the day.',
                  )
                )
                  onClose();
              }}
            >
              Remove
            </LabelledButton>
          )}
          <LabelledButton type="submit">{isNew ? 'Set aside' : 'Save'}</LabelledButton>
        </footer>
      </form>
    </AppDialog>
  );
}

/** Picks what goes on one meal of the week. */
export function PickSheet({
  model,
  week,
  date,
  slot,
  replacing,
  onPick,
  onClose,
}: Pick<PageProps, 'model'> & {
  week: BatchWeek | null;
  date: string;
  slot: MealType;
  replacing?: string;
  onPick: (recipe: Recipe) => void;
  onClose: () => void;
}) {
  const suggestions = useMemo(
    () =>
      suggestRecipes(model.state, slot, {
        exclude: new Set(week?.choices.map((choice) => choice.recipeId)),
      }),
    [model.state, slot, week],
  );
  return (
    <AppDialog open onClose={onClose} labelledBy="pick-title">
      <section className="mb-dialog__surface mb-dialog__surface--tall">
        <SheetHeader
          id="pick-title"
          title={`${slotName(model, slot)}, ${dayName(date)}`}
          onClose={onClose}
        />
        <RecipePicker
          recipes={usableRecipes(model.state)}
          profiles={model.state.experience?.recipeProfiles}
          excludeId={replacing}
          suggestions={suggestions}
          onPick={onPick}
        />
      </section>
    </AppDialog>
  );
}

export function SwapDialog({
  model,
  dispatch,
  week,
  choice,
  onClose,
}: PageProps & { week: BatchWeek; choice: BatchChoice; onClose: () => void }) {
  const current = model.state.recipes.find((recipe) => recipe.id === choice.recipeId);
  const suggestions = useMemo(() => {
    const exclude = new Set(week.choices.map((item) => item.recipeId));
    const slots = new Set(
      week.uses.filter((item) => item.choiceId === choice.id).map((item) => item.slot),
    );
    return [
      ...new Set(
        [...(slots.size ? slots : week.slots)].flatMap((slot) =>
          suggestRecipes(model.state, slot, { exclude }),
        ),
      ),
    ];
  }, [choice.id, model.state, week]);
  return (
    <AppDialog open onClose={onClose} labelledBy="swap-title">
      <section className="mb-dialog__surface mb-dialog__surface--tall">
        <SheetHeader
          id="swap-title"
          title={`Swap ${current?.name ?? 'this recipe'}`}
          onClose={onClose}
        />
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
                  scope: 'batch',
                  weekId: week.id,
                  targetId: choice.id,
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

export function SwapPreviewDialog({
  model,
  preview,
  dispatch,
}: PageProps & { preview: NonNullable<MealbookModel['swapPreview']> }) {
  const cancel = () => dispatch({ type: 'CANCEL_SWAP' });
  const previous = model.week?.choices.find((choice) => choice.id === preview.request.targetId);
  const name = (id: string | undefined, fallback: string) =>
    model.state.recipes.find((recipe) => recipe.id === id)?.name ?? fallback;
  return (
    <AppDialog open onClose={cancel} labelledBy="swap-preview-title">
      <section className="mb-dialog__surface mb-dialog__surface--sticky">
        <SheetHeader id="swap-preview-title" title="Swap this recipe?" onClose={cancel} />
        <div className="mb-dialog__body">
          <p className="mb-swap-recipes">
            <span>{name(previous?.recipeId, 'Current recipe')}</span>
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
