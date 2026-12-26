import type { AppState, Recipe } from './types';
import type {
  BatchChoice,
  BatchUse,
  BatchWeek,
  CookingSession,
  CookingWindow,
  MealTime,
  PreparedBatch,
  TodayContext,
} from './experience-types';
import { cookedBefore } from './batch-planner';
import { experienceEngine } from './experience';
import { mealTimesOn, recipeMinutes } from './household';

/** A batch to cook today that is not simply today's meal. */
export interface AheadBatch {
  weekId: string;
  choice: BatchChoice;
  recipe: Recipe;
  window: CookingWindow | null;
  uses: BatchUse[];
  session: CookingSession | null;
  batch: PreparedBatch | null;
}
export interface DayMeal {
  time: MealTime;
  context: TodayContext;
}
export interface DayPlan {
  date: string;
  meals: DayMeal[];
  /** Meal prep for this date, in cooking order. */
  ahead: AheadBatch[];
}

const activeWeekOf = (state: AppState): BatchWeek | null =>
  state.experience?.weeks.find((week) => week.id === state.experience?.activeWeekId) ?? null;

/** Batches planned into one of this date's cooking windows. */
const prepOn = (state: AppState, week: BatchWeek, date: string): AheadBatch[] =>
  week.windows
    .filter((window) => window.date === date)
    .sort((left, right) => left.startTime.localeCompare(right.startTime))
    .flatMap((window) =>
      week.choices
        .filter((choice) => choice.windowId === window.id && !choice.reuseReady)
        .flatMap((choice) => {
          const recipe = state.recipes.find((item) => item.id === choice.recipeId);
          if (!recipe) return [];
          return [
            {
              weekId: week.id,
              choice,
              recipe,
              window,
              uses: week.uses.filter((use) => use.choiceId === choice.id && !use.skipped),
              session:
                state.experience!.sessions.find(
                  (session) =>
                    session.weekId === week.id &&
                    session.recipeId === recipe.id &&
                    session.finishedAt === null,
                ) ?? null,
              batch:
                state.experience!.batches.find((batch) => batch.id === choice.readyBatchId) ?? null,
            },
          ];
        }),
    );

/** Everything to eat and cook on one date: the household's meals, then any cooking ahead. */
export function dayPlan(state: AppState, date: string): DayPlan {
  const meals = mealTimesOn(state, date).map((time) => ({
    time,
    context: experienceEngine.today(state, date, time.slot),
  }));
  const week = activeWeekOf(state);
  const eaten = new Set(meals.map((meal) => meal.context.use?.choiceId).filter(Boolean));
  // A week still being drafted is not a plan yet, though anything already on the stove is shown.
  const ahead = week
    ? prepOn(state, week, date)
        .filter((item) => week.confirmed || item.session !== null || item.batch !== null)
        .filter(
          // A batch made only for today's own meal is that meal, not extra prep.
          (item) => !eaten.has(item.choice.id) || item.uses.some((use) => use.date !== date),
        )
    : [];
  return { date, meals, ahead };
}

/** Planned meals that come before their food is cooked, after a meal or a cooking time moved. */
export function mealsBeforeCooking(state: AppState, week: BatchWeek): Set<string> {
  const early = week.uses.filter((use) => {
    const choice = week.choices.find((item) => item.id === use.choiceId);
    const window = week.windows.find((item) => item.id === choice?.windowId);
    if (use.skipped || !choice || choice.readyBatchId !== null || !window) return false;
    const time = state.experience!.household.mealTimes.find((item) => item.slot === use.slot);
    return !cookedBefore(window, { date: use.date, startTime: time?.startTime ?? null });
  });
  return new Set(early.map((use) => use.id));
}

const addMinutes = (date: string, time: string, minutes: number): string => {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const value = new Date(Date.UTC(year, month - 1, day, hour, minute + minutes));
  return value.toISOString().slice(0, 16).replace(/[-:]/g, '');
};
const escapeText = (value: string): string =>
  value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/([,;])/g, '\\$1');
/** Calendar lines may hold at most 75 bytes; longer ones continue after a space. */
const fold = (line: string): string => {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let part = '';
  for (const character of line) {
    if (encoder.encode(part + character).length > 73) {
      parts.push(part);
      part = '';
    }
    part += character;
  }
  return [...parts, part].join('\r\n ');
};

/**
 * A week as a calendar file. Times are the household's local times with no zone, so they stay put
 * wherever the file is opened; importing it again updates the same entries.
 */
export function weekCalendar(state: AppState, week: BatchWeek, stamp = new Date()): string {
  const made = `${stamp.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
  const event = (
    id: string,
    date: string,
    start: string,
    minutes: number,
    title: string,
    notes: string,
  ): string[] => [
    'BEGIN:VEVENT',
    `UID:${id}@mealbook`,
    `DTSTAMP:${made}`,
    `DTSTART:${addMinutes(date, start, 0)}00`,
    `DTEND:${addMinutes(date, start, minutes)}00`,
    `SUMMARY:${escapeText(title)}`,
    ...(notes ? [`DESCRIPTION:${escapeText(notes)}`] : []),
    'END:VEVENT',
  ];
  const nameOf = (choiceId: string): Recipe | undefined => {
    const choice = week.choices.find((item) => item.id === choiceId);
    return state.recipes.find((recipe) => recipe.id === choice?.recipeId);
  };
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Mealbook//Week//EN',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Meals',
  ];
  for (const use of week.uses) {
    const recipe = nameOf(use.choiceId);
    if (use.skipped || !recipe) continue;
    const time = state.experience!.household.mealTimes.find((item) => item.slot === use.slot);
    const minutes = recipeMinutes(state, recipe);
    lines.push(
      ...event(
        `meal-${use.id}`,
        use.date,
        time?.startTime ?? '18:00',
        time?.minutes ?? 60,
        `${time?.name ?? use.slot[0].toUpperCase() + use.slot.slice(1)}: ${recipe.name}`,
        [`${use.portions} portions`, minutes ? `${minutes.total} min to make` : '']
          .filter(Boolean)
          .join('\n'),
      ),
    );
  }
  for (const window of week.windows) {
    const cooked = week.choices.filter((choice) => choice.windowId === window.id);
    lines.push(
      ...event(
        `cook-${window.id}`,
        window.date,
        window.startTime,
        window.availableMinutes,
        'Meal prep',
        cooked
          .map((choice) => `${nameOf(choice.id)?.name ?? 'Recipe'}: ${choice.portions} portions`)
          .join('\n'),
      ),
    );
  }
  return [...lines, 'END:VCALENDAR', ''].map((line) => (line ? fold(line) : line)).join('\r\n');
}
