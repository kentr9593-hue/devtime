import { describe, expect, it, vi } from 'vitest';

vi.mock('./store', () => ({ optionalApi: vi.fn(), currentProjectId: () => null, getState: () => ({}) }));
vi.mock('./platform', () => ({ notify: vi.fn(), isDesktop: false }));

const { hitKey } = await import('./goals');
const at = (day: number, h = 12) => new Date(2026, 10, day, h).getTime();

describe('hitKey', () => {
  it('is the same within a week and different the next week', () => {
    expect(hitKey('g1', 'week', at(30))).toBe(hitKey('g1', 'week', new Date(2026, 11, 6, 23).getTime()));
    expect(hitKey('g1', 'week', at(30))).not.toBe(hitKey('g1', 'week', new Date(2026, 11, 7, 1).getTime()));
  });
  it('day goals change at midnight', () => {
    expect(hitKey('g1', 'day', at(30, 1))).toBe(hitKey('g1', 'day', at(30, 23)));
    expect(hitKey('g1', 'day', at(29, 23))).not.toBe(hitKey('g1', 'day', at(30, 1)));
  });
  it('includes the goal id', () => {
    expect(hitKey('a', 'month', at(30))).not.toBe(hitKey('b', 'month', at(30)));
  });
});
