import { Plus, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Household, MealTime } from '@domain/experience-types';
import { mealTypes, type MealType } from '@domain/types';
import type { MealbookUIProps } from '../mealbook-contract';
import { humanRole } from '../components/shared';
import { LabelledButton, Stepper } from './controls';

const usualStart: Partial<Record<MealType, string>> = {
  breakfast: '08:00',
  lunch: '13:00',
  dinner: '19:00',
  snack: '16:00',
  dessert: '20:30',
};
// Monday first; the stored numbers follow Date, where 0 is Sunday.
const weekdays = [1, 2, 3, 4, 5, 6, 0].map((day) => ({
  day,
  short: new Intl.DateTimeFormat(undefined, { weekday: 'narrow' }).format(
    new Date(2023, 0, 1 + day),
  ),
  long: new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(new Date(2023, 0, 1 + day)),
}));

/** When the household eats and for how many. Everything else in the app follows these. */
export function HouseholdForm({
  household,
  dispatch,
}: {
  household: Household;
  dispatch: MealbookUIProps['dispatch'];
}) {
  const [people, setPeople] = useState(household.people);
  const [times, setTimes] = useState<MealTime[]>(household.mealTimes);
  const [adding, setAdding] = useState<MealType | ''>('');
  const patch = (slot: MealType, change: Partial<MealTime>) =>
    setTimes((current) =>
      current.map((item) => (item.slot === slot ? { ...item, ...change } : item)),
    );
  const free = mealTypes.filter(
    (slot) => usualStart[slot] && !times.some((item) => item.slot === slot),
  );
  const changed =
    JSON.stringify({ people, times }) !==
    JSON.stringify({ people: household.people, times: household.mealTimes });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const mealTimes = [...times].sort((a, b) => a.startTime.localeCompare(b.startTime));
    if (
      dispatch({
        type: 'RUN',
        command: { type: 'household.set', household: { people, mealTimes } },
        done: 'Saved. Today and new weeks use these times.',
      })
    )
      setTimes(mealTimes);
  };
  return (
    <section aria-labelledby="household-heading">
      <h2 id="household-heading">Meal times and people</h2>
      <form className="mb-household" onSubmit={submit}>
        <div className="mb-plan-row">
          <span>People eating</span>
          <Stepper label="People eating" value={people} max={20} onChange={setPeople} />
        </div>
        <ul>
          {times.map((item) => (
            <li key={item.slot}>
              <div className="mb-household__fields">
                <label className="mb-field">
                  <span>{humanRole(item.slot)} is called</span>
                  <input
                    value={item.name}
                    required
                    maxLength={60}
                    onChange={(event) => patch(item.slot, { name: event.target.value })}
                  />
                </label>
                <label className="mb-field">
                  <span>Starts</span>
                  <input
                    type="time"
                    value={item.startTime}
                    required
                    onChange={(event) => patch(item.slot, { startTime: event.target.value })}
                  />
                </label>
                <label className="mb-field">
                  <span>Minutes</span>
                  <input
                    type="number"
                    min="5"
                    max="480"
                    inputMode="numeric"
                    value={item.minutes || ''}
                    required
                    onChange={(event) => patch(item.slot, { minutes: Number(event.target.value) })}
                  />
                </label>
                {times.length > 1 && (
                  <button
                    type="button"
                    className="mb-icon-button"
                    aria-label={`Remove ${item.name}`}
                    onClick={() => setTimes(times.filter((other) => other.slot !== item.slot))}
                  >
                    <X size={19} />
                  </button>
                )}
              </div>
              <div className="mb-weekdays" role="group" aria-label={`Days with ${item.name}`}>
                {weekdays.map(({ day, short, long }) => {
                  const on = item.weekdays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-label={long}
                      aria-pressed={on}
                      disabled={on && item.weekdays.length === 1}
                      onClick={() =>
                        patch(item.slot, {
                          weekdays: on
                            ? item.weekdays.filter((value) => value !== day)
                            : [...item.weekdays, day].sort(),
                        })
                      }
                    >
                      {short}
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
        {free.length > 0 && (
          <div className="mb-inline-form">
            <label className="mb-field">
              <span>Add a meal</span>
              <select
                value={adding}
                onChange={(event) => setAdding(event.target.value as MealType | '')}
              >
                <option value="">Choose one</option>
                {free.map((slot) => (
                  <option key={slot} value={slot}>
                    {humanRole(slot)}
                  </option>
                ))}
              </select>
            </label>
            <LabelledButton
              className="mb-button--quiet"
              disabled={!adding}
              onClick={() => {
                if (!adding) return;
                setTimes([
                  ...times,
                  {
                    slot: adding,
                    name: humanRole(adding),
                    startTime: usualStart[adding]!,
                    minutes: 45,
                    weekdays: [0, 1, 2, 3, 4, 5, 6],
                  },
                ]);
                setAdding('');
              }}
            >
              <Plus size={17} aria-hidden="true" /> Add
            </LabelledButton>
          </div>
        )}
        <LabelledButton type="submit" disabled={!changed}>
          Save meal times
        </LabelledButton>
      </form>
    </section>
  );
}
