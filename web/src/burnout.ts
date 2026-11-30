// Burnout warnings: gentle, private nudges when work patterns look unhealthy.
// Only ever looks at your own sessions and never sends anything anywhere.
import { addDays, dur, HOUR, MIN, overlapMs, startOfDay, startOfWeek, type Session } from './util';
import { dailyTotals } from './insights';

export type BurnoutRule = 'longDay' | 'noDayOff' | 'lateNights' | 'heavyWeek';

export interface BurnoutLimits {
  /** A day over this many hours. */
  longDayH: number;
  /** This many days in a row with 30+ minutes each. */
  noDayOffDays: number;
  /** Work between midnight and 5 am on this many of the last 7 days. */
  lateNightDays: number;
  /** This week above this percent of the previous 4 weeks' average… */
  heavyWeekPct: number;
  /** …and over this many hours. */
  heavyWeekMinH: number;
  /** Rules switched off. */
  off: BurnoutRule[];
}

export const BURNOUT_DEFAULTS: BurnoutLimits = { longDayH: 10, noDayOffDays: 7, lateNightDays: 3, heavyWeekPct: 150, heavyWeekMinH: 20, off: [] };

export const BURNOUT_RULES: { id: BurnoutRule; label: string }[] = [
  { id: 'longDay', label: 'Long day' },
  { id: 'noDayOff', label: 'No day off' },
  { id: 'lateNights', label: 'Late nights' },
  { id: 'heavyWeek', label: 'Heavy week' },
];

/** A day with less than this counts as a day off. */
const WORK_DAY_MS = 30 * MIN;
const LATE_END_H = 5;

export function checkBurnout(mine: Session[], now: number, limits: BurnoutLimits): { rule: BurnoutRule; message: string }[] {
  const out: { rule: BurnoutRule; message: string }[] = [];
  const on = (r: BurnoutRule) => !limits.off.includes(r);
  const today = startOfDay(now);
  const days = dailyTotals(mine, addDays(today, -60), addDays(today, 1), now);
  const dayMs = (d: number) => days.get(d) ?? 0;

  if (on('longDay') && dayMs(today) > limits.longDayH * HOUR) {
    out.push({ rule: 'longDay', message: `You've tracked ${dur(dayMs(today))} today. Good place to stop?` });
  }

  if (on('noDayOff')) {
    let run = 0;
    // Today only adds to the run; an unfinished today isn't a day off yet.
    for (let d = dayMs(today) >= WORK_DAY_MS ? today : addDays(today, -1); dayMs(d) >= WORK_DAY_MS && run < 60; d = addDays(d, -1)) run++;
    if (run >= limits.noDayOffDays) out.push({ rule: 'noDayOff', message: `${run} days in a row without a day off. A rest day helps.` });
  }

  if (on('lateNights')) {
    let late = 0;
    for (let i = 0; i < 7; i++) {
      const d = addDays(today, -i);
      if (mine.some((s) => overlapMs(s, d, d + LATE_END_H * HOUR, now) > 0)) late++;
    }
    if (late >= limits.lateNightDays) out.push({ rule: 'lateNights', message: `Late nights on ${late} of the last 7 days. Sleep makes the work better.` });
  }

  if (on('heavyWeek')) {
    const week0 = startOfWeek(now);
    const week = (w: number) => mine.reduce((a, s) => a + overlapMs(s, w, addDays(w, 7), now), 0);
    const thisWeek = week(week0);
    let prev = 0;
    for (let i = 1; i <= 4; i++) prev += week(addDays(week0, -7 * i));
    const avg = prev / 4;
    if (avg > 0 && thisWeek > (avg * limits.heavyWeekPct) / 100 && thisWeek > limits.heavyWeekMinH * HOUR) {
      out.push({ rule: 'heavyWeek', message: `This week is well above your usual (${dur(thisWeek)} so far). Pace yourself.` });
    }
  }
  return out;
}
