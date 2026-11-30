import { describe, expect, it, vi } from 'vitest';

const mem = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) });

/** Settings as a computer would load them, with `saved` already stored (or nothing stored). */
async function load(saved: object | null) {
  mem.clear();
  if (saved) mem.set('devtime.settings', JSON.stringify(saved));
  vi.resetModules();
  const m = await import('./settings');
  return m.getSettings();
}

describe('the first-launch picker', () => {
  it('shows on a new install', async () => expect((await load(null)).presetChosen).toBe(false));
  it('is skipped for someone updating from Devtime', async () => expect((await load({ idleMinutes: 7 })).presetChosen).toBe(true));
  it('stays chosen', async () => expect((await load({ presetChosen: true })).presetChosen).toBe(true));
  it('still shows if a new person closed the app before choosing', async () => expect((await load({ presetChosen: false })).presetChosen).toBe(false));
});
