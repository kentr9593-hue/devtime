// Bridges to the desktop app (Tauri). In a plain browser these fall back gracefully.
import { invoke } from '@tauri-apps/api/core';

export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export interface HttpResult {
  status: number;
  body: string;
}

/** HTTP that works everywhere: desktop goes through Rust (no CORS / mixed-content issues). */
export async function httpRequest(method: string, url: string, token: string | null, body?: unknown, extraHeaders?: Record<string, string>): Promise<HttpResult> {
  const json = body === undefined ? null : JSON.stringify(body);
  if (isDesktop) {
    return invoke<HttpResult>('http_request', { method, url, token, body: json, headers: extraHeaders ?? null });
  }
  const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
  if (json !== null) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(url, { method, headers, body: json ?? undefined });
  return { status: res.status, body: await res.text() };
}

export interface PlatformInfo {
  os: 'macos' | 'linux' | 'windows' | 'web';
  idle_method: string | null;
  focus_method: string | null;
  version: string;
  wayland?: boolean;
  hyprland?: boolean;
  /** Linux family for install commands: 'arch' | 'debian' | 'fedora' | '' */
  distro?: string;
  /** Helper programs this computer needs but doesn't have. */
  missing?: string[];
  tailscale?: boolean;
}

/** Open an https link in the normal web browser (a plain link in the desktop window wouldn't). */
export async function openUrl(url: string) {
  if (isDesktop) await invoke('open_url', { url }).catch(() => window.open(url, '_blank'));
  else window.open(url, '_blank', 'noopener');
}

export async function platformInfo(): Promise<PlatformInfo> {
  if (!isDesktop) return { os: 'web', idle_method: null, focus_method: null, version: __APP_VERSION__ };
  return invoke<PlatformInfo>('platform_info');
}

/** Seconds since last keyboard/mouse input, or null if this system can't tell us. */
// Test hook: lets automated tests simulate idle time / focused app in a browser.
const fake = () => (window as unknown as { __devtimeFake?: { idle?: number | null; app?: string | null } }).__devtimeFake;

export async function idleSeconds(): Promise<number | null> {
  if (fake()) return fake()!.idle ?? null;
  if (!isDesktop) return null;
  try {
    return await invoke<number | null>('idle_seconds');
  } catch {
    return null;
  }
}

/** Name of the focused app (e.g. "Unity", "Code"), or null. */
export async function activeApp(): Promise<string | null> {
  if (fake()) return fake()!.app ?? null;
  if (!isDesktop) return null;
  try {
    return await invoke<string | null>('active_app');
  } catch {
    return null;
  }
}

export async function setTrayTitle(title: string) {
  if (isDesktop) await invoke('set_tray_title', { title }).catch(() => {});
}

export async function showWindow() {
  if (isDesktop) await invoke('show_window').catch(() => {});
}

export interface HostStatus {
  running: boolean;
  port: number | null;
  addresses: string[];
  data_dir: string | null;
  error: string | null;
}
export async function hostStart(port: number): Promise<HostStatus> {
  return invoke<HostStatus>('host_start', { port });
}
export async function hostStatus(): Promise<HostStatus | null> {
  if (!isDesktop) return null;
  return invoke<HostStatus>('host_status').catch(() => null);
}

export async function windowAction(action: 'minimize' | 'close' | 'pin' | 'unpin') {
  if (!isDesktop) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const w = getCurrentWindow();
  if (action === 'minimize') await w.minimize();
  else if (action === 'close') await w.hide();
  else await w.setAlwaysOnTop(action === 'pin');
}

export async function startDragging() {
  if (!isDesktop) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().startDragging();
}

// ---------- tray menu, hotkey, autostart, notifications ----------
export interface TrayState {
  logged_in: boolean;
  running: boolean;
  category: string;
  categories: { id: string; label: string }[];
  task_id: string | null;
  tasks: { id: string; label: string }[];
  mode: string;
  idle_minutes: number;
  auto_category: boolean;
  /** Seconds the instant-replay buffer keeps (0 = not running): shows "Clip that" in the menu. */
  clip_seconds: number;
  /** Recording markers are shown: adds "Add marker". */
  markers: boolean;
  /** A marker recording is running. */
  recording: boolean;
  /** The menu's words (pirate wording changes them); missing ones are the plain English. */
  labels?: Record<string, string>;
}
export async function setTrayState(state: TrayState) {
  if (isDesktop) await invoke('set_tray_state', { state }).catch((e) => console.warn('tray menu', e));
}

