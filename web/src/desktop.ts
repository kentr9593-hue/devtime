// Desktop-only wiring: the tray menu, the start/stop and clip hotkeys, `logbook --toggle` / `--clip`, and reminders.
import { w } from './words';
import { activeApp, idleSeconds, isDesktop, notify, onTrayAction, platformInfo, quitApp, recordingToggle, setHotkeys, setTrayState, takeStartupToggle } from './platform';
import { featureOn, getSettings, setSettings, subscribeSettings, type TrackingMode } from './settings';
import { dropMarker, recordingOpen, startMarkers, subscribeRecording } from './markers';
import { startScreenTime } from './screentime';
import { getClips, saveClip, subscribeClips } from './clips';
import { checkGoalHits } from './goals';
import { checkBurnoutNotify } from './burnoutWatch';
import { currentProjectId, flushOutbox, getState, subscribeStore } from './store';
import { endForQuit, getTracker, matchRule, setTemplate, subscribeTracker, toggle } from './tracker';
import { CATEGORIES, catInfo, dur, MIN, type Category } from './util';

let started = false;

/** Result of the last hotkey registration, shown in Settings. */
export const hotkeyStatus = { ok: true, message: '' };

export function hotkeyLabel(accel: string, os: string) {
  const mac = os === 'macos';
  return accel
    .split('+')
    .map((k) => {
      const l = k.toLowerCase();
      if (l === 'cmdorctrl' || l === 'commandorcontrol') return mac ? 'Cmd' : 'Ctrl';
      if (l === 'alt' || l === 'option') return mac ? 'Option' : 'Alt';
      if (l === 'super' || l === 'cmd' || l === 'command' || l === 'meta') return mac ? 'Cmd' : 'Super';
      return k;
    })
    .join(' + ');
}

function loggedInAndReady() {
  const st = getState();
  return !!st.token && !!st.user && !!currentProjectId();
}

function pushTray() {
  const st = getState();
  const tr = getTracker();
  const s = getSettings();
  const taskId = tr.template.taskId;
  void setTrayState({
    markers: featureOn(s, 'recordings'),
    recording: recordingOpen(),
    labels: Object.fromEntries((['startTracking', 'stopTracking', 'notTracking', 'autoTracking', 'workingOn', 'task', 'noTask', 'openApp', 'quitApp', 'clipThat', 'addMarker'] as const).map((k) => [k, w(k)])),
    logged_in: loggedInAndReady(),
    running: !!tr.running,
    category: tr.template.category,
    categories: CATEGORIES.map((c) => ({ id: c.id, label: c.label })),
    task_id: taskId,
    tasks: st.tasks
      .filter((t) => t.status !== 'done' || t.id === taskId)
      .slice(0, 30)
      .map((t) => {
        const label = `${t.num ? `#${t.num} ` : ''}${t.title}`;
        return { id: t.id, label: label.length > 54 ? `${label.slice(0, 53)}…` : label };
      }),
    mode: s.mode,
    idle_minutes: s.idleMinutes,
    auto_category: s.autoCategory,
    clip_seconds: getClips().status?.running ? getClips().status!.seconds : 0,
  });
}

async function handleAction(action: string) {
  if (action === 'quit') {
    endForQuit();
    await Promise.race([flushOutbox(), new Promise((r) => setTimeout(r, 2000))]);
    await quitApp();
    return;
  }
  if (action === 'clip') return void saveClip();
  if (action === 'rec') return void recordingToggle();
  if (action === 'marker' || action === 'marker-note') return void dropMarker(action === 'marker-note');
  if (!loggedInAndReady()) return;
  const [kind, value] = [action.split(':')[0], action.slice(action.indexOf(':') + 1)];
  if (action === 'toggle') toggle();
  else if (action === 'autocat') setSettings({ autoCategory: !getSettings().autoCategory });
  else if (kind === 'cat') setTemplate({ category: value as Category });
  else if (kind === 'task') {
    const task = getState().tasks.find((t) => t.id === value);
    setTemplate(task ? { taskId: task.id, category: task.category } : { taskId: null });
  } else if (kind === 'mode') setSettings({ mode: value as TrackingMode });
  else if (kind === 'idle') setSettings({ idleMinutes: Number(value) || getSettings().idleMinutes });
}

