import { Plus, X } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import type { IngredientRule, KitchenItem, KitchenPlace } from '@domain/experience-types';
import { blockedBy, kitchenFit, usableRecipes } from '@domain/household';
import type { MealbookUIProps } from '../mealbook-contract';
import { displayNumber, makeId, shortDate } from '../components/shared';
import { AppDialog, LabelledButton, RecipeCard } from './controls';
import { kitchenLines } from './presentation';

type Dispatch = MealbookUIProps['dispatch'];
const places: Array<[KitchenPlace, string]> = [
  ['fridge', 'Fridge'],
  ['freezer', 'Freezer'],
  ['pantry', 'Cupboard'],
];
type Draft = Omit<KitchenItem, 'updatedAt'>;
const newDraft = (place: KitchenPlace): Draft => ({
  id: makeId('kitchen'),
  name: '',
  quantity: null,
  unit: null,
  place,
  useBy: null,
  note: '',
});
const save = (dispatch: Dispatch, items: Draft[], done?: string) =>
  dispatch({ type: 'RUN', command: { type: 'kitchen.save', items }, done });

/** One line per shelf: "6 eggs, 500 g mince" becomes two things in the fridge. */
function ShelfAdd({
  place,
  label,
  items,
  dispatch,
}: {
  place: KitchenPlace;
  label: string;
  items: KitchenItem[];
  dispatch: Dispatch;
}) {
  const [text, setText] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const lines = kitchenLines(text);
    if (!lines.length) return;
    const drafts = lines.map((line): Draft => {
      const known = items.find(
        (item) =>
          item.place === place && item.name.toLocaleLowerCase() === line.name.toLocaleLowerCase(),
      );
      return { ...newDraft(place), ...line, id: known?.id ?? makeId('kitchen') };
    });
    if (
      dispatch({
        type: 'DO',
        commands: [{ type: 'kitchen.save', items: drafts }],
        done: `${lines.map((line) => line.name).join(', ')} added.`,
      })
    )
      setText('');
  };
  return (
    <form className="mb-add-item" onSubmit={submit}>
      <input
        aria-label={`Add to the ${label.toLowerCase()}`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={place === 'fridge' ? '6 eggs, 500 g mince' : 'Add something'}
        autoComplete="off"
      />
      <button
        type="submit"
        className="mb-icon-button"
        aria-label={`Add to ${label.toLowerCase()}`}
        disabled={!text.trim()}
      >
        <Plus size={20} aria-hidden="true" />
      </button>
    </form>
  );
}

