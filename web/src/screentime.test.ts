import { describe, expect, it, vi } from 'vitest';

vi.mock('./platform', () => ({ isDesktop: false, notify: vi.fn(), screentimeSet: vi.fn(), screentimeDays: vi.fn() }));
vi.mock('./settings', () => ({ getSettings: () => ({}), subscribeSettings: () => () => {}, featureOn: () => true }));
const { byCategory, hourBars, isDistracting, overLimits, splitDay, followToday, weekSummary } = await import('./screentime');

const H = 3_600_000;

describe('screen time', () => {
  it('splits focused and distracting, ignoring capitals', () => {
    const r = splitDay({ apps: { Unity: 2 * H, Discord: H, firefox: H } }, ['discord', 'FIREFOX']);
    expect([r.total, r.focused, r.distracting]).toEqual([4 * H, 2 * H, 2 * H]);
    expect(r.top[0]).toEqual({ app: 'Unity', ms: 2 * H, distracting: false });
  });
  it('shows the top 15 and lumps the rest into Other', () => {
    const apps = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`app${i}`, (20 - i) * 1000]));
    const r = splitDay({ apps }, []);
    expect(r.top).toHaveLength(16);
    expect(r.top[15]).toEqual({ app: 'Other', ms: 5000 + 4000 + 3000 + 2000 + 1000, distracting: false });
    expect(r.total).toBe(r.top.reduce((a, x) => a + x.ms, 0));
  });
  it('matches app names without capitals, not by part of a word', () => {
    expect(isDistracting('Steam', ['steam'])).toBe(true);
    expect(isDistracting('Steamworks SDK', ['steam'])).toBe(false);
  });
  it('knows which limits are passed', () => {
    expect(overLimits({ apps: { Discord: 61 * 60_000, Unity: 5 * H } }, { discord: 60, Steam: 30 })).toEqual(['Discord']);
    expect(overLimits({ apps: { Discord: 59 * 60_000 } }, { discord: 60 })).toEqual([]);
    expect(overLimits({ apps: { Discord: H } }, { discord: 0 })).toEqual([]);
  });
});

const rules = [{ match: 'unity', category: 'code' as const }, { match: '  ', category: 'art' as const }];
const day = (ms: number) => ({ apps: (ms ? { a: ms } : {}) as Record<string, number> });

describe('screen time graphs', () => {
  it('adds apps up by category; unmatched and blank rules give other', () => {
    expect(byCategory({ UnityHub: H, Unity: H, firefox: H }, rules)).toEqual({ code: 2 * H, other: H });
  });
  it('averages finished days, leaving today out, and compares with the week before', () => {
    const days = [...Array(7).fill(day(4 * H)), ...Array(4).fill(day(0)), day(2 * H), day(4 * H), day(60_000)];
    expect(weekSummary(days)).toEqual({ average: 3 * H, change: -25 });
  });
  it('shows today alone, with no change, when no other day has anything', () => {
    expect(weekSummary([...Array(7).fill(day(4 * H)), ...Array(6).fill(day(0)), day(H)])).toEqual({ average: H, change: null });
  });
  it('has no change with nothing to compare', () => {
    expect(weekSummary([...Array(7).fill(day(0)), ...Array(7).fill(day(H))])).toEqual({ average: H, change: null });
    expect(weekSummary(Array(14).fill(day(0)))).toEqual({ average: 0, change: null });
  });
  it('makes 24 hour bars, or none for old days', () => {
    expect(hourBars({}, rules)).toBeNull();
    expect(hourBars({ hours: {} }, rules)).toBeNull();
    const bars = hourBars({ hours: { '9': { Unity: 1000 } } }, rules)!;
    expect(bars).toHaveLength(24);
    expect(bars[9]).toEqual({ code: 1000 });
    expect(bars[0]).toEqual({});
  });
});

describe('Windows program names', () => {
  const r = [{ match: 'Visual Studio', category: 'code' as const }, { match: 'FL Studio', category: 'audio' as const }];
  it('colours devenv and FL64 like the apps they are', () => {
    expect(byCategory({ devenv: H, FL64: H }, r)).toEqual({ code: H, audio: H });
  });
  it('still matches a rule written for the program name', () => {
    expect(byCategory({ devenv: H }, [{ match: 'devenv', category: 'testing' as const }])).toEqual({ testing: H });
  });
});

describe('picked day at midnight', () => {
  it('moves on only if you were looking at today', () => {
    expect(followToday('2026-11-30', '2026-11-30', '2026-12-01')).toBe('2026-12-01');
    expect(followToday('2026-11-27', '2026-11-30', '2026-12-01')).toBe('2026-11-27');
  });
});
