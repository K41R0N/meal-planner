import { ChefHat, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { MealType, Recipe } from '@domain/types';
import type { MealbookUIProps } from '../mealbook-contract';
import { AppDialog, LabelledButton } from './controls';

/** Asked when the source never said how many it serves; portions cannot be counted without it. */
export function StartCookDialog({
  recipe,
  sourceServings,
  context,
  onClose,
  dispatch,
}: {
  recipe: Recipe;
  sourceServings: number;
  context: { weekId?: string; choiceId?: string; slot?: MealType; ahead?: boolean };
  onClose: () => void;
  dispatch: MealbookUIProps['dispatch'];
}) {
  const unknown = recipe.baseServings === null;
  const [amount, setAmount] = useState(unknown ? '' : String(sourceServings));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) return;
    if (
      dispatch({
        type: 'START_COOK',
        recipeId: recipe.id,
        sourceServings: value,
        ...(unknown ? { sourceYield: value } : {}),
        ...context,
      })
    )
      onClose();
  };
  return (
    <AppDialog open onClose={onClose} labelledBy="cook-amount-title">
      <form className="mb-dialog__surface" onSubmit={submit}>
        <header>
          <h2 id="cook-amount-title">How many servings will this make?</h2>
          <button type="button" className="mb-icon-button" onClick={onClose} aria-label="Close">
            <X size={19} />
          </button>
        </header>
        <p>
          {unknown
            ? 'The recipe does not say. Check the source, or count the servings you expect. Mealbook saves this number to your recipe; the ingredient amounts stay as written.'
            : 'Ingredient amounts change to match.'}
        </p>
        <label className="mb-field">
          <span>Servings</span>
          <input
            type="number"
            min="0.25"
            step="any"
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            autoFocus
            required
          />
        </label>
        <footer>
          <LabelledButton className="mb-button--quiet" onClick={onClose}>
            Cancel
          </LabelledButton>
          <LabelledButton type="submit">
            <ChefHat size={17} aria-hidden="true" /> Start cooking
          </LabelledButton>
        </footer>
      </form>
    </AppDialog>
  );
}
