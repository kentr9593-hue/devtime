import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const now = new Date(2026, 10, 30, 20).getTime();
const sess = (d: number, h0: number, h1: number, category = 'code') => ({
  id: `s${d}${h0}`,
  project_id: 'p',
  user_id: 'me',
  user_name: 'Me',
  task_id: null,
  category,
  start: new Date(2026, 10, d, h0).getTime(),
  end: new Date(2026, 10, d, h1).getTime(),
  note: '',
  idle_trimmed: 0,
  source: 'manual',
});
const state = {
  user: { id: 'me', weekly_goal_min: 600, display_name: 'Me' },
  sessions: [sess(28, 9, 12), sess(29, 9, 11), sess(30, 9, 13, 'art')],
  tasks: [],
  members: [],
  projects: [{ id: 'p', name: 'Asteroid Miner' }],
  lastSync: 0,
};
vi.mock('../../store', () => ({
  useStore: () => state,
  getState: () => state,
  currentProjectId: () => 'p',
  updateMe: vi.fn(),
  optionalApi: vi.fn(async () => []),
}));
vi.mock('../../platform', () => ({ notify: vi.fn(), isDesktop: false }));
const settings = { burnout: true, burnoutLimits: {} };
vi.mock('../../settings', () => ({ getSettings: () => settings, useSettings: () => settings }));

const store = await import('../../store');
const { loadGoals } = await import('../../goals');
const { GoalsPanel } = await import('./GoalsPanel');
const { BestsPanel } = await import('./BestsPanel');
const { TakeCarePanel } = await import('./TakeCarePanel');
const { WishlistPanel } = await import('./WishlistPanel');

describe('Stats panels render', () => {
  it('goals panel shows the weekly goal progress', () => {
    const html = renderToStaticMarkup(<GoalsPanel now={now} />);
    expect(html).toContain('Goals');
    expect(html).toContain('10h a week');
    expect(html).toContain('4h · 40%'); // only Monday Nov 30 is this week
    expect(html).toContain('Add goal');
  });
  it('bests panel shows the streak and best day', () => {
    const html = renderToStaticMarkup(<BestsPanel now={now} />);
    expect(html).toContain('3 days');
    expect(html).toContain('4h (Nov 30)');
  });
  it('an older host without goals hides "Add goal" but keeps the weekly goal', async () => {
    vi.mocked(store.optionalApi).mockResolvedValueOnce(null);
    await loadGoals('p');
    const html = renderToStaticMarkup(<GoalsPanel now={now} />);
    expect(html).toContain('10h a week');
    expect(html).not.toContain('Add goal');
  });
  it('take care panel shows a long day, and nothing when switched off', () => {
    state.sessions.push(sess(30, 6, 18));
    expect(renderToStaticMarkup(<TakeCarePanel now={now} />)).toContain('tracked 16h today');
    settings.burnout = false;
    expect(renderToStaticMarkup(<TakeCarePanel now={now} />)).toBe('');
    settings.burnout = true;
    state.sessions.pop();
  });
  it('wishlist panel stays hidden until Steam is set up', () => {
    expect(renderToStaticMarkup(<WishlistPanel />)).toBe('');
  });
});
