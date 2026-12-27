import { CalendarArrowDown, Lock, LockOpen, Plus, RefreshCw, X } from 'lucide-react';
import { useState } from 'react';
import { planningHabits } from '@domain/household';
import type { BatchChoice, BatchWeek, PlanningHabits } from '@domain/experience-types';
import type { Recipe } from '@domain/types';
import type { MealbookUIProps } from '../mealbook-contract';
import { displayNumber } from '../components/shared';
import {
  LabelledButton,
  RecipeVisual,
  Stepper,
  TimeChips,
  cookTime,
  minutesText,
} from './controls';
import { countUnits, dayName, rangeName } from './presentation';
import { HouseholdForm } from './HouseholdForm';

type PageProps = Pick<MealbookUIProps, 'model' | 'dispatch'>;

const weekdayName = (weekday: number) =>
  new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(new Date(2023, 0, 1 + weekday));

/** What "Suggest my week" starts from. Every change saves itself. */
function Habits({ model, dispatch }: PageProps) {
  const { household } = model.state.experience!;
  const habits = planningHabits(model.state);
  const [adding, setAdding] = useState<{ weekday: number; startTime: string; minutes: number }>();
  const save = (change: Partial<PlanningHabits>, done: string) =>
    dispatch({
      type: 'DO',
      commands: [
        { type: 'household.set', household: { ...household, planning: { ...habits, ...change } } },
      ],
      done,
    });
  return (
    <section aria-labelledby="habits-heading">
      <h2 id="habits-heading">How weeks are suggested</h2>
      <div className="mb-sheet__row">
        <span>Different recipes in a week</span>
        <Stepper
          label="Different recipes"
          value={habits.recipes}
          max={14}
          onChange={(recipes) =>
            save({ recipes }, `New weeks use ${countUnits(recipes, 'recipe')}.`)
          }
        />
      </div>
      <TimeChips
        label="Longest recipe"
        value={habits.time ?? undefined}
        onChange={(time) => save({ time: time ?? null }, 'Saved for new weeks.')}
      />
      <h3>Usual times to cook ahead</h3>
      {habits.prep.length > 0 && (
        <ul className="mb-rows">
          {habits.prep.map((item, index) => (
            <li key={`${item.weekday}-${item.startTime}-${index}`}>
              <span>
                {weekdayName(item.weekday)}, {item.startTime}, {minutesText(item.minutes)}
              </span>
              <button
                type="button"
                className="mb-icon-button"
                aria-label={`Remove ${weekdayName(item.weekday)} ${item.startTime}`}
                onClick={() =>
                  save(
                    { prep: habits.prep.filter((_, other) => other !== index) },
                    'New weeks no longer set that time aside.',
                  )
                }
              >
                <X size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <div className="mb-inline-form">
          <label className="mb-field">
            <span>Day</span>
            <select
              value={adding.weekday}
              onChange={(event) => setAdding({ ...adding, weekday: Number(event.target.value) })}
            >
              {[1, 2, 3, 4, 5, 6, 0].map((weekday) => (
                <option key={weekday} value={weekday}>
                  {weekdayName(weekday)}
                </option>
              ))}
            </select>
          </label>
          <label className="mb-field">
            <span>Starts</span>
            <input
              type="time"
              value={adding.startTime}
              onChange={(event) => setAdding({ ...adding, startTime: event.target.value })}
            />
          </label>
          <label className="mb-field">
            <span>For</span>
            <select
              value={adding.minutes}
              onChange={(event) => setAdding({ ...adding, minutes: Number(event.target.value) })}
            >
              {[60, 90, 120, 150, 180, 240].map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutesText(minutes)}
                </option>
              ))}
            </select>
          </label>
          <LabelledButton
            disabled={!adding.startTime}
            onClick={() => {
              if (
                save(
                  { prep: [...habits.prep, adding] },
                  `New weeks set ${weekdayName(adding.weekday)} aside to cook.`,
                )
              )
                setAdding(undefined);
            }}
          >
            Add
          </LabelledButton>
        </div>
      ) : (
        <LabelledButton
          className="mb-button--quiet mb-button--small"
          onClick={() => setAdding({ weekday: 0, startTime: '11:00', minutes: 120 })}
        >
          <Plus size={17} aria-hidden="true" /> Add a usual time
        </LabelledButton>
      )}
      <label className="mb-check-row">
        <input
          type="checkbox"
          checked={habits.useReady}
          onChange={(event) => save({ useReady: event.target.checked }, 'Saved for new weeks.')}
        />
        <span>
          <b>Use up ready food first</b>
        </span>
      </label>
    </section>
  );
}

function BatchCard({
  model,
  dispatch,
  week,
  choice,
  recipe,
  onSwap,
  onCook,
}: PageProps & {
  week: BatchWeek;
  choice: BatchChoice;
  recipe: Recipe | undefined;
  onSwap: () => void;
  onCook: () => void;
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
        <h3>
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
        </h3>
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
          <button type="button" onClick={onCook}>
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

/** Everything about weeks that is not the calendar itself. */
export function WeekSettings({
  model,
  dispatch,
  week,
  recipeFor,
  onSwap,
  onCook,
  onOpenWeek,
}: PageProps & {
  /** The week on the calendar, when it is the current one. */
  week: BatchWeek | null;
  recipeFor: (choice: BatchChoice) => Recipe | undefined;
  onSwap: (choice: BatchChoice) => void;
  onCook: (choice: BatchChoice) => void;
  onOpenWeek: (week: BatchWeek) => void;
}) {
  const { household, weeks } = model.state.experience!;
  return (
    <div className="mb-week-settings">
      <div>
        <Habits model={model} dispatch={dispatch} />
        <HouseholdForm
          key={JSON.stringify([household.people, household.mealTimes])}
          household={household}
          dispatch={dispatch}
        />
      </div>
      <div>
        {week && week.choices.length > 0 && (
          <section aria-labelledby="batches-heading">
            <h2 id="batches-heading">Recipes, {rangeName(week.weekStart, week.days)}</h2>
            <div className="mb-batch-list">
              {week.choices.map((choice) => (
                <BatchCard
                  key={choice.id}
                  model={model}
                  dispatch={dispatch}
                  week={week}
                  choice={choice}
                  recipe={recipeFor(choice)}
                  onSwap={() => onSwap(choice)}
                  onCook={() => onCook(choice)}
                />
              ))}
            </div>
            <LabelledButton
              className="mb-button--quiet"
              onClick={() => dispatch({ type: 'EXPORT_CALENDAR' })}
            >
              <CalendarArrowDown size={18} aria-hidden="true" /> Save as calendar file
            </LabelledButton>
          </section>
        )}
        {weeks.length > 0 && (
          <section aria-labelledby="weeks-heading">
            <h2 id="weeks-heading">Saved weeks</h2>
            <ul className="mb-rows">
              {[...weeks]
                .sort((left, right) => right.weekStart.localeCompare(left.weekStart))
                .map((item) => (
                  <li key={item.id}>
                    <button type="button" onClick={() => onOpenWeek(item)}>
                      <strong>{rangeName(item.weekStart, item.days)}</strong>
                      <span>
                        {countUnits(
                          new Set(item.choices.map((entry) => entry.recipeId)).size,
                          'recipe',
                        )}
                        {item.confirmed ? '' : ', draft'}
                      </span>
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
