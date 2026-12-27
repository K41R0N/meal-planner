import { ChefHat, Plus } from 'lucide-react';
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import type { BatchUse, BatchWeek, CookingWindow } from '@domain/experience-types';
import type { ApplicationCommand } from '@domain/application-contracts';
import { mealsBeforeCooking } from '@domain/day';
import { mealTimesOn } from '@domain/household';
import type { MealType, Recipe } from '@domain/types';
import type { MealbookModel } from '../mealbook-contract';
import { displayNumber, humanRole } from '../components/shared';
import { useCalendarDrag, type DragPoint } from './calendar-drag';
import { RecipeVisual, minutesText } from './controls';
import { dayName, weekDates } from './presentation';

/** One change to the week shown, made by a gesture and undone as one. */
export type ApplyToWeek = (commands: ApplicationCommand[], done: string) => boolean;

type Lifted =
  | { kind: 'meal'; use: BatchUse; name: string }
  | { kind: 'recipe'; recipe: Recipe }
  | { kind: 'prep'; window: CookingWindow }
  | { kind: 'length'; window: CookingWindow };
type Target =
  | { kind: 'slot'; date: string; slot: MealType }
  | { kind: 'window'; window: CookingWindow }
  | { kind: 'time'; date: string; start: number; minutes: number };

const FROM = 7;
const TO = 24;
export const toMinutes = (time: string): number => {
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
};
export const toTime = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

interface Block {
  key: string;
  date: string;
  start: number;
  minutes: number;
}
interface MealBlock extends Block {
  use: BatchUse;
  slot: MealType;
  name: string;
  recipe: Recipe | undefined;
  status: string;
  /** Its food is only cooked after this meal. */
  early: boolean;
  /** Eaten or on the stove, so it stays where it is. */
  settled: boolean;
}

export function useWeekBlocks(model: MealbookModel, week: BatchWeek | null, dates: string[]) {
  const { state } = model;
  const { household, batches, dailyChoices, sessions } = state.experience!;
  return useMemo(() => {
    const timeOf = (slot: MealType) => {
      const time = household.mealTimes.find((item) => item.slot === slot);
      return { start: toMinutes(time?.startTime ?? '18:00'), minutes: time?.minutes ?? 60 };
    };
    const early = week ? mealsBeforeCooking(state, week) : new Set<string>();
    const firstUse = new Map<string, string>();
    const uses = (week?.uses ?? []).filter((use) => !use.skipped);
    for (const use of uses)
      if (use.date < (firstUse.get(use.choiceId) ?? '9999')) firstUse.set(use.choiceId, use.date);
    const meals = uses.map((use): MealBlock => {
      const choice = week!.choices.find((item) => item.id === use.choiceId);
      const recipe =
        batches.find((batch) => batch.id === choice?.readyBatchId)?.recipeSnapshot ??
        state.recipes.find((item) => item.id === choice?.recipeId);
      const eaten = state.logs.some((log) => log.useId === use.id);
      const cooking = dailyChoices.some(
        (daily) =>
          daily.useId === use.id &&
          sessions.some((item) => item.id === daily.sessionId && !item.finishedAt),
      );
      return {
        key: use.id,
        date: use.date,
        ...timeOf(use.slot),
        use,
        slot: use.slot,
        name: recipe?.name ?? 'Saved recipe',
        recipe,
        early: early.has(use.id),
        settled: eaten || cooking,
        status: eaten
          ? 'Eaten'
          : cooking
            ? 'Cooking'
            : early.has(use.id)
              ? 'Not cooked by then'
              : choice?.readyBatchId || choice?.windowId
                ? 'Ready'
                : firstUse.get(use.choiceId) === use.date
                  ? 'Cook'
                  : 'Left over',
      };
    });
    const taken = new Set(meals.map((meal) => `${meal.date}|${meal.slot}`));
    const open = dates
      .filter((date) => date >= model.date)
      .flatMap((date) =>
        mealTimesOn(state, date)
          .filter((time) => !taken.has(`${date}|${time.slot}`))
          .filter(
            (time) =>
              !dailyChoices.some(
                (daily) => daily.date === date && daily.slot === time.slot && daily.logId,
              ),
          )
          .map((time) => ({
            key: `${date}|${time.slot}`,
            date,
            ...timeOf(time.slot),
            slot: time.slot,
            name: time.name,
          })),
      );
    return { meals, open };
  }, [batches, dailyChoices, dates, household, model.date, sessions, state, week]);
}

