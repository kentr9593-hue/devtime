// Game jam mode: a countdown to the submission deadline, a theme note, reminders, and a summary at the end.
import { useSyncExternalStore } from 'react';
import { notify } from './platform';
import { getState, type Task } from './store';
import { loadRaw, save, sessionMs, type Session } from './util';

export interface Jam {
  name: string;
  theme: string;
  start: number;
  end: number;
  projectId: string | null;
  /** Reminders already sent (hours left). */
  warned: number[];
}

const KEY = 'devtime.jam';
let jam: Jam | null = loadRaw<Jam | null>(KEY, null);
const listeners = new Set<() => void>();
function set(j: Jam | null) {
  jam = j;
  save(KEY, jam);
  listeners.forEach((l) => l());
}
export function useJam() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => jam,
  );
}
export function startJam(name: string, theme: string, end: number, projectId: string | null) {
  set({ name: name.trim() || 'Game jam', theme: theme.trim(), start: Date.now(), end, projectId, warned: [] });
}
export function setJamTheme(theme: string) {
  if (jam) set({ ...jam, theme });
}
export function endJam() {
  set(null);
}

/** Hours-left marks that get a notification. */
const MARKS = [24, 6, 1, 0.25];

function check() {
  if (!jam) return;
  const left = jam.end - Date.now();
  for (const h of MARKS) {
    if (left <= h * 3_600_000 && left > 0 && !jam.warned.includes(h)) {
      set({ ...jam, warned: [...jam.warned, ...MARKS.filter((m) => m >= h && !jam!.warned.includes(m))] });
      const text = h >= 1 ? `${h} hour${h === 1 ? '' : 's'}` : '15 minutes';
      void notify(`${jam.name}: ${text} left`, h <= 1 ? 'Time to build, test and upload. Leave time for the submission page!' : 'Keep scope small. Is the core loop playable yet?');
      return;
    }
  }
  if (left <= 0 && !jam.warned.includes(0)) {
    set({ ...jam, warned: [...jam.warned, 0] });
    void notify(`${jam.name} is over`, 'Time is up! Open Logbook to see your jam summary.');
  }
}

let timer: number | undefined;
export function startJamChecks() {
  if (timer) return;
  timer = window.setInterval(check, 30_000);
  check();
}

export interface JamSummary {
  total: number;
  perPerson: [string, number][];
  perCat: [string, number][];
  tasksDone: Task[];
  sessions: Session[];
  longest: number;
}

export function jamSummary(j: Jam, now = Date.now()): JamSummary {
  const st = getState();
  const until = Math.min(now, j.end);
  const sessions = st.sessions.filter((s) => s.start < until && (s.end ?? now) > j.start);
  const clipMs = (s: Session) => Math.max(0, Math.min(s.end ?? now, until) - Math.max(s.start, j.start)) * (sessionMs(s) / Math.max(1, (s.end ?? now) - s.start));
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  const people = new Map<string, number>();
  const cats = new Map<string, number>();
  let total = 0;
  let longest = 0;
  for (const s of sessions) {
    const ms = clipMs(s);
    total += ms;
    longest = Math.max(longest, ms);
    add(people, s.user_name, ms);
    add(cats, s.category, ms);
  }
  const tasksDone = st.tasks.filter((t) => t.status === 'done' && t.updated >= j.start && t.updated <= Math.max(until, j.end));
  const sort = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]);
  return { total, perPerson: sort(people), perCat: sort(cats), tasksDone, sessions, longest };
}
