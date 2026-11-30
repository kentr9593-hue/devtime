import { describe, expect, it } from 'vitest';
import { wishlistSeries } from './wishlists';

describe('wishlistSeries', () => {
  it('runs the total day by day', () => {
    const days = [
      { date: '2026-11-27', adds: 5, deletes: 0, purchases: 0, gifts: 0 },
      { date: '2026-11-28', adds: 4, deletes: 1, purchases: 0, gifts: 0 },
      { date: '2026-11-29', adds: 1, deletes: 0, purchases: 1, gifts: 1 },
    ];
    expect(wishlistSeries(days)).toEqual([
      { date: '2026-11-27', total: 5, adds: 5 },
      { date: '2026-11-28', total: 8, adds: 4 },
      { date: '2026-11-29', total: 7, adds: 1 },
    ]);
  });
  it('empty is empty', () => expect(wishlistSeries([])).toEqual([]));
});
