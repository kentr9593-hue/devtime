// In-app updates: checks GitHub for a newer release and installs it with one click (desktop app only).
import { useSyncExternalStore } from 'react';
import { checkUpdate, isDesktop, notify, runUpdate, type UpdateInfo } from './platform';
import { flushOutbox } from './store';
import { HOUR, loadRaw, save } from './util';

export interface UpdateState {
  info: UpdateInfo | null;
  checking: boolean;
  /** Last check failed (e.g. offline). */
  error: string | null;
  lastChecked: number;
  phase: 'idle' | 'updating' | 'failed';
  /** Where the update log is (Mac/Linux), shown if the update doesn't finish. */
  log: string | null;
}

let state: UpdateState = { info: null, checking: false, error: null, lastChecked: 0, phase: 'idle', log: null };
const listeners = new Set<() => void>();
function set(patch: Partial<UpdateState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export function useUpdates() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

const NOTIFIED_KEY = 'devtime.updateNotified';

export async function checkNow() {
  if (!isDesktop || state.checking) return;
  set({ checking: true });
  try {
    const info = await checkUpdate();
    set({ info, error: null, lastChecked: Date.now() });
    // One notification per new version.
    if (info.available && loadRaw<string>(NOTIFIED_KEY, '') !== info.latest) {
      save(NOTIFIED_KEY, info.latest);
      void notify('Logbook update available', `Version ${info.latest} is out. Click Update in the bottom bar of Logbook to install it.`);
    }
  } catch (e) {
    set({ error: String(e), lastChecked: Date.now() });
  }
  set({ checking: false });
}

export async function installUpdate() {
  if (state.phase === 'updating') return;
  set({ phase: 'updating' });
  // Upload unsynced time first. The running timer keeps going: Logbook picks it back up when it reopens.
  await Promise.race([flushOutbox(), new Promise((r) => setTimeout(r, 3000))]);
  try {
    const log = await runUpdate();
    set({ log });
    // If Logbook is still open after 2 minutes, the update didn't go through.
    setTimeout(() => state.phase === 'updating' && set({ phase: 'failed' }), 120_000);
  } catch (e) {
    set({ phase: 'failed', error: String(e) });
  }
}

let started = false;
export function startUpdateChecks() {
  if (!isDesktop || started) return;
  started = true;
  setTimeout(() => void checkNow(), 15_000);
  setInterval(() => void checkNow(), 6 * HOUR);
}
