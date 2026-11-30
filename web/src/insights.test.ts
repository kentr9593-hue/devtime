import { describe, expect, it } from 'vitest';
import { dailyTotals, goalProgress, leaderboard, personalBests, streaks } from './insights';
import type { Member, Task } from './store';
import { addDays, HOUR, MIN, startOfDay, type Category, type Session } from './util';

/** Local time on a day of Nov 2026 (Monday Nov 30 2026 is the base week). */
const at = (day: number, h: number, m = 0) => new Date(2026, 10, day, h, m).getTime();
let n = 0;
const s = (start: number, end: number | null, category: Category = 'code', user = 'me'): Session => ({
  id: `s${n++}`,
  project_id: 'p',
  user_id: user,
  user_name: user,
  task_id: null,
  category,
  start,
  end,
  note: '',
  idle_trimmed: 0,
  source: 'manual',
});

describe('dailyTotals', () => {
  it('splits across midnight', () => {
    const m = dailyTotals([s(at(29, 23), at(30, 1))], at(29, 0), at(31, 0), at(30, 12));
    expect(m.get(startOfDay(at(29, 12)))).toBe(HOUR);
    expect(m.get(startOfDay(at(30, 12)))).toBe(HOUR);
  });
  it('running session counts to now', () => {
    const m = dailyTotals([s(at(30, 10), null)], at(30, 0), at(31, 0), at(30, 10, 30));
    expect(m.get(startOfDay(at(30, 12)))).toBe(30 * MIN);
  });
});

describe('goalProgress', () => {
  it('counts only the goal category in the period', () => {
    const now = at(30, 20);
    const list = [s(at(30, 9), at(30, 12), 'art'), s(at(30, 13), at(30, 15), 'code'), s(at(23, 9), at(23, 12), 'art')];
    const p = goalProgress({ period: 'week', category: 'art', target_min: 240 }, list, now);
    expect(p.done).toBe(3 * HOUR);
    expect(p.target).toBe(240 * MIN);
    expect(p.pct).toBe(75);
    expect(p.hit).toBe(false);
  });
  it('all categories when category is null, and hit at 100%', () => {
    const p = goalProgress({ period: 'day', category: null, target_min: 60 }, [s(at(30, 9), at(30, 10), 'art'), s(at(30, 11), at(30, 11, 30))], at(30, 20));
    expect(p.done).toBe(90 * MIN);
    expect(p.hit).toBe(true);
  });
});

describe('streaks', () => {
  it("today doesn't break it", () => {
    const now = at(30, 9);
    // 5-day run long ago, then 3 days before today, nothing today yet
    const list = [17, 18, 19, 20, 21].map((d) => s(at(d, 10), at(d, 10, 20))).concat([27, 28, 29].map((d) => s(at(d, 10), at(d, 10, 20))));
    expect(streaks(list, now)).toEqual({ current: 3, longest: 5 });
  });
  it('with a daily goal, a short day breaks it', () => {
    const now = at(30, 23);
    const list = [s(at(28, 9), at(28, 11)), s(at(29, 9), at(29, 10)), s(at(30, 9), at(30, 11))];
    expect(streaks(list, now, 2 * HOUR).current).toBe(1);
  });
  it('a day under 15 minutes does not count', () => {
    expect(streaks([s(at(30, 9), at(30, 9, 10))], at(30, 23)).current).toBe(0);
  });
});

describe('leaderboard', () => {
  it('ranks percent of own goal, no goal last', () => {
    const now = at(30, 20);
    const members: Member[] = [
      { id: 'a', username: 'a', display_name: 'A', weekly_goal_min: 600 },
      { id: 'b', username: 'b', display_name: 'B', weekly_goal_min: 120 },
      { id: 'c', username: 'c', display_name: 'C', weekly_goal_min: 0 },
    ];
    const list = [s(at(30, 8), at(30, 13), 'code', 'a'), s(at(30, 8), at(30, 10), 'code', 'b'), s(at(30, 8), at(30, 18), 'code', 'c')];
    expect(leaderboard(members, list, now)).toEqual([
      { user_id: 'b', name: 'B', pct: 100 },
      { user_id: 'a', name: 'A', pct: 50 },
      { user_id: 'c', name: 'C', pct: null },
    ]);
  });
});

describe('personalBests', () => {
  it('finds the best day, best week and the 8-week average', () => {
    const now = at(30, 20); // Monday
    const list: Session[] = [];
    // previous 8 weeks: 2h each on their Monday, except one week with a 6h day
    for (let w = 1; w <= 8; w++) {
      const d = addDays(startOfDay(now), -7 * w);
      list.push(s(d + 9 * HOUR, d + (w === 3 ? 15 : 11) * HOUR));
    }
    list.push(s(at(30, 9), at(30, 10)));
    const tasks: Task[] = [
      { id: 't1', title: 'a', category: 'code', status: 'done', created: 0, updated: at(30, 12), total_ms: 0, estimate_min: 0, num: 1 },
      { id: 't2', title: 'b', category: 'code', status: 'done', created: 0, updated: at(30, 13), total_ms: 0, estimate_min: 0, num: 2 },
      { id: 't3', title: 'c', category: 'code', status: 'todo', created: 0, updated: at(30, 13), total_ms: 0, estimate_min: 0, num: 3 },
    ];
    const b = personalBests(list, tasks, now);
    expect(b.bestDay?.ms).toBe(6 * HOUR);
    expect(b.bestWeek?.ms).toBe(6 * HOUR);
    expect(b.thisWeek).toBe(HOUR);
    expect(b.avg8).toBe((7 * 2 + 6) * HOUR / 8);
    expect(b.bestTasksWeek?.n).toBe(2);
  });
});
