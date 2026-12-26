import { Bell, Timer, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CookingSession, CookingTimer } from '@domain/experience-types';
import type { MealbookUIProps } from '../mealbook-contract';
import { clock, openTimers, timerRemaining } from './presentation';

let audio: AudioContext | null = null;

/** Browsers only allow sound after a tap, so this runs when a timer is started or resumed. */
export function prepareTimerSound(): void {
  try {
    audio ??= new AudioContext();
    void audio.resume().catch(() => undefined);
  } catch {
    /* No sound available; the visual alert still shows. */
  }
}

function ring(): void {
  navigator.vibrate?.([300, 150, 300]);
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
}

/** The current time, kept moving only while a timer is running. */
export function useTimerClock(timers: CookingTimer[]): number {
  const [now, setNow] = useState(() => Date.now());
  const running = timers.some((timer) => timer.endsAt !== null && timer.endsAt > now);
  useEffect(() => {
    setNow(Date.now());
    if (!running) return;
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [running, timers]);
  return now;
}

/**
 * Lives in the app shell, so a timer rings on every screen. Away from the cooking screen it also
 * shows what is counting down and leads back to it.
 */
export function KitchenTimers({
  sessions,
  visible,
  dispatch,
}: {
  sessions: CookingSession[];
  visible: boolean;
  dispatch: MealbookUIProps['dispatch'];
}) {
  const open = sessions.filter((session) => !session.finishedAt && session.timers.length > 0);
  const key = open
    .flatMap((session) => session.timers.map((timer) => `${timer.id}:${timer.endsAt}`))
    .join('|');
  // The same list until a timer is added, paused or removed, so other edits do not restart it.
  const timers = useMemo(() => open.flatMap((session) => session.timers), [key]);
  const now = useTimerClock(timers);
  // Only timers seen running here ring; reopening an old session stays quiet.
  const wasRunning = useRef(new Set<string>());
  useEffect(() => {
    for (const timer of timers) {
      if (timer.endsAt !== null && timerRemaining(timer, now) > 0) wasRunning.current.add(timer.id);
      else if (wasRunning.current.delete(timer.id) && timer.endsAt !== null) ring();
    }
  }, [timers, now]);

  const shown = visible ? openTimers(open, now) : [];
  if (!shown.length) return null;
  return (
    <ul className="mb-timer-strip mb-timer-strip--shell" aria-label="Timers">
      {shown.map(({ session, timer, remaining }) => {
        const done = remaining === 0;
        return (
          <li key={timer.id} className={done ? 'is-done' : ''}>
            {done ? <Bell size={18} aria-hidden="true" /> : <Timer size={18} aria-hidden="true" />}
            <button
              type="button"
              className="mb-timer-strip__open"
              onClick={() => dispatch({ type: 'OPEN_COOK', sessionId: session.id })}
            >
              {timer.label}: {session.recipeSnapshot.name}
            </button>
            <b role={done ? 'alert' : undefined}>{done ? 'Done' : clock(remaining)}</b>
            {done && (
              <button
                type="button"
                aria-label={`Dismiss ${timer.label} timer`}
                onClick={() =>
                  dispatch({
                    type: 'UPDATE_COOK',
                    sessionId: session.id,
                    patch: { timers: session.timers.filter((item) => item.id !== timer.id) },
                  })
                }
              >
                <X size={18} aria-hidden="true" />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
