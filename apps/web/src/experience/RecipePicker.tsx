import { Search } from 'lucide-react';
import { useDeferredValue, useMemo, useState } from 'react';
import type { Recipe } from '@domain/types';
import type { RecipeProfile } from '@domain/experience-types';
import { RecipeVisual, cookTime, macroFacts } from './controls';

/** Searches the saved book by name or ingredient. Suggestions show until something is typed. */
export function RecipePicker({
  recipes,
  profiles,
  excludeId,
  suggestions = [],
  onPick,
  label = 'Search your recipes',
}: {
  recipes: Recipe[];
  profiles?: Record<string, RecipeProfile>;
  excludeId?: string;
  suggestions?: Recipe[];
  onPick: (recipe: Recipe) => void;
  label?: string;
}) {
  const [query, setQuery] = useState('');
  const term = useDeferredValue(query).trim().toLocaleLowerCase();
  const matches = useMemo(
    () =>
      (term
        ? recipes.filter((recipe) =>
            `${recipe.name} ${recipe.ingredients.map((item) => item.name).join(' ')}`
              .toLocaleLowerCase()
              .includes(term),
          )
        : suggestions
      )
        .filter((recipe) => recipe.id !== excludeId)
        .slice(0, 12),
    [excludeId, recipes, suggestions, term],
  );
  return (
    <div className="mb-picker">
      <label className="mb-search">
        <Search size={18} aria-hidden="true" />
        <span className="sr-only">{label}</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={label}
        />
      </label>
      {matches.length > 0 ? (
        <ul>
          {matches.map((recipe) => (
            <li key={recipe.id}>
              <button type="button" onClick={() => onPick(recipe)}>
                <RecipeVisual recipe={recipe} thumbnail />
                <span>
                  <strong>{recipe.name}</strong>
                  <small>
                    {[
                      cookTime(recipe, profiles?.[recipe.id]),
                      ...macroFacts(recipe).map((fact) => fact.value),
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Time not stated'}
                  </small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        term && <p className="mb-quiet">No saved recipe matches “{query.trim()}”.</p>
      )}
    </div>
  );
}
