// Instant replay: while on, the last N seconds of the screen are kept in memory; "Clip that" saves them.
import { w } from './words';
import { useSyncExternalStore } from 'react';
import { clipSave, clipStart, clipStatus, clipStop, isDesktop, notify, type ClipStatus } from './platform';
import { getSettings, subscribeSettings } from './settings';
import { addWorkedOn } from './tracker';

interface ClipState {
  status: ClipStatus | null;
  /** Bumped after each saved clip so lists reload. */
  saved: number;
  lastClip: string;
  error: string;
  saving: boolean;
}
let state: ClipState = { status: null, saved: 0, lastClip: '', error: '', saving: false };
const listeners = new Set<() => void>();
function set(p: Partial<ClipState>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
export function getClips() {
  return state;
}
export function subscribeClips(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
export function useClips() {
  return useSyncExternalStore(subscribeClips, () => state);
}

const pad = (n: number) => String(n).padStart(2, '0');
/** "2026-11-29_2342-15" from the local clock (the file name). */
function clipName(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

/** What the recorder is set to right now, so settings changes restart it. */
let applied = '';
let wanted = '';
/** How many times in a row the recorder stopped on its own; after 3, wait for a settings change. */
let deaths = 0;
async function apply() {
  const s = getSettings();
  const want = s.clips ? `${s.clipSeconds}|${s.clipPortal}|${s.clipAudio}` : '';
  if (want !== wanted) {
    wanted = want;
    deaths = 0;
  }
  if (want === applied) return;
  applied = want;
  try {
    if (want) await clipStart(s.clipSeconds, s.clipPortal, s.clipAudio);
    else await clipStop();
    set({ error: '' });
  } catch (e) {
    set({ error: String(e) });
  }
  await refreshStatus();
}

export async function refreshStatus() {
  if (!isDesktop) return;
  try {
    const status = await clipStatus();
    set({ status });
    // The recorder died (e.g. the screen-share prompt was cancelled): let the next apply() retry.
    if (getSettings().clips && !status.running && applied && deaths < 3) {
      deaths++;
      applied = '';
    } else if (status.running) deaths = 0;
  } catch {
    /* older app */
  }
}

/** Save the buffer as a clip. Called by the hotkey, the tray, `logbook --clip` and the Clip button. */
export async function saveClip() {
  if (state.saving) return;
  const s = getSettings();
  if (!s.clips) {
    void notify('Instant replay is off', 'Turn on Clips in Logbook (Settings → Clips) so there is something to save.');
    return;
  }
  set({ saving: true });
  try {
    const path = await clipSave(clipName());
    const file = path.split(/[\\/]/).pop() ?? path;
    addWorkedOn([`${file} (clip)`]);
    set({ saved: state.saved + 1, lastClip: file, error: '' });
    void notify(w('clipSaved'), `The last ${s.clipSeconds} seconds are in History → Clips (${file}).`);
  } catch (e) {
    set({ error: String(e) });
    void notify("Couldn't save the clip", String(e));
  } finally {
    set({ saving: false });
  }
}

let started = false;
export function startClips() {
  if (started || !isDesktop) return;
  started = true;
  void apply();
  subscribeSettings(() => void apply());
  window.setInterval(() => {
    void refreshStatus().then(() => void apply());
  }, 15_000);
}
