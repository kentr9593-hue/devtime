// Ship-date forecast and scope creep for a milestone, from how fast tasks have been getting done.
import type { Milestone, Task } from './store';
import { DAY, startOfDay } from './util';

export interface Forecast {
  total: number;
  done: number;
  left: number;
  /** Tasks finished per day over the last `window` days. */
  perDay: number;
  /** Estimated finish day (ms), or null when nothing has been finished lately. */
  finish: number | null;
  /** Days late (+) or early (−) compared to the due date. */
  vsDue: number | null;
  /** Tasks added after the milestone was created. */
  added: number;
  /** Burn-up points: per day, tasks in scope and tasks done. */
  points: { day: number; scope: number; done: number }[];
}

const WINDOW = 14;

/** A task's finish time: done tasks were last updated when they were finished (close enough). */
const doneAt = (t: Task) => (t.status === 'done' ? t.updated || t.created : null);

export function forecast(m: Milestone, all: Task[], now = Date.now()): Forecast {
  const tasks = all.filter((t) => t.milestone_id === m.id);
  const done = tasks.filter((t) => t.status === 'done');
  const left = tasks.length - done.length;
  const since = now - WINDOW * DAY;
  // Count from when the milestone (or its first task) started if that's less than 14 days ago.
  const firstTask = Math.min(m.created || now, ...tasks.map((t) => t.created || now));
  const span = Math.max(1, Math.min(WINDOW, (now - firstTask) / DAY));
  const recent = done.filter((t) => (doneAt(t) ?? 0) >= since).length;
  const perDay = recent / span;
  const finish = left === 0 ? (done.length ? Math.max(...done.map((t) => doneAt(t) ?? 0)) : null) : perDay > 0 ? startOfDay(now + (left / perDay) * DAY) : null;
  const vsDue = m.due && finish ? Math.round((startOfDay(finish) - startOfDay(m.due)) / DAY) : null;
  const added = m.created ? tasks.filter((t) => t.created > m.created + 60 * 60_000).length : 0;

  const start = startOfDay(Math.min(firstTask, now));
  const points: Forecast['points'] = [];
  for (let d = start; d <= startOfDay(now); d += DAY) {
    const end = d + DAY;
    points.push({ day: d, scope: tasks.filter((t) => (t.created || 0) < end).length, done: done.filter((t) => (doneAt(t) ?? Infinity) < end).length });
  }
  return { total: tasks.length, done: done.length, left, perDay, finish, vsDue, added, points: points.slice(-60) };
}

export function forecastText(f: Forecast, due: number | null | undefined): { text: string; bad: boolean } {
  if (f.total === 0) return { text: 'No tasks yet', bad: false };
  if (f.left === 0) return { text: 'All done', bad: false };
  if (!f.finish) return { text: 'Finish a task to see a forecast', bad: false };
  const date = new Date(f.finish).toLocaleDateString([], { month: 'short', day: 'numeric' });
  if (due && f.vsDue !== null) {
    if (f.vsDue > 0) return { text: `On pace for ${date}, ${f.vsDue}d late`, bad: true };
    return { text: `On pace for ${date}${f.vsDue < 0 ? `, ${-f.vsDue}d early` : ''}`, bad: false };
  }
  return { text: `On pace for ${date}`, bad: false };
}
