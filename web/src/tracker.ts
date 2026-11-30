// The tracking engine: start/stop, idle auto-pause, focused-app auto-tracking, category-follows-app, sleep detection.
import { useSyncExternalStore } from 'react';
import { activeApp, idleSeconds, isDesktop, setTrayTitle, showWindow } from './platform';
import { getSettings } from './settings';
import { currentProjectId, getState, putSession, removeSession } from './store';
import { catInfo, clock, loadRaw, MIN, save, uid, type Category, type Session } from './util';

export interface Template {
  taskId: string | null;
  category: Category;
  note: string;
}

export interface TrackerState {
  running: Session | null;
  template: Template;
  paused: null | { reason: 'idle' | 'focus' | 'sleep'; at: number; last: Session | null };
  prompt: null | { awayMs: number; last: Session | null };
  autoEnabled: boolean;
  lastTick: number;
  idleSec: number | null;
  app: string | null;
}

const KEY = 'devtime.tracker';
/** A gap this long between ticks means the computer slept or the app was closed. */
const SLEEP_GAP = 3 * MIN;
const TICK_MS = 5000;
const HEARTBEAT_MS = 60_000;

let t: TrackerState = {
  running: null,
  template: { taskId: null, category: 'code', note: '' },
  paused: null,
  prompt: null,
  autoEnabled: true,
  lastTick: Date.now(),
  idleSec: null,
  app: null,
  ...loadRaw<Partial<TrackerState>>(KEY, {}),
};
let lastPush = 0;
let unmatchedSince: number | null = null;

const listeners = new Set<() => void>();
function set(patch: Partial<TrackerState>) {
  t = { ...t, ...patch };
  save(KEY, { running: t.running, template: t.template, paused: t.paused, autoEnabled: t.autoEnabled, lastTick: t.lastTick });
  listeners.forEach((l) => l());
}
export function getTracker() {
  return t;
}
export function subscribeTracker(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
export function useTracker() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => t,
  );
}

// ---------- actions ----------
function begin(source: 'manual' | 'auto', template = t.template, startAt = Date.now()): boolean {
  const st = getState();
  const pid = currentProjectId();
  if (!st.user || !pid) return false;
  const now = Date.now();
  const s: Session = {
    id: uid(),
    project_id: pid,
    user_id: st.user.id,
    user_name: st.user.display_name,
    task_id: template.taskId,
    category: template.category,
    start: Math.min(startAt, now),
    end: null,
    note: template.note,
    idle_trimmed: 0,
    source,
  };
  lastPush = now;
  putSession(s);
  set({ running: s, paused: null, prompt: null });
  return true;
}

/** Close the running session at `at`. Tiny sessions are thrown away. Returns the saved session. */
function end(at = Date.now()): Session | null {
  const r = t.running;
  if (!r) return null;
  const done: Session = { ...r, end: Math.max(r.start, Math.min(at, Date.now())) };
  set({ running: null });
  if (done.end! - done.start < getSettings().minSessionSeconds * 1000) {
    removeSession(done.id);
    return null;
  }
  putSession(done);
  return done;
}

export function start() {
  set({ autoEnabled: true });
  const s = getSettings();
  // In focus mode, if a work app is in front, let auto tracking own this session (category follows the app).
  // With "switch category by app" on, start in the category of the app that's in front.
  const cat = s.mode === 'focus' || followsApp() ? matchRule(t.app) : null;
  if (cat) {
    const template = { ...t.template, category: cat };
    set({ template });
    begin(s.mode === 'focus' ? 'auto' : 'manual', template);
    followed = { pending: cat, since: Date.now(), applied: cat };
  } else {
    begin('manual');
  }
}

export function stop() {
  end();
  // In focus mode, a manual stop turns auto-tracking off until Start is pressed again.
  set({ paused: null, prompt: null, autoEnabled: getSettings().mode !== 'focus' });
}

/** Quitting the app: close the running session now instead of leaving it to the sleep detector. */
export function endForQuit() {
  end();
  set({ paused: null, prompt: null });
}

export function toggle() {
  if (t.running) stop();
  else start();
}

let noteTimer: number | undefined;
/** Change what's being tracked. Switching category/task mid-session splits it so time is attributed correctly. */
export function setTemplate(patch: Partial<Template>) {
  const template = { ...t.template, ...patch };
  set({ template });
  const r = t.running;
  if (!r) return;
  const splitting = (patch.category && patch.category !== r.category) || (patch.taskId !== undefined && patch.taskId !== r.task_id);
  if (splitting && Date.now() - r.start > MIN) {
    end();
    begin(r.source as 'manual' | 'auto', template);
    return;
  }
  const updated: Session = { ...r, category: template.category, task_id: template.taskId, note: template.note };
  set({ running: updated });
  window.clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => t.running && putSession(t.running), 800);
}

/** Edit the running session (e.g. fix its start time) without stopping it. */
export function patchRunning(patch: Partial<Session>) {
  if (!t.running) return;
  const running = { ...t.running, ...patch, end: null };
  putSession(running);
  set({
    running,
    template: { taskId: running.task_id, category: running.category, note: running.note },
  });
}

export function resolvePrompt(choice: 'resume' | 'count' | 'stop') {
  const p = t.prompt;
  set({ prompt: null, paused: null });
  if (!p) return;
  if (choice === 'resume') begin('manual');
  else if (choice === 'count' && p.last) {
    // Re-open the previous session so the break counts as work time.
    const reopened: Session = { ...p.last, end: null, idle_trimmed: Math.max(0, p.last.idle_trimmed - p.awayMs) };
    lastPush = Date.now();
    putSession(reopened);
    set({ running: reopened });
  }
}

