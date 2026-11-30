// Screen time: telling the desktop app to count, adding the numbers up, and daily limits.
// All of it stays on this computer.
import { isDesktop, notify, screentimeDays, screentimeSet, type ScreenDay } from './platform';
import { featureOn, getSettings, subscribeSettings, type FocusRule } from './settings';
import { categoryFor, dur, loadRaw, save, type Category } from './util';

/** Apps the School preset starts with as distracting (matched without capitals). */
export const SCHOOL_DISTRACTIONS = ['discord', 'steam', 'steamwebhelper', 'telegram', 'whatsapp', 'tiktok', 'youtube', 'netflix', 'spotify', 'twitch', 'minecraft', 'roblox'];

export const isDistracting = (app: string, list: string[]) => list.some((x) => x.toLowerCase() === app.toLowerCase());

export function splitDay(day: { apps: Record<string, number> }, distracting: string[]) {
  const all = Object.entries(day.apps)
    .map(([app, ms]) => ({ app, ms, distracting: isDistracting(app, distracting) }))
    .sort((a, b) => b.ms - a.ms);
  const total = all.reduce((a, x) => a + x.ms, 0);
  const bad = all.filter((x) => x.distracting).reduce((a, x) => a + x.ms, 0);
  const top = all.slice(0, 15);
  const rest = all.slice(15).reduce((a, x) => a + x.ms, 0);
  if (rest) top.push({ app: 'Other', ms: rest, distracting: false });
  return { total, focused: total - bad, distracting: bad, top };
}

export type Parts = Partial<Record<Category, number>>;

/** Windows only tells screen time the program's file name; these don't look like the app's name. */
const PROGRAM_NAMES: Record<string, string> = { devenv: 'Visual Studio', fl: 'FL Studio', fl64: 'FL Studio' };

export function byCategory(apps: Record<string, number>, rules: FocusRule[]): Parts {
  const parts: Parts = {};
  for (const [app, ms] of Object.entries(apps)) {
    const known = PROGRAM_NAMES[app.toLowerCase()];
    const c = categoryFor(known ? `${app} ${known}` : app, rules) ?? 'other';
    parts[c] = (parts[c] ?? 0) + ms;
  }
  return parts;
}

export const sum = (x: Record<string, number | undefined>) => Object.values(x).reduce<number>((a, v) => a + (v ?? 0), 0);

/** `days` is 14 days, oldest first, ending today. Today isn't finished, so it's left out of the
 *  average (unless it's all there is). Averages count only days with something on them. */
export function weekSummary(days: { apps: Record<string, number> }[]) {
  const mean = (list: { apps: Record<string, number> }[]) => {
    const totals = list.map((d) => sum(d.apps)).filter((t) => t > 0);
    return totals.length ? totals.reduce((a, t) => a + t, 0) / totals.length : 0;
  };
  const finished = mean(days.slice(-7, -1));
  const before = mean(days.slice(-14, -7));
  return { average: finished || mean(days.slice(-1)), change: finished && before ? Math.round(((finished - before) / before) * 100) : null };
}

/** At midnight, someone looking at today should now see the new day. */
export const followToday = (picked: string, was: string, now: string) => (picked === was ? now : picked);

/** 24 hours of category totals, or null for a day with no hours saved. */
export function hourBars(day: { hours?: ScreenDay['hours'] }, rules: FocusRule[]): Parts[] | null {
  const hours = day.hours;
  if (!hours || !Object.keys(hours).length) return null;
  return Array.from({ length: 24 }, (_, h) => byCategory(hours[h] ?? {}, rules));
}

/** Apps that have reached their daily limit (minutes; 0 = none). */
export function overLimits(day: { apps: Record<string, number> }, limits: Record<string, number>): string[] {
  return Object.entries(day.apps)
    .filter(([app, ms]) => Object.entries(limits).some(([name, min]) => min > 0 && name.toLowerCase() === app.toLowerCase() && ms >= min * 60_000))
    .map(([app]) => app);
}

/** "2026-11-30" in local time. */
export function dayKey(t: number) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const NOTIFIED = 'devtime.limitsNotified';

async function checkLimits() {
  const s = getSettings();
  if (!s.screenTime || !Object.values(s.appLimits ?? {}).some((m) => m > 0)) return;
  const today = dayKey(Date.now());
  const [day] = await screentimeDays(today, today);
  if (!day) return;
  const sent = loadRaw<{ day: string; apps: string[] }>(NOTIFIED, { day: today, apps: [] });
  const apps = sent.day === today ? sent.apps : [];
  for (const app of overLimits(day, s.appLimits)) {
    if (apps.includes(app)) continue;
    apps.push(app);
    void notify('Screen time', `${app}: ${dur(day.apps[app])} today.`);
  }
  save(NOTIFIED, { day: today, apps });
}

function apply() {
  const s = getSettings();
  const on = !!s.screenTime && featureOn(s, 'screenTime');
  void screentimeSet(on, -new Date().getTimezoneOffset(), s.screenTimeKeepDays || 90).catch(() => {});
}

let started = false;
export function startScreenTime() {
  if (!isDesktop || started) return;
  started = true;
  apply();
  subscribeSettings(apply);
  // Resent now and then so the day boundary follows daylight saving.
  window.setInterval(apply, 10 * 60_000);
  window.setInterval(() => void checkLimits(), 60_000);
}
