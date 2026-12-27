import { ChevronLeft, ChevronRight, RefreshCw, Search, ShoppingBasket, X } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { habitRequest, openMeals, withPlanningDate } from '@domain/batch-planner';
import { coversDate, suggestRecipes, usableRecipes } from '@domain/household';
import type { ApplicationCommand } from '@domain/application-contracts';
import type { BatchChoice, BatchWeek, CookingWindow } from '@domain/experience-types';
import type { MealType } from '@domain/types';
import type { MealbookPage } from '@domain/experience-types';
import type { MealbookUIProps } from '../mealbook-contract';
import { makeId } from '../components/shared';
import { LabelledButton } from './controls';
import { addDays, dayName, rangeName, toBuy } from './presentation';
import { StartCookDialog } from './StartCookDialog';
import { WeekCalendar, type ApplyToWeek } from './WeekCalendar';
import { freeDays, weekFor } from './week-placing';
import { WeekSettings } from './WeekSettings';
import {
  MealSheet,
  PickSheet,
  PrepSheet,
  SwapDialog,
  SwapPreviewDialog,
  slotName,
} from './WeekSheets';

type PageProps = Pick<MealbookUIProps, 'model' | 'dispatch'>;

const lastDate = (week: BatchWeek) => addDays(week.weekStart, week.days - 1);

