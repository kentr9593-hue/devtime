// Presets: what a project calls its seven categories, which apps switch between them, and which
// tools are shown. Pure data and helpers (the server has the same names for Discord posts).
import type { FocusRule } from './settings';
import type { Category } from './util';

export const PRESET_IDS = ['gamedev', 'video', 'school', 'gaming', 'custom'] as const;
export type PresetId = (typeof PRESET_IDS)[number];

export type FeatureId = 'unity' | 'steam' | 'todos' | 'artExports' | 'patchNotes' | 'recordings' | 'clips' | 'screenTime' | 'pomodoro' | 'jam' | 'timelapse';

export const FEATURES: { id: FeatureId; label: string }[] = [
  { id: 'recordings', label: 'Recording markers' },
  { id: 'clips', label: 'Instant replay clips' },
  { id: 'screenTime', label: 'Screen time' },
  { id: 'pomodoro', label: 'Pomodoro' },
  { id: 'timelapse', label: 'Timelapse' },
  { id: 'jam', label: 'Game jam mode' },
  { id: 'unity', label: 'Unity' },
  { id: 'steam', label: 'Steam wishlists' },
  { id: 'todos', label: 'TODO comments as tasks' },
  { id: 'artExports', label: 'Art export reminders' },
  { id: 'patchNotes', label: 'Patch notes' },
];

type Labels = Record<Category, string>;
const labels = (code: string, art: string, audio: string, design: string, testing: string, planning: string): Labels => ({ code, art, audio, design, testing, planning, other: 'Other' });
const GAMEDEV = labels('Code', 'Art', 'Audio', 'Design', 'Testing', 'Planning');

const ALL_ON = Object.fromEntries(FEATURES.map((f) => [f.id, true])) as Record<FeatureId, boolean>;
const hide = (...ids: FeatureId[]): Record<FeatureId, boolean> => ({ ...ALL_ON, ...Object.fromEntries(ids.map((i) => [i, false])) });
const GAME_TOOLS: FeatureId[] = ['unity', 'steam', 'todos', 'artExports', 'patchNotes', 'jam'];

export interface Preset {
  name: string;
  about: string;
  labels: Labels;
  /** Name for a new person's first project. */
  starter: string;
  /** Apps that switch the category by themselves (added to Settings → Focus apps). */
  rules: FocusRule[];
  features: Record<FeatureId, boolean>;
  offerScreenTime: boolean;
}

const r = (match: string, category: Category): FocusRule => ({ match, category });

export const PRESETS: Record<PresetId, Preset> = {
  gamedev: { name: 'Game dev', about: 'Making a game, solo or with a team.', labels: GAMEDEV, starter: 'My Game', rules: [], features: ALL_ON, offerScreenTime: false },
  video: {
    name: 'Video recording',
    about: 'Videos and streams: scripting, recording, editing.',
    labels: labels('Scripting', 'Recording', 'Editing', 'Thumbnails', 'Setup', 'Publishing'),
    starter: 'My channel',
    // 'code' = Scripting, 'art' = Recording, 'audio' = Editing, 'design' = Thumbnails
    rules: [r('obs', 'art'), r('DaVinci Resolve', 'audio'), r('resolve', 'audio'), r('Premiere', 'audio'), r('kdenlive', 'audio'), r('Photoshop', 'design'), r('GIMP', 'design'), r('Canva', 'design')],
    features: hide(...GAME_TOOLS),
    offerScreenTime: false,
  },
  school: {
    name: 'School',
    about: 'Classes, homework and studying.',
    labels: labels('Class', 'Homework', 'Studying', 'Reading', 'Writing', 'Projects'),
    starter: 'My class',
    // 'code' = Class, 'audio' = Studying, 'testing' = Writing
    rules: [r('zoom', 'code'), r('Teams', 'code'), r('anki', 'audio'), r('Word', 'testing'), r('libreoffice-writer', 'testing'), r('Google Docs', 'testing'), r('obsidian', 'testing')],
    features: hide(...GAME_TOOLS, 'recordings'),
    offerScreenTime: true,
  },
  gaming: {
    name: 'Gaming',
    about: 'Playing, practising and streaming.',
    labels: labels('Playing', 'Practice', 'Streaming', 'Clips & editing', 'Setup', 'Social'),
    starter: 'My games',
    // 'code' = Playing, 'audio' = Streaming, 'planning' = Social
    rules: [r('steam_app_', 'code'), r('obs', 'audio'), r('discord', 'planning')],
    features: hide(...GAME_TOOLS, 'pomodoro'),
    offerScreenTime: true,
  },
  custom: { name: 'Custom', about: 'Start from Game dev and name the categories yourself.', labels: GAMEDEV, starter: 'My project', rules: [], features: ALL_ON, offerScreenTime: false },
};

const isPreset = (id: string | undefined): id is PresetId => !!id && (PRESET_IDS as readonly string[]).includes(id);

/** The category names a project shows: its own names over its preset's. Older hosts send neither. */
export function projectLabels(p: { preset?: string; category_labels?: Partial<Labels> } | undefined): Labels {
  const base = isPreset(p?.preset) ? PRESETS[p.preset].labels : GAMEDEV;
  return { ...base, ...(p?.category_labels ?? {}) };
}

/** Your rules, plus the preset's for apps you don't have a rule for yet. */
export function mergeRules(mine: FocusRule[], add: FocusRule[]): FocusRule[] {
  const have = new Set(mine.map((x) => x.match.toLowerCase()));
  return [...mine, ...add.filter((x) => !have.has(x.match.toLowerCase()))];
}

/** Someone already chose for this project (so the first-launch picker must not change it). */
export function alreadySetUp(p: { preset?: string; category_labels?: Partial<Labels> }): boolean {
  return (!!p.preset && p.preset !== 'gamedev') || Object.keys(p.category_labels ?? {}).length > 0;
}