/** Clicks from the tray menu, the global hotkey and `logbook --toggle` arrive here. */
export async function onTrayAction(cb: (action: string) => void) {
  if (!isDesktop) return;
  const { listen } = await import('@tauri-apps/api/event');
  await listen<string>('tray-action', (e) => cb(e.payload));
}

export async function quitApp() {
  if (isDesktop) await invoke('quit_app').catch(() => {});
}
export async function takeStartupToggle(): Promise<boolean> {
  if (!isDesktop) return false;
  return invoke<boolean>('take_startup_toggle').catch(() => false);
}
/** Registers the global keys ("" = off). Rejects with a message if the system won't allow one. */
export async function setHotkeys(toggle: string, clip: string, marker: string, markerNote: string) {
  if (isDesktop) await invoke('set_hotkeys', { toggle, clip, marker, markerNote });
}
// ---------- project folders ----------
export interface FolderInfo {
  exists: boolean;
  is_git: boolean;
  branch: string | null;
}
export async function folderInfo(path: string): Promise<FolderInfo> {
  if (!isDesktop) return { exists: false, is_git: false, branch: null };
  return invoke<FolderInfo>('folder_info', { path });
}
// ---------- timelapse ----------
export interface TimelapseStatus {
  tool: string | null;
  /** "grim" / "scrot" to install, or "unsupported". */
  missing: string | null;
  ffmpeg: boolean;
  dir: string;
}
export interface TimelapseDay {
  day: string;
  frames: number;
  bytes: number;
  video: string | null;
  /** The 9:16 video, if one was made. */
  vertical?: string | null;
}
export type TimelapseStyle = 'normal' | 'vertical-blur' | 'vertical-crop';
export const timelapseStatus = () => invoke<TimelapseStatus>('timelapse_status');
export const timelapseCapture = (day: string, name: string) => invoke<string>('timelapse_capture', { day, name });
export const timelapseDays = () => (isDesktop ? invoke<TimelapseDay[]>('timelapse_days') : Promise.resolve([]));
export const timelapseMakeVideo = (day: string, style: TimelapseStyle = 'normal') => invoke<string>('timelapse_make_video', { day, style });
export const timelapseDelete = (day: string) => invoke<void>('timelapse_delete', { day });
export const timelapseOpen = (file?: string) => invoke<void>('timelapse_open', { file: file ?? null });

// ---------- project folder scans ----------
export interface CodeTodo {
  file: string;
  line: number;
  kind: 'TODO' | 'FIXME' | 'HACK' | 'BUG';
  text: string;
}
export interface StaleExport {
  source: string;
  export: string | null;
  source_changed: number;
  exported: number | null;
}
export const scanTodos = (folder: string) => (isDesktop && folder.trim() ? invoke<CodeTodo[]>('scan_todos', { folder }) : Promise.resolve([] as CodeTodo[]));
export const staleExports = (folder: string) => (isDesktop && folder.trim() ? invoke<StaleExport[]>('stale_exports', { folder }) : Promise.resolve([] as StaleExport[]));

export interface DesignPage {
  file: string;
  title: string;
  status: string;
  kind: string;
  owner: string;
  words: number;
  modified: number;
}
export const designPages = (folder: string) => (isDesktop && folder.trim() ? invoke<DesignPage[]>('design_pages', { folder }) : Promise.resolve([] as DesignPage[]));