let hotkeyWanted: string | null = null;
let wayland = false;
async function applyHotkey() {
  const s = getSettings();
  const markers = featureOn(s, 'recordings');
  const keys = [s.hotkey, s.clips ? s.clipHotkey : '', markers ? s.markerHotkey : '', markers ? s.markerNoteHotkey : ''] as const;
  const accel = keys.join('|');
  if (accel === hotkeyWanted) return;
  hotkeyWanted = accel;
  if (wayland) {
    // Wayland doesn't let apps grab global keys; the compositor's own keybind runs `logbook --toggle`.
    hotkeyStatus.ok = false;
    hotkeyStatus.message = 'wayland';
    return;
  }
  try {
    await setHotkeys(...keys);
    hotkeyStatus.ok = true;
    hotkeyStatus.message = '';
  } catch (e) {
    hotkeyStatus.ok = false;
    hotkeyStatus.message = String(e);
  }
}

// ---------- reminders ----------
let workAppSince: number | null = null;
let lastTimerOffNudge = 0;
let breakAnchor: number | null = null;
let lastRunningAt = 0;
let os = 'linux';

async function checkReminders() {
  if (!loggedInAndReady()) return;
  void checkGoalHits();
  checkBurnoutNotify();
  const s = getSettings();
  const tr = getTracker();
  const now = Date.now();

  // "You're in Unity but the timer is off"
  if (s.remindTimerOff && !tr.running && !tr.prompt) {
    const app = s.mode === 'focus' || s.autoCategory ? tr.app : await activeApp();
    const idle = await idleSeconds();
    const cat = matchRule(app);
    if (cat && (idle === null || idle < 120)) {
      workAppSince ??= now;
      if (now - workAppSince >= s.remindTimerOffMinutes * MIN && now - lastTimerOffNudge > 30 * MIN) {
        lastTimerOffNudge = now;
        const how = wayland ? 'click the Logbook tray icon → Start tracking' : `press ${hotkeyLabel(s.hotkey, os)} or use the tray icon`;
        void notify(w('timerOff'), `You've been in ${(app ?? '').split(' ')[0]} for ${s.remindTimerOffMinutes} min without tracking. To start ${catInfo(cat).label.toLowerCase()} time, ${how}.`);
      }
    } else {
      workAppSince = null;
    }
  } else {
    workAppSince = null;
  }

  // Break nudge after a long stretch.
  if (tr.running) {
    lastRunningAt = now;
    breakAnchor ??= tr.running.start;
    if (s.breakReminder && now - breakAnchor >= s.breakMinutes * MIN) {
      void notify(w('breakTime'), `You've been working for ${dur(now - breakAnchor)} straight. Stand up and stretch for a few minutes.`);
      breakAnchor = now;
    }
  } else if (now - lastRunningAt > 5 * MIN) {
    breakAnchor = null;
  }
}

export function startDesktop() {
  if (!isDesktop || started) return;
  started = true;

  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      pushTray();
    }, 120);
  };
  subscribeStore(schedule);
  subscribeTracker(schedule);
  subscribeClips(schedule);
  subscribeSettings(() => {
    schedule();
    void applyHotkey();
  });
  pushTray();
  void onTrayAction((a) => void handleAction(a));
  subscribeRecording(schedule);
  startMarkers();
  startScreenTime();

  void platformInfo().then((info) => {
    os = info.os;
    wayland = !!info.wayland;
    void applyHotkey();
  });

  window.setInterval(() => void checkReminders(), 15_000);

  // Started with `logbook --toggle` while it wasn't running: start the timer once we're logged in and synced.
  void takeStartupToggle().then((want) => {
    if (!want) return;
    const deadline = Date.now() + 30_000;
    const wait = window.setInterval(() => {
      if (loggedInAndReady()) {
        window.clearInterval(wait);
        toggle();
      } else if (Date.now() > deadline) window.clearInterval(wait);
    }, 500);
  });
}
