// Steam wishlists: the numbers the host fetched from Steamworks, by GMT day.
import { optionalApi } from './store';

export interface WishlistDay {
  date: string;
  adds: number;
  deletes: number;
  purchases: number;
  gifts: number;
}
export interface Wishlists {
  days: WishlistDay[];
  /** Approximate wishlists still waiting: adds minus deletes, purchases and gifts. */
  total: number;
  yesterday_adds: number;
}

/** null when the host is older and has no wishlists. */
export const fetchWishlists = (projectId: string) => optionalApi<Wishlists>('GET', `/api/projects/${projectId}/wishlists`);

/** Running total per day, plus that day's adds (for the chart). */
export function wishlistSeries(days: WishlistDay[]): { date: string; total: number; adds: number }[] {
  let total = 0;
  return days.map((d) => {
    total += d.adds - d.deletes - d.purchases - d.gifts;
    return { date: d.date, total, adds: d.adds };
  });
}