// ---------- task board files ----------
export async function boardFind(folder: string): Promise<string[]> {
  return isDesktop && folder.trim() ? invoke<string[]>('board_find', { folder }) : [];
}
export async function boardRead(folder: string, rel: string): Promise<{ text: string; mtime: number }> {
  return invoke<{ text: string; mtime: number }>('board_read', { folder, rel });
}
/** Fails with "changed" if the file was edited since it was read. Returns the new mtime. */
export async function boardWrite(folder: string, rel: string, text: string, mtime: number): Promise<number> {
  return invoke<number>('board_write', { folder, rel, text, mtime });
}

/** Branch checked out in the folder, or null. */
export async function gitBranch(path: string): Promise<string | null> {
  if (!isDesktop || !path.trim()) return null;
  return invoke<string | null>('git_branch', { path }).catch(() => null);
}

// ---------- updates ----------
export interface UpdateInfo {
  current: string;
  latest: string;
  available: boolean;
  url: string;
}
export async function checkUpdate(): Promise<UpdateInfo> {
  return invoke<UpdateInfo>('check_update');
}
/** Starts installing the newest version; Logbook closes and reopens. Returns the log path (Mac/Linux). */
export async function runUpdate(): Promise<string> {
  return invoke<string>('run_update');
}

// ---------- host backups ----------
export interface BackupInfo {
  name: string;
  kind: 'daily' | 'manual' | 'before-restore';
  created: number;
  bytes: number;
}
export async function backupsList(): Promise<BackupInfo[]> {
  return isDesktop ? invoke<BackupInfo[]>('backups_list') : [];
}
export async function backupNow(): Promise<BackupInfo> {
  return invoke<BackupInfo>('backup_now');
}
export async function backupRestore(name: string): Promise<HostStatus> {
  return invoke<HostStatus>('backup_restore', { name });
}
export async function backupsOpenFolder(): Promise<void> {
  await invoke('backups_open_folder');
}

export interface UninstallPreview {
  paths: string[];
  code_folder: string | null;
  hyprland_lines: boolean;
}
export async function uninstallPreview(): Promise<UninstallPreview> {
  return invoke<UninstallPreview>('uninstall_preview');
}
/** Deletes Logbook and everything it saved, then the app quits. */
export async function uninstallApp(includeCode: boolean): Promise<void> {
  await invoke('uninstall_app', { includeCode });
}

export async function autostartGet(): Promise<boolean> {
  if (!isDesktop) return false;
  return invoke<boolean>('autostart_get').catch(() => false);
}
export async function autostartSet(on: boolean): Promise<boolean> {
  return invoke<boolean>('autostart_set', { on });
}
export async function notify(title: string, body: string) {
  if (isDesktop) await invoke('notify', { title, body }).catch((e) => console.warn('notification', e));
}

// ---------- instant replay clips ----------
export interface ClipStatus {
  running: boolean;
  seconds: number;
  tool: string | null;
  /** "gpu-screen-recorder" or "ffmpeg" to install. */
  missing: string | null;
  error: string | null;
  dir: string;
}
export interface ClipFile {
  file: string;
  created: number;
  bytes: number;
}
export const clipStatus = () => invoke<ClipStatus>('clip_status');
export const clipStart = (seconds: number, portal: boolean, audio: boolean) => invoke<void>('clip_start', { seconds, portal, audio });
export const clipStop = () => invoke<void>('clip_stop');
/** Saves the buffer; returns the clip's full path. */
export const clipSave = (name: string) => invoke<string>('clip_save', { name });
export const clipList = () => (isDesktop ? invoke<ClipFile[]>('clip_list') : Promise.resolve([] as ClipFile[]));
/** Returns the new file's name. */
export const clipExport = (file: string, start: number, end: number, vertical: boolean, gif: boolean) => invoke<string>('clip_export', { file, start, end, vertical, gif });
export const clipDelete = (file: string) => invoke<void>('clip_delete', { file });
export const clipDuration = (file: string) => invoke<number | null>('clip_duration', { file });
export const clipOpen = (file?: string) => invoke<void>('clip_open', { file: file ?? null });
export const clipPost = (server: string, token: string, project: string, file: string, message: string) =>
  invoke<void>('clip_post', { server, token, project, file, message });