function ItemDialog({
  item,
  dispatch,
  onClose,
}: {
  item: KitchenItem;
  dispatch: Dispatch;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(item);
  const [amount, setAmount] = useState(item.quantity === null ? '' : String(item.quantity));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const quantity = amount.trim() ? Number(amount.replace(',', '.')) : null;
    if (save(dispatch, [{ ...draft, name: draft.name.trim(), quantity }])) onClose();
  };
  return (
    <AppDialog open onClose={onClose} labelledBy="kitchen-item-title">
      <form className="mb-dialog__surface" onSubmit={submit}>
        <header>
          <h2 id="kitchen-item-title">{item.name}</h2>
          <button type="button" className="mb-icon-button" onClick={onClose} aria-label="Close">
            <X size={19} />
          </button>
        </header>
        <div className="mb-two-fields mb-two-fields--always">
          <label className="mb-field">
            <span>Name</span>
            <input
              value={draft.name}
              required
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </label>
          <label className="mb-field">
            <span>Where</span>
            <select
              value={draft.place}
              onChange={(event) =>
                setDraft({ ...draft, place: event.target.value as KitchenPlace })
              }
            >
              {places.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="mb-field">
            <span>Amount left</span>
            <input
              inputMode="decimal"
              pattern="[0-9]+([.,][0-9]+)?"
              title="A number, such as 6 or 1.5"
              value={amount}
              placeholder="Some"
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
          <label className="mb-field">
            <span>Unit</span>
            <input
              value={draft.unit ?? ''}
              maxLength={30}
              onChange={(event) => setDraft({ ...draft, unit: event.target.value || null })}
            />
          </label>
          <label className="mb-field">
            <span>Use by</span>
            <input
              type="date"
              value={draft.useBy ?? ''}
              onChange={(event) => setDraft({ ...draft, useBy: event.target.value || null })}
            />
          </label>
          <label className="mb-field">
            <span>Note</span>
            <input
              value={draft.note}
              onChange={(event) => setDraft({ ...draft, note: event.target.value })}
            />
          </label>
        </div>
        <footer>
          <LabelledButton
            className="mb-button--quiet"
            onClick={() => {
              if (
                dispatch({
                  type: 'DO',
                  commands: [{ type: 'kitchen.remove', itemIds: [item.id] }],
                  done: `${item.name} removed.`,
                })
              )
                onClose();
            }}
          >
            Remove
          </LabelledButton>
          <LabelledButton
            className="mb-button--quiet"
            onClick={() => {
              if (save(dispatch, [{ ...item, quantity: 0 }])) onClose();
            }}
          >
            Used up
          </LabelledButton>
          <LabelledButton type="submit">Save</LabelledButton>
        </footer>
      </form>
    </AppDialog>
  );
}

function RuleList({
  rule,
  title,
  help,
  placeholder,
  rules,
  detail,
  dispatch,
}: {
  rule: IngredientRule['rule'];
  title: string;
  help: string;
  placeholder: string;
  rules: IngredientRule[];
  detail?: (rule: IngredientRule) => string;
  dispatch: Dispatch;
}) {
  const [name, setName] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (
      name.trim() &&
      dispatch({
        type: 'RUN',
        command: { type: 'ingredients.setRule', ruleId: makeId('rule'), name: name.trim(), rule },
      })
    )
      setName('');
  };
  return (
    <section className={`mb-rules mb-rules--${rule}`} aria-labelledby={`rules-${rule}`}>
      <h2 id={`rules-${rule}`}>{title}</h2>
      <p className="mb-quiet">{help}</p>
      {rules.length > 0 && (
        <ul>
          {rules.map((item) => (
            <li key={item.id}>
              <span>
                {item.name}
                {detail && <small>{detail(item)}</small>}
              </span>
              <button
                type="button"
                aria-label={`Remove ${item.name}`}
                onClick={() =>
                  dispatch({
                    type: 'RUN',
                    command: { type: 'ingredients.removeRule', ruleId: item.id },
                  })
                }
              >
                <X size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="mb-add-item" onSubmit={submit}>
        <input
          aria-label={`Add to ${title.toLowerCase()}`}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={placeholder}
          autoComplete="off"
        />
        <LabelledButton type="submit" className="mb-button--quiet" disabled={!name.trim()}>
          Add
        </LabelledButton>
      </form>
    </section>
  );
}

export function KitchenPage({ model, dispatch }: Pick<MealbookUIProps, 'model' | 'dispatch'>) {
  const { state } = model;
  const { kitchen, ingredientRules } = state.experience!;
  const [editing, setEditing] = useState<string | null>(null);
  const item = kitchen.find((entry) => entry.id === editing);
  const cookable = useMemo(
    () =>
      usableRecipes(state)
        .map((recipe) => ({ recipe, ...kitchenFit(state, recipe) }))
        .filter(({ have }) => have.length > 0)
        .sort(
          (a, b) =>
            a.missing.length - b.missing.length ||
            b.have.length - a.have.length ||
            a.recipe.name.localeCompare(b.recipe.name),
        )
        .slice(0, 4),
    [state],
  );
  const blockedCount = (rule: IngredientRule) =>
    state.recipes.filter((recipe) => blockedBy(state, recipe).includes(rule.name)).length;
  const [tab, setTab] = useState<'home' | 'rules'>('home');
  return (
    <section className="mb-page mb-kitchen" aria-labelledby="kitchen-heading">
      <header className="mb-page-header">
        <h1 id="kitchen-heading">Kitchen</h1>
        <div className="mb-tabs" role="tablist" aria-label="Kitchen">
          {(
            [
              ['home', 'At home'],
              ['rules', 'Always and never'],
            ] as const
          ).map(([name, label]) => (
            <button
              key={name}
              type="button"
              role="tab"
              id={`kitchen-tab-${name}`}
              aria-selected={tab === name}
              aria-controls="kitchen-panel"
              onClick={() => setTab(name)}
            >
              {label}
            </button>
          ))}
        </div>
      </header>
      <div id="kitchen-panel" role="tabpanel" aria-labelledby={`kitchen-tab-${tab}`}>
        {tab === 'home' ? (
          <>
            <div className="mb-shelves">
              {places.map(([place, label]) => {
                const shelf = kitchen
                  .filter((entry) => entry.place === place)
                  .sort(
                    (a, b) =>
                      Number(a.quantity === 0) - Number(b.quantity === 0) ||
                      (a.useBy ?? '9999').localeCompare(b.useBy ?? '9999') ||
                      a.name.localeCompare(b.name),
                  );
                return (
                  <section key={place} aria-labelledby={`shelf-${place}`}>
                    <h2 id={`shelf-${place}`}>{label}</h2>
                    <ShelfAdd place={place} label={label} items={kitchen} dispatch={dispatch} />
                    {shelf.length ? (
                      <ul>
                        {shelf.map((entry) => (
                          <li key={entry.id} className={entry.quantity === 0 ? 'is-used' : ''}>
                            <button type="button" onClick={() => setEditing(entry.id)}>
                              <span>
                                {entry.name}
                                {entry.useBy && entry.quantity !== 0 && (
                                  <small className={entry.useBy < model.date ? 'is-late' : ''}>
                                    {entry.useBy < model.date ? 'Use-by was' : 'Use by'}{' '}
                                    {shortDate(entry.useBy)}
                                  </small>
                                )}
                              </span>
                              <b>
                                {entry.quantity === 0
                                  ? 'Used up'
                                  : entry.quantity === null
                                    ? 'Some'
                                    : `${displayNumber(entry.quantity)} ${entry.unit ?? ''}`.trim()}
                              </b>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mb-quiet">Nothing listed.</p>
                    )}
                  </section>
                );
              })}
            </div>
            {cookable.length > 0 && (
              <section aria-labelledby="cookable-heading">
                <h2 id="cookable-heading">Cook with what you have</h2>
                <div className="mb-book-grid">
                  {cookable.map(({ recipe, missing }) => (
                    <RecipeCard
                      key={recipe.id}
                      recipe={recipe}
                      note={
                        missing.length
                          ? `Still needs ${missing.slice(0, 3).join(', ').toLowerCase()}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''}`
                          : 'You have it all'
                      }
                      onOpen={() => dispatch({ type: 'OPEN_RECIPE', recipeId: recipe.id })}
                    />
                  ))}
                </div>
              </section>
            )}
          </>
        ) : (
          <div className="mb-rule-lists">
            <RuleList
              rule="staple"
              title="Always at home"
              help="The shopping list sets these apart, so you only check them."
              placeholder="Such as olive oil"
              rules={ingredientRules.filter((entry) => entry.rule === 'staple')}
              dispatch={dispatch}
            />
            <RuleList
              rule="never"
              title="Never use"
              help="Recipes that name these are never planned or suggested. It reads ingredient names only, so it cannot check for allergies."
              placeholder="Such as mushrooms"
              rules={ingredientRules.filter((entry) => entry.rule === 'never')}
              detail={(rule) => {
                const count = blockedCount(rule);
                return `${count} recipe${count === 1 ? '' : 's'} left out`;
              }}
              dispatch={dispatch}
            />
          </div>
        )}
      </div>
      {item && (
        <ItemDialog
          key={item.id}
          item={item}
          dispatch={dispatch}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}
