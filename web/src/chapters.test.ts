import { describe, expect, it } from 'vitest';
import { editingNotes, stamp, youtubeChapters } from './chapters';

const m = (sec: number, label: string, note = '', screenshot: string | null = null) => ({ id: label, at_ms: sec * 1000, label, auto: false, note, screenshot });
const MIN = 60_000;

describe('YouTube chapters', () => {
  it('start at 00:00 with Intro', () => {
    const r = youtubeChapters([m(271, 'Boss fight'), m(1082, 'Shop')], 30 * MIN);
    expect(r.text).toBe('00:00 Intro\n04:31 Boss fight\n18:02 Shop');
    expect(r.warnings).toEqual([]);
  });
  it('a marker in the first 10 seconds becomes the first chapter', () => {
    expect(youtubeChapters([m(4, 'Cold open'), m(60, 'A'), m(120, 'B')], 10 * MIN).text.split('\n')[0]).toBe('00:00 Cold open');
  });
  it('merges close markers and says so', () => {
    const r = youtubeChapters([m(100, 'Boss'), m(105, 'Death'), m(200, 'Shop')], 10 * MIN);
    expect(r.text).toBe('00:00 Intro\n01:40 Boss / Death\n03:20 Shop');
    expect(r.warnings.join()).toContain('10 seconds');
  });
  it('uses hours once the video passes an hour', () => {
    expect(youtubeChapters([m(271, 'x'), m(3700, 'y')], 120 * MIN).text).toBe('0:00:00 Intro\n0:04:31 x\n1:01:40 y');
    expect(stamp(59_999, false)).toBe('00:59');
  });
  it('warns when YouTube would ignore fewer than 3', () => {
    expect(youtubeChapters([m(100, 'Only one')], 10 * MIN).warnings.join()).toContain('at least 3');
  });
});

describe('editing notes', () => {
  it('lists times, notes and screenshots', () => {
    const text = editingNotes({ id: '1', source: 'manual', started: 0, ended: 10 * MIN, path: null, markers: [m(65, 'Lag', 'cut 10s', 'abc.jpg'), m(70, 'End')] });
    expect(text).toBe('01:05  Lag — cut 10s  [screenshot: abc.jpg]\n01:10  End');
  });
});
