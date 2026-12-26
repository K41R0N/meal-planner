import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  Circle,
  ExternalLink,
  Plus,
  Timer,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  CookingSession,
  CookingTimer,
  FoodStorage,
  RecipeProfile,
} from '@domain/experience-types';
import { defaultRecipeProfile, type MealbookUIProps } from '../mealbook-contract';
import { displayNumber, makeId } from '../components/shared';
import { AppDialog, LabelledButton } from './controls';
import {
  durationLabel,
  ingredientAmount,
  stepAmounts,
  stepIngredients,
  stepTimers,
  type StepTimer,
} from './presentation';

const positive = (value: string, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

function timerRemaining(timer: CookingTimer, now: number): number {
  if (timer.endsAt === null) return timer.remainingSeconds;
  return Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
}

function clock(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/** Keeps the phone awake while cooking, where the browser allows it. */
function useAwakeScreen() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let live = true;
    const request = async () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (live) lock = next;
        else void next.release();
      } catch {
        /* Low battery or a blocked permission: the screen follows the phone's own setting. */
      }
    };
    void request();
    document.addEventListener('visibilitychange', request);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', request);
      void lock?.release().catch(() => undefined);
    };
  }, []);
}

/** Browsers only allow sound after a tap, so the context is opened when a timer is started. */
function useTimerSound() {
  const context = useRef<AudioContext | null>(null);
  useEffect(() => () => void context.current?.close().catch(() => undefined), []);
  const prepare = () => {
    try {
      context.current ??= new AudioContext();
      void context.current.resume().catch(() => undefined);
    } catch {
      /* No sound available; the visual alert still shows. */
    }
  };
  const ring = () => {
    navigator.vibrate?.([300, 150, 300]);
    const audio = context.current;
    if (!audio || audio.state !== 'running') return;
    for (const offset of [0, 0.4, 0.8]) {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      tone.frequency.value = 880;
      volume.gain.setValueAtTime(0.25, audio.currentTime + offset);
      volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + offset + 0.3);
      tone.connect(volume).connect(audio.destination);
      tone.start(audio.currentTime + offset);
      tone.stop(audio.currentTime + offset + 0.3);
    }
  };
  return { prepare, ring };
}

const newTimer = (label: string, durationSeconds: number): CookingTimer => ({
  id: makeId('timer'),
  label,
  durationSeconds,
  endsAt: Date.now() + durationSeconds * 1000,
  remainingSeconds: durationSeconds,
});

function TimerAddDialog({
  onClose,
  onAdd,
}: {
  onClose: () => void;
  onAdd: (timer: CookingTimer) => void;
}) {
  const [label, setLabel] = useState('');
  const [minutes, setMinutes] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const seconds = Math.round(positive(minutes, 0) * 60);
    if (seconds <= 0) return;
    onAdd(newTimer(label.trim() || 'Timer', seconds));
    onClose();
  };
  return (
    <AppDialog open onClose={onClose} labelledBy="add-timer-title">
      <form className="mb-dialog__surface" onSubmit={submit}>
        <header>
          <h2 id="add-timer-title">Set a timer</h2>
          <button type="button" className="mb-icon-button" onClick={onClose} aria-label="Close">
            <X size={19} />
          </button>
        </header>
        <label className="mb-field">
          <span>Minutes</span>
          <input
            type="number"
            min="0.1"
            step="any"
            inputMode="decimal"
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
            autoFocus
            required
          />
        </label>
        <label className="mb-field">
          <span>
            What for? <small>Optional</small>
          </span>
          <input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="e.g. Rice"
          />
        </label>
        <footer>
          <LabelledButton className="mb-button--quiet" onClick={onClose}>
            Cancel
          </LabelledButton>
          <LabelledButton type="submit">Start timer</LabelledButton>
        </footer>
      </form>
    </AppDialog>
  );
}

