import { afterEach, describe, expect, it } from 'vitest';
import { FEATURES, mergeRules, PRESET_IDS, PRESETS, projectLabels } from './presets';
import { CATEGORIES, catInfo, setCategoryLabels } from './util';

afterEach(() => setCategoryLabels(null));

describe('presets', () => {
  it('every preset names all 7 slots', () => {
    for (const id of PRESET_IDS) {
      for (const c of CATEGORIES) expect(PRESETS[id].labels[c.id], `${id}.${c.id}`).toBeTruthy();
    }
  });
  it('matches the server table', () => {
    const names = (id: 'video' | 'school' | 'gaming') => ['code', 'art', 'audio', 'design', 'testing', 'planning', 'other'].map((c) => PRESETS[id].labels[c as 'code']);
    expect(names('video')).toEqual(['Scripting', 'Recording', 'Editing', 'Thumbnails', 'Setup', 'Publishing', 'Other']);
    expect(names('school')).toEqual(['Class', 'Homework', 'Studying', 'Reading', 'Writing', 'Projects', 'Other']);
    expect(names('gaming')).toEqual(['Playing', 'Practice', 'Streaming', 'Clips & editing', 'Setup', 'Social', 'Other']);
  });
  it('custom names win, and an older host (no preset) is game dev', () => {
    expect(projectLabels({ preset: 'video', category_labels: { art: 'Filming' } }).art).toBe('Filming');
    expect(projectLabels({ preset: 'video', category_labels: {} }).art).toBe('Recording');
    expect(projectLabels({}).code).toBe('Code');
    expect(projectLabels({ preset: 'from-the-future' }).code).toBe('Code');
  });
  it('category names follow the project', () => {
    setCategoryLabels(PRESETS.video.labels);
    expect(catInfo('code').label).toBe('Scripting');
    expect(CATEGORIES.find((c) => c.id === 'art')!.label).toBe('Recording');
    setCategoryLabels(null);
    expect(catInfo('code').label).toBe('Code');
  });
  it("starter rules don't duplicate or override yours", () => {
    const mine = [{ match: 'obs', category: 'other' as const }];
    const out = mergeRules(mine, PRESETS.video.rules);
    expect(out.filter((r) => r.match.toLowerCase() === 'obs')).toEqual(mine);
    expect(out.some((r) => r.match === 'DaVinci Resolve' && r.category === 'audio')).toBe(true);
    expect(mergeRules(out, PRESETS.video.rules)).toEqual(out);
  });
  it('game dev shows everything; the others hide the game-dev tools', () => {
    for (const f of FEATURES) expect(PRESETS.gamedev.features[f.id]).toBe(true);
    for (const id of ['video', 'school', 'gaming'] as const) {
      expect(PRESETS[id].features.unity).toBe(false);
      expect(PRESETS[id].features.steam).toBe(false);
    }
    expect(PRESETS.school.offerScreenTime && PRESETS.gaming.offerScreenTime).toBe(true);
  });
});
