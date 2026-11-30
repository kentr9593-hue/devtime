import type { FeatureId } from './presets';
import { BURNOUT_DEFAULTS, type BurnoutLimits } from './burnout';
import { useSyncExternalStore } from 'react';
import { load, loadRaw, save, type Category } from './util';

export type TrackingMode = 'manual' | 'idle' | 'focus';
export type OnReturn = 'resume' | 'ask' | 'stay';

export interface FocusRule {
  match: string; // case-insensitive "contains" match on the app name
  category: Category;
}

export interface Settings {
  serverUrl: string;
  hostMode: boolean;
  hostPort: number;
  mode: TrackingMode;
  idleMinutes: number;
  onReturn: OnReturn;
  focusGraceSeconds: number;
  focusRules: FocusRule[];
  /** Off/Idle mode: while the timer runs, switch the category to match the app in front (uses focusRules). */
  autoCategory: boolean;
  /** How long a work app has to stay in front before the category (or project) switches to it. */
  autoCategorySeconds: number;
  /** Switch the current project when a work app's window title names another project. */
  autoProject: boolean;
  /** Pick the task whose name matches the git branch checked out in the project's folder. */
  autoTask: boolean;
  /** Note which scenes and files were open (from work-app window titles) on each session. */
  autoWorkedOn: boolean;
  /** Per project (by id), on this computer: the project's folder, e.g. ~/Asteroid-Miner. */
  projectFolders: Record<string, string>;
  /** Per project (by id): extra words that identify its windows, comma-separated. */
  projectWords: Record<string, string>;
  /** Per project (by id): the Obsidian task board file, relative to the project folder. */
  projectBoards: Record<string, string>;
  /** Keep the task board and Logbook's tasks in sync. */
  boardSync: boolean;
  /** Turn TODO/FIXME comments in the project's code into tasks (and finish them when the comment is gone). */
  todoSync: boolean;
  /** Notify when art files changed since they were last exported. */
  staleExportReminder: boolean;
  /** Pomodoro: focus/break cycles while tracking. */
  pomodoro: boolean;
  pomoWork: number;
  pomoBreak: number;
  pomoLong: number;
  /** A long break after this many focus blocks. */
  pomoLongEvery: number;
  /** Stop the timer during breaks and start it again after. */
  pomoAutoPause: boolean;
  /** Take a screenshot every few seconds while tracking (work apps only), for a timelapse video. */
  timelapse: boolean;
  timelapseSeconds: number;
  minSessionSeconds: number;
  theme: 'dark' | 'light' | 'deepsea';
  accent: string;
  uiScale: number;
  projectId: string | null;
  trayTimer: boolean;
  timerFont: TimerFont;
  githubToken: string;
  githubLogin: string;
  autoNotes: 'off' | 'commits' | 'ai';
  anthropicKey: string;
  aiModel: string;
  /** Global start/stop hotkey (Tauri accelerator). Empty = off. */
  hotkey: string;
  /** Notify when a work app is in front but the timer isn't running. */
  remindTimerOff: boolean;
  remindTimerOffMinutes: number;
  /** Nudge to take a break after this long tracking without one. */
  breakReminder: boolean;
  /** Team view: rank people by how much of their own weekly goal they've done. */
  showLeaderboard: boolean;
  /** Private burnout warnings (notifications + a panel on Stats). */
  burnout: boolean;
  burnoutLimits: BurnoutLimits;
  /** Years whose Wrapped banner was closed. */
  wrappedDismissed: number[];
  /** Which tools are shown on this computer (a preset sets them). Missing = shown. */
  features: Partial<Record<FeatureId, boolean>>;
  /** The first-launch preset picker has been answered (or skipped). */
  presetChosen: boolean;
  /** Count time per app, all day (this computer only). */
  screenTime: boolean;
  /** Screen time: apps that count as distracting, daily limits per app (minutes), days of history. */
  distracting: string[];
  appLimits: Record<string, number>;
  screenTimeKeepDays: number;
  /** Recording markers. */
  markerHotkey: string;
  markerNoteHotkey: string;
  markerScreenshots: boolean;
  obsEnabled: boolean;
  obsUrl: string;
  obsPassword: string;
  obsChapters: boolean;
  /** Pirate wording for the main words. */
  pirate: boolean;
  /** Vertical timelapse: the whole screen on a blurred background, or the centre cut out. */
  timelapseVertical: 'vertical-blur' | 'vertical-crop';
  breakMinutes: number;
  /** Instant replay: keep the last `clipSeconds` of the screen in memory; "Clip that" saves them. */
  clips: boolean;
  clipSeconds: number;
  /** Global "Clip that" hotkey (Tauri accelerator). Empty = off. */
  clipHotkey: string;
  /** Record through the desktop's screen-share prompt instead of the whole screen (Linux). */
  clipPortal: boolean;
  /** Include computer audio in clips (Linux, gpu-screen-recorder). */
  clipAudio: boolean;
  /** Unity package: play mode counts as Testing. */
  unityPlayTesting: boolean;
  /** Unity package: add the open scene and saved assets to the session's "worked on". */
  unityWorkedOn: boolean;
  /** Unity package: notify when a build finishes. */
  unityBuildNotify: boolean;
}

