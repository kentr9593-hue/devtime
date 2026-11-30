import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const { markerDefaults } = await import('./settings');
const { alreadySetUp } = await import('./presets');

describe('marker keys', () => {
  it('on a Mac do not take over Cmd+Option+M (minimise all)', () => {
    expect(markerDefaults(true)).toEqual({ markerHotkey: 'Cmd+Option+Shift+M', markerNoteHotkey: 'Cmd+Control+Option+M' });
    expect(markerDefaults(false)).toEqual({ markerHotkey: 'CmdOrCtrl+Alt+M', markerNoteHotkey: 'CmdOrCtrl+Alt+Shift+M' });
  });
});

describe('the picker on a second computer', () => {
  it('leaves a project that already has a preset or its own names alone', () => {
    expect(alreadySetUp({ preset: 'gamedev', category_labels: {} })).toBe(false);
    expect(alreadySetUp({})).toBe(false);
    expect(alreadySetUp({ preset: 'video', category_labels: {} })).toBe(true);
    expect(alreadySetUp({ preset: 'gamedev', category_labels: { code: 'Scripts' } })).toBe(true);
  });
});
