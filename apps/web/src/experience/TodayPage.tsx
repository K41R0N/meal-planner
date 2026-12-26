import { ChefHat, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { mealTypes, type MealType } from '@domain/types';
import type { PreparedBatch } from '@domain/experience-types';
import type { MealbookUIProps } from '../mealbook-contract';
import { displayNumber, humanRole } from '../components/shared';
import { AppDialog, LabelledButton, RecipeVisual, cookTime, macroFacts } from './controls';
import { countUnits, dayName } from './presentation';
import { RecipePicker } from './RecipePicker';
import { StartCookDialog } from './StartCookDialog';

const batchFacts = (batch: PreparedBatch): string[] => {
  const { calories, protein } = batch.nutritionPerUnit;
  return [
    ...(calories === null ? [] : [`${displayNumber(calories, 0)} kcal`]),
    ...(protein === null ? [] : [`${displayNumber(protein)} g protein`]),
  ];
};

export function TodayPage({ model, dispatch }: Pick<MealbookUIProps, 'model' | 'dispatch'>) {
  const { today, week } = model;
  const recipe = today.recipe;
  const experience = model.state.experience;
  const profiles = experience?.recipeProfiles;
  const slot = today.choice?.slot ?? experience?.preferredSlot ?? 'dinner';
  const [startPrompt, setStartPrompt] = useState(false);
  const [chooserOpen, setChooserOpen] = useState(false);
  const eatenUnits = useMemo(() => {
    const totals = new Map<string, number>();
    for (const log of model.state.logs)
      if (log.batchId)
        totals.set(log.batchId, (totals.get(log.batchId) ?? 0) + (log.batchUnits ?? 0));
    return totals;
  }, [model.state.logs]);
  const left = (batch: PreparedBatch) => batch.actualYield - (eatenUnits.get(batch.id) ?? 0);
  const readyBatches = (experience?.batches ?? []).filter(
    (batch) => left(batch) > 0.0001 && batch.id !== today.batch?.id,
  );
  const suggestions = useMemo(
    () =>
      model.state.recipes
        .filter((item) => item.favorite || item.roles.includes(slot))
        .sort((a, b) => Number(b.favorite) - Number(a.favorite)),
    [model.state.recipes, slot],
  );
  const comingUp = week?.confirmed
    ? week.uses
        .filter((use) => !use.skipped && use.date >= model.date && use.id !== today.use?.id)
        .filter(
          (use) => !experience?.dailyChoices.some((item) => item.useId === use.id && item.logId),
        )
        .sort(
          (a, b) =>
            a.date.localeCompare(b.date) || mealTypes.indexOf(a.slot) - mealTypes.indexOf(b.slot),
        )
        .slice(0, 3)
    : [];
  const recipeName = (choiceId: string) => {
    const choice = week?.choices.find((item) => item.id === choiceId);
    return model.state.recipes.find((item) => item.id === choice?.recipeId)?.name ?? 'Saved recipe';
  };

  const plannedSourceServings =
    today.plannedSourceServings > 0 ? today.plannedSourceServings : (recipe?.baseServings ?? 1);
  const ready = today.status === 'ready' && today.batch !== null && today.availableUnits > 0;
  const finished = today.status === 'ready' && today.availableUnits <= 0;
  const cook = () => {
    if (!recipe) return;
    if (recipe.baseServings === null && today.status !== 'cooking') {
      setStartPrompt(true);
      return;
    }
    dispatch({
      type: 'START_COOK',
      recipeId: recipe.id,
      sourceServings: plannedSourceServings,
      weekId: week?.id,
      choiceId: today.choice?.id,
      extraBatch: finished,
    });
  };
  const state = ready
    ? 'Ready to eat'
    : finished
      ? 'All eaten'
      : today.status === 'cooking'
        ? 'Cooking now'
        : today.status === 'eaten'
          ? 'Eaten today'
          : 'To cook';
  const amount = today.batch
    ? `${displayNumber(today.availableUnits)} left`
    : today.session
      ? `Step ${today.session.stepIndex + 1} of ${today.session.recipeSnapshot.steps.length}`
      : recipe?.baseServings
        ? `Serves ${displayNumber(plannedSourceServings)}`
        : 'Servings not stated';
  const facts = today.batch
    ? batchFacts(today.batch)
    : recipe
      ? macroFacts(recipe).map((fact) => fact.value)
      : [];
  const side = readyBatches.length > 0 || comingUp.length > 0;

  return (
    <section className="mb-page mb-today" aria-labelledby="today-heading">
      <header className="mb-page-header">
        <h1 id="today-heading">Today’s recipe</h1>
        <label className="mb-slot-select">
          <span className="sr-only">Meal</span>
          <select
            value={slot}
            onChange={(event) =>
              dispatch({ type: 'SET_TODAY_SLOT', slot: event.target.value as MealType })
            }
          >
            {mealTypes.map((value) => (
              <option key={value} value={value}>
                {humanRole(value)}
              </option>
            ))}
          </select>
        </label>
      </header>
      {!recipe ? (
        <section className="mb-empty">
          <ChefHat size={31} aria-hidden="true" />
          <h2>Pick something for {slot}</h2>
          <p>Choose from your saved recipes, or let Mealbook propose a week.</p>
          <div>
            <LabelledButton onClick={() => setChooserOpen(true)}>Choose a recipe</LabelledButton>
            <LabelledButton
              className="mb-button--quiet"
              onClick={() => dispatch({ type: 'NAVIGATE', page: 'week' })}
            >
              Plan my week
            </LabelledButton>
          </div>
        </section>
      ) : (
        <div className={`mb-today-grid ${side ? 'has-side' : ''}`}>
          <article className="mb-today-card">
            <RecipeVisual recipe={recipe} large />
            <div className={`mb-state-band mb-state-band--${today.status}`}>
              <span>{state}</span>
              <b>{amount}</b>
            </div>
            <div className="mb-today-card__copy">
              <h2>{recipe.name}</h2>
              <p className="mb-today-time">
                {cookTime(recipe, profiles?.[recipe.id]) ?? 'Cooking time not stated'}
              </p>
              {facts.length > 0 && (
                <p className="mb-facts">
                  {facts.join(' · ')}
                  <small>
                    {' '}
                    per {today.batch ? countUnits(1, today.batch.yieldUnit).slice(2) : 'serving'}
                  </small>
                </p>
              )}
              {ready && today.batch?.storage === 'freezer' && (
                <p className="mb-callout">
                  Frozen. {today.batch.reheatNotes || 'You saved no defrosting or reheating note.'}
                </p>
              )}
            </div>
            <div className="mb-today-card__actions">
              {ready ? (
                <LabelledButton
                  onClick={() =>
                    dispatch({
                      type: 'EAT_OPEN',
                      batchId: today.batch!.id,
                      units: today.use?.portions,
                      useId: today.use?.id ?? undefined,
                    })
                  }
                >
                  Have a portion
                </LabelledButton>
              ) : finished || today.status === 'eaten' ? (
                <LabelledButton onClick={() => dispatch({ type: 'NEXT_MEAL' })}>
                  Choose next meal
                </LabelledButton>
              ) : (
                <LabelledButton onClick={cook}>
                  <ChefHat size={18} aria-hidden="true" />
                  {today.status === 'cooking' ? 'Resume cooking' : 'Start cooking'}
                </LabelledButton>
              )}
              {finished && (
                <LabelledButton className="mb-button--quiet" onClick={cook}>
                  Cook another batch
                </LabelledButton>
              )}
              {today.status === 'eaten' && today.batch && today.availableUnits > 0 && (
                <LabelledButton
                  className="mb-button--quiet"
                  onClick={() => dispatch({ type: 'EAT_OPEN', batchId: today.batch!.id })}
                >
                  Have another portion
                </LabelledButton>
              )}
              <div className="mb-inline-actions">
                <button type="button" onClick={() => setChooserOpen(true)}>
                  Choose another meal
                </button>
                <button
                  type="button"
                  onClick={() =>
                    dispatch({ type: 'OPEN_RECIPE', recipeId: recipe.id, batchId: today.batch?.id })
                  }
                >
                  View recipe
                </button>
                {today.status === 'uncooked' && (
                  <button
                    type="button"
                    onClick={() =>
                      dispatch(
                        today.use
                          ? { type: 'NAVIGATE', page: 'shopping' }
                          : {
                              type: 'SHOP_RECIPE',
                              recipeId: recipe.id,
                              sourceServings: plannedSourceServings,
                            },
                      )
                    }
                  >
                    Shop for it
                  </button>
                )}
              </div>
            </div>
          </article>
          {side && (
            <aside className="mb-today-side">
              {readyBatches.length > 0 && (
                <section aria-labelledby="ready-heading">
                  <h2 id="ready-heading">Also ready</h2>
                  <ul>
                    {readyBatches.slice(0, 4).map((batch) => (
                      <li key={batch.id}>
                        <button
                          type="button"
                          onClick={() =>
                            dispatch({
                              type: 'CHOOSE_TODAY',
                              recipeId: batch.recipeId,
                              batchId: batch.id,
                            })
                          }
                        >
                          <span>{batch.recipeSnapshot.name}</span>
                          <b>
                            {countUnits(left(batch), batch.yieldUnit)}
                            {batch.storage === 'freezer' ? ', frozen' : ''}
                          </b>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {comingUp.length > 0 && (
                <section aria-labelledby="coming-heading">
                  <h2 id="coming-heading">Coming up</h2>
                  <ul>
                    {comingUp.map((use) => (
                      <li key={use.id}>
                        <span>{recipeName(use.choiceId)}</span>
                        <b>
                          {use.date === model.date ? 'Today' : dayName(use.date)},{' '}
                          {humanRole(use.slot).toLowerCase()}
                        </b>
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    className="mb-link-button"
                    onClick={() => dispatch({ type: 'NAVIGATE', page: 'week' })}
                  >
                    See my week
                  </button>
                </section>
              )}
            </aside>
          )}
        </div>
      )}
      {chooserOpen && (
        <AppDialog open onClose={() => setChooserOpen(false)} labelledBy="choose-meal-title">
          <section className="mb-dialog__surface mb-dialog__surface--tall">
            <header>
              <h2 id="choose-meal-title">What do you want for {slot}?</h2>
              <button
                type="button"
                className="mb-icon-button"
                onClick={() => setChooserOpen(false)}
                aria-label="Close"
              >
                <X size={19} />
              </button>
            </header>
            <RecipePicker
              recipes={model.state.recipes}
              profiles={profiles}
              excludeId={recipe?.id}
              suggestions={suggestions}
              onPick={(item) => {
                if (dispatch({ type: 'CHOOSE_TODAY', recipeId: item.id })) setChooserOpen(false);
              }}
            />
          </section>
        </AppDialog>
      )}
      {startPrompt && recipe && (
        <StartCookDialog
          recipe={recipe}
          sourceServings={plannedSourceServings}
          context={{ weekId: week?.id, choiceId: today.choice?.id }}
          dispatch={dispatch}
          onClose={() => setStartPrompt(false)}
        />
      )}
    </section>
  );
}
