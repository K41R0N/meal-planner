import { Plus } from 'lucide-react';
import { mealTimesOn } from '@domain/household';
import type { AppState, MealType } from '@domain/types';
import { RecipeVisual } from './controls';
import { dayName } from './presentation';
import { weekFor } from './week-placing';

/** Days by meal: one tap says where a meal goes, and shows what is there already. */
export function SlotPicker({
  state,
  dates,
  current,
  onPick,
}: {
  state: AppState;
  dates: string[];
  current?: { date: string; slot: MealType };
  onPick: (date: string, slot: MealType) => void;
}) {
  return (
    <div className="mb-slots" role="group" aria-label="Day and meal">
      {state
        .experience!.household.mealTimes.slice()
        .sort((a, b) => a.startTime.localeCompare(b.startTime))
        .map((time) => (
          <div key={time.slot}>
            <h3>{time.name}</h3>
            <div className="mb-slots__row">
              {dates.map((date) => {
                const week = weekFor(state, date);
                const use = week?.uses.find(
                  (item) => item.date === date && item.slot === time.slot && !item.skipped,
                );
                const choice = week?.choices.find((item) => item.id === use?.choiceId);
                const recipe = state.recipes.find((item) => item.id === choice?.recipeId);
                const eaten = mealTimesOn(state, date).some((item) => item.slot === time.slot);
                const here = current?.date === date && current.slot === time.slot;
                const [weekday, number] = dayParts(date);
                return (
                  <button
                    key={date}
                    type="button"
                    className={here ? 'is-here' : ''}
                    disabled={here || (!eaten && !use)}
                    aria-label={`${dayName(date)}, ${time.name.toLowerCase()}${
                      here ? ', now here' : recipe ? `, instead of ${recipe.name}` : ''
                    }`}
                    onClick={() => onPick(date, time.slot)}
                  >
                    <span>
                      {weekday}
                      <br />
                      {number}
                    </span>
                    {recipe ? (
                      <RecipeVisual recipe={recipe} thumbnail />
                    ) : (
                      <i aria-hidden="true">{eaten && <Plus size={18} />}</i>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
    </div>
  );
}

const dayParts = (date: string): [string, string] => {
  const day = new Date(`${date}T12:00:00`);
  return [
    new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(day),
    String(day.getDate()),
  ];
};
