// Wrapped: the yearly recap. The host adds up the year (GET /api/projects/{id}/wrapped);
// this turns its answer into a sequence of cards.
import { w as word } from './words';
import { optionalApi } from './store';
import { catInfo, dur, type Category } from './util';

export interface WrappedBlock {
  total_ms: number;
  categories: { category: Category; ms: number }[];
  months: number[];
  /** 0 = Monday */
  weekdays: number[];
  /** local hour of day */
  hours: number[];
  days_tracked: number;
  longest_streak: number;
  longest_day: { date: string; ms: number } | null;
  top_tasks: { num: number; title: string; ms: number }[];
  tasks_done: number;
  unity: { builds: number; plays: number; wait_ms: number };
}
export interface WrappedData {
  year: number;
  me: WrappedBlock;
  team?: WrappedBlock & { members: { user_id: string; name: string; ms: number }[] };
}
export interface WrappedCard {
  id: string;
  title: string;
  big: string;
  sub: string;
}

/** null when the host is older and has no Wrapped. */
export function fetchWrapped(projectId: string, year: number): Promise<WrappedData | null> {
  return optionalApi<WrappedData>('GET', `/api/projects/${projectId}/wrapped?year=${year}&tz=${wrappedTz(year)}`);
}

/** Minutes to add to UTC for local time, as it is at New Year: both ends of the year then cut at local midnight
 *  (the server uses one offset for the whole year; only the hour buckets during daylight-saving time shift). */
export function wrappedTz(year: number): number {
  return -new Date(year, 0, 1).getTimezoneOffset();
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const maxIndex = (a: number[]) => a.reduce((best, v, i) => (v > a[best] ? i : best), 0);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const date = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString([], { month: 'long', day: 'numeric' });

export function wrappedCards(w: WrappedData): WrappedCard[] {
  const m = w.me;
  if (m.total_ms <= 0) return [{ id: 'empty', title: `${word('wrappedYear')} ${w.year}`, big: 'Nothing yet', sub: `No time tracked in ${w.year} on this project.` }];
  const cards: WrappedCard[] = [{ id: 'total', title: `${word('wrappedYear')} ${w.year}`, big: dur(m.total_ms), sub: `tracked over ${plural(m.days_tracked, 'day')}` }];
  const top = m.categories[0];
  if (top) cards.push({ id: 'category', title: 'Most of it went to', big: catInfo(top.category).label, sub: `${dur(top.ms)}, ${Math.round((top.ms / m.total_ms) * 100)}% of your time` });
  const month = maxIndex(m.months);
  cards.push({ id: 'month', title: word('busiestMonth'), big: MONTHS[month], sub: dur(m.months[month]) });
  const hour = maxIndex(m.hours);
  cards.push({ id: 'rhythm', title: 'Your rhythm', big: WEEKDAYS[maxIndex(m.weekdays)], sub: `was your biggest day. Most often working around ${String(hour).padStart(2, '0')}:00.` });
  cards.push({
    id: 'streak',
    title: 'Longest streak',
    big: plural(m.longest_streak, 'day'),
    sub: m.longest_day ? `Longest day: ${dur(m.longest_day.ms)} on ${date(m.longest_day.date)}` : '',
  });
  if (m.top_tasks.length) {
    const [first, ...rest] = m.top_tasks;
    cards.push({ id: 'tasks', title: word('topTask'), big: `#${first.num} ${first.title}`, sub: [`${dur(first.ms)}`, ...rest.map((t) => `#${t.num} ${t.title} (${dur(t.ms)})`)].join(' · ') });
  }
  if (m.tasks_done > 0) cards.push({ id: 'done', title: word('finished'), big: plural(m.tasks_done, 'task'), sub: 'that you worked on this year' });
  const u = m.unity;
  if (u.builds || u.plays || u.wait_ms) cards.push({ id: 'unity', title: 'In Unity', big: plural(u.builds, 'build'), sub: `${plural(u.plays, 'play session')} · ${dur(u.wait_ms)} waiting on Unity` });
  if (w.team) cards.push({ id: 'team', title: 'The team', big: dur(w.team.total_ms), sub: w.team.members.map((p) => `${p.name} ${dur(p.ms)}`).join(' · ') });
  cards.push({ id: 'share', title: word('shareIt'), big: `${w.year}`, sub: 'Make a picture of your year to post.' });
  return cards;
}

/** The year whose Wrapped banner to show (Dec 1 to Jan 31), or null. */
export function showWrappedBanner(now: number, dismissed: number[]): number | null {
  const d = new Date(now);
  const year = d.getMonth() === 11 ? d.getFullYear() : d.getMonth() === 0 ? d.getFullYear() - 1 : null;
  return year !== null && !dismissed.includes(year) ? year : null;
}
