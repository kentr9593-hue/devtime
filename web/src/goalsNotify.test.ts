import { describe, expect, it, vi } from 'vitest';

const now = new Date(2026, 10, 30, 20).getTime();
const state = {
  user: { id: 'me', weekly_goal_min: 0 },
  sessions: [{ id: 's', project_id: 'p', user_id: 'me', category: 'art', start: now - 3 * 3_600_000, end: now - 60_000 }],
};
const mem = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) });
vi.mock('./store', () => ({
  getState: () => state,
  currentProjectId: () => 'p',
  optionalApi: vi.fn(async () => [{ id: 'g1', project_id: 'p', period: 'day', category: 'art', target_min: 120, created: 0 }]),
}));
vi.mock('./platform', () => ({ notify: vi.fn(async () => {}), isDesktop: true }));

const { checkGoalHits } = await import('./goals');
const { notify } = await import('./platform');

describe('checkGoalHits', () => {
  it('loads the goals itself, so goals notify without opening Stats', async () => {
    vi.setSystemTime(now);
    await checkGoalHits();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(vi.mocked(notify).mock.calls[0][1]).toContain('2h of art time a day');
    await checkGoalHits();
    expect(notify).toHaveBeenCalledTimes(1); // once per period
    vi.useRealTimers();
  });
});
