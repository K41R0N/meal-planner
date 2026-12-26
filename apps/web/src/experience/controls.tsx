import { Clock3, Minus, Plus, Star } from 'lucide-react';
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import { recipeMinutes } from '@domain/household';
import { perServingNutrition } from '@domain/nutrition';
import { timeFilters, type Nutrition, type Recipe, type TimeFilter } from '@domain/types';
import type { RecipeProfile } from '@domain/experience-types';
import { assetUrl } from '../asset-url';
import { displayNumber } from '../components/shared';

export const DialogFeedbackContext = createContext({ text: '', isError: false });

export function LabelledButton({
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode; className?: string }) {
  return (
    <button type="button" className={`mb-button ${className}`} {...props}>
      {children}
    </button>
  );
}

export function AppDialog({
  open,
  onClose,
  labelledBy,
  children,
  className = '',
}: {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Pressing inside and releasing outside, as when selecting text, must not close the dialog.
  const pressedBackdrop = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const feedback = useContext(DialogFeedbackContext);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    if (!dialog.open) dialog.showModal();
    const cancel = (event: Event) => {
      event.preventDefault();
      closeRef.current();
    };
    dialog.addEventListener('cancel', cancel);
    return () => {
      dialog.removeEventListener('cancel', cancel);
      if (dialog.open) dialog.close();
    };
  }, [open]);
  if (!open) return null;
  return (
    <dialog
      className={`mb-dialog ${className}`}
      ref={ref}
      aria-labelledby={labelledBy}
      onPointerDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (pressedBackdrop.current && event.target === event.currentTarget) closeRef.current();
        pressedBackdrop.current = false;
      }}
    >
      {feedback.isError && feedback.text && (
        <p className="mb-dialog-feedback" role="alert">
          {feedback.text}
        </p>
      )}
      {children}
    </dialog>
  );
}

export const minutesText = (minutes: number): string => {
  const whole = Math.round(minutes);
  if (whole < 90) return `${whole} min`;
  const rest = whole % 60;
  return `${Math.floor(whole / 60)} h${rest ? ` ${rest} min` : ''}`;
};

/** Start to plate in a few words. Estimated times say "about". */
export function recipeTime(recipe: Recipe): string | null {
  const minutes = recipeMinutes(null, recipe);
  if (!minutes) return null;
  return `${minutes.source === 'estimated' ? 'About ' : ''}${minutesText(minutes.total)}`;
}

/** The time the person can plan with: their own confirmed time first, then the recipe's. */
export function cookTime(recipe: Recipe, profile: RecipeProfile | undefined): string | null {
  if (!profile || profile.elapsedMinutes === null) return recipeTime(recipe);
  const amount = profile.timingSourceServings ?? recipe.baseServings;
  const basis = amount === null ? '' : ` for ${displayNumber(amount)} servings`;
  const origin = profile.timingObservedAt ? ' · timed when you cooked it' : ' · your own time';
  return `${minutesText(profile.elapsedMinutes)}${basis}${origin}`;
}

