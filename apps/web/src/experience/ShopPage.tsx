import { Check, ChevronDown, Plus, ShoppingBasket, X } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import type { PurchaseItem } from '@domain/experience-types';
import type { MealbookUIProps } from '../mealbook-contract';
import { displayNumber } from '../components/shared';
import { LabelledButton } from './controls';
import {
  aisleLabel,
  compareAisles,
  isCupboardCheck,
  readableAmount,
  shopAmount,
  weekName,
} from './presentation';

type Dispatch = MealbookUIProps['dispatch'];

const capital = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);

function ShopLine({ item, dispatch }: { item: PurchaseItem; dispatch: Dispatch }) {
  const [open, setOpen] = useState(false);
  const [quantity, setQuantity] = useState('');
  const [aisle, setAisle] = useState(() => aisleLabel(item.aisle));
  const amount = shopAmount(item);
  const recipes = [...new Set(item.contributions.map((part) => part.recipeName))];
  const typed = Number(quantity);
  const typedValid = quantity.trim() !== '' && Number.isFinite(typed) && typed > 0;
  const cover = (kind: 'owned' | 'bought' | 'clear', amountCovered?: number) =>
    dispatch({
      type: 'COVER_ITEM',
      itemKey: item.key,
      kind,
      ...(amountCovered === undefined ? {} : { quantity: amountCovered }),
    });
  return (
    <li className={`mb-shop-line ${item.covered ? 'is-covered' : ''}`}>
      <div className="mb-shop-line__row">
        <label className="mb-shop-check">
          <input
            type="checkbox"
            checked={item.covered}
            onChange={(event) => cover(event.target.checked ? 'bought' : 'clear')}
          />
          <i aria-hidden="true">{item.covered && <Check size={16} strokeWidth={3} />}</i>
          <span>
            <strong>{capital(item.name)}</strong>
            {recipes.length > 0 && (
              <small>{recipes.length > 1 ? `Used in ${recipes.length} recipes` : recipes[0]}</small>
            )}
            {item.atHome && !item.covered && (
              <small className="mb-home-note">{item.atHome.text}</small>
            )}
            {item.changedFrom && !item.covered && (
              <small className="mb-change-note">Changed from {item.changedFrom}</small>
            )}
          </span>
          {amount.text && (
            <b>
              {amount.text}
              {amount.asWritten && <small>as written</small>}
            </b>
          )}
        </label>
        <button
          type="button"
          className="mb-icon-button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-label={`Details for ${item.name}`}
        >
          <ChevronDown size={18} />
        </button>
      </div>
      {open && (
        <div className="mb-shop-line__details">
          <ul>
            {item.contributions.map((part) => (
              <li key={`${part.intentionId}-${part.recipeId}`}>
                <span>
                  {part.recipeName}
                  {part.prepNote && <small>{part.prepNote}</small>}
                </span>
                <b>
                  {part.quantity === null
                    ? part.sourceText || 'no amount given'
                    : `${displayNumber(part.quantity, 2)} ${item.unit ?? ''}`}
                </b>
              </li>
            ))}
          </ul>
          {amount.asWritten && (
            <p className="mb-quiet">
              This is the recipe’s own amount. It could not be scaled or added up for your week.
            </p>
          )}
          {item.quantity !== null &&
            item.remainingQuantity !== null &&
            item.remainingQuantity < item.quantity && (
              <p className="mb-quiet">
                {readableAmount(item.quantity, item.unit)} needed in total; you already have the
                rest.
              </p>
            )}
          {!item.covered && (
            <LabelledButton
              className="mb-button--quiet mb-button--small"
              onClick={() => cover('owned')}
            >
              I already have this
            </LabelledButton>
          )}
          {!item.covered && item.quantity !== null && (
            <form
              className="mb-inline-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (typedValid && cover('owned', typed)) setQuantity('');
              }}
            >
              <label className="mb-field">
                <span>I have some of it{item.unit ? ` (${item.unit})` : ''}</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
              </label>
              <LabelledButton type="submit" className="mb-button--quiet" disabled={!typedValid}>
                Save
              </LabelledButton>
            </form>
          )}
          <form
            className="mb-inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (aisle.trim())
                dispatch({ type: 'SET_AISLE', itemKey: item.key, aisle: aisle.trim() });
            }}
          >
            <label className="mb-field">
              <span>Aisle</span>
              <input value={aisle} onChange={(event) => setAisle(event.target.value)} />
            </label>
            <LabelledButton
              type="submit"
              className="mb-button--quiet"
              disabled={!aisle.trim() || aisle.trim() === aisleLabel(item.aisle)}
            >
              Move
            </LabelledButton>
          </form>
        </div>
      )}
    </li>
  );
}