export function WeekPage({ model, dispatch }: PageProps) {
  const experience = model.state.experience!;
  const { weeks } = experience;
  const [tab, setTab] = useState<'calendar' | 'settings'>('calendar');
  const [anchor, setAnchor] = useState(() =>
    model.week && lastDate(model.week) >= model.date ? model.week.weekStart : model.date,
  );
  const [ideasOpen, setIdeasOpen] = useState(false);
  const [mealId, setMealId] = useState<string | null>(null);
  const [prep, setPrep] = useState<{ window: CookingWindow; isNew: boolean } | null>(null);
  const [pick, setPick] = useState<{ date: string; slot: MealType } | null>(null);
  const [swapId, setSwapId] = useState<string | null>(null);
  const [cookId, setCookId] = useState<string | null>(null);

  const week =
    model.week && coversDate(model.week, anchor) ? model.week : weekFor(model.state, anchor);
  const start = week?.weekStart ?? anchor;
  const days = week?.days ?? freeDays(weeks, anchor);
  const end = addDays(start, days - 1);
  const isCurrent = week !== null && week.id === model.week?.id;
  const isOver = end < model.date;
  const recipesById = useMemo(
    () => new Map(model.state.recipes.map((recipe) => [recipe.id, recipe])),
    [model.state.recipes],
  );
  const recipeFor = (choice: BatchChoice) =>
    experience.batches.find((batch) => batch.id === choice.readyBatchId)?.recipeSnapshot ??
    recipesById.get(choice.recipeId);

  const run = (
    commands: ApplicationCommand[],
    done: string,
    next?: { label: string; page: MealbookPage },
  ) =>
    dispatch({
      type: 'DO',
      commands: [
        ...(week && !isCurrent ? [{ type: 'week.select' as const, weekId: week.id }] : []),
        ...commands,
      ],
      done,
      next,
    });
  /** A first change on free days starts their week. */
  const apply: ApplyToWeek = (commands, done) =>
    run(
      week
        ? commands
        : [{ type: 'week.start', weekId: makeId('week'), weekStart: start, days }, ...commands],
      done,
    );

  const open = week ? withPlanningDate(model.date, () => openMeals(model.state, week)) : [];
  const planned = Boolean(week?.uses.some((use) => !use.skipped));
  const suggest = () => {
    // A week that is under way is suggested from today on.
    const from = start < model.date ? model.date : start;
    run(
      week
        ? [{ type: 'week.fill' }]
        : [
            {
              type: 'week.propose',
              weekId: makeId('week'),
              request: habitRequest(
                model.state,
                from,
                () => makeId('window'),
                days - Math.max(0, daysBetween(start, from)),
              ),
            },
          ],
      planned ? 'The open meals are filled.' : 'Here is a week. Move or replace anything.',
    );
    setAnchor(from);
  };
  const left = week && week.id === model.shoppingWeek?.id ? toBuy(model.shopping.items).length : 0;
  const goShop = () => {
    if (week && !isCurrent) dispatch({ type: 'SELECT_WEEK', weekId: week.id });
    dispatch({ type: 'NAVIGATE', page: 'shopping' });
  };

  const cook = (choice: BatchChoice) => {
    const recipe = recipeFor(choice);
    if (!recipe || !week) return;
    setMealId(null);
    if (recipe.baseServings === null) setCookId(choice.id);
    else
      dispatch({
        type: 'START_COOK',
        recipeId: recipe.id,
        sourceServings: choice.sourceServings,
        weekId: week.id,
        ahead: true,
      });
  };

  useEffect(() => {
    setMealId(null);
    setPrep(null);
    setSwapId(null);
    setCookId(null);
  }, [week?.id]);

  const use = week?.uses.find((item) => item.id === mealId);
  const useChoice = week?.choices.find((choice) => choice.id === use?.choiceId);
  const swapChoice = week?.choices.find((choice) => choice.id === swapId);
  const cookChoice = week?.choices.find((choice) => choice.id === cookId);
  const cookRecipe = cookChoice && recipesById.get(cookChoice.recipeId);

  // What the tray offers follows the first open meal, so what it holds is what is needed.
  const slots = experience.household.mealTimes.map((time) => time.slot);
  const [ideaSlot, setIdeaSlot] = useState<MealType | null>(null);
  const forSlot = ideaSlot && slots.includes(ideaSlot) ? ideaSlot : (open[0]?.slot ?? slots[0]);
  const [query, setQuery] = useState('');
  const term = useDeferredValue(query).trim().toLowerCase();
  const ideas = useMemo(() => {
    if (!ideasOpen) return [];
    if (term)
      return usableRecipes(model.state)
        .filter((recipe) =>
          `${recipe.name} ${recipe.ingredients.map((item) => item.name).join(' ')}`
            .toLowerCase()
            .includes(term),
        )
        .slice(0, 20);
    return suggestRecipes(model.state, forSlot, {
      exclude: new Set(week?.choices.map((choice) => choice.recipeId)),
    }).slice(0, 20);
  }, [forSlot, ideasOpen, model.state, term, week]);

  return (
    <section className={`mb-week is-${tab}`} aria-labelledby="week-heading">
      <header className="mb-week__bar">
        <div className="mb-week__range">
          <h1 id="week-heading">{rangeName(start, days)}</h1>
          {tab === 'calendar' && (
            <div>
              <button
                type="button"
                className="mb-icon-button"
                aria-label="Earlier days"
                onClick={() => {
                  const before = addDays(start, -1);
                  const saved = weekFor(model.state, before);
                  if (saved) return setAnchor(saved.weekStart);
                  const ends = weeks
                    .map(lastDate)
                    .filter((date) => date < before && date >= addDays(start, -7))
                    .sort()
                    .at(-1);
                  setAnchor(ends ? addDays(ends, 1) : addDays(start, -7));
                }}
              >
                <ChevronLeft size={22} />
              </button>
              <button
                type="button"
                className="mb-icon-button"
                aria-label="Later days"
                onClick={() => setAnchor(addDays(end, 1))}
              >
                <ChevronRight size={22} />
              </button>
            </div>
          )}
        </div>
        <div className="mb-tabs" role="tablist" aria-label="Week">
          {(['calendar', 'settings'] as const).map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              id={`week-tab-${name}`}
              aria-selected={tab === name}
              aria-controls="week-panel"
              onClick={() => setTab(name)}
            >
              {name === 'calendar' ? 'Calendar' : 'Settings'}
            </button>
          ))}
        </div>
        {tab === 'calendar' && (
          <div className="mb-week__side">
            {!(start <= model.date && model.date <= end) && (
              <LabelledButton className="mb-button--quiet" onClick={() => setAnchor(model.date)}>
                Today
              </LabelledButton>
            )}
            {!isOver && (
              <button
                type="button"
                className="mb-button mb-button--quiet"
                aria-pressed={ideasOpen}
                onClick={() => setIdeasOpen(!ideasOpen)}
              >
                Ideas
              </button>
            )}
          </div>
        )}
        {tab === 'calendar' && !isOver && (
          <div className="mb-week__actions">
            {planned && open.length > 0 && (
              <LabelledButton className="mb-button--quiet" onClick={suggest}>
                Fill {open.length} open
              </LabelledButton>
            )}
            {planned && !open.length && !week!.confirmed && (
              <LabelledButton
                className="mb-button--quiet"
                aria-label="New suggestions"
                disabled={week!.choices.every((choice) => choice.locked)}
                onClick={() =>
                  run([{ type: 'week.reroll' }], 'New suggestions. Undo brings the last ones back.')
                }
              >
                <RefreshCw size={17} aria-hidden="true" /> <span>Again</span>
              </LabelledButton>
            )}
            {!planned ? (
              <LabelledButton onClick={suggest}>Suggest my week</LabelledButton>
            ) : week!.confirmed ? (
              <LabelledButton onClick={goShop}>
                <ShoppingBasket size={18} aria-hidden="true" />
                {left ? `Shop, ${left} left` : 'Shopping list'}
              </LabelledButton>
            ) : (
              <LabelledButton
                onClick={() =>
                  run([{ type: 'week.confirm' }], 'Week confirmed. The shopping list is ready.', {
                    label: 'Go shopping',
                    page: 'shopping',
                  })
                }
              >
                Confirm week
              </LabelledButton>
            )}
          </div>
        )}
      </header>
      <div
        id="week-panel"
        className="mb-week__panel"
        role="tabpanel"
        aria-labelledby={`week-tab-${tab}`}
      >
        {tab === 'calendar' ? (
          <WeekCalendar
            model={model}
            week={week}
            weekStart={start}
            days={days}
            apply={apply}
            ideas={
              ideasOpen && !isOver
                ? {
                    recipes: ideas,
                    onOpen: (recipe) => dispatch({ type: 'OPEN_RECIPE', recipeId: recipe.id }),
                    header: (
                      <div className="mb-ideas__bar">
                        <label className="mb-search">
                          <Search size={17} aria-hidden="true" />
                          <span className="sr-only">Search your recipes</span>
                          <input
                            type="search"
                            value={query}
                            placeholder="Search recipes"
                            onChange={(event) => setQuery(event.target.value)}
                          />
                        </label>
                        <div className="mb-choice-row" role="group" aria-label="Ideas for">
                          {slots.map((slot) => (
                            <button
                              key={slot}
                              type="button"
                              aria-pressed={!term && forSlot === slot}
                              onClick={() => {
                                setQuery('');
                                setIdeaSlot(slot);
                              }}
                            >
                              {slotName(model, slot)}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="mb-icon-button"
                          aria-label="Close ideas"
                          onClick={() => setIdeasOpen(false)}
                        >
                          <X size={19} />
                        </button>
                      </div>
                    ),
                  }
                : undefined
            }
            onOpenMeal={(item) => setMealId(item.id)}
            onOpenPrep={(window) => setPrep({ window, isNew: false })}
            onAddPrep={(date, startTime) =>
              setPrep({
                window: { id: makeId('window'), date, startTime, availableMinutes: 120 },
                isNew: true,
              })
            }
            onPickFor={(date, slot) => setPick({ date, slot })}
          />
        ) : (
          <WeekSettings
            model={model}
            dispatch={dispatch}
            week={isCurrent ? week : null}
            recipeFor={recipeFor}
            onSwap={(choice) => setSwapId(choice.id)}
            onCook={cook}
            onOpenWeek={(item) => {
              setAnchor(item.weekStart);
              dispatch({ type: 'SELECT_WEEK', weekId: item.id });
              setTab('calendar');
            }}
          />
        )}
      </div>
      {week && use && useChoice && !pick && (
        <MealSheet
          model={model}
          dispatch={dispatch}
          week={week}
          use={use}
          recipe={recipeFor(useChoice)}
          apply={apply}
          onReplace={() => setPick({ date: use.date, slot: use.slot })}
          onCook={
            week.confirmed && !useChoice.readyBatchId && !isOver ? () => cook(useChoice) : undefined
          }
          onClose={() => setMealId(null)}
        />
      )}
      {prep && (
        <PrepSheet
          key={prep.window.id}
          model={model}
          week={week}
          weekStart={start}
          days={days}
          window={prep.window}
          isNew={prep.isNew}
          apply={apply}
          onClose={() => setPrep(null)}
        />
      )}
      {pick && (
        <PickSheet
          model={model}
          week={week}
          date={pick.date}
          slot={pick.slot}
          replacing={useChoice?.recipeId}
          onPick={(recipe) => {
            if (
              apply(
                [
                  {
                    type: 'week.placeRecipe',
                    recipeId: recipe.id,
                    date: pick.date,
                    slot: pick.slot,
                  },
                ],
                `${recipe.name} is on ${dayName(pick.date)}.`,
              )
            ) {
              setPick(null);
              setMealId(null);
            }
          }}
          onClose={() => setPick(null)}
        />
      )}
      {week && swapChoice && (
        <SwapDialog
          model={model}
          dispatch={dispatch}
          week={week}
          choice={swapChoice}
          onClose={() => setSwapId(null)}
        />
      )}
      {week && cookChoice && cookRecipe && (
        <StartCookDialog
          recipe={cookRecipe}
          sourceServings={cookChoice.sourceServings}
          context={{ weekId: week.id, ahead: true }}
          dispatch={dispatch}
          onClose={() => setCookId(null)}
        />
      )}
      {model.swapPreview && (
        <SwapPreviewDialog model={model} preview={model.swapPreview} dispatch={dispatch} />
      )}
    </section>
  );
}

const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
