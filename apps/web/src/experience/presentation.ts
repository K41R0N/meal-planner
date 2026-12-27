import type {
  BatchWeek,
  CookingSession,
  CookingTimer,
  PurchaseItem,
} from '@domain/experience-types';
import type { IngredientLine } from '@domain/types';
import { isSeasoning } from '@domain/seasonings';
import { displayNumber, shortDate } from '../components/shared';

/* Wording and grouping only. Nothing here changes a stored amount, time or record. */

// ---- Shopping -------------------------------------------------------------

const AISLES: Array<[string, string]> = [
  ['produce', 'Fruit & vegetables'],
  ['meat_fish', 'Meat & fish'],
  ['dairy_eggs', 'Dairy & eggs'],
  ['grains_bread', 'Bread, pasta & grains'],
  ['legumes', 'Beans & pulses'],
  ['nuts_seeds', 'Nuts & seeds'],
  ['oils_condiments', 'Oils, sauces & condiments'],
  ['spices_herbs', 'Herbs & spices'],
];
const aisleNames = new Map(AISLES);
const aisleRank = new Map(AISLES.map(([key], index) => [key, index]));

export const aisleLabel = (aisle: string): string => {
  const known = aisleNames.get(aisle);
  if (known) return known;
  const text = aisle.replace(/[_-]+/g, ' ').trim();
  if (!text || /^(other|review)$/i.test(text)) return 'Everything else';
  return text.slice(0, 1).toUpperCase() + text.slice(1);
};

/** The order people usually meet these in a shop; a person's own aisles follow, then the rest. */
export const compareAisles = (left: string, right: string): number => {
  const rank = (aisle: string): number =>
    aisleRank.get(aisle) ?? (aisleLabel(aisle) === 'Everything else' ? 99 : 50);
  return rank(left) - rank(right) || left.localeCompare(right);
};

const FRACTIONS: Array<[number, string]> = [
  [0, ''],
  [1 / 8, '⅛'],
  [1 / 4, '¼'],
  [1 / 3, '⅓'],
  [1 / 2, '½'],
  [2 / 3, '⅔'],
  [3 / 4, '¾'],
  [1, ''],
];

const kitchenNumber = (value: number): string => {
  const whole = Math.floor(value + 1e-6);
  const rest = Math.max(0, value - whole);
  // Shopping never rounds down: running short is worse than a little over.
  const [size, glyph] = FRACTIONS.find(([fraction]) => fraction >= rest - 0.015)!;
  const total = size === 1 ? whole + 1 : whole;
  const text = glyph ? `${total || ''}${glyph}` : String(total);
  return Math.abs(total + (size === 1 ? 0 : size) - value) > 0.02 ? `about ${text}` : text;
};

/** An amount as a person would read it off a list. The exact figure stays in the line's details. */
export const readableAmount = (quantity: number, unit: string | null): string => {
  if (unit === 'g' || unit === 'ml') {
    if (quantity >= 1000)
      return `${displayNumber(quantity / 1000, 2)} ${unit === 'g' ? 'kg' : 'litres'}`;
    return `${displayNumber(quantity, quantity < 10 ? 1 : 0)} ${unit}`;
  }
  return `${kitchenNumber(quantity)}${unit && unit !== 'count' ? ` ${unit}` : ''}`;
};

const MEASURE = /\d|[½¼¾⅓⅔⅛]|\b(handful|pinch|splash|drizzle|bunch|knob|dash|few|sprig)/i;

export interface ShopAmount {
  text: string;
  /** Set when the amount is the recipe's own wording and could not be scaled or added up. */
  asWritten: boolean;
}

export const shopAmount = (item: PurchaseItem): ShopAmount => {
  const known = item.covered ? item.quantity : item.remainingQuantity;
  if (known !== null) {
    // Whole things are bought whole: half an onion still means buying one.
    const whole = item.unit === null || item.unit === 'count';
    return {
      text: readableAmount(whole ? Math.ceil(known - 0.001) : known, item.unit),
      asWritten: false,
    };
  }
  const written = item.contributions
    .map((contribution) =>
      contribution.quantity !== null
        ? readableAmount(contribution.quantity, item.unit)
        : contribution.sourceText.trim(),
    )
    .filter((text) => MEASURE.test(text));
  return { text: [...new Set(written)].join(' + '), asWritten: written.length > 0 };
};

/** A seasoning whose amount no recipe states: something to check at home, not a line to buy. */
export const isCupboardCheck = (item: PurchaseItem): boolean =>
  item.quantity === null && !shopAmount(item).text && isSeasoning(item.name, item.aisle);

/** What still has to be bought, leaving out what is at home and seasonings to check. */
export const toBuy = (items: PurchaseItem[]): PurchaseItem[] =>
  items.filter(
    (item) =>
      !item.covered &&
      item.atHome?.kind !== 'staple' &&
      item.atHome?.kind !== 'enough' &&
      !isCupboardCheck(item),
  );

