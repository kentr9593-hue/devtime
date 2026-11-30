// Dropping recording markers (keys, tray, `logbook --marker`) and keeping the OBS connection in step with the settings.
import { isDesktop, markerDrop, notify, obsConnect, onRecordingsChanged, recordingList } from './platform';
import { featureOn, getSettings, subscribeSettings } from './settings';
import { getState } from './store';
import { getTracker } from './tracker';

export async function dropMarker(withNote: boolean) {
  const s = getSettings();
  if (!isDesktop || !featureOn(s, 'recordings')) return;
  const tr = getTracker();
  const task = getState().tasks.find((t) => t.id === tr.running?.task_id)?.title ?? null;
  try {
    const m = await markerDrop(task, s.markerScreenshots, s.obsEnabled && s.obsChapters, withNote);
    if (m.skipped_note) void notify('Marker saved', `“${m.label}” (a full-screen window is in front: rename it later in Recordings).`);
  } catch (e) {
    void notify("Couldn't save the marker", String(e));
  }
}

let open = false;
const listeners = new Set<() => void>();
/** Is a marker recording running? (For the tray's Start/Stop recording.) */
export const recordingOpen = () => open;
export function subscribeRecording(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
function checkOpen() {
  void recordingList().then(
    (l) => {
      open = l.some((r) => !r.ended);
      listeners.forEach((f) => f());
    },
    () => {},
  );
}

let applied: string | null = null;
function applyObs() {
  const s = getSettings();
  const url = s.obsEnabled && featureOn(s, 'recordings') ? s.obsUrl : '';
  const key = `${url}|${url ? s.obsPassword : ''}`;
  if (key === applied) return;
  applied = key;
  void obsConnect(url, url ? s.obsPassword : '').catch(() => (applied = null));
}

export function startMarkers() {
  if (!isDesktop || applied !== null) return;
  applyObs();
  subscribeSettings(applyObs);
  checkOpen();
  void onRecordingsChanged(checkOpen);
}
