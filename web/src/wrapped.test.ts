import { describe, expect, it, vi } from 'vitest';
import { showWrappedBanner, wrappedCards, wrappedTz, type WrappedBlock, type WrappedData } from './wrapped';

const H = 3_600_000;
const block = (over: Partial<WrappedBlock> = {}): WrappedBlock => ({
  total_ms: 120 * H,
  categories: [
    { category: 'code', ms: 80 * H },
    { category: 'art', ms: 40 * H },
  ],
  months: [0, 0, 50 * H, 0, 0, 0, 70 * H, 0, 0, 0, 0, 0],
  weekdays: [10 * H, 30 * H, 20 * H, 20 * H, 20 * H, 10 * H, 10 * H],
  hours: Array.from({ length: 24 }, (_, i) => (i === 21 ? 30 * H : i >= 9 && i < 18 ? 10 * H : 0)),
  days_tracked: 41,
  longest_streak: 9,
  longest_day: { date: '2026-07-10', ms: 9 * H },
  top_tasks: [{ num: 6, title: 'Mining laser', ms: 20 * H }],
  tasks_done: 12,
  unity: { builds: 0, plays: 0, wait_ms: 0 },
  ...over,
});

describe('wrappedCards', () => {
  it('starts with the total, ends with sharing, skips empty Unity and a solo team', () => {
    const cards = wrappedCards({ year: 2026, me: block() });
    const ids = cards.map((c) => c.id);
    expect(ids[0]).toBe('total');
    expect(ids.at(-1)).toBe('share');
    expect(ids).not.toContain('unity');
    expect(ids).not.toContain('team');
    expect(ids).toEqual(['total', 'category', 'month', 'rhythm', 'streak', 'tasks', 'done', 'share']);
  });
  it('has the facts on the cards', () => {
    const c = Object.fromEntries(wrappedCards({ year: 2026, me: block() }).map((x) => [x.id, x]));
    expect(c.total.big).toBe('120h');
    expect(c.category.big).toBe('Code');
    expect(c.category.sub).toContain('67%');
    expect(c.month.big).toBe('July');
    expect(c.rhythm.big).toBe('Tuesday');
    expect(c.rhythm.sub).toContain('21:00');
    expect(c.streak.big).toBe('9 days');
    expect(c.tasks.big).toBe('#6 Mining laser');
    expect(c.done.big).toBe('12 tasks');
  });
  it('shows Unity and the team when there is something to show', () => {
    const w: WrappedData = { year: 2026, me: block({ unity: { builds: 3, plays: 40, wait_ms: H } }), team: { ...block(), members: [{ user_id: 'a', name: 'Bob', ms: 120 * H }, { user_id: 'b', name: 'Jacob', ms: 60 * H }] } };
    const ids = wrappedCards(w).map((c) => c.id);
    expect(ids).toContain('unity');
    expect(ids.indexOf('team')).toBe(ids.length - 2);
  });
  it('an empty year is one card', () => {
    expect(wrappedCards({ year: 2026, me: block({ total_ms: 0, categories: [], longest_day: null, top_tasks: [], tasks_done: 0 }) }).map((c) => c.id)).toEqual(['empty']);
  });
});

describe('showWrappedBanner', () => {
  const d = (y: number, m: number, day: number) => new Date(y, m - 1, day, 12).getTime();
  it('from December 1 to January 31', () => {
    expect(showWrappedBanner(d(2026, 11, 30), [])).toBeNull();
    expect(showWrappedBanner(d(2026, 12, 1), [])).toBe(2026);
    expect(showWrappedBanner(d(2027, 1, 31), [])).toBe(2026);
    expect(showWrappedBanner(d(2027, 2, 1), [])).toBeNull();
  });
  it('not once dismissed for that year', () => {
    expect(showWrappedBanner(d(2026, 12, 5), [2026])).toBeNull();
    expect(showWrappedBanner(d(2027, 12, 5), [2026])).toBe(2027);
  });
});

describe('wrappedTz', () => {
  it('uses the offset at New Year (winter in New York), not summer', () => {
    vi.stubEnv('TZ', 'America/New_York');
    try {
      expect(wrappedTz(2026)).toBe(-300);
      vi.stubEnv('TZ', 'Asia/Tokyo');
      expect(wrappedTz(2026)).toBe(540);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
