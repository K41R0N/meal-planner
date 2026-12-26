import { Plus } from 'lucide-react';
import { useState } from 'react';
import type { CookingWindow } from '@domain/experience-types';
import { localDate, makeId } from '../components/shared';
import { LabelledButton } from './controls';
import { dayName } from './presentation';

/** One stretch of time to cook ahead, on a day of the week being planned. */
export function WindowEntry({
  weekStart,
  days,
  onAdd,
}: {
  weekStart: string;
  days: number;
  onAdd: (window: CookingWindow) => void;
}) {
  const [date, setDate] = useState(weekStart);
  const [time, setTime] = useState('11:00');
  const [minutes, setMinutes] = useState('120');
  const dates = Array.from({ length: days }, (_, offset) => {
    const day = new Date(`${weekStart}T12:00:00`);
    day.setDate(day.getDate() + offset);
    return localDate(day);
  });
  const chosen = dates.includes(date) ? date : dates[0];
  const amount = Number(minutes);
  const valid = Boolean(time) && Number.isFinite(amount) && amount >= 10;
  return (
    <div className="mb-window-editor">
      <label className="mb-field">
        <span>Day</span>
        <select value={chosen} onChange={(event) => setDate(event.target.value)}>
          {dates.map((day) => (
            <option key={day} value={day}>
              {dayName(day)}
            </option>
          ))}
        </select>
      </label>
      <label className="mb-field">
        <span>From</span>
        <input type="time" value={time} onChange={(event) => setTime(event.target.value)} />
      </label>
      <label className="mb-field">
        <span>Minutes</span>
        <input
          type="number"
          min="10"
          step="5"
          inputMode="numeric"
          value={minutes}
          onChange={(event) => setMinutes(event.target.value)}
        />
      </label>
      <LabelledButton
        className="mb-button--quiet"
        disabled={!valid}
        onClick={() =>
          onAdd({ id: makeId('window'), date: chosen, startTime: time, availableMinutes: amount })
        }
      >
        <Plus size={17} aria-hidden="true" /> Add
      </LabelledButton>
    </div>
  );
}