/**
 * The week by day and time. Every block moves with a mouse, a finger or the keyboard: a meal to
 * another meal, where it trades places with what is there, or onto time to cook, which cooks it
 * then; time to cook to any quarter of an hour. Tapping a block opens the same choices as buttons.
 */
export function WeekCalendar({
  model,
  week,
  weekStart,
  days,
  apply,
  ideas,
  onOpenMeal,
  onOpenPrep,
  onAddPrep,
  onPickFor,
}: {
  model: MealbookModel;
  week: BatchWeek | null;
  weekStart: string;
  days: number;
  apply: ApplyToWeek;
  /** Recipes beside the calendar that can be dragged onto a meal. */
  ideas?: { recipes: Recipe[]; header: React.ReactNode; onOpen: (recipe: Recipe) => void };
  onOpenMeal: (use: BatchUse) => void;
  onOpenPrep: (window: CookingWindow) => void;
  onAddPrep: (date: string, startTime: string) => void;
  onPickFor: (date: string, slot: MealType) => void;
}) {
  const dates = useMemo(() => weekDates(weekStart, days), [weekStart, days]);
  const { meals, open } = useWeekBlocks(model, week, dates);
  const { mealTimes } = model.state.experience!.household;
  const windows = week?.windows ?? [];
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const mealName = (slot: MealType) =>
    mealTimes.find((item) => item.slot === slot)?.name ?? humanRole(slot);
  /** Blocks are read and tabbed through in the order of the day. */
  const startOf = new Map([
    ...windows.map((window): [string, number] => [window.id, toMinutes(window.startTime)]),
    ...[...meals, ...open].map((block): [string, number] => [block.key, block.start]),
  ]);
  const starts = [...meals, ...open].map((block) => block.start);
  const from = Math.min(FROM, ...starts.map((start) => Math.floor(start / 60)));

  // Opens on the meals, with today at the left edge where the days do not all fit.
  useLayoutEffect(() => {
    const area = scroller.current;
    const days = grid.current;
    if (!area || !days) return;
    const hour = days.offsetHeight / (TO - from);
    const first = Math.min(...starts, 11 * 60, ...windows.map((item) => toMinutes(item.startTime)));
    area.scrollTop = Math.max(0, (first / 60 - from) * hour - 26);
    const today = dates.indexOf(model.date);
    area.scrollLeft = today > 0 ? (days.offsetWidth / dates.length) * today : 0;
    // Only when another week comes into view; a change to this one must not move the calendar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekStart]);

  const place = (point: DragPoint) => {
    const area = scroller.current?.getBoundingClientRect();
    const box = grid.current?.getBoundingClientRect();
    if (!area || !box) return null;
    if (point.x < area.left || point.x > area.right || point.y < area.top || point.y > area.bottom)
      return null;
    const date = dates[Math.floor(((point.x - box.left) / box.width) * dates.length)];
    if (!date || date < model.date) return null;
    const minutes = (y: number) => from * 60 + ((y - box.top) / box.height) * (TO - from) * 60;
    return { date, at: minutes(point.y), top: minutes(point.y - point.grabY) };
  };
  const quarter = (minutes: number) => Math.round(minutes / 15) * 15;

  const { drag, begin } = useCalendarDrag<Lifted, Target>({
    scroller,
    resolve: (item, point) => {
      const spot = place(point);
      if (item.kind === 'length') {
        const box = grid.current!.getBoundingClientRect();
        const start = toMinutes(item.window.startTime);
        const end = from * 60 + ((point.y - box.top) / box.height) * (TO - from) * 60;
        const minutes = Math.min(720, TO * 60 - start, Math.max(30, quarter(end - start)));
        return { kind: 'time', date: item.window.date, start, minutes };
      }
      if (!spot) return null;
      if (item.kind === 'prep') {
        const minutes = item.window.availableMinutes;
        const start = Math.min(
          TO * 60 - Math.min(minutes, 60),
          Math.max(from * 60, quarter(spot.top)),
        );
        return { kind: 'time', date: spot.date, start, minutes };
      }
      const choice =
        item.kind === 'meal' && week?.choices.find((entry) => entry.id === item.use.choiceId);
      const window =
        choice &&
        !choice.readyBatchId &&
        windows.find((entry) => {
          const start = toMinutes(entry.startTime);
          return (
            entry.date === spot.date && spot.at >= start && spot.at < start + entry.availableMinutes
          );
        });
      if (window) return { kind: 'window', window };
      const offered = [
        ...new Set([
          ...mealTimesOn(model.state, spot.date).map((time) => time.slot),
          ...meals.filter((meal) => meal.date === spot.date).map((meal) => meal.slot),
        ]),
      ].filter(
        (slot) =>
          !meals.some((meal) => meal.date === spot.date && meal.slot === slot && meal.settled),
      );
      const away = (slot: MealType) => {
        const time = mealTimes.find((entry) => entry.slot === slot);
        return Math.abs(
          toMinutes(time?.startTime ?? '18:00') + (time?.minutes ?? 60) / 2 - spot.at,
        );
      };
      const slot = offered.sort((left, right) => away(left) - away(right))[0];
      return slot ? { kind: 'slot', date: spot.date, slot } : null;
    },
    onDrop: (item, target) => {
      if (target.kind === 'slot') {
        if (item.kind === 'meal') moveMeal(item.use, item.name, target.date, target.slot);
        if (item.kind === 'recipe')
          apply(
            [
              {
                type: 'week.placeRecipe',
                recipeId: item.recipe.id,
                date: target.date,
                slot: target.slot,
              },
            ],
            `${item.recipe.name} is on ${dayName(target.date)}.`,
          );
      } else if (target.kind === 'window' && item.kind === 'meal') {
        const choice = week!.choices.find((entry) => entry.id === item.use.choiceId)!;
        if (choice.windowId !== target.window.id)
          apply(
            [{ type: 'week.assignWindow', choiceId: choice.id, windowId: target.window.id }],
            `${item.name} is cooked ahead on ${dayName(target.window.date)}.`,
          );
      } else if (target.kind === 'time' && (item.kind === 'prep' || item.kind === 'length'))
        movePrep(item.window, target.date, target.start, target.minutes);
    },
  });

  const moveMeal = (use: BatchUse, name: string, date: string, slot: MealType) => {
    if (date === use.date && slot === use.slot) return;
    const there = meals.find((meal) => meal.date === date && meal.slot === slot);
    apply(
      [{ type: 'week.moveUse', useId: use.id, date, slot }],
      there
        ? `${name} and ${there.name} traded places.`
        : `${name} moved to ${dayName(date)}, ${mealName(slot).toLowerCase()}.`,
    );
  };
  const movePrep = (window: CookingWindow, date: string, start: number, minutes: number) => {
    const startTime = toTime(start);
    if (
      date === window.date &&
      startTime === window.startTime &&
      minutes === window.availableMinutes
    )
      return;
    apply(
      [
        {
          type: 'week.moveWindow',
          windowId: window.id,
          date,
          startTime,
          availableMinutes: minutes,
        },
      ],
      minutes === window.availableMinutes
        ? `Time to cook moved to ${dayName(date)}, ${startTime}.`
        : `${minutesText(minutes)} to cook on ${dayName(date)}.`,
    );
  };

  const arrow = (event: KeyboardEvent): [number, number] | null => {
    if (!event.shiftKey) return null;
    const step = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }[event.key] as [number, number] | undefined;
    if (!step) return null;
    event.preventDefault();
    return step;
  };
  const mealKeys = (event: KeyboardEvent, meal: MealBlock) => {
    const step = arrow(event);
    if (!step || meal.settled) return;
    const date = dates[dates.indexOf(meal.date) + step[0]];
    const order = mealTimes
      .slice()
      .sort((a, b) => a.startTime.localeCompare(b.startTime))
      .map((time) => time.slot);
    const slot = step[1] ? order[order.indexOf(meal.slot) + step[1]] : meal.slot;
    if (date && date >= model.date && slot) moveMeal(meal.use, meal.name, date, slot);
  };
  const prepKeys = (event: KeyboardEvent, window: CookingWindow) => {
    const step = arrow(event);
    if (!step) return;
    const date = dates[dates.indexOf(window.date) + step[0]];
    const start = toMinutes(window.startTime) + step[1] * 15;
    if (date && date >= model.date && start >= 0 && start < TO * 60 - 30)
      movePrep(window, date, start, window.availableMinutes);
  };

  const at = (start: number, minutes: number): CSSProperties =>
    ({
      '--at': (start - from * 60) / 60,
      '--for': minutes / 60,
    }) as CSSProperties;
  const target = drag?.target ?? null;
  const portion = new Map(
    week?.choices.map((choice) => [choice.id, choice.sourceUnitsPerPortion]) ?? [],
  );
  /** What one person eats that day, when every planned meal's numbers are known. */
  const daily = (date: string) => {
    const eaten = meals.filter((meal) => meal.date === date);
    const sum = (key: 'calories' | 'protein') =>
      eaten.reduce<number | null>((total, meal) => {
        const value = meal.recipe?.nutrition[key];
        return total === null || value === null || value === undefined
          ? null
          : total + value * (portion.get(meal.use.choiceId) ?? 1);
      }, 0);
    const [calories, protein] = [sum('calories'), sum('protein')];
    return eaten.length && calories !== null
      ? { calories: displayNumber(calories, 0), protein: protein && displayNumber(protein, 0) }
      : null;
  };
  const clock = new Date();
  const now = clock.getHours() * 60 + clock.getMinutes();

  return (
    <div className={`mb-planner ${ideas ? 'has-ideas' : ''} ${drag ? 'is-dragging' : ''}`}>
      <p id="calendar-keys" className="sr-only">
        Press Enter for the choices. Hold Shift and press an arrow key to move it.
      </p>
      <div className="mb-cal" ref={scroller} tabIndex={0} role="group" aria-label="Calendar">
        <div
          className="mb-cal__inner"
          style={{ '--days': dates.length, '--hours': TO - from } as CSSProperties}
        >
          <div className="mb-cal__corner" />
          <div className="mb-cal__heads">
            {dates.map((date) => {
              const day = new Date(`${date}T12:00:00`);
              const facts = daily(date);
              return (
                <h2
                  key={date}
                  className={`${date === model.date ? 'is-today' : ''} ${date < model.date ? 'is-over' : ''}`}
                >
                  <span>
                    {new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(day)}{' '}
                    <b>{day.getDate()}</b>
                  </span>
                  <small>
                    {facts
                      ? `${facts.calories} kcal${facts.protein ? `, ${facts.protein} g` : ''}`
                      : ' '}
                  </small>
                </h2>
              );
            })}
          </div>
          <div className="mb-cal__hours" aria-hidden="true">
            {Array.from({ length: TO - from }, (_, index) => (
              <span key={index} style={at((from + index) * 60, 0)}>
                {index > 0 && toTime((from + index) * 60)}
              </span>
            ))}
          </div>
          <div className="mb-cal__days" ref={grid}>
            {dates.map((date) => {
              const over = date < model.date;
              const slotHere = target?.kind === 'slot' && target.date === date ? target : null;
              const timeHere = target?.kind === 'time' && target.date === date ? target : null;
              return (
                <section
                  key={date}
                  aria-label={dayName(date)}
                  className={`mb-cal__day ${date === model.date ? 'is-today' : ''} ${over ? 'is-over' : ''}`}
                  // The blocks are the keyboard route. An empty hour is only a quicker click.
                  onClick={(event: MouseEvent<HTMLElement>) => {
                    if (event.target !== event.currentTarget || over) return;
                    const box = event.currentTarget.getBoundingClientRect();
                    const hour = ((event.clientY - box.top) / box.height) * (TO - from);
                    onAddPrep(date, toTime((from + Math.floor(hour)) * 60));
                  }}
                >
                  {[
                    ...windows
                      .filter((window) => window.date === date)
                      .map((window) => {
                        const cooked = week!.choices.filter(
                          (choice) => choice.windowId === window.id && !choice.reuseReady,
                        );
                        const names = cooked.map(
                          (choice) =>
                            model.state.recipes.find((item) => item.id === choice.recipeId)?.name ??
                            'Saved recipe',
                        );
                        const lifted =
                          (drag?.item.kind === 'prep' || drag?.item.kind === 'length') &&
                          drag.item.window.id === window.id;
                        return (
                          <div
                            key={window.id}
                            className={`mb-block mb-block--prep ${lifted ? 'is-lifted' : ''} ${
                              target?.kind === 'window' && target.window.id === window.id
                                ? 'is-target'
                                : ''
                            }`}
                            style={at(toMinutes(window.startTime), window.availableMinutes)}
                          >
                            <button
                              type="button"
                              aria-describedby="calendar-keys"
                              onPointerDown={begin({ kind: 'prep', window })}
                              onKeyDown={(event) => prepKeys(event, window)}
                              onClick={() => onOpenPrep(window)}
                            >
                              <span className="mb-block__top">
                                <ChefHat size={14} aria-hidden="true" /> {window.startTime}
                              </span>
                              <strong>Cook ahead, {minutesText(window.availableMinutes)}</strong>
                              <small>{names.length ? names.join(', ') : 'Drop a meal here'}</small>
                            </button>
                            <span
                              className="mb-block__grip"
                              aria-hidden="true"
                              onPointerDown={begin({ kind: 'length', window }, { now: true })}
                            />
                          </div>
                        );
                      }),
                    ...open
                      .filter((slot) => slot.date === date)
                      .map((slot) => (
                        <button
                          key={slot.key}
                          type="button"
                          className={`mb-block mb-block--open ${slotHere?.slot === slot.slot ? 'is-target' : ''}`}
                          style={at(slot.start, slot.minutes)}
                          aria-label={`Choose ${slot.name.toLowerCase()} for ${dayName(date)}`}
                          onClick={() => onPickFor(date, slot.slot)}
                        >
                          <Plus size={16} aria-hidden="true" /> {slot.name}
                        </button>
                      )),
                    ...meals
                      .filter((meal) => meal.date === date)
                      .map((meal) => {
                        const beside = windows.some((window) => {
                          const start = toMinutes(window.startTime);
                          return (
                            window.date === date &&
                            start < meal.start + Math.max(50, meal.minutes) &&
                            meal.start < start + window.availableMinutes
                          );
                        });
                        return (
                          <button
                            key={meal.key}
                            type="button"
                            className={[
                              'mb-block mb-block--meal',
                              `is-${meal.status.toLowerCase().replace(/ /g, '-')}`,
                              beside ? 'is-beside' : '',
                              slotHere?.slot === meal.slot ? 'is-target' : '',
                              drag?.item.kind === 'meal' && drag.item.use.id === meal.key
                                ? 'is-lifted'
                                : '',
                            ].join(' ')}
                            style={at(meal.start, meal.minutes)}
                            aria-describedby="calendar-keys"
                            onPointerDown={
                              meal.settled || over
                                ? undefined
                                : begin({ kind: 'meal', use: meal.use, name: meal.name })
                            }
                            onKeyDown={(event) => mealKeys(event, meal)}
                            onClick={() => onOpenMeal(meal.use)}
                          >
                            <span className="mb-block__top">
                              {toTime(meal.start)}
                              <i>{meal.status}</i>
                            </span>
                            <strong>{meal.name}</strong>
                          </button>
                        );
                      }),
                  ].sort((left, right) => startOf.get(left.key!)! - startOf.get(right.key!)!)}
                  {timeHere && (
                    <div
                      className="mb-block mb-block--shadow"
                      aria-hidden="true"
                      style={at(timeHere.start, timeHere.minutes)}
                    >
                      <span>
                        {toTime(timeHere.start)}, {minutesText(timeHere.minutes)}
                      </span>
                    </div>
                  )}
                  {date === model.date && now > from * 60 && (
                    <hr className="mb-cal__now" style={at(now, 0)} aria-hidden="true" />
                  )}
                </section>
              );
            })}
          </div>
        </div>
      </div>
      {ideas && (
        <aside className="mb-ideas" aria-label="Recipes to add">
          {ideas.header}
          <ul>
            {ideas.recipes.map((recipe) => (
              <li key={recipe.id}>
                <button
                  type="button"
                  onPointerDown={begin({ kind: 'recipe', recipe })}
                  onClick={() => ideas.onOpen(recipe)}
                >
                  <RecipeVisual recipe={recipe} thumbnail />
                  <strong>{recipe.name}</strong>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      )}
      {drag && (drag.item.kind === 'meal' || drag.item.kind === 'recipe') && (
        <div
          className={`mb-ghost ${target ? '' : 'is-nowhere'}`}
          aria-hidden="true"
          style={{
            width: Math.min(drag.width, 190),
            transform: `translate(${drag.point.x - Math.min(drag.grabX, 150)}px, ${drag.point.y - Math.min(drag.point.grabY, 40)}px)`,
          }}
        >
          <strong>{drag.item.kind === 'meal' ? drag.item.name : drag.item.recipe.name}</strong>
          <span>
            {target?.kind === 'slot'
              ? `${dayName(target.date)}, ${mealName(target.slot).toLowerCase()}`
              : target?.kind === 'window'
                ? 'Cook it then'
                : 'Let go to put it back'}
          </span>
        </div>
      )}
    </div>
  );
}
