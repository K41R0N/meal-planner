import { Star } from 'lucide-react';
import type { RecipeFrequency, RecipeRating } from '@domain/experience-types';
import type { MealbookUIProps } from '../mealbook-contract';

const frequencies: Array<[RecipeFrequency, string]> = [
  ['more', 'More often'],
  ['normal', 'As usual'],
  ['less', 'Less often'],
  ['never', 'Never'],
];

/** Stars and how often a recipe comes up. "Never" takes it off the list, and can be undone here. */
export function RatingControl({
  recipeId,
  rating,
  dispatch,
}: {
  recipeId: string;
  rating: RecipeRating | null;
  dispatch: MealbookUIProps['dispatch'];
}) {
  const stars = rating?.stars ?? null;
  const frequency = rating?.frequency ?? 'normal';
  const save = (next: { stars?: number | null; frequency?: RecipeFrequency }) =>
    dispatch({
      type: 'RUN',
      command: { type: 'recipe.rate', recipeId, stars, frequency, ...next },
      done: next.frequency === 'never' ? 'Taken off your list. Find it under Removed.' : undefined,
    });
  return (
    <section className="mb-rating" aria-label="Your rating">
      <div role="group" aria-label="Stars" className="mb-stars">
        {[1, 2, 3, 4, 5].map((value) => (
          <button
            key={value}
            type="button"
            aria-label={`${value} star${value === 1 ? '' : 's'}`}
            aria-pressed={stars === value}
            className={stars !== null && value <= stars ? 'is-on' : ''}
            onClick={() => save({ stars: stars === value ? null : value })}
          >
            <Star size={24} aria-hidden="true" />
          </button>
        ))}
      </div>
      <div role="group" aria-label="How often it comes up" className="mb-segments">
        {frequencies.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={frequency === value}
            onClick={() => save({ frequency: value })}
          >
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
