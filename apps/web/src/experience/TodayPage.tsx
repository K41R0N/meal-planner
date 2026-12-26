import { ChefHat, Clock3, Settings2, Shuffle, X } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { AheadBatch, DayMeal } from '@domain/day';
import type { CookingSession, PreparedBatch } from '@domain/experience-types';
import { suggestRecipes, usableRecipes } from '@domain/household';
import { perServingNutrition } from '@domain/nutrition';
import type { MealType, Recipe, TimeFilter } from '@domain/types';
import type { MealbookUIProps } from '../mealbook-contract';
import { displayNumber } from '../components/shared';
import {
  AppDialog,
  LabelledButton,
  Macros,
  RecipeVisual,
  Stepper,
  TimeChips,
  cookTime,
  minutesText,
} from './controls';
import { countUnits, dayName, ingredientAmount } from './presentation';
import { RecipePicker } from './RecipePicker';
import { StartCookDialog } from './StartCookDialog';

type PageProps = Pick<MealbookUIProps, 'model' | 'dispatch'>;

/** The recipe itself, in the amount to cook, without leaving the day. */
function RecipeInline({ recipe, servings }: { recipe: Recipe; servings: number }) {
  return (
    <details className="mb-detail mb-inline-recipe">
      <summary>Ingredients and method</summary>
      <div>
        <ul className="mb-ingredient-list">
          {recipe.ingredients.map((item) => {
            const amount = ingredientAmount(
              item,
              recipe.baseServings ? servings / recipe.baseServings : null,
            );
            return (
              <li key={item.id}>
                <span>{item.name}</span>
                {amount && <b>{amount}</b>}
              </li>
            );
          })}
        </ul>
        <ol className="mb-method-list">
          {recipe.steps.map((step, index) => (
            <li key={`${index}-${step}`}>{step}</li>
          ))}
        </ol>
      </div>
    </details>
  );
}

function Slot({
  at,
  name,
  detail,
  kind = 'meal',
  children,
}: {
  at: string;
  name: string;
  detail?: string;
  kind?: 'meal' | 'prep';
  children: ReactNode;
}) {
  return (
    <li className={`mb-slot mb-slot--${kind}`}>
      <div className="mb-slot__time">
        {at && <time>{at}</time>}
        <h2>{name}</h2>
        {detail && <p>{detail}</p>}
      </div>
      {children}
    </li>
  );
}

const statusWords = {
  uncooked: '',
  cooking: 'Cooking now',
  ready: 'Ready to eat',
  eaten: 'Eaten',
  empty: '',
} as const;

