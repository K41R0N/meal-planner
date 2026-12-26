import { Plus, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import type { BatchUse, BatchWeek, CookingWindow } from '@domain/experience-types';
import { mealsBeforeCooking } from '@domain/day';
import { mealTypes, type MealType } from '@domain/types';
import type { MealbookUIProps } from '../mealbook-contract';
import { humanRole, makeId } from '../components/shared';
import { AppDialog, LabelledButton, minutesText } from './controls';
import { countUnits, dayName } from './presentation';

type PageProps = Pick<MealbookUIProps, 'model' | 'dispatch'>;

interface CalendarEvent {
  id: string;
  kind: 'meal' | 'prep';
  date: string;
  start: number;
  minutes: number;
  title: string;
  detail: string;
  skipped: boolean;
  /** Its food is only cooked after this meal. */
  early?: boolean;
  use?: BatchUse;
  window?: CookingWindow;
}

const HOUR = 88;
const toMinutes = (time: string): number => {
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
};
const toTime = (minutes: number): string => {
  const safe = Math.min(23 * 60 + 45, Math.max(0, minutes));
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
};

const useWide = (): boolean => {
  const [query] = useState(() => window.matchMedia('(min-width: 1000px)'));
  const [wide, setWide] = useState(query.matches);
  useEffect(() => {
    const update = () => setWide(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [query]);
  return wide;
};

const weekDates = (week: BatchWeek): string[] =>
  Array.from({ length: week.days }, (_, offset) => {
    const day = new Date(`${week.weekStart}T12:00:00`);
    day.setDate(day.getDate() + offset);
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  });

function useEvents(
  { model }: Pick<PageProps, 'model'>,
  week: BatchWeek,
  nameOf: (choiceId: string) => string,
): CalendarEvent[] {
  const { household } = model.state.experience!;
  return useMemo(() => {
    const early = mealsBeforeCooking(model.state, week);
    const firstUse = new Map<string, string>();
    for (const use of week.uses)
      if (!use.skipped && use.date < (firstUse.get(use.choiceId) ?? '9999'))
        firstUse.set(use.choiceId, use.date);
    const meals = week.uses.map((use): CalendarEvent => {
      const time = household.mealTimes.find((item) => item.slot === use.slot);
      const choice = week.choices.find((item) => item.id === use.choiceId);
      const window = week.windows.find((item) => item.id === choice?.windowId);
      return {
        id: use.id,
        kind: 'meal',
        date: use.date,
        start: toMinutes(time?.startTime ?? '18:00'),
        minutes: time?.minutes ?? 60,
        title: nameOf(use.choiceId),
        detail: use.skipped
          ? 'Skipped'
          : `${
              early.has(use.id)
                ? 'Not cooked by then'
                : choice?.readyBatchId || window
                  ? 'Ready'
                  : firstUse.get(use.choiceId) === use.date
                    ? 'Cook'
                    : 'Left over'
            }${early.has(use.id) ? '' : `, ${countUnits(use.portions, 'portion')}`}`,
        skipped: use.skipped,
        early: early.has(use.id),
        use,
      };
    });
    const prep = week.windows.map((window): CalendarEvent => {
      const cooked = week.choices.filter(
        (choice) => choice.windowId === window.id && !choice.reuseReady,
      );
      return {
        id: window.id,
        kind: 'prep',
        date: window.date,
        start: toMinutes(window.startTime),
        minutes: window.availableMinutes,
        title: 'Meal prep',
        detail: cooked.length
          ? cooked.map((choice) => nameOf(choice.id)).join(', ')
          : 'Nothing to cook yet',
        skipped: false,
        window,
      };
    });
    return [...meals, ...prep].sort(
      (a, b) => a.date.localeCompare(b.date) || a.start - b.start || a.kind.localeCompare(b.kind),
    );
  }, [household, model.state, nameOf, week]);
}

function MealDialog({
  use,
  title,
  week,
  dispatch,
  onReplace,
  onClose,
  nameSlot,
}: {
  use: BatchUse;
  title: string;
  week: BatchWeek;
  dispatch: MealbookUIProps['dispatch'];
  onReplace: () => void;
  onClose: () => void;
  nameSlot: (slot: MealType) => string;
}) {
  const [date, setDate] = useState(use.date);
  const [slot, setSlot] = useState(use.slot);
  const moved = date !== use.date || slot !== use.slot;
  const recipeId = week.choices.find((choice) => choice.id === use.choiceId)?.recipeId;
  return (
    <AppDialog open onClose={onClose} labelledBy="meal-dialog-title">
      <section className="mb-dialog__surface">
        <header>
          <h2 id="meal-dialog-title">{title}</h2>
          <button type="button" className="mb-icon-button" onClick={onClose} aria-label="Close">
            <X size={19} />
          </button>
        </header>
        <div className="mb-two-fields mb-two-fields--always">
          <label className="mb-field">
            <span>Day</span>
            <select value={date} onChange={(event) => setDate(event.target.value)}>
              {weekDates(week).map((day) => (
                <option key={day} value={day}>
                  {dayName(day)}
                </option>
              ))}
            </select>
          </label>
          <label className="mb-field">
            <span>Meal</span>
            <select value={slot} onChange={(event) => setSlot(event.target.value as MealType)}>
              {mealTypes
                .filter((item) => week.slots.includes(item) || item === use.slot)
                .map((item) => (
                  <option key={item} value={item}>
                    {nameSlot(item)}
                  </option>
                ))}
            </select>
          </label>
        </div>
        {recipeId && (
          <button
            type="button"
            className="mb-link-button"
            onClick={() => {
              onClose();
              dispatch({ type: 'OPEN_RECIPE', recipeId });
            }}
          >
            See the recipe
          </button>
        )}
        <footer>
          <LabelledButton
            className="mb-button--quiet"
            onClick={() => {
              if (dispatch({ type: 'SKIP_USE', useId: use.id, skipped: !use.skipped })) onClose();
            }}
          >
            {use.skipped ? 'Put it back' : 'Skip this meal'}
          </LabelledButton>
          <LabelledButton className="mb-button--quiet" onClick={onReplace}>
            Replace
          </LabelledButton>
          <LabelledButton
            disabled={!moved}
            onClick={() => {
              if (dispatch({ type: 'MOVE_USE', useId: use.id, date, slot })) onClose();
            }}
          >
            Move
          </LabelledButton>
        </footer>
      </section>
    </AppDialog>
  );
}

function PrepDialog({
  window,
  isNew,
  week,
  dispatch,
  onClose,
}: {
  window: CookingWindow;
  isNew: boolean;
  week: BatchWeek;
  dispatch: MealbookUIProps['dispatch'];
  onClose: () => void;
}) {
  const [date, setDate] = useState(window.date);
  const [startTime, setStartTime] = useState(window.startTime);
  const [minutes, setMinutes] = useState(String(window.availableMinutes));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (
      dispatch({
        type: 'RUN',
        command: {
          type: isNew ? 'week.addWindow' : 'week.moveWindow',
          windowId: window.id,
          date,
          startTime,
          availableMinutes: Number(minutes),
        },
      })
    )
      onClose();
  };
  return (
    <AppDialog open onClose={onClose} labelledBy="prep-dialog-title">
      <form className="mb-dialog__surface" onSubmit={submit}>
        <header>
          <h2 id="prep-dialog-title">{isNew ? 'Add time to cook' : 'Meal prep time'}</h2>
          <button type="button" className="mb-icon-button" onClick={onClose} aria-label="Close">
            <X size={19} />
          </button>
        </header>
        <label className="mb-field">
          <span>Day</span>
          <select value={date} onChange={(event) => setDate(event.target.value)}>
            {weekDates(week).map((day) => (
              <option key={day} value={day}>
                {dayName(day)}
              </option>
            ))}
          </select>
        </label>
        <div className="mb-two-fields mb-two-fields--always">
          <label className="mb-field">
            <span>Starts</span>
            <input
              type="time"
              value={startTime}
              required
              onChange={(event) => setStartTime(event.target.value)}
            />
          </label>
          <label className="mb-field">
            <span>Minutes</span>
            <input
              type="number"
              min="10"
              max="720"
              inputMode="numeric"
              value={minutes}
              required
              onChange={(event) => setMinutes(event.target.value)}
            />
          </label>
        </div>
        <footer>
          {!isNew && (
            <LabelledButton
              className="mb-button--quiet"
              onClick={() => {
                if (
                  dispatch({
                    type: 'RUN',
                    command: { type: 'week.removeWindow', windowId: window.id },
                    done: 'Removed. Its recipes are now cooked on the day.',
                  })
                )
                  onClose();
              }}
            >
              Remove
            </LabelledButton>
          )}
          <LabelledButton type="submit">{isNew ? 'Add' : 'Save'}</LabelledButton>
        </footer>
      </form>
    </AppDialog>
  );
}

/**
 * The week by time of day. A wide screen shows a calendar where blocks can be dragged; a phone
 * shows the same entries as a list. Every drag has a tap or keyboard way through the dialogs.
 */
export function WeekCalendar({
  model,
  dispatch,
  week,
  nameOf,
  onReplace,
}: PageProps & {
  week: BatchWeek;
  nameOf: (choiceId: string) => string;
  onReplace: (use: BatchUse) => void;
}) {
  const wide = useWide();
  const events = useEvents({ model }, week, nameOf);
  const { mealTimes } = model.state.experience!.household;
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<CookingWindow | null>(null);
  const dragged = useRef<{ event: CalendarEvent; grab: number } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const dates = weekDates(week);
  const from = Math.max(
    0,
    Math.floor(Math.min(10 * 60, ...events.map((event) => event.start)) / 60) - 1,
  );
  const to = Math.min(
    24,
    Math.ceil(Math.max(17 * 60, ...events.map((event) => event.start + event.minutes)) / 60) + 1,
  );
  const nameSlot = (slot: MealType) =>
    mealTimes.find((item) => item.slot === slot)?.name ?? humanRole(slot);
  const minutesAt = (event: { clientY: number; currentTarget: Element }, grab = 0): number => {
    const top = event.currentTarget.getBoundingClientRect().top;
    return Math.round((((event.clientY - grab - top) / HOUR) * 60) / 15) * 15 + from * 60;
  };
  const newWindow = (date: string, start = 11 * 60): CookingWindow => ({
    id: makeId('window'),
    date,
    startTime: toTime(start),
    availableMinutes: 120,
  });
  const drop = (event: DragEvent, date: string) => {
    event.preventDefault();
    setOver(null);
    const moving = dragged.current;
    dragged.current = null;
    if (!moving) return;
    const start = minutesAt(event, moving.grab);
    if (moving.event.window)
      dispatch({
        type: 'MOVE_WINDOW',
        windowId: moving.event.window.id,
        date,
        startTime: toTime(start),
        availableMinutes: moving.event.window.availableMinutes,
      });
    else if (moving.event.use) {
      // A meal lands on the nearest meal time of that day.
      const { use } = moving.event;
      const nearest = week.slots
        .map((slot) => ({
          slot,
          away: Math.abs(
            toMinutes(mealTimes.find((item) => item.slot === slot)?.startTime ?? '18:00') - start,
          ),
        }))
        .sort((a, b) => a.away - b.away)[0];
      const slot = nearest?.slot ?? use.slot;
      if (date !== use.date || slot !== use.slot)
        dispatch({ type: 'MOVE_USE', useId: use.id, date, slot });
    }
  };
  const opened = events.find((event) => event.id === open);
  const block = (event: CalendarEvent) => (
    <button
      key={event.id}
      type="button"
      className={`mb-event mb-event--${event.kind} ${event.skipped ? 'is-skipped' : ''} ${event.early ? 'is-early' : ''}`}
      onClick={(click) => {
        click.stopPropagation();
        setOpen(event.id);
      }}
      {...(wide
        ? {
            draggable: true,
            style: {
              top: ((event.start - from * 60) / 60) * HOUR,
              height: Math.max(62, (event.minutes / 60) * HOUR - 3),
            },
            onDragStart: (drag: DragEvent) => {
              drag.dataTransfer.effectAllowed = 'move';
              drag.dataTransfer.setData('text/plain', event.title);
              dragged.current = {
                event,
                grab: drag.clientY - drag.currentTarget.getBoundingClientRect().top,
              };
            },
          }
        : {})}
    >
      <span className="mb-event__time">
        {toTime(event.start)}
        {!wide && event.kind === 'prep' && ` for ${minutesText(event.minutes)}`}
        {!wide && event.use && ` ${nameSlot(event.use.slot).toLowerCase()}`}
      </span>
      <strong>{event.title}</strong>
      <small>{event.detail}</small>
    </button>
  );
  return (
    <section className="mb-calendar-section" aria-labelledby="calendar-heading">
      <header className="mb-section-header">
        <h2 id="calendar-heading">Calendar</h2>
        <div>
          <LabelledButton
            className="mb-button--quiet mb-button--small"
            onClick={() =>
              setAdding(newWindow(dates.find((date) => date >= model.date) ?? dates[0]))
            }
          >
            <Plus size={17} aria-hidden="true" /> Add time to cook
          </LabelledButton>
          <LabelledButton
            className="mb-button--quiet mb-button--small"
            onClick={() => dispatch({ type: 'EXPORT_CALENDAR' })}
          >
            Save as calendar file
          </LabelledButton>
        </div>
      </header>
      {wide ? (
        <div
          className="mb-calendar"
          style={{ gridTemplateColumns: `52px repeat(${dates.length}, minmax(0, 1fr))` }}
        >
          <div className="mb-calendar__hours" style={{ height: (to - from) * HOUR }}>
            {Array.from({ length: to - from }, (_, index) => (
              <span key={index} style={{ top: index * HOUR }}>
                {toTime((from + index) * 60)}
              </span>
            ))}
          </div>
          {dates.map((date) => (
            <section
              key={date}
              className={date === model.date ? 'is-today' : ''}
              aria-label={dayName(date)}
            >
              <h3>{dayName(date)}</h3>
              {/* The blocks inside are the keyboard route; this area only adds a quicker click. */}
              <div
                className={`mb-calendar__day ${over === date ? 'is-over' : ''}`}
                style={{ height: (to - from) * HOUR, backgroundSize: `100% ${HOUR}px` }}
                onClick={(event) => setAdding(newWindow(date, minutesAt(event)))}
                onDragOver={(event) => {
                  event.preventDefault();
                  setOver(date);
                }}
                onDragLeave={() => setOver(null)}
                onDrop={(event) => drop(event, date)}
              >
                {events.filter((event) => event.date === date).map(block)}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <ol className="mb-day-list">
          {dates.map((date) => {
            const list = events.filter((event) => event.date === date);
            return (
              <li key={date} className={date === model.date ? 'is-today' : ''}>
                <h3>{dayName(date)}</h3>
                <div>
                  {list.length ? list.map(block) : <p className="mb-quiet">Nothing planned</p>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {opened?.use && (
        <MealDialog
          use={opened.use}
          title={opened.title}
          week={week}
          dispatch={dispatch}
          nameSlot={nameSlot}
          onReplace={() => {
            setOpen(null);
            onReplace(opened.use!);
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {(opened?.window || adding) && (
        <PrepDialog
          key={(opened?.window ?? adding)!.id}
          window={(opened?.window ?? adding)!}
          isNew={!opened?.window}
          week={week}
          dispatch={dispatch}
          onClose={() => {
            setOpen(null);
            setAdding(null);
          }}
        />
      )}
    </section>
  );
}
