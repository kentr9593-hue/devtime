// Pomodoro mode: focus blocks (25 min) and breaks (5 min, a long one every 4th) while you track.
// With auto-pause, the timer stops for the break and starts again after it.
import { w } from './words';
import { useSyncExternalStore } from 'react';
import { isDesktop, notify } from './platform';
import { getSettings } from './settings';
import { getTracker, setTrayExtra, start, stop } from './tracker';
import { MIN } from './util';

export interface PomoState {
  phase: 'off' | 'focus' | 'break';
  /** When the current phase started. */
  since: number;
  /** Length of the current phase (ms). */
  length: number;
  /** Focus blocks finished in this run. */
  done: number;
  long: boolean;
}

let state: PomoState = { phase: 'off', since: 0, length: 0, done: 0, long: false };
/** True while the timer is stopped because of a Pomodoro break (not because you stopped it). */
let pausedForBreak = false;
const listeners = new Set<() => void>();
function set(p: Partial<PomoState>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
export function usePomodoro() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
export function countdown(now = Date.now()) {
  const left = Math.max(0, state.since + state.length - now);
  return `${Math.floor(left / MIN)}:${pad(Math.floor((left % MIN) / 1000))}`;
}

function startFocus(now: number) {
  set({ phase: 'focus', since: now, length: getSettings().pomoWork * MIN, long: false });
}

function startBreak(now: number) {
  const s = getSettings();
  const done = state.done + 1;
  const long = done % Math.max(1, s.pomoLongEvery) === 0;
  const mins = long ? s.pomoLong : s.pomoBreak;
  set({ phase: 'break', since: now, length: mins * MIN, done, long });
  void notify(long ? 'Long break' : 'Break time', `Focus block ${done} done. Take ${mins} minutes${s.pomoAutoPause ? '; the timer is paused and starts again after.' : '.'}`);
  if (s.pomoAutoPause && getTracker().running) {
    pausedForBreak = true;
    stop();
  }
}

function endBreak(now: number) {
  void notify(w('backToIt'), `Break's over. Focus block ${state.done + 1} starts now.`);
  const resume = pausedForBreak && !getTracker().running;
  pausedForBreak = false;
  startFocus(now);
  if (resume) start();
}

/** Skip ahead: end the focus block early (start the break), or end the break now. */
export function skip() {
  const now = Date.now();
  if (state.phase === 'focus') startBreak(now);
  else if (state.phase === 'break') endBreak(now);
}

function tick() {
  const s = getSettings();
  const now = Date.now();
  const running = !!getTracker().running;
  if (!s.pomodoro) {
    if (state.phase !== 'off') set({ phase: 'off', done: 0 });
    pausedForBreak = false;
    return;
  }
  if (state.phase === 'off') {
    if (running) startFocus(now);
    return;
  }
  if (state.phase === 'focus') {
    // You stopped (or idle paused) the timer: the Pomodoro run ends.
    if (!running) return set({ phase: 'off', done: 0 });
    if (now - state.since >= state.length) startBreak(now);
    return;
  }
  // Break: starting the timer yourself ends the break early.
  if (running && pausedForBreak) {
    pausedForBreak = false;
    return startFocus(now);
  }
  if (now - state.since >= state.length) endBreak(now);
}

let timer: number | undefined;
export function startPomodoro() {
  if (timer) return;
  // Checked once a second, not on every tracker change: a category switch ends one session and starts
  // the next in the same instant, which would otherwise look like you stopped.
  timer = window.setInterval(tick, 1000);
  if (isDesktop) setTrayExtra(() => (state.phase === 'off' ? '' : `${state.phase === 'focus' ? '🍅' : '☕'} ${countdown()}`));
}
