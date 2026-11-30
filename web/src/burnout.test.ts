import { describe, expect, it } from 'vitest';
import { BURNOUT_DEFAULTS, checkBurnout, type BurnoutRule } from './burnout';
import { addDays, HOUR, MIN, startOfDay, startOfWeek, type Session } from './util';

let n = 0;
const s = (start: number, end: number): Session => ({
  id: `b${n++}`,
  project_id: 'p',
  user_id: 'me',
  user_name: 'Me',
  task_id: null,
  category: 'code',
  start,
  end,
  note: '',
  idle_trimmed: 0,
  source: 'manual',
});
const now = new Date(2026, 10, 30, 22).getTime(); // Monday evening
const today = startOfDay(now);
const rules = (list: Session[], limits = BURNOUT_DEFAULTS) => checkBurnout(list, now, limits).map((w) => w.rule);
const has = (list: Session[], r: BurnoutRule) => rules(list).includes(r);

describe('long day', () => {
  it('fires just over 10h', () => expect(has([s(today + 8 * HOUR, today + 18 * HOUR + MIN)], 'longDay')).toBe(true));
  it('not at 9h59', () => expect(has([s(today + 8 * HOUR, today + 17 * HOUR + 59 * MIN)], 'longDay')).toBe(false));
  it('message says how long', () => {
    const w = checkBurnout([s(today + 8 * HOUR, today + 19 * HOUR)], now, BURNOUT_DEFAULTS).find((x) => x.rule === 'longDay');
    expect(w?.message).toBe("You've tracked 11h today. Good place to stop?");
  });
});

describe('no day off', () => {
  const run = (minutes: number[]) => minutes.map((m, i) => s(addDays(today, i - minutes.length + 1) + 10 * HOUR, addDays(today, i - minutes.length + 1) + 10 * HOUR + m * MIN));
  it('fires after 7 days with 30+ minutes', () => expect(has(run([30, 40, 60, 30, 90, 30, 45]), 'noDayOff')).toBe(true));
  it('a 20-minute day in between counts as a day off', () => expect(has(run([30, 40, 60, 20, 90, 30, 45]), 'noDayOff')).toBe(false));
});

describe('late nights', () => {
  const late = (daysAgo: number) => s(addDays(today, -daysAgo) + 30 * MIN, addDays(today, -daysAgo) + 90 * MIN);
  it('fires on 3 of the last 7 days', () => expect(has([late(1), late(3), late(5)], 'lateNights')).toBe(true));
  it('not on 2', () => expect(has([late(1), late(3)], 'lateNights')).toBe(false));
  it('not when the late nights are over a week ago', () => expect(has([late(8), late(9), late(10)], 'lateNights')).toBe(false));
});

describe('heavy week', () => {
  const week0 = startOfWeek(now);
  // previous 4 weeks: h hours each (on their Tuesday); this week: h hours split over Mon
  const weeks = (prev: number, thisWeek: number) => {
    const out: Session[] = [];
    for (let w = 1; w <= 4; w++) {
      const d = addDays(week0, -7 * w + 1);
      out.push(s(d, d + prev * HOUR));
    }
    out.push(s(week0, week0 + thisWeek * HOUR));
    return out;
  };
  it('fires at 155% and over 20h', () => expect(has(weeks(20, 31), 'heavyWeek')).toBe(true));
  it('not under 20h even at 200%', () => expect(has(weeks(6, 12), 'heavyWeek')).toBe(false));
  it('not at 140%', () => expect(has(weeks(20, 28), 'heavyWeek')).toBe(false));
});

describe('switches', () => {
  it('a rule that is off never fires', () => {
    expect(rules([s(today + 8 * HOUR, today + 19 * HOUR)], { ...BURNOUT_DEFAULTS, off: ['longDay'] })).not.toContain('longDay');
  });
  it('limits can be changed', () => {
    expect(rules([s(today + 8 * HOUR, today + 17 * HOUR)], { ...BURNOUT_DEFAULTS, longDayH: 8 })).toContain('longDay');
  });
});
