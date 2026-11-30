// Numbers worked out from the sessions the app already has (the last HISTORY_DAYS days):
// time per day, goal progress, streaks, personal bests and the team leaderboard.
// Pure functions: no React, no network. Days are local days; weeks start on Monday.
import type { Member, Task } from './store';
import { addDays, MIN, overlapMs, startOfDay, startOfWeek, type Category, type Session } from './util';

export interface Goal {
  id: string;
  project_id: string;
  period: 'day' | 'week' | 'month';
  /** null = all categories */
  category: Category | null;
  target_min: number;
  created: number;
}

/** A day counts toward a streak with at least this much tracked (when there's no daily goal). */
export const STREAK_MIN_MS = 15 * MIN;

/** [start, end) of the day, week or calendar month containing `now`. */
export function periodRange(period: Goal['period'], now: number): [number, number] {
  if (period === 'day') {
    const d = startOfDay(now);
    return [d, addDays(d, 1)];
  }
  if (period === 'week') {
    const w = startOfWeek(now);
    return [w, addDays(w, 7)];
  }
  const d = new Date(now);
  return [new Date(d.getFullYear(), d.getMonth(), 1).getTime(), new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime()];
}

/** Time tracked per local day in [from, to). Key: the day's start (ms). Days with nothing are left out. */
export function dailyTotals(sessions: Session[], from: number, to: number, now: number): Map<number, number> {
  const out = new Map<number, number>();
  for (const s of sessions) {
    const end = Math.min(s.end ?? now, to);
    if (end <= from || s.start >= to) continue;
    for (let d = startOfDay(Math.max(s.start, from)); d < end; d = addDays(d, 1)) {
      const ms = overlapMs(s, d, addDays(d, 1), now);
      if (ms > 0) out.set(d, (out.get(d) ?? 0) + ms);
    }
  }
  return out;
}

const total = (sessions: Session[], from: number, to: number, now: number) => sessions.reduce((a, s) => a + overlapMs(s, from, to, now), 0);

export function goalProgress(goal: Pick<Goal, 'period' | 'category' | 'target_min'>, mine: Session[], now: number) {
  const [from, to] = periodRange(goal.period, now);
  const done = total(goal.category ? mine.filter((s) => s.category === goal.category) : mine, from, to, now);
  const target = goal.target_min * MIN;
  const pct = target > 0 ? Math.round((done / target) * 100) : 0;
  return { done, target, pct, hit: target > 0 && done >= target };
}

/** Current and longest run of days meeting `dayTargetMs`. Today only extends a streak, it never breaks one. */
export function streaks(mine: Session[], now: number, dayTargetMs = STREAK_MIN_MS): { current: number; longest: number } {
  const today = startOfDay(now);
  const first = mine.reduce((m, s) => Math.min(m, s.start), today);
  const days = dailyTotals(mine, startOfDay(first), addDays(today, 1), now);
  const ok = (d: number) => (days.get(d) ?? 0) >= dayTargetMs;
  let current = 0;
  for (let d = ok(today) ? today : addDays(today, -1); ok(d); d = addDays(d, -1)) current++;
  let longest = 0;
  let run = 0;
  for (let d = startOfDay(first); d <= today; d = addDays(d, 1)) {
    run = ok(d) ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return { current, longest: Math.max(longest, current) };
}

export function personalBests(mine: Session[], tasks: Task[], now: number) {
  const today = startOfDay(now);
  const first = mine.reduce((m, s) => Math.min(m, s.start), today);
  const days = dailyTotals(mine, startOfDay(first), addDays(today, 1), now);
  let bestDay: { day: number; ms: number } | null = null;
  const weeks = new Map<number, number>();
  for (const [day, ms] of days) {
    if (!bestDay || ms > bestDay.ms) bestDay = { day, ms };
    const w = startOfWeek(day);
    weeks.set(w, (weeks.get(w) ?? 0) + ms);
  }
  let bestWeek: { week: number; ms: number } | null = null;
  for (const [week, ms] of weeks) if (!bestWeek || ms > bestWeek.ms) bestWeek = { week, ms };
  const week0 = startOfWeek(now);
  let sum8 = 0;
  for (let i = 1; i <= 8; i++) sum8 += weeks.get(addDays(week0, -7 * i)) ?? 0;
  const done = new Map<number, number>();
  for (const t of tasks) if (t.status === 'done') done.set(startOfWeek(t.updated), (done.get(startOfWeek(t.updated)) ?? 0) + 1);
  let bestTasksWeek: { week: number; n: number } | null = null;
  for (const [week, n] of done) if (!bestTasksWeek || n > bestTasksWeek.n) bestTasksWeek = { week, n };
  return {
    bestDay,
    bestWeek,
    longestStreak: streaks(mine, now).longest,
    thisWeek: weeks.get(week0) ?? 0,
    avg8: sum8 / 8,
    bestTasksWeek,
  };
}

/** This week, ranked by percent of each member's own weekly goal. Members without a goal come last, unranked. */
export function leaderboard(members: Member[], sessions: Session[], now: number): { user_id: string; name: string; pct: number | null }[] {
  const [from, to] = periodRange('week', now);
  const rows = members.map((m) => {
    const goal = m.weekly_goal_min * MIN;
    const done = total(
      sessions.filter((s) => s.user_id === m.id),
      from,
      to,
      now,
    );
    return { user_id: m.id, name: m.display_name, pct: goal > 0 ? Math.round((done / goal) * 100) : null };
  });
  return rows.sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || a.name.localeCompare(b.name));
}