export const DEFAULT_HOTKEY = 'CmdOrCtrl+Alt+Shift+T';
export const DEFAULT_CLIP_HOTKEY = 'CmdOrCtrl+Alt+Shift+C';

export type TimerFont = 'bold' | 'rounded' | 'thin' | 'mono';

export const DEFAULT_RULES: FocusRule[] = [
  { match: 'Unity', category: 'code' },
  { match: 'Code', category: 'code' },
  { match: 'Rider', category: 'code' },
  { match: 'Visual Studio', category: 'code' },
  { match: 'Aseprite', category: 'art' },
  { match: 'Blender', category: 'art' },
  { match: 'Krita', category: 'art' },
  { match: 'Photoshop', category: 'art' },
  { match: 'Procreate', category: 'art' },
  { match: 'Audacity', category: 'audio' },
  { match: 'FL Studio', category: 'audio' },
  { match: 'Figma', category: 'design' },
  { match: 'Obsidian', category: 'planning' },
];

export const ACCENTS = ['#19c233', '#338ced', '#e76624', '#e24d8b', '#9887ef', '#d28e05', '#d4a62a'];

/** Default marker keys. On a Mac, Cmd+Option+M is "minimise all", so Shift is added. */
export function markerDefaults(mac: boolean) {
  return mac
    ? { markerHotkey: 'Cmd+Option+Shift+M', markerNoteHotkey: 'Cmd+Control+Option+M' }
    : { markerHotkey: 'CmdOrCtrl+Alt+M', markerNoteHotkey: 'CmdOrCtrl+Alt+Shift+M' };
}

const KEY = 'devtime.settings';
/** OBS's own default WebSocket address. */
export const DEFAULT_OBS_URL = 'ws://localhost:4455';

const defaults: Settings = {
  serverUrl: '',
  hostMode: false,
  hostPort: 7420,
  mode: 'idle',
  idleMinutes: 5,
  onReturn: 'ask',
  focusGraceSeconds: 60,
  focusRules: DEFAULT_RULES,
  autoCategory: false,
  autoCategorySeconds: 30,
  autoProject: false,
  autoTask: true,
  autoWorkedOn: true,
  projectFolders: {},
  projectWords: {},
  projectBoards: {},
  boardSync: true,
  todoSync: true,
  staleExportReminder: true,
  pomodoro: false,
  pomoWork: 25,
  pomoBreak: 5,
  pomoLong: 15,
  pomoLongEvery: 4,
  pomoAutoPause: true,
  timelapse: false,
  timelapseSeconds: 60,
  minSessionSeconds: 30,
  theme: 'dark',
  accent: '#19c233',
  uiScale: 1,
  projectId: null,
  trayTimer: true,
  timerFont: 'bold',
  githubToken: '',
  githubLogin: '',
  autoNotes: 'commits',
  anthropicKey: '',
  aiModel: 'claude-haiku-5-5',
  hotkey: DEFAULT_HOTKEY,
  remindTimerOff: true,
  remindTimerOffMinutes: 5,
  breakReminder: true,
  showLeaderboard: true,
  burnout: true,
  burnoutLimits: BURNOUT_DEFAULTS,
  wrappedDismissed: [],
  features: {},
  presetChosen: false,
  screenTime: false,
  distracting: [],
  appLimits: {},
  screenTimeKeepDays: 90,
  ...markerDefaults(typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)),
  markerScreenshots: false,
  obsEnabled: false,
  obsUrl: DEFAULT_OBS_URL,
  obsPassword: '',
  obsChapters: true,
  pirate: false,
  timelapseVertical: 'vertical-blur',
  breakMinutes: 90,
  clips: false,
  clipSeconds: 60,
  clipHotkey: DEFAULT_CLIP_HOTKEY,
  clipPortal: false,
  clipAudio: false,
  unityPlayTesting: true,
  unityWorkedOn: true,
  unityBuildNotify: true,
};

/** The first-launch preset picker is for new people: someone updating already has settings. */
function loadSettings(): Settings {
  const saved = loadRaw<Partial<Settings> | null>(KEY, null);
  const loaded = load(KEY, defaults);
  return saved && saved.presetChosen === undefined ? { ...loaded, presetChosen: true } : loaded;
}

let current: Settings = loadSettings();
const listeners = new Set<() => void>();

export function getSettings() {
  return current;
}
export function setSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  save(KEY, current);
  listeners.forEach((l) => l());
}
export function subscribeSettings(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
export function useSettings() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}

/** Is this tool shown? (Presets hide some; everything can be switched back on.) */
export function featureOn(s: Pick<Settings, 'features'>, id: FeatureId) {
  return s.features?.[id] !== false;
}