function MealSlot({
  model,
  dispatch,
  meal,
  time,
  onChoose,
  onAskYield,
}: PageProps & {
  meal: DayMeal;
  time: TimeFilter | undefined;
  onChoose: () => void;
  onAskYield: () => void;
}) {
  const { context } = meal;
  const { slot, name, startTime, minutes } = meal.time;
  const { recipe, batch } = context;
  const profile = recipe ? model.state.experience?.recipeProfiles[recipe.id] : undefined;
  if (!recipe)
    return (
      <Slot at={startTime} name={name} detail={minutesText(minutes)}>
        <div className="mb-slot__empty">
          <p>
            {time
              ? 'Nothing in your book fits this meal in that time.'
              : 'Nothing chosen yet for this meal.'}
          </p>
          <LabelledButton onClick={onChoose}>Choose a recipe</LabelledButton>
        </div>
      </Slot>
    );
  const servings =
    context.plannedSourceServings > 0 ? context.plannedSourceServings : (recipe.baseServings ?? 1);
  const ready = context.status === 'ready' && batch !== null && context.availableUnits > 0;
  const finished = context.status === 'ready' && context.availableUnits <= 0;
  const eaten = context.status === 'eaten';
  const forLater = context.use
    ? (model.week?.uses.filter(
        (use) => use.choiceId === context.use!.choiceId && use.date > model.date && !use.skipped,
      ) ?? [])
    : [];
  const cook = () => {
    if (recipe.baseServings === null && context.status !== 'cooking') return onAskYield();
    dispatch({
      type: 'START_COOK',
      recipeId: recipe.id,
      sourceServings: servings,
      slot,
      weekId: context.use ? model.week?.id : undefined,
      choiceId: context.choice?.id,
      extraBatch: finished,
    });
  };
  const eat = () =>
    batch &&
    dispatch({
      type: 'EAT_OPEN',
      batchId: batch.id,
      units: context.portions,
      useId: context.use?.id,
      slot,
    });
  return (
    <Slot at={startTime} name={name} detail={minutesText(minutes)}>
      <article className={`mb-meal ${eaten ? 'is-eaten' : ''}`}>
        <RecipeVisual recipe={recipe} large={!eaten} />
        <div className="mb-meal__copy">
          {statusWords[context.status] && (
            <p className={`mb-meal__status is-${finished ? 'finished' : context.status}`}>
              {finished ? 'All eaten' : statusWords[context.status]}
              {ready && <span>{displayNumber(context.availableUnits)} left</span>}
            </p>
          )}
          <h3>
            <button
              type="button"
              onClick={() =>
                dispatch({ type: 'OPEN_RECIPE', recipeId: recipe.id, batchId: batch?.id })
              }
            >
              {recipe.name}
            </button>
          </h3>
          {!eaten && (
            <>
              <p className="mb-meal__time">
                <Clock3 size={17} aria-hidden="true" />
                {cookTime(recipe, profile) ?? 'No time yet'}
              </p>
              <Macros
                nutrition={batch ? batch.nutritionPerUnit : perServingNutrition(recipe)}
                per={batch ? countUnits(1, batch.yieldUnit).slice(2) : 'portion'}
              />
            </>
          )}
          {ready && batch.storage === 'freezer' && (
            <p className="mb-callout">
              Frozen. {batch.reheatNotes || 'You saved no defrosting or reheating note.'}
            </p>
          )}
          {context.status === 'uncooked' && (
            <div className="mb-meal__portions">
              <Stepper
                label={`Portions for ${name.toLowerCase()}`}
                value={context.portions}
                max={50}
                onChange={(portions) =>
                  dispatch({
                    type: 'RUN',
                    command: { type: 'today.setPortions', slot, portions },
                  })
                }
              />
              <p>
                <b>portion{context.portions === 1 ? '' : 's'}</b>
                {forLater.length > 0 && (
                  <small>
                    plus {displayNumber(forLater.reduce((sum, use) => sum + use.portions, 0))} for{' '}
                    {[...new Set(forLater.map((use) => dayName(use.date)))].join(', ')}
                  </small>
                )}
              </p>
            </div>
          )}
          {!eaten && (
            <div className="mb-meal__actions">
              {ready ? (
                <LabelledButton onClick={eat}>Have a portion</LabelledButton>
              ) : finished ? (
                <LabelledButton onClick={cook}>Cook another batch</LabelledButton>
              ) : (
                <LabelledButton onClick={cook}>
                  <ChefHat size={18} aria-hidden="true" />
                  {context.status === 'cooking' ? 'Resume cooking' : 'Start cooking'}
                </LabelledButton>
              )}
              {(context.status === 'uncooked' || finished) && (
                <LabelledButton
                  className="mb-button--quiet"
                  onClick={() => dispatch({ type: 'NEXT_MEAL', slot, time })}
                >
                  <Shuffle size={17} aria-hidden="true" /> Another idea
                </LabelledButton>
              )}
            </div>
          )}
          <div className="mb-inline-actions">
            {eaten && batch && context.availableUnits > 0 && (
              <button type="button" onClick={eat}>
                Have another portion
              </button>
            )}
            <button type="button" onClick={onChoose}>
              {eaten ? 'Choose something else' : 'Choose myself'}
            </button>
            {context.status === 'uncooked' && !context.use && (
              <button
                type="button"
                onClick={() =>
                  dispatch({ type: 'SHOP_RECIPE', recipeId: recipe.id, sourceServings: servings })
                }
              >
                Shop for it
              </button>
            )}
          </div>
          {context.status === 'uncooked' && <RecipeInline recipe={recipe} servings={servings} />}
        </div>
      </article>
    </Slot>
  );
}