/** Wall-clock minutes since the cook started, rounded to 5; empty when implausible (e.g. a session left open overnight). */
function measuredMinutes(startedAt: string): string {
  const minutes = (Date.now() - Date.parse(startedAt)) / 60_000;
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 360) return '';
  return String(Math.max(5, Math.round(minutes / 5) * 5));
}

const storageChoices: Array<[FoodStorage, string]> = [
  ['unconfirmed', 'Not put away yet'],
  ['fridge', 'Fridge'],
  ['freezer', 'Freezer'],
  ['other', 'Somewhere else'],
];

function FinishCookDialog({
  session,
  profile,
  dispatch,
  onClose,
}: {
  session: CookingSession;
  profile: RecipeProfile;
  dispatch: MealbookUIProps['dispatch'];
  onClose: () => void;
}) {
  const [yieldValue, setYieldValue] = useState(String(session.sourceServings));
  const [yieldUnit, setYieldUnit] = useState(
    !profile.yieldUnit || profile.yieldUnit === 'recipe serving' ? 'serving' : profile.yieldUnit,
  );
  const [storage, setStorage] = useState<FoodStorage>('unconfirmed');
  const [storageNotes, setStorageNotes] = useState(profile.notes);
  const [reheatNotes, setReheatNotes] = useState(profile.reheatNotes);
  const [preparedSourceServings, setPreparedSourceServings] = useState(
    String(session.sourceServings),
  );
  const [minutesValue, setMinutesValue] = useState(() => measuredMinutes(session.startedAt));
  // Remembering is the default once a time is entered; unticking is the explicit choice.
  const [rememberTiming, setRememberTiming] = useState(true);
  // A portion is never implied: the person ticks it, and only for a unit that is a whole meal.
  const [rememberPortion, setRememberPortion] = useState(false);
  const minutes = Number(minutesValue);
  const minutesValid = minutesValue.trim() !== '' && Number.isFinite(minutes) && minutes > 0;
  const made = Number(yieldValue);
  const preparedAmount = positive(preparedSourceServings, session.sourceServings);
  const madeValid = Number.isFinite(made) && made > 0;
  const unitName = yieldUnit.trim() || 'serving';
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (
      dispatch({
        type: 'FINISH_COOK',
        sessionId: session.id,
        actualYield: positive(yieldValue, session.sourceServings),
        yieldUnit: unitName,
        storage,
        storageNotes: storageNotes.trim(),
        reheatNotes: reheatNotes.trim(),
        preparedSourceServings: preparedAmount,
        elapsedMinutes: minutesValid ? minutes : null,
        rememberTiming: rememberTiming && minutesValid,
        rememberPortion: rememberPortion && madeValid,
      })
    )
      onClose();
  };
  return (
    <AppDialog open onClose={onClose} labelledBy="finish-cook-title">
      <form className="mb-dialog__surface mb-dialog__surface--sticky" onSubmit={submit}>
        <header>
          <h2 id="finish-cook-title">What did you make?</h2>
          <button type="button" className="mb-icon-button" onClick={onClose} aria-label="Close">
            <X size={19} />
          </button>
        </header>
        <div className="mb-dialog__body">
          <div className="mb-two-fields mb-two-fields--always">
            <label className="mb-field">
              <span>How many?</span>
              <input
                type="number"
                min="0.1"
                step="any"
                inputMode="decimal"
                value={yieldValue}
                onChange={(event) => setYieldValue(event.target.value)}
                required
              />
            </label>
            <label className="mb-field">
              <span>Of what?</span>
              <input
                value={yieldUnit}
                onChange={(event) => setYieldUnit(event.target.value)}
                placeholder="portions"
                required
              />
            </label>
          </div>
          <label className="mb-check-row">
            <input
              type="checkbox"
              checked={rememberPortion && madeValid}
              disabled={!madeValid}
              onChange={(event) => setRememberPortion(event.target.checked)}
            />
            <span>
              <b>One {unitName} is one meal</b>
              <small>
                {madeValid
                  ? `Future weeks count it that way (one ${unitName} = ${displayNumber(preparedAmount / made, 2)} recipe ${preparedAmount === made ? 'serving' : 'servings'}). `
                  : ''}
                Leave this off for pieces, slices or anything that is not a whole meal.
              </small>
            </span>
          </label>
          <label className="mb-field">
            <span>Where is it now?</span>
            <select
              value={storage}
              onChange={(event) => setStorage(event.target.value as FoodStorage)}
            >
              {storageChoices.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="mb-field">
            <span>
              How long did it take? <small>Minutes, start to finish</small>
            </span>
            <input
              type="number"
              min="1"
              max="1440"
              step="1"
              inputMode="numeric"
              value={minutesValue}
              onChange={(event) => setMinutesValue(event.target.value)}
              placeholder="Leave empty if you're not sure"
            />
          </label>
          <label className="mb-check-row">
            <input
              type="checkbox"
              checked={rememberTiming && minutesValid}
              disabled={!minutesValid}
              onChange={(event) => setRememberTiming(event.target.checked)}
            />
            <span>
              <b>Remember this time for planning</b>
              <small>Only used when you cook {displayNumber(preparedAmount)} servings.</small>
            </span>
          </label>
          <details className="mb-detail">
            <summary>Add notes or correct the batch size</summary>
            <label className="mb-field">
              <span>Storage note</span>
              <textarea
                value={storageNotes}
                onChange={(event) => setStorageNotes(event.target.value)}
              />
            </label>
            <label className="mb-field">
              <span>Reheat or defrost note</span>
              <textarea
                value={reheatNotes}
                onChange={(event) => setReheatNotes(event.target.value)}
              />
            </label>
            <label className="mb-field">
              <span>
                Recipe servings cooked{' '}
                <small>Change this only if you spilled some or cooked a different amount.</small>
              </span>
              <input
                type="number"
                min="0.1"
                step="any"
                inputMode="decimal"
                value={preparedSourceServings}
                onChange={(event) => setPreparedSourceServings(event.target.value)}
              />
            </label>
          </details>
        </div>
        <footer>
          <LabelledButton className="mb-button--quiet" onClick={onClose}>
            Keep cooking
          </LabelledButton>
          <LabelledButton type="submit">Confirm ready food</LabelledButton>
        </footer>
      </form>
    </AppDialog>
  );
}

