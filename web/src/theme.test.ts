import { describe, expect, it } from 'vitest';
import css from './index.css?raw';
import { contrast, DEEPSEA } from './util';

describe('Deep sea', () => {
  it('measures contrast like WCAG', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#ffffff', '#ffffff')).toBe(1);
  });
  it('has readable text and accent on navy', () => {
    for (const bg of [DEEPSEA.bg, DEEPSEA.surface]) {
      expect(contrast(DEEPSEA.text, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(DEEPSEA.accent, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('the stylesheet uses the same colors', () => {
    const block = css.slice(css.indexOf("data-theme='deepsea'"));
    const body = block.slice(0, block.indexOf('}'));
    expect(body).toContain(`--bg-base: ${DEEPSEA.bg};`);
    expect(body).toContain(`--bg-surface: ${DEEPSEA.surface};`);
    expect(body).toContain(`--text: ${DEEPSEA.text};`);
  });
});
