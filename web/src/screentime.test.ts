import { describe, expect, it, vi } from 'vitest';

vi.mock('./platform', () => ({ isDesktop: false, notify: vi.fn(), screentimeSet: vi.fn(), screentimeDays: vi.fn() }));
vi.mock('./settings', () => ({ getSettings: () => ({}), subscribeSettings: () => () => {}, featureOn: () => true }));
const { isDistracting, overLimits, splitDay } = await import('./screentime');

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
