import { ArrowRight, ChefHat, Clock3, Shuffle, X } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { AheadBatch, DayMeal } from '@domain/day';
import type { BatchWeek, CookingSession, PreparedBatch } from '@domain/experience-types';
import { suggestRecipes, usableRecipes, weekOn } from '@domain/household';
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
import { addDays, countUnits, dayName, ingredientAmount, toBuy } from './presentation';
import { RecipePicker } from './RecipePicker';
import { StartCookDialog } from './StartCookDialog';
import { weekFor } from './week-placing';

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
  week,
  open,
  onOpen,
  onChange,
  onAskYield,
}: PageProps & {
  meal: DayMeal;
  /** The confirmed week today belongs to. */
  week: BatchWeek | null;
  /** One meal at a time shows everything; the others are one line with their next action. */
  open: boolean;
  onOpen: () => void;
  onChange: () => void;
  onAskYield: () => void;
}) {
  const { context } = meal;
  const { slot, name, startTime } = meal.time;
  const { recipe, batch } = context;
  const profile = recipe ? model.state.experience?.recipeProfiles[recipe.id] : undefined;
  if (!recipe)
    return (
      <Slot at={startTime} name={name}>
        <div className="mb-slot__empty">
          <p>Nothing planned for this meal.</p>
          <LabelledButton onClick={onChange}>Choose a recipe</LabelledButton>
        </div>
      </Slot>
    );
  const servings =
    context.plannedSourceServings > 0 ? context.plannedSourceServings : (recipe.baseServings ?? 1);
  const ready = context.status === 'ready' && batch !== null && context.availableUnits > 0;
  const finished = context.status === 'ready' && context.availableUnits <= 0;
  const eaten = context.status === 'eaten';
  const forLater = context.use
    ? (week?.uses.filter(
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
      weekId: context.use ? week?.id : undefined,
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
  const main = ready ? (
    <LabelledButton onClick={eat}>Have a portion</LabelledButton>
  ) : finished ? (
    <LabelledButton onClick={cook}>Cook another batch</LabelledButton>
  ) : (
    <LabelledButton onClick={cook}>
      <ChefHat size={18} aria-hidden="true" />
      {context.status === 'cooking' ? 'Resume cooking' : 'Start cooking'}
    </LabelledButton>
  );
  const status = statusWords[context.status] && (
    <p className={`mb-meal__status is-${finished ? 'finished' : context.status}`}>
      {finished ? 'All eaten' : statusWords[context.status]}
      {ready && <span>{displayNumber(context.availableUnits)} left</span>}
    </p>
  );
  if (!open || eaten)
    return (
      <Slot at={startTime} name={name}>
        <article className={`mb-meal mb-meal--row ${eaten ? 'is-eaten' : ''}`}>
          <button type="button" className="mb-meal__open" onClick={onOpen} aria-expanded={false}>
            <RecipeVisual recipe={recipe} thumbnail />
            <span>
              <strong>{recipe.name}</strong>
              {status ? null : <small>{cookTime(recipe, profile) ?? 'No time yet'}</small>}
            </span>
          </button>
          <div className="mb-meal__side">
            {status}
            {!eaten && main}
            {eaten && batch && context.availableUnits > 0 && (
              <LabelledButton className="mb-button--quiet" onClick={eat}>
                Have another portion
              </LabelledButton>
            )}
          </div>
        </article>
      </Slot>
    );
  return (
    <Slot at={startTime} name={name}>
      <article className="mb-meal">
        <RecipeVisual recipe={recipe} large />
        <div className="mb-meal__copy">
          {status}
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
          <p className="mb-meal__time">
            <Clock3 size={17} aria-hidden="true" />
            {cookTime(recipe, profile) ?? 'No time yet'}
          </p>
          <Macros
            nutrition={batch ? batch.nutritionPerUnit : perServingNutrition(recipe)}
            per={batch ? countUnits(1, batch.yieldUnit).slice(2) : 'portion'}
          />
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
          <div className="mb-meal__actions">
            {main}
            {context.status !== 'cooking' && (
              <LabelledButton className="mb-button--quiet" onClick={onChange}>
                <Shuffle size={17} aria-hidden="true" /> Change
              </LabelledButton>
            )}
          </div>
          {context.status === 'uncooked' && !context.use && (
            <div className="mb-inline-actions">
              <button
                type="button"
                onClick={() =>
                  dispatch({ type: 'SHOP_RECIPE', recipeId: recipe.id, sourceServings: servings })
                }
              >
                Shop for it
              </button>
            </div>
          )}
          {context.status === 'uncooked' && <RecipeInline recipe={recipe} servings={servings} />}
        </div>
      </article>
    </Slot>
  );
}

/** The one thing to do next, on the page where it happens. */
function NextStep({ model, dispatch, week }: PageProps & { week: BatchWeek | null }) {
  const { state, date } = model;
  const tomorrow = addDays(date, 1);
  const ahead = weekFor(state, tomorrow);
  const left = model.shoppingWeek?.confirmed ? toBuy(model.shopping.items).length : 0;
  const step = left
    ? {
        text: `${countUnits(left, 'thing')} still to buy for this week.`,
        label: 'Go shopping',
        page: 'shopping' as const,
      }
    : ahead && !ahead.confirmed && ahead.uses.length > 0
      ? { text: 'Your next week is a draft.', label: 'Look it over', page: 'week' as const }
      : !ahead
        ? {
            text: week ? 'Nothing is planned after today.' : 'This week has no plan yet.',
            label: 'Plan the week',
            page: 'week' as const,
          }
        : null;
  if (!step) return null;
  return (
    <button
      type="button"
      className="mb-next"
      onClick={() => dispatch({ type: 'NAVIGATE', page: step.page })}
    >
      <span>{step.text}</span>
      <b>
        {step.label} <ArrowRight size={18} aria-hidden="true" />
      </b>
    </button>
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
  const { day, state } = model;
  const experience = state.experience!;
  const week = weekOn(experience, model.date);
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

  // Opens on what is next: the first thing not done whose time has not long passed.
  const clock = new Date();
  const now = clock.getHours() * 60 + clock.getMinutes();
  const undone = day.meals.filter((meal) => meal.context.status !== 'eaten');
  const next =
    undone.find((meal) => meal.context.status === 'cooking') ??
    undone.find((meal) => {
      const [hour, minute] = meal.time.startTime.split(':').map(Number);
      return hour * 60 + minute + meal.time.minutes + 60 > now;
    }) ??
    undone.at(-1);
  const [picked, setPicked] = useState<MealType | null>(null);
  const openSlot = picked ?? next?.time.slot;
  /** What one person eats today, when every meal's numbers are known. */
  const planned = (['calories', 'protein'] as const).map((key) =>
    day.meals.reduce<number | null>((sum, { context }) => {
      const value = context.recipe && perServingNutrition(context.recipe)[key];
      return sum === null || value === null || value === undefined
        ? null
        : sum + value * (context.choice ? (profileUnits(context.recipe!.id) ?? 1) : 1);
    }, 0),
  );
  const startOf = (slot: MealType) =>
    experience.household.mealTimes.find((item) => item.slot === slot)?.startTime ?? '';
  const comingUp = week?.confirmed
    ? week.uses
        .filter((use) => !use.skipped && use.date > model.date)
        .sort(
          (a, b) => a.date.localeCompare(b.date) || startOf(a.slot).localeCompare(startOf(b.slot)),
        )
        .slice(0, 4)
    : [];
  function profileUnits(recipeId: string) {
    return experience.recipeProfiles[recipeId]?.sourceUnitsPerPortion;
  }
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
            {day.meals.length > 0 &&
              planned[0] !== null &&
              `, ${displayNumber(planned[0], 0)} kcal${planned[1] === null ? '' : ` and ${displayNumber(planned[1], 0)} g protein`} each`}
          </p>
        </div>
      </header>
      <NextStep model={model} dispatch={dispatch} week={week} />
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
                week={week}
                open={item.meal.time.slot === openSlot}
                onOpen={() => setPicked(item.meal!.time.slot)}
                onChange={() => setChoosing(item.meal!.time.slot)}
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
      </div>
      {chooser && (
        <AppDialog open onClose={() => setChoosing(null)} labelledBy="choose-meal-title">
          <section className="mb-dialog__surface mb-dialog__surface--tall">
            <header>
              <h2 id="choose-meal-title">
                {chooser.context.recipe ? 'Change' : 'Choose'} {chooser.time.name.toLowerCase()}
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
            {suggestions.length > 1 && (
              <LabelledButton
                className="mb-button--quiet mb-button--wide"
                onClick={() => {
                  if (dispatch({ type: 'NEXT_MEAL', slot: chooser.time.slot, time }))
                    setChoosing(null);
                }}
              >
                <Shuffle size={17} aria-hidden="true" /> Pick one for me
              </LabelledButton>
            )}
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