function PrepSlot({
  model,
  dispatch,
  items,
}: PageProps & {
  /** Everything to cook in one window. */
  items: AheadBatch[];
}) {
  const window = items[0].window;
  return (
    <Slot
      kind="prep"
      at={window?.startTime ?? ''}
      name="Meal prep"
      detail={window ? `${minutesText(window.availableMinutes)} set aside` : undefined}
    >
      <div className="mb-prep">
        {items.map(({ choice, recipe, session, batch, uses, weekId }) => (
          <article key={choice.id} className="mb-prep__item">
            <RecipeVisual recipe={recipe} thumbnail />
            <div>
              <h3>
                <button
                  type="button"
                  onClick={() =>
                    dispatch({ type: 'OPEN_RECIPE', recipeId: recipe.id, batchId: batch?.id })
                  }
                >
                  {recipe.name}
                </button>
              </h3>
              <p>
                {countUnits(choice.portions, 'portion')} ·{' '}
                {cookTime(recipe, model.state.experience?.recipeProfiles[recipe.id])}
              </p>
              {uses.length > 0 && (
                <p className="mb-quiet">
                  For {[...new Set(uses.map((use) => dayName(use.date)))].join(', ')}
                </p>
              )}
              {batch ? (
                <p className="mb-meal__status is-ready">Done</p>
              ) : (
                <LabelledButton
                  onClick={() =>
                    dispatch({
                      type: 'START_COOK',
                      recipeId: recipe.id,
                      sourceServings: choice.sourceServings,
                      weekId,
                      ahead: true,
                    })
                  }
                >
                  <ChefHat size={18} aria-hidden="true" />
                  {session ? 'Resume prep' : 'Start prep'}
                </LabelledButton>
              )}
              {!batch && <RecipeInline recipe={recipe} servings={choice.sourceServings} />}
            </div>
          </article>
        ))}
      </div>
    </Slot>
  );
}