// ---------- unity ----------
export interface UnityStatus {
  listening: boolean;
  port: number;
  last_seen: number | null;
  editor: { project?: string; unity?: string; package?: string } | null;
}
export const unityStatus = () => (isDesktop ? invoke<UnityStatus>('unity_status') : Promise.resolve(null));
export async function onUnity(cb: (e: any) => void) {
  if (!isDesktop) return;
  const { listen } = await import('@tauri-apps/api/event');
  await listen<any>('unity', (e) => cb(e.payload));
}

// ---------- stats cards ----------
/** Save a card PNG to <app data>/cards (desktop). Returns the file name. */
export const cardSave = (name: string, pngBase64: string) => invoke<string>('card_save', { name, pngBase64 });
export const cardOpen = (file?: string) => invoke<void>('card_open', { file: file ?? null });
export const cardPost = (server: string, token: string, project: string, file: string, message: string) => invoke<void>('card_post', { server, token, project, file, message });

/** Browser version: send a file to the project's Discord channel through the server. */
export async function uploadFile(server: string, token: string, project: string, name: string, blob: Blob, message: string) {
  const q = new URLSearchParams({ name, message });
  const res = await fetch(`${server}/api/projects/${project}/discord/file?${q}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: blob });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error ?? `the server answered ${res.status}`);
  }
}

// ---------- recordings, markers and OBS ----------
export interface Marker {
  id: string;
  at_ms: number;
  label: string;
  auto: boolean;
  note: string;
  screenshot: string | null;
}
export interface Recording {
  id: string;
  source: 'obs' | 'manual';
  started: number;
  ended: number | null;
  path: string | null;
  markers: Marker[];
}
export interface ObsStatus {
  connected: boolean;
  error: string | null;
  recording: boolean;
  streaming: boolean;
  record_path: string | null;
  can_chapter: boolean;
}
export const markerDrop = (task: string | null, screenshot: boolean, chapter: boolean, note: boolean) =>
  invoke<{ recording: string; marker: string; label: string; skipped_note: boolean }>('marker_drop', { task, screenshot, chapter, note });
export const markerPending = () => invoke<[string, string, string] | null>('marker_pending');
export const recordingList = () => invoke<Recording[]>('recording_list');
export const recordingStart = () => invoke<void>('recording_start');
export const recordingStop = () => invoke<void>('recording_stop');
export const recordingToggle = () => invoke<boolean>('recording_toggle');
export const markerUpdate = (recording: string, marker: string, label: string | null, note: string | null) => invoke<void>('marker_update', { recording, marker, label, note });
export const markerDelete = (recording: string, marker: string) => invoke<void>('marker_delete', { recording, marker });
export const recordingDelete = (recording: string) => invoke<void>('recording_delete', { recording });
export const recordingOpenFolder = (recording?: string) => invoke<void>('recording_open_folder', { recording: recording ?? null });
export const markerImage = (recording: string, marker: string) => invoke<string>('marker_image', { recording, marker });
export const obsStatus = () => invoke<ObsStatus>('obs_status');
export const obsConnect = (url: string, password: string) => invoke<void>('obs_connect', { url, password });
/** Call `cb` whenever a recording or marker changes. Returns a stop function. */
export async function onRecordingsChanged(cb: () => void): Promise<() => void> {
  if (!isDesktop) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen('recordings', cb);
}
/** "main", or "marker-note" for the little label box. */
export function windowLabel(): string {
  const internals = (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__;
  return internals?.metadata?.currentWindow?.label ?? 'main';
}
export async function closeThisWindow() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().close();
}

// ---------- screen time ----------
export interface ScreenDay {
  day: string;
  apps: Record<string, number>;
  /** Hour of the day ("0" to "23") → apps. Empty for days counted before hours were saved. */
  hours?: Record<string, Record<string, number>>;
}
export const screentimeSet = (on: boolean, tzOffsetMin: number, keepDays: number) => invoke<void>('screentime_set', { on, tzOffsetMin, keepDays });
export const screentimeDays = (from: string, to: string) => invoke<ScreenDay[]>('screentime_days', { from, to });
export const screentimeClear = () => invoke<void>('screentime_clear');