/** How the time splits up: hands-on prep, cooking, and waiting that needs nobody. */
export function timeParts(recipe: Recipe): string {
  return [
    recipe.prepMinutes === null ? '' : `${minutesText(recipe.prepMinutes)} prep`,
    recipe.cookMinutes === null ? '' : `${minutesText(recipe.cookMinutes)} cooking`,
    recipe.waitMinutes ? `${minutesText(recipe.waitMinutes)} waiting` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

export function macroFacts(recipe: Recipe): Array<{ label: string; value: string }> {
  const { calories, protein, carbs, fat } = perServingNutrition(recipe);
  return [
    ...(calories === null
      ? []
      : [{ label: 'Calories', value: `${displayNumber(calories, 0)} kcal` }]),
    ...(protein === null
      ? []
      : [{ label: 'Protein', value: `${displayNumber(protein, 0)} g protein` }]),
    ...(carbs === null ? [] : [{ label: 'Carbs', value: `${displayNumber(carbs, 0)} g carbs` }]),
    ...(fat === null ? [] : [{ label: 'Fat', value: `${displayNumber(fat, 0)} g fat` }]),
  ];
}

/** Calories and the three macros of one serving or portion, always in the same order. */
export function Macros({ nutrition, per }: { nutrition: Nutrition; per?: string }) {
  const known = (['calories', 'protein', 'carbs', 'fat'] as const).filter(
    (key) => nutrition[key] !== null,
  );
  if (!known.length) return null;
  const words = { calories: 'kcal', protein: 'protein', carbs: 'carbs', fat: 'fat' };
  return (
    <dl className="mb-macros">
      {known.map((key) => (
        <div key={key} className={`is-${key}`}>
          <dt>{words[key]}</dt>
          <dd>
            {displayNumber(nutrition[key], 0)}
            {key === 'calories' ? '' : ' g'}
          </dd>
        </div>
      ))}
      {per && <small>per {per}</small>}
    </dl>
  );
}

export function Stepper({
  label,
  value,
  min = 1,
  max = 99,
  disabled = false,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const set = (next: number) => onChange(Math.min(max, Math.max(min, Math.round(next))));
  return (
    <div className="mb-stepper">
      <button
        type="button"
        onClick={() => set(Math.ceil(value) - 1)}
        disabled={disabled || value <= min}
        aria-label={`Fewer: ${label}`}
      >
        <Minus size={18} aria-hidden="true" />
      </button>
      <input
        type="number"
        min={min}
        max={max}
        step="1"
        inputMode="numeric"
        aria-label={label}
        value={text}
        disabled={disabled}
        onChange={(event) => {
          setText(event.target.value);
          const next = Number(event.target.value);
          if (event.target.value && Number.isFinite(next) && next >= min && next <= max) set(next);
        }}
        onBlur={() => setText(String(value))}
      />
      <button
        type="button"
        onClick={() => set(Math.floor(value) + 1)}
        disabled={disabled || value >= max}
        aria-label={`More: ${label}`}
      >
        <Plus size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

export const timeWords: Record<TimeFilter, string> = {
  within15: '15 min',
  within30: '30 min',
  within60: '1 hour',
  over60: 'Over an hour',
};

/** One choice of how much time there is. Choosing the active one again clears it. */
export function TimeChips({
  label,
  value,
  onChange,
}: {
  label: string;
  value: TimeFilter | undefined;
  onChange: (value: TimeFilter | undefined) => void;
}) {
  return (
    <div className="mb-time-chips" role="group" aria-label={label}>
      <span aria-hidden="true">
        <Clock3 size={17} /> {label}
      </span>
      <div>
        {timeFilters.map((filter) => (
          <button
            key={filter}
            type="button"
            aria-pressed={value === filter}
            onClick={() => onChange(value === filter ? undefined : filter)}
          >
            {timeWords[filter]}
          </button>
        ))}
      </div>
    </div>
  );
}

const covers: Record<string, string> = {
  'youtube:icQDSc0Zj4c': '/images/covers/fajita.webp',
  'youtube:bZfP9amRyl0': '/images/covers/risotto.webp',
  'youtube:GbCJnpkWDV0': '/images/covers/quiche.webp',
};

export function RecipeVisual({
  recipe,
  large = false,
  thumbnail = false,
  card = false,
}: {
  recipe: Recipe;
  large?: boolean;
  /** A small decorative picture beside the recipe's name; the full view carries the source label. */
  thumbnail?: boolean;
  /** In a grid of cards, where the source label would only repeat itself. */
  card?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const cover = covers[recipe.id];
  const image = cover ?? recipe.image;
  const label = cover ? 'Illustrative cover' : recipe.image ? 'Source thumbnail' : null;
  useEffect(() => setFailed(false), [image]);
  return (
    <div
      className={`mb-recipe-visual ${thumbnail ? 'mb-recipe-visual--thumb' : ''} ${large ? 'mb-recipe-visual--large' : ''} ${!image || failed ? 'mb-recipe-visual--fallback' : ''}`}
    >
      {image && !failed ? (
        <img
          src={assetUrl(image)}
          alt={
            thumbnail
              ? ''
              : `${cover ? 'Illustrative cover' : 'Source thumbnail'} for ${recipe.name}`
          }
          loading={large ? 'eager' : 'lazy'}
          fetchPriority={large ? 'high' : 'auto'}
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="mb-fallback-art" aria-hidden="true" />
      )}
      {label && !thumbnail && !card && <span className="mb-media-label">{label}</span>}
    </div>
  );
}

export function RecipeCard({
  recipe,
  onOpen,
  note,
  stars = null,
  time,
}: {
  recipe: Recipe;
  onOpen: () => void;
  /** One short line about this recipe right now, such as what is missing from it. */
  note?: string;
  stars?: number | null;
  /** The household's own time, when it has one. */
  time?: string | null;
}) {
  const titleId = useId();
  return (
    <article className="mb-recipe-card">
      <button
        type="button"
        className="mb-recipe-card__open"
        onClick={onOpen}
        aria-labelledby={titleId}
      >
        <RecipeVisual recipe={recipe} card />
        <div className="mb-recipe-card__body">
          <h3 id={titleId}>{recipe.name}</h3>
          <p className="mb-card-time">
            <span>
              <Clock3 size={15} aria-hidden="true" /> {time ?? recipeTime(recipe) ?? 'No time yet'}
            </span>
            {stars !== null && (
              <span aria-label={`${stars} out of 5 stars`}>
                <Star size={15} fill="currentColor" aria-hidden="true" /> {stars}
              </span>
            )}
          </p>
          <Macros nutrition={perServingNutrition(recipe)} />
          {note && <p className="mb-card-note">{note}</p>}
        </div>
      </button>
    </article>
  );
}
