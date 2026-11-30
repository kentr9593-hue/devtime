// Art files changed since they were last exported (ship_idle.aseprite newer than ship_idle.png).
// Shown in Settings → Projects; while you track art, a notification when a file you just edited needs re-exporting.
import { useSyncExternalStore } from 'react';
import { isDesktop, notify, staleExports, type StaleExport } from './platform';
import { getSettings } from './settings';
import { currentProjectId } from './store';
import { getTracker } from './tracker';

let state: { list: StaleExport[]; lastScan: number } = { list: [], lastScan: 0 };
const listeners = new Set<() => void>();
export function useStaleExports() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

export async function scanArt() {
  const pid = currentProjectId();
  const folder = pid ? (getSettings().projectFolders[pid] ?? '').trim() : '';
  const list = folder ? await staleExports(folder).catch(() => []) : [];
  state = { list, lastScan: Date.now() };
  listeners.forEach((l) => l());
  return list;
}

const notified = new Set<string>();
async function check() {
  const s = getSettings();
  const r = getTracker().running;
  // Only while you're doing art, and only for files that already had an export (not brand-new WIP files).
  if (!s.staleExportReminder || !r || r.category !== 'art') return;
  const list = await scanArt();
  const fresh = list.filter((x) => x.export && Date.now() - x.source_changed < 30 * 60_000 && !notified.has(`${x.source}@${x.source_changed}`));
  if (!fresh.length) return;
  for (const x of fresh) notified.add(`${x.source}@${x.source_changed}`);
  const names = fresh.map((x) => x.source.split('/').pop()).slice(0, 3).join(', ');
  void notify('Re-export your art?', `${names}${fresh.length > 3 ? ` and ${fresh.length - 3} more` : ''} changed since the last export.`);
}

let timer: number | undefined;
export function startArtReminders() {
  if (timer || !isDesktop) return;
  timer = window.setInterval(() => void check(), 10 * 60_000);
}