function pauseFor(reason: 'idle' | 'focus' | 'sleep', at: number) {
  const r = t.running;
  if (r) {
    const trimmed = Date.now() - at;
    t = { ...t, running: { ...r, idle_trimmed: r.idle_trimmed + Math.max(0, trimmed) } };
  }
  const last = end(at);
  set({ paused: { reason, at, last } });
}

function onReturn() {
  const p = t.paused;
  if (!p) return;
  const awayMs = Date.now() - p.at;
  const mode = getSettings().onReturn;
  if (mode === 'resume') {
    set({ paused: null });
    begin((p.last?.source as 'manual' | 'auto') ?? 'manual');
  } else if (mode === 'ask') {
    set({ prompt: { awayMs, last: p.last }, paused: null });
    void showWindow();
  } else {
    set({ paused: null });
  }
}

// ---------- category follows the app (Off / Idle mode) ----------
/** True when the category should follow the focused app outside Focus mode (Focus mode always does this itself). */
function followsApp() {
  const s = getSettings();
  return isDesktop && s.autoCategory && s.mode !== 'focus';
}

/**
 * `pending` is the work app's category that's in front now and since when; `applied` is the last one
 * we switched to. Switching only happens when the kind of app changes, so picking a category by hand
 * sticks until you move to a different kind of work app.
 */
let followed: { pending: Category | null; since: number; applied: Category | null } = { pending: null, since: 0, applied: null };

function followApp(cat: Category | null, now: number) {
  // Browsers, Discord and anything else not in Focus apps never change the category.
  if (!cat) return;
  if (cat !== followed.pending) followed = { ...followed, pending: cat, since: now };
  if (cat === followed.applied || now - followed.since < getSettings().autoCategorySeconds * 1000) return;
  followed = { ...followed, applied: cat };

  const template = { ...t.template, category: cat };
  set({ template });
  const r = t.running;
  if (!r || r.category === cat) return;
  // The new work started when that app came to the front, not when the delay ran out.
  const at = Math.max(followed.since, r.start);
  if (at - r.start < MIN) {
    // Barely started: relabel the session instead of leaving a tiny one behind.
    const updated: Session = { ...r, category: cat };
    putSession(updated);
    set({ running: updated });
  } else {
    end(at);
    begin(r.source as 'manual' | 'auto', template, at);
  }
}

export function matchRule(app: string | null): Category | null {
  if (!app) return null;
  const a = app.toLowerCase();
  for (const r of getSettings().focusRules) {
    if (r.match.trim() && a.includes(r.match.trim().toLowerCase())) return r.category;
  }
  return null;
}

// ---------- the loop ----------
let ticking = false;
export async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const s = getSettings();
    const now = Date.now();
    // 1) Computer slept / app was closed while tracking.
    if (now - t.lastTick > SLEEP_GAP) {
      if (t.running) pauseFor('sleep', t.lastTick);
      if (t.paused) onReturn();
    }
    set({ lastTick: now });

    // 2) Idle detection (no keyboard/mouse input).
    if (s.mode !== 'manual') {
      const idle = await idleSeconds();
      set({ idleSec: idle });
      if (idle !== null) {
        if (t.running && idle >= s.idleMinutes * 60) {
          pauseFor('idle', now - idle * 1000);
        } else if (t.paused && t.paused.reason !== 'focus' && idle < 15) {
          onReturn();
        }
      }
    }

    // 3) Which app is in front (Focus mode, or "switch category by app").
    const follow = followsApp();
    if (s.mode === 'focus' || follow) {
      const app = await activeApp();
      if (app !== t.app) set({ app });
    } else if (t.app) {
      set({ app: null });
    }
    if (follow) followApp(matchRule(t.app), now);
    else followed = { pending: null, since: 0, applied: null };

    // 4) Focused-app auto tracking.
    if (s.mode === 'focus') {
      const cat = matchRule(t.app);
      const away = t.paused?.reason === 'idle' || t.paused?.reason === 'sleep' || t.prompt;
      if (cat) {
        unmatchedSince = null;
        if (t.running?.source === 'auto' && t.running.category !== cat) {
          end();
          set({ template: { ...t.template, category: cat } });
          begin('auto');
        } else if (!t.running && t.autoEnabled && !away) {
          set({ template: { ...t.template, category: cat } });
          begin('auto');
        }
      } else if (t.running?.source === 'auto') {
        unmatchedSince ??= now;
        if (now - unmatchedSince > s.focusGraceSeconds * 1000) {
          pauseFor('focus', unmatchedSince);
          unmatchedSince = null;
        }
      }
    }

    // 5) Heartbeat so teammates see you as live and crashes lose at most a minute.
    if (t.running && now - lastPush > HEARTBEAT_MS) {
      lastPush = now;
      putSession(t.running);
    }
  } finally {
    ticking = false;
  }
}

let loop: number | undefined;
let trayLoop: number | undefined;
export function startTracker() {
  if (loop) return;
  void tick();
  loop = window.setInterval(tick, TICK_MS);
  if (isDesktop) {
    const updateTray = () => {
      const r = t.running;
      if (!r || !getSettings().trayTimer) return void setTrayTitle('');
      void setTrayTitle(`${clock(Date.now() - r.start)} ${catInfo(r.category).label}`);
    };
    updateTray();
    trayLoop = window.setInterval(updateTray, 1000);
    listeners.add(updateTray);
  }
}
export function stopTracker() {
  window.clearInterval(loop);
  window.clearInterval(trayLoop);
  loop = undefined;
}