function AddItem({ dispatch }: { dispatch: Dispatch }) {
  const [name, setName] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() && dispatch({ type: 'ADD_MANUAL_ITEM', name: name.trim(), quantityText: '' }))
      setName('');
  };
  return (
    <form className="mb-add-item" onSubmit={submit}>
      <label className="sr-only" htmlFor="add-shop-item">
        Add something to the list
      </label>
      <input
        id="add-shop-item"
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Add something, e.g. 2 lemons"
        autoComplete="off"
      />
      <LabelledButton type="submit" className="mb-button--quiet" disabled={!name.trim()}>
        <Plus size={18} aria-hidden="true" /> Add
      </LabelledButton>
    </form>
  );
}

function ManualItems({
  items,
  dispatch,
}: {
  items: MealbookUIProps['model']['manualItems'];
  dispatch: Dispatch;
}) {
  if (!items.length) return null;
  return (
    <section>
      <h2>Added by you</h2>
      <ul>
        {items.map((item) => (
          <li key={item.id} className={`mb-shop-line ${item.checked ? 'is-covered' : ''}`}>
            <div className="mb-shop-line__row">
              <label className="mb-shop-check">
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={() => dispatch({ type: 'TOGGLE_MANUAL_ITEM', id: item.id })}
                />
                <i aria-hidden="true">{item.checked && <Check size={16} strokeWidth={3} />}</i>
                <span>
                  <strong>{item.name}</strong>
                </span>
                {item.quantityText && <b>{item.quantityText}</b>}
              </label>
              <button
                type="button"
                className="mb-icon-button"
                onClick={() => dispatch({ type: 'REMOVE_MANUAL_ITEM', id: item.id })}
                aria-label={`Remove ${item.name}`}
              >
                <X size={18} />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Ticked items sink within their group, so what is left to find stays at the top. */
const coveredLast = (items: PurchaseItem[]): PurchaseItem[] =>
  [...items].sort((left, right) => Number(left.covered) - Number(right.covered));

export function ShoppingPage({ model, dispatch }: Pick<MealbookUIProps, 'model' | 'dispatch'>) {
  const { items, matches, excluded } = model.shopping;
  const { groups, cupboard, home, toBuy } = useMemo(() => {
    const byAisle = new Map<string, PurchaseItem[]>();
    const atHome: PurchaseItem[] = [];
    const covered: PurchaseItem[] = [];
    const buy: PurchaseItem[] = [];
    for (const item of items) {
      if (!item.covered && (item.atHome?.kind === 'staple' || item.atHome?.kind === 'enough')) {
        covered.push(item);
        continue;
      }
      if (isCupboardCheck(item)) {
        atHome.push(item);
        continue;
      }
      buy.push(item);
      const key = aisleLabel(item.aisle) === 'Everything else' ? 'other' : item.aisle;
      byAisle.set(key, [...(byAisle.get(key) ?? []), item]);
    }
    return {
      groups: [...byAisle].sort(([left], [right]) => compareAisles(left, right)),
      cupboard: atHome,
      home: covered,
      toBuy: buy,
    };
  }, [items]);
  const manual = model.manualItems;
  const total = toBuy.length + manual.length;
  const remaining =
    toBuy.filter((item) => !item.covered).length + manual.filter((item) => !item.checked).length;
  const oneOffs = (model.state.experience?.oneOffs ?? []).filter((item) => !item.fulfilled);
  const { kitchen, purchases } = model.state.experience!;
  // Ticked groceries that are not on the kitchen list yet. Each purchase is put away once.
  const toPutAway = toBuy.flatMap((item) => {
    if (!item.covered) return [];
    const bought = purchases.filter((purchase) => purchase.itemKey === item.key);
    const id = `bought:${bought.at(-1)?.id}`;
    if (!bought.length || kitchen.some((entry) => entry.id === id)) return [];
    return [{ id, item, quantity: bought.at(-1)!.quantity }];
  });
  const putAway = () =>
    dispatch({
      type: 'DO',
      commands: [
        {
          type: 'kitchen.save',
          items: toPutAway.map(({ id, item, quantity }) => ({
            id,
            name: item.name,
            quantity,
            unit: quantity === null ? null : item.unit,
            place: ['produce', 'meat_fish', 'dairy_eggs'].includes(item.aisle)
              ? ('fridge' as const)
              : ('pantry' as const),
            useBy: null,
            note: '',
          })),
        },
      ],
      done: `${toPutAway.length} item${toPutAway.length === 1 ? '' : 's'} added to your kitchen.`,
      next: { label: 'See kitchen', page: 'kitchen' },
    });
  const empty = items.length === 0 && manual.length === 0;

  return (
    <section className="mb-page mb-shop" aria-labelledby="shop-heading">
      <header className="mb-page-header">
        <div>
          <h1 id="shop-heading">Shop</h1>
          {!empty && (
            <p className="mb-shop-count">
              <strong>{remaining ? `${remaining} to buy` : 'All bought'}</strong>
              {total > remaining && (
                <span>
                  {total - remaining} of {total} done
                </span>
              )}
            </p>
          )}
        </div>
        <AddItem dispatch={dispatch} />
      </header>
      {total > 0 && (
        <progress
          className="mb-progress"
          value={total - remaining}
          max={total}
          aria-label="Bought"
        />
      )}
      {(model.shoppingWeek || oneOffs.length > 0) && !empty && (
        <ul className="mb-shop-scope" aria-label="Shopping for">
          {model.shoppingWeek && model.shoppingWeek.choices.length > 0 && (
            <li>
              <button
                type="button"
                className="mb-link-button"
                onClick={() => dispatch({ type: 'NAVIGATE', page: 'week' })}
              >
                {weekName(model.shoppingWeek)}
                {model.shoppingWeek.confirmed ? '' : ' (not confirmed yet)'}
              </button>
            </li>
          )}
          {oneOffs.map((item) => (
            <li key={item.id}>
              <span>{item.recipeSnapshot.name}</span>
              <button
                type="button"
                className="mb-icon-button"
                onClick={() => dispatch({ type: 'REMOVE_SHOP_INTENT', intentId: item.id })}
                aria-label={`Stop shopping for ${item.recipeSnapshot.name}`}
              >
                <X size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!remaining && total > 0 ? (
        <section className="mb-shop-done">
          <h2>{toPutAway.length ? 'All bought' : 'All bought and put away'}</h2>
          {toPutAway.length ? (
            <LabelledButton onClick={putAway}>Put away in my kitchen</LabelledButton>
          ) : (
            <LabelledButton onClick={() => dispatch({ type: 'NAVIGATE', page: 'today' })}>
              See what to cook
            </LabelledButton>
          )}
        </section>
      ) : (
        toPutAway.length > 0 && (
          <button type="button" className="mb-link-button mb-put-away" onClick={putAway}>
            Put the {toPutAway.length} bought so far in my kitchen
          </button>
        )
      )}
      {empty ? (
        <section className="mb-empty">
          <ShoppingBasket size={32} aria-hidden="true" />
          <h2>Your list is empty</h2>
          <p>Plan a week and its ingredients land here, or add one recipe from your book.</p>
          <div>
            <LabelledButton onClick={() => dispatch({ type: 'NAVIGATE', page: 'week' })}>
              Plan my week
            </LabelledButton>
            <LabelledButton
              className="mb-button--quiet"
              onClick={() => dispatch({ type: 'NAVIGATE', page: 'recipes' })}
            >
              Shop a recipe
            </LabelledButton>
          </div>
        </section>
      ) : (
        <>
          <div className="mb-shop-groups">
            {groups.map(([aisle, lines]) => (
              <section key={aisle}>
                <h2>{aisleLabel(aisle)}</h2>
                <ul>
                  {coveredLast(lines).map((item) => (
                    <ShopLine key={item.key} item={item} dispatch={dispatch} />
                  ))}
                </ul>
              </section>
            ))}
            <ManualItems items={manual} dispatch={dispatch} />
            {cupboard.length > 0 && (
              <section>
                <h2>Check your cupboard</h2>
                <p className="mb-quiet">The recipes use these without giving an amount.</p>
                <ul>
                  {coveredLast(cupboard).map((item) => (
                    <ShopLine key={item.key} item={item} dispatch={dispatch} />
                  ))}
                </ul>
              </section>
            )}
          </div>
          {home.length > 0 && (
            <details className="mb-detail mb-shop-home">
              <summary>Already at home ({home.length})</summary>
              <p className="mb-quiet">
                From your kitchen list and the things you always keep. Tick one to buy it anyway.
              </p>
              <ul>
                {home.map((item) => (
                  <ShopLine key={item.key} item={item} dispatch={dispatch} />
                ))}
              </ul>
            </details>
          )}
          {matches.length > 0 && (
            <details className="mb-detail">
              <summary>Buy similar items as one ({matches.length})</summary>
              <ul className="mb-match-list">
                {matches.map((match) => (
                  <li key={`${match.purchaseName}-${match.names.join('-')}`}>
                    <div>
                      <strong>{match.purchaseName}</strong>
                      <p className="mb-quiet">
                        Covers {match.names.join(' and ')}.{match.prepNote && ` ${match.prepNote}`}
                      </p>
                    </div>
                    <LabelledButton
                      className="mb-button--quiet mb-button--small"
                      onClick={() =>
                        dispatch({
                          type: 'MATCH_PURCHASE',
                          names: match.names,
                          purchaseName: match.purchaseName,
                          prepNote: match.prepNote,
                        })
                      }
                    >
                      Combine
                    </LabelledButton>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {excluded.length > 0 && (
            <p className="mb-quiet">
              Left off the list: {excluded.map((item) => item.name.toLowerCase()).join(', ')}.
            </p>
          )}
        </>
      )}
    </section>
  );
}