function TimerStrip({
  timers,
  now,
  onToggle,
  onRemove,
}: {
  timers: CookingTimer[];
  now: number;
  onToggle: (timer: CookingTimer) => void;
  onRemove: (timer: CookingTimer) => void;
}) {
  if (!timers.length) return null;
  return (
    <ul className="mb-timer-strip" aria-label="Timers">
      {timers.map((timer) => {
        const remaining = timerRemaining(timer, now);
        const done = remaining === 0;
        const paused = timer.endsAt === null;
        return (
          <li key={timer.id} className={done ? 'is-done' : ''}>
            {done ? <Bell size={18} aria-hidden="true" /> : <Timer size={18} aria-hidden="true" />}
            <span>{timer.label}</span>
            <b role={done ? 'alert' : undefined}>{done ? 'Done' : clock(remaining)}</b>
            {!done && (
              <button
                type="button"
                onClick={() => onToggle(timer)}
                aria-label={`${paused ? 'Resume' : 'Pause'} ${timer.label}`}
              >
                {paused ? 'Resume' : 'Pause'}
              </button>
            )}
            <button
              type="button"
              onClick={() => onRemove(timer)}
              aria-label={`${done ? 'Dismiss' : 'Remove'} ${timer.label} timer`}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function CookSurface({ model, dispatch }: Pick<MealbookUIProps, 'model' | 'dispatch'>) {
  const session = model.cookSession!;
  const recipe = session.recipeSnapshot;
  const profile = model.state.experience?.recipeProfiles[recipe.id] ?? defaultRecipeProfile();
  const [now, setNow] = useState(() => Date.now());
  const [addingTimer, setAddingTimer] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const { prepare, ring } = useTimerSound();
  useAwakeScreen();
  const running = session.timers.some((timer) => timer.endsAt !== null && timer.endsAt > now);
  useEffect(() => {
    if (!running) return;
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [running]);
  // Only timers seen running here ring; reopening an old session stays quiet.
  const wasRunning = useRef(new Set<string>());
  useEffect(() => {
    for (const timer of session.timers) {
      if (timer.endsAt === null) continue;
      if (timerRemaining(timer, now) > 0) wasRunning.current.add(timer.id);
      else if (wasRunning.current.delete(timer.id)) ring();
    }
  });

  const total = recipe.steps.length;
  const index = Math.min(session.stepIndex, Math.max(total - 1, 0));
  const step = recipe.steps[index] ?? null;
  const last = index >= total - 1;
  const scale =
    recipe.baseServings && recipe.baseServings > 0
      ? session.sourceServings / recipe.baseServings
      : null;
  const parts = step && scale !== null && Math.abs(scale - 1) > 0.001 ? stepAmounts(step) : null;
  const marked = parts?.some((part) => part.amount) ?? false;
  const inStep = step ? stepIngredients(step, recipe.ingredients) : [];
  const suggested = step ? stepTimers(step) : [];
  const update = (
    patch: Partial<Pick<CookingSession, 'stepIndex' | 'checkedIngredientIds' | 'timers'>>,
  ) => dispatch({ type: 'UPDATE_COOK', sessionId: session.id, patch });
  const goTo = (stepIndex: number) => {
    update({ stepIndex });
    window.scrollTo({ top: 0 });
  };
  const toggleIngredient = (id: string) =>
    update({
      checkedIngredientIds: session.checkedIngredientIds.includes(id)
        ? session.checkedIngredientIds.filter((value) => value !== id)
        : [...session.checkedIngredientIds, id],
    });
  const addTimer = (timer: CookingTimer) => {
    prepare();
    setNow(Date.now());
    update({ timers: [...session.timers, timer] });
  };
  const toggleTimer = (timer: CookingTimer) => {
    prepare();
    const time = Date.now();
    const remaining = timerRemaining(timer, time);
    setNow(time);
    update({
      timers: session.timers.map((item) =>
        item.id === timer.id
          ? {
              ...timer,
              endsAt: timer.endsAt === null ? time + remaining * 1000 : null,
              remainingSeconds: remaining,
            }
          : item,
      ),
    });
  };
  const timerName = (timer: StepTimer) => `Step ${index + 1}, ${durationLabel(timer.seconds)}`;

  return (
    <section className="mb-cook" aria-labelledby="cook-heading">
      <header className="mb-cook__header">
        <button
          type="button"
          className="mb-icon-button"
          onClick={() => dispatch({ type: 'EXIT_COOK' })}
          aria-label="Leave cooking; your place is saved"
        >
          <ArrowLeft size={22} />
        </button>
        <div>
          <h1 id="cook-heading">{recipe.name}</h1>
          <p>Cooking {displayNumber(session.sourceServings)} servings</p>
        </div>
        <LabelledButton
          className="mb-button--quiet mb-button--small"
          onClick={() => setAddingTimer(true)}
        >
          <Plus size={16} aria-hidden="true" /> Timer
        </LabelledButton>
      </header>
      <div className="mb-cook__layout">
        <section className="mb-cook__step" aria-live="polite">
          <div className="mb-cook__progress">
            <span>{total ? `Step ${index + 1} of ${total}` : 'No steps saved'}</span>
            {total > 0 && (
              <i aria-hidden="true">
                <b style={{ transform: `scaleX(${(index + 1) / total})` }} />
              </i>
            )}
          </div>
          <h2>
            {parts
              ? parts.map((part, position) =>
                  part.amount ? <mark key={position}>{part.text}</mark> : part.text,
                )
              : (step ?? 'This recipe has no written method. Finish when your food is ready.')}
          </h2>
          {marked && (
            <p className="mb-callout">
              Marked numbers are written for {displayNumber(recipe.baseServings)} servings. Use the
              ingredient amounts below for your batch. Times and temperatures are as written.
            </p>
          )}
          {suggested.length > 0 && (
            <div className="mb-cook__timers">
              {suggested.map((timer) => (
                <LabelledButton
                  key={timer.seconds}
                  className="mb-button--quiet"
                  onClick={() => addTimer(newTimer(timerName(timer), timer.seconds))}
                >
                  <Timer size={18} aria-hidden="true" /> Start {durationLabel(timer.seconds)} timer
                  {timer.isRange && <small>recipe says {timer.source}</small>}
                </LabelledButton>
              ))}
            </div>
          )}
          {inStep.length > 0 && (
            <div className="mb-cook__in-step">
              <h3>In this step</h3>
              <ul>
                {inStep.map((item) => (
                  <li key={item.id}>
                    <span>{item.name}</span>
                    <b>{ingredientAmount(item, scale) || 'no amount given'}</b>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
        <section className="mb-cook__ingredients" aria-labelledby="cook-ingredients-heading">
          <h2 id="cook-ingredients-heading">All ingredients</h2>
          {scale === null && (
            <p className="mb-quiet">
              Amounts are as written, because the recipe does not say how many it serves.
            </p>
          )}
          <ul className="mb-cook-ingredients">
            {recipe.ingredients.map((item) => {
              const checked = session.checkedIngredientIds.includes(item.id);
              const amount = ingredientAmount(item, scale);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-pressed={checked}
                    className={checked ? 'is-checked' : ''}
                    onClick={() => toggleIngredient(item.id)}
                  >
                    {checked ? (
                      <Check size={20} aria-hidden="true" />
                    ) : (
                      <Circle size={20} aria-hidden="true" />
                    )}
                    <span>
                      {amount && <b>{amount} </b>}
                      {item.name}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mb-cook__foot">
            <button type="button" className="mb-link-button" onClick={() => setFinishing(true)}>
              Already made it? Confirm portions
            </button>
            {recipe.sourceUrl && (
              <a
                className="mb-source-link"
                href={recipe.sourceUrl}
                target="_blank"
                rel="noreferrer"
              >
                Watch the original <ExternalLink size={15} aria-hidden="true" />
              </a>
            )}
          </div>
        </section>
      </div>
      <div className="mb-cook__bar">
        <TimerStrip
          timers={session.timers}
          now={now}
          onToggle={toggleTimer}
          onRemove={(timer) =>
            update({ timers: session.timers.filter((item) => item.id !== timer.id) })
          }
        />
        <div className="mb-cook__controls">
          <LabelledButton
            className="mb-button--quiet"
            disabled={index <= 0}
            onClick={() => goTo(index - 1)}
          >
            <ArrowLeft size={18} aria-hidden="true" /> Back
          </LabelledButton>
          {last ? (
            <LabelledButton onClick={() => setFinishing(true)}>
              <Check size={18} aria-hidden="true" /> Finish cooking
            </LabelledButton>
          ) : (
            <LabelledButton onClick={() => goTo(index + 1)}>
              Next <ArrowRight size={18} aria-hidden="true" />
            </LabelledButton>
          )}
        </div>
      </div>
      {addingTimer && <TimerAddDialog onClose={() => setAddingTimer(false)} onAdd={addTimer} />}
      {finishing && (
        <FinishCookDialog
          session={session}
          profile={profile}
          dispatch={dispatch}
          onClose={() => setFinishing(false)}
        />
      )}
    </section>
  );
}