export interface KitchenLine {
  name: string;
  quantity: number | null;
  unit: string | null;
}
const KITCHEN_UNITS =
  'kg|g|ml|cl|l|litres?|liters?|oz|lbs?|tins?|cans?|jars?|packs?|packets?|bags?|bottles?|boxes|box|bunch(?:es)?|cloves?|slices?|cups?|tbsp|tsp';
/** Reads "6 eggs, 500 g mince, milk" as three things at home. Words it does not know stay in the name. */
export const kitchenLines = (text: string): KitchenLine[] =>
  text
    .split(/\n|;|,(?!\d)/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const match = new RegExp(
        `^(\\d+(?:[.,]\\d+)?)\\s*(?:x\\s+)?(?:(${KITCHEN_UNITS})\\b\\s*(?:of\\s+)?)?(\\p{L}.*)$`,
        'iu',
      ).exec(part);
      return match
        ? {
            name: match[3].trim(),
            quantity: Number(match[1].replace(',', '.')),
            unit: match[2] ?? null,
          }
        : { name: part, quantity: null, unit: null };
    });

/** Counts of a saved yield unit, e.g. "3 servings", "1 portion", "2 wraps". */
export const countUnits = (count: number, unit: string): string => {
  const name = unit.trim().replace(/^recipe serving/i, 'serving') || 'portion';
  const one = name.replace(/s$/i, '');
  return `${displayNumber(count)} ${count === 1 ? one : /s$/i.test(name) ? name : `${name}s`}`;
};

// ---- Weeks ----------------------------------------------------------------

export const weekName = (week: Pick<BatchWeek, 'label' | 'weekStart'>): string =>
  !week.label ||
  week.label === `Week of ${week.weekStart}` ||
  week.label === `Draft for ${week.weekStart}`
    ? `Week of ${shortDate(week.weekStart)}`
    : week.label;

