import { describe, expect, it } from 'vitest';
import { CARD_SIZE, cardFileName, fitText } from './card';

const measure = (s: string) => s.length * 10;

describe('fitText', () => {
  it('shortens to width with …', () => {
    const out = fitText(measure, 'Asteroid Miner Deluxe Edition', 120);
    expect(out.endsWith('…')).toBe(true);
    expect(measure(out)).toBeLessThanOrEqual(120);
    expect(out.startsWith('Asteroid')).toBe(true);
  });
  it('leaves short text alone', () => expect(fitText(measure, 'Laser', 120)).toBe('Laser'));
  it('copes with no room at all', () => expect(fitText(measure, 'Laser', 5)).toBe(''));
});

describe('card', () => {
  it('sizes', () => {
    expect(CARD_SIZE.square).toEqual([1080, 1080]);
    expect(CARD_SIZE.story).toEqual([1080, 1920]);
  });
  it('safe file names', () => {
    expect(cardFileName('week', 'square', new Date(2026, 10, 30).getTime())).toBe('week-square-2026-11-30');
  });
});