export function TodayPage({ model, dispatch }: PageProps) {
  const { day, week, state } = model;
  const experience = state.experience!;
  const [time, setTime] = useState<TimeFilter>();
  const [choosing, setChoosing] = useState<MealType | null>(null);
  const [yieldFor, setYieldFor] = useState<MealType | null>(null);

  const left = (batch: PreparedBatch) =>
    batch.actualYield -
    state.logs.reduce(
      (sum, log) => sum + (log.batchId === batch.id ? (log.batchUnits ?? 0) : 0),
      0,
    );
  const onDay = new Set(day.meals.map((meal) => meal.context.batch?.id));
  const readyBatches = experience.batches.filter(
    (batch) => left(batch) > 0.0001 && !onDay.has(batch.id),
  );
  const shownSessions = new Set([
    ...day.meals.map((meal) => meal.context.session?.id),
    ...day.ahead.map((item) => item.session?.id),
  ]);
  const otherCooking: CookingSession[] = experience.sessions.filter(
    (session) => !session.finishedAt && !shownSessions.has(session.id),
  );
  const prepWindows = [...new Set(day.ahead.map((item) => item.window?.id))].map((id) =>
    day.ahead.filter((item) => item.window?.id === id),
  );
  const slots = [
    ...day.meals.map((meal) => ({ at: meal.time.startTime, meal, prep: null })),
    ...prepWindows.map((prep) => ({ at: prep[0].window?.startTime ?? '', meal: null, prep })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const comingUp = week?.confirmed
    ? week.uses
        .filter((use) => !use.skipped && use.date > model.date)
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(0, 4)
    : [];
  const recipeName = (choiceId: string) => {
    const choice = week?.choices.find((item) => item.id === choiceId);
    return state.recipes.find((item) => item.id === choice?.recipeId)?.name ?? 'Saved recipe';
  };
  const mealName = (slot: MealType) =>
    experience.household.mealTimes.find((item) => item.slot === slot)?.name ?? slot;

  const chooser = day.meals.find((meal) => meal.time.slot === choosing);
  const usable = useMemo(() => usableRecipes(state), [state]);
  const suggestions = useMemo(
    () => (choosing ? suggestRecipes(state, choosing, { time }) : []),
    [state, choosing, time],
  );
  const yieldMeal = day.meals.find((meal) => meal.time.slot === yieldFor);
  const date = new Date(`${model.date}T12:00:00`);

  return (
    <section className="mb-page mb-today" aria-labelledby="today-heading">
      <header className="mb-page-header">
        <div>
          <h1 id="today-heading">
            {new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(date)}
          </h1>
          <p>
            {new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long' }).format(date)}
          </p>
        </div>
        <TimeChips
          label="Time to cook"
          value={time}
          onChange={(next) => {
            setTime(next);
            // Suggested meals move to something that fits; planned and chosen ones stay.
            if (!next) return;
            for (const meal of day.meals)
              if (
                meal.context.status === 'uncooked' &&
                meal.context.choice?.origin === 'book' &&
                !suggestRecipes(state, meal.time.slot, { time: next }).some(
                  (recipe) => recipe.id === meal.context.recipe?.id,
                )
              )
                dispatch({ type: 'NEXT_MEAL', slot: meal.time.slot, time: next });
          }}
        />
      </header>
      {slots.length === 0 ? (
        <section className="mb-empty">
          <ChefHat size={31} aria-hidden="true" />
          <h2>No meals planned for this day</h2>
          <p>Your meal times leave today free.</p>
          <div>
            <LabelledButton onClick={() => dispatch({ type: 'NAVIGATE', page: 'settings' })}>
              Change meal times
            </LabelledButton>
          </div>
        </section>
      ) : (
        <ol className="mb-day" aria-label="Today’s meals">
          {slots.map((item) =>
            item.meal ? (
              <MealSlot
                key={item.meal.time.slot}
                model={model}
                dispatch={dispatch}
                meal={item.meal}
                time={time}
                onChoose={() => setChoosing(item.meal!.time.slot)}
                onAskYield={() => setYieldFor(item.meal!.time.slot)}
              />
            ) : (
              <PrepSlot
                key={item.prep![0].choice.id}
                model={model}
                dispatch={dispatch}
                items={item.prep!}
              />
            ),
          )}
        </ol>
      )}
      <div className="mb-today-more">
        {otherCooking.length > 0 && (
          <section aria-labelledby="cooking-heading">
            <h2 id="cooking-heading">Also cooking</h2>
            <ul>
              {otherCooking.map((session) => (
                <li key={session.id}>
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'OPEN_COOK', sessionId: session.id })}
                  >
                    <span>{session.recipeSnapshot.name}</span>
                    <b>
                      Step {session.stepIndex + 1} of {session.recipeSnapshot.steps.length}
                    </b>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {readyBatches.length > 0 && (
          <section aria-labelledby="ready-heading">
            <h2 id="ready-heading">Also ready</h2>
            <ul>
              {readyBatches.map((batch) => (
                <li key={batch.id} className="mb-ready-row">
                  <div>
                    <span>{batch.recipeSnapshot.name}</span>
                    <b>
                      {countUnits(left(batch), batch.yieldUnit)}
                      {batch.storage === 'freezer' ? ', frozen' : ''}
                    </b>
                  </div>
                  {day.meals
                    .filter((meal) => meal.context.status !== 'eaten')
                    .map((meal) => (
                      <button
                        key={meal.time.slot}
                        type="button"
                        onClick={() =>
                          dispatch({
                            type: 'CHOOSE_TODAY',
                            recipeId: batch.recipeId,
                            batchId: batch.id,
                            slot: meal.time.slot,
                          })
                        }
                      >
                        For {meal.time.name.toLowerCase()}
                      </button>
                    ))}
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
                  <div>
                    <span>{recipeName(use.choiceId)}</span>
                    <b>
                      {dayName(use.date)}, {mealName(use.slot).toLowerCase()}
                    </b>
                  </div>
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
        {slots.length > 0 && (
          <button
            type="button"
            className="mb-link-button mb-today-settings"
            onClick={() => dispatch({ type: 'NAVIGATE', page: 'settings' })}
          >
            <Settings2 size={16} aria-hidden="true" /> Change meal times and people
          </button>
        )}
      </div>
      {chooser && (
        <AppDialog open onClose={() => setChoosing(null)} labelledBy="choose-meal-title">
          <section className="mb-dialog__surface mb-dialog__surface--tall">
            <header>
              <h2 id="choose-meal-title">
                What do you want for {chooser.time.name.toLowerCase()}?
              </h2>
              <button
                type="button"
                className="mb-icon-button"
                onClick={() => setChoosing(null)}
                aria-label="Close"
              >
                <X size={19} />
              </button>
            </header>
            <TimeChips label="Time to cook" value={time} onChange={setTime} />
            <RecipePicker
              recipes={usable}
              profiles={experience.recipeProfiles}
              excludeId={chooser.context.recipe?.id}
              suggestions={suggestions}
              time={time}
              onPick={(item) => {
                if (dispatch({ type: 'CHOOSE_TODAY', recipeId: item.id, slot: chooser.time.slot }))
                  setChoosing(null);
              }}
            />
          </section>
        </AppDialog>
      )}
      {yieldMeal?.context.recipe && (
        <StartCookDialog
          recipe={yieldMeal.context.recipe}
          sourceServings={yieldMeal.context.plannedSourceServings || 1}
          context={{
            weekId: yieldMeal.context.use ? week?.id : undefined,
            choiceId: yieldMeal.context.choice?.id,
            slot: yieldMeal.time.slot,
          }}
          dispatch={dispatch}
          onClose={() => setYieldFor(null)}
        />
      )}
    </section>
  );
}