export const dayName = (date: string): string => {
  const parsed = new Date(`${date}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return date;
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(parsed);
};

export const addDays = (date: string, days: number): string => {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
};
export const weekDates = (weekStart: string, days = 7): string[] =>
  Array.from({ length: days }, (_, offset) => addDays(weekStart, offset));

/** "28 Dec to 3 Jan", or "7 to 13 Dec" inside one month. */
export const rangeName = (weekStart: string, days = 7): string => {
  const first = new Date(`${weekStart}T12:00:00`);
  const last = new Date(`${addDays(weekStart, days - 1)}T12:00:00`);
  const format = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
  // Across New Year the browser's own range spells out both years.
  return first.getFullYear() === last.getFullYear()
    ? format.formatRange(first, last)
    : `${format.format(first)} – ${format.format(last)}`;
};

// ---- Cooking --------------------------------------------------------------

export interface StepTimer {
  /** The words the recipe uses, e.g. "20–25 minutes". */
  source: string;
  seconds: number;
  isRange: boolean;
}

const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600 };

export const timerRemaining = (timer: CookingTimer, now: number): number =>
  timer.endsAt === null
    ? timer.remainingSeconds
    : Math.max(0, Math.ceil((timer.endsAt - now) / 1000));

export const clock = (seconds: number): string => {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
};

const DONE_VISIBLE_MS = 30 * 60_000;

/** Timers worth showing away from the cooking screen: running, or finished within half an hour. */
export const openTimers = (
  sessions: CookingSession[],
  now: number,
): Array<{ session: CookingSession; timer: CookingTimer; remaining: number }> =>
  sessions
    .filter((session) => !session.finishedAt)
    .flatMap((session) =>
      session.timers
        .filter((timer) => timer.endsAt !== null && now - timer.endsAt < DONE_VISIBLE_MS)
        .map((timer) => ({ session, timer, remaining: timerRemaining(timer, now) })),
    )
    .sort((left, right) => left.remaining - right.remaining);

/** Durations written in the step. A range starts at its shorter end, so the food is checked early. */
export const stepTimers = (step: string): StepTimer[] => {
  const pattern =
    /(\d+(?:\.\d+)?)(?:\s*(?:–|—|-|to)\s*(\d+(?:\.\d+)?))?[\s-]*(seconds?|secs?|minutes?|mins?|hours?|hrs?)\b/gi;
  const found = new Map<number, StepTimer>();
  for (const match of step.matchAll(pattern)) {
    const seconds = Number(match[1]) * UNIT_SECONDS[match[3][0].toLowerCase()];
    if (seconds < 10 || seconds > 12 * 3600 || found.has(seconds)) continue;
    found.set(seconds, { source: match[0].trim(), seconds, isRange: match[2] !== undefined });
  }
  return [...found.values()].slice(0, 3);
};

export const durationLabel = (seconds: number): string => {
  if (seconds < 60) return `${seconds} sec`;
  if (seconds % 3600 === 0) return `${seconds / 3600} hr`;
  return `${displayNumber(seconds / 60)} min`;
};

/**
 * Splits a step so the food amounts in it can be marked when the batch is scaled. Times and
 * temperatures are left alone: they do not change with the amount.
 */
export const stepAmounts = (step: string): Array<{ text: string; amount: boolean }> => {
  const pattern =
    /((?:gas mark|step)\s*\d+|\d+(?:[.,]\d+)?(?:\s*(?:–|—|-|to)\s*\d+(?:[.,]\d+)?)?[\s-]*(?:°|º|degrees?\b|[CF]\b|%|seconds?\b|secs?\b|minutes?\b|mins?\b|hours?\b|hrs?\b))|(\d+(?:[./,]\d+)?|[½¼¾⅓⅔⅛])/gi;
  const parts: Array<{ text: string; amount: boolean }> = [];
  let last = 0;
  for (const match of step.matchAll(pattern)) {
    if (match[2] === undefined) continue;
    if (match.index > last) parts.push({ text: step.slice(last, match.index), amount: false });
    parts.push({ text: match[2], amount: true });
    last = match.index + match[2].length;
  }
  if (last < step.length) parts.push({ text: step.slice(last), amount: false });
  return parts;
};

/**
 * The recipe's own wording, unless the batch is scaled and the amount can follow it. An amount
 * that cannot follow says so, because it is still for the original batch.
 */
export const ingredientAmount = (item: IngredientLine, scale: number | null): string => {
  const written = item.quantityText.trim();
  const scaled = scale !== null && Math.abs(scale - 1) > 0.001;
  if (item.quantity !== null && (scaled || !written))
    return readableAmount(item.quantity * (scale ?? 1), item.unit);
  return scaled && MEASURE.test(written) ? `${written} (not scaled)` : written;
};

const DESCRIPTORS = new Set(
  (
    'a an and of or the to for in with choice your fresh dry dried raw cooked uncooked frozen tinned canned ' +
    'grated chopped diced sliced minced crushed shredded beaten melted softened lean light low fat free full ' +
    'reduced large medium small extra virgin boneless skinless finely roughly thinly optional plain ' +
    'high protein style ground lazy unspecified topping taste'
  ).split(' '),
);
// On their own these name a kind of food, not one ingredient: "colour the cheese" is not the
// cream cheese, even when that is the only line with "cheese" in its name.
const KINDS = new Set(
  (
    'cheese sauce seasoning powder cream milk oil stock paste mix spice herb leaf juice water ' +
    'flour sugar bread breast thigh mince fillet green red yellow white black brown sweet hot baby'
  ).split(' '),
);
const singular = (word: string): string =>
  word.length > 3 && !word.endsWith('ss') ? word.replace(/(?:(?<=o)es|s)$/, '') : word;
const words = (text: string): string[] =>
  (text.toLowerCase().match(/[\p{L}]+/gu) ?? []).map(singular);

/**
 * Ingredients a step names, so their amounts can sit beside it. A word that two ingredients
 * share ("pepper", "cheese") only counts with the rest of its name. The full list stays on
 * screen, because a step can also use things it does not name.
 */
export const stepIngredients = (step: string, ingredients: IngredientLine[]): IngredientLine[] => {
  const entries = ingredients.map((item) => {
    const main = item.name.replace(/\([^)]*\)/g, ' ').split(',')[0];
    const tokens = words(main).filter((word) => !DESCRIPTORS.has(word));
    return { item, tokens: tokens.length ? tokens : words(main) };
  });
  const uses = new Map<string, number>();
  for (const { tokens } of entries)
    for (const token of new Set(tokens)) uses.set(token, (uses.get(token) ?? 0) + 1);
  let text = ` ${words(step).join(' ')} `;
  const literal = ` ${step.toLowerCase().replace(/[^\p{L}]+/gu, ' ')} `;
  const matched = new Set<IngredientLine>();
  // Longest names first, so "black pepper" is taken before "pepper" is considered.
  for (const { item, tokens } of [...entries].sort((a, b) => b.tokens.length - a.tokens.length)) {
    const phrase = ` ${tokens.join(' ')} `;
    const single = tokens.length === 1;
    const shared = single && uses.get(tokens[0])! > 1;
    const named = shared
      ? text.includes(phrase) && literal.includes(` ${item.name.toLowerCase().trim()} `)
      : text.includes(phrase);
    if (named) {
      matched.add(item);
      text = text.replaceAll(phrase, ' · ');
    } else if (
      !single &&
      tokens.some(
        (token) => !KINDS.has(token) && uses.get(token) === 1 && text.includes(` ${token} `),
      )
    )
      matched.add(item);
  }
  return ingredients.filter((item) => matched.has(item));
};
