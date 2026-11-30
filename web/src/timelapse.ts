// Timelapse: while the timer runs and a work app is in front, take a screenshot every few seconds.
import { useSyncExternalStore } from 'react';
import { isDesktop, timelapseCapture } from './platform';
import { getSettings } from './settings';
import { getTracker, matchRule } from './tracker';

let state = { capturing: false, lastShot: 0, frames: 0, error: '' };
const listeners = new Set<() => void>();
function set(p: Partial<typeof state>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
export function useTimelapse() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

const pad = (n: number) => String(n).padStart(2, '0');

async function tick() {
  const s = getSettings();
  const t = getTracker();
  // Only while tracking, with a work app (Unity, Aseprite…) in front, and not idle.
  const active = s.timelapse && !!t.running && !!matchRule(t.app) && (t.idleSec === null || t.idleSec < 120);
  if (active !== state.capturing) set({ capturing: active });
  if (!active || Date.now() - state.lastShot < Math.max(10, s.timelapseSeconds) * 1000) return;
  const d = new Date();
  state.lastShot = Date.now();
  try {
    await timelapseCapture(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`);
    set({ frames: state.frames + 1, error: '' });
  } catch (e) {
    set({ error: String(e) });
  }
}

let timer: number | undefined;
export function startTimelapse() {
  if (timer || !isDesktop) return;
  timer = window.setInterval(() => void tick(), 5000);
}
