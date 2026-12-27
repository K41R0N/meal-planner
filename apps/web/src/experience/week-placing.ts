import type { ApplicationCommand } from '@domain/application-contracts';
import { coversDate, weekOn } from '@domain/household';
import type { BatchWeek } from '@domain/experience-types';
import type { AppState, MealType } from '@domain/types';
import { addDays } from './presentation';

const lastDate = (week: BatchWeek): string => addDays(week.weekStart, week.days - 1);

/** The saved week a day belongs to, a draft included. */
export const weekFor = (state: AppState, date: string): BatchWeek | null => {
  const experience = state.experience!;
  return (
    weekOn(experience, date) ??
    experience.weeks.filter((week) => coversDate(week, date)).at(-1) ??
    null
  );
};

/** Free days from `date` up to the next saved week, seven at most. */
export const freeDays = (weeks: BatchWeek[], date: string): number => {
  let days = 1;
  while (days < 7 && !weeks.some((week) => coversDate(week, addDays(date, days)))) days += 1;
  return days;
};

/** Puts a recipe on a meal of any day, and starts that day's week when it has none. */
export const placeOn = (
  state: AppState,
  recipeId: string,
  date: string,
  slot: MealType,
  today: string,
  newId: () => string,
): ApplicationCommand[] => {
  const { weeks, activeWeekId } = state.experience!;
  const week = weekFor(state, date);
  const place = { type: 'week.placeRecipe' as const, recipeId, date, slot };
  if (week)
    return week.id === activeWeekId ? [place] : [{ type: 'week.select', weekId: week.id }, place];
  const ends = weeks.map(lastDate).filter((end) => end < date);
  const weekStart = [today, addDays(date, -6), ...ends.map((end) => addDays(end, 1))]
    .sort()
    .at(-1)!;
  return [
    { type: 'week.start', weekId: newId(), weekStart, days: freeDays(weeks, weekStart) },
    place,
  ];
};
