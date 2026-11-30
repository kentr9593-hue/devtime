import { describe, expect, it, vi } from 'vitest';

const settings = { pirate: false };
vi.mock('./settings', () => ({ getSettings: () => settings }));
const { w, WORDS } = await import('./words');

describe('pirate wording', () => {
  it('is off by default', () => expect(w('tasks')).toBe('Tasks'));
  it('swaps the word when on', () => {
    settings.pirate = true;
    expect(w('tasks')).toBe('Quests');
    expect(w('startTracking')).toBe('Set sail');
    expect(w('goals')).toBe('Bounties');
    settings.pirate = false;
  });
  it('has both forms for 40 to 60 entries, each pirate one different', () => {
    const all = Object.entries(WORDS);
    expect(all.length).toBeGreaterThanOrEqual(40);
    expect(all.length).toBeLessThanOrEqual(60);
    for (const [key, v] of all) {
      expect(v.normal && v.pirate, key).toBeTruthy();
      expect(v.pirate, key).not.toBe(v.normal);
    }
  });
});
