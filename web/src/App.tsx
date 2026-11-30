import { w, type WordKey } from './words';
import { Bug, ChartColumn, Clapperboard, MonitorSmartphone, History, ListTodo, Minus, Pin, PinOff, Settings as Gear, Timer, Users, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { hostStart, isDesktop, platformInfo, windowAction } from './platform';
import { featureOn, setSettings, useSettings } from './settings';
import { currentProjectId, startPolling, useStore } from './store';
import { startAutoNotes } from './notes';
import { startDesktop } from './desktop';
import { installUpdate, startUpdateChecks, useUpdates } from './updates';
import { startBoardSync } from './board';
import { startTimelapse, useTimelapse } from './timelapse';
import { startPomodoro } from './pomodoro';
import { startTodoSync } from './todos';
import { startArtReminders } from './art';
import { saveClip, startClips, useClips } from './clips';
import { startUnity, useUnityLive } from './unity';
import { startJamChecks } from './jam';
import { BugReportModal } from './views/BugReport';
import { resolvePrompt, startTracker, useTracker } from './tracker';
import { Modal } from './ui';
import { catInfo, dur } from './util';
import { HistoryView } from './views/HistoryView';
import { Login } from './views/Login';
import { PresetPicker } from './views/PresetPicker';
import { RecordingsView } from './views/Recordings';
import { ScreenTimeView } from './views/ScreenTime';
import { SettingsView } from './views/SettingsView';
import { StatsView } from './views/StatsView';
import { TasksView } from './views/TasksView';
import { TeamView } from './views/TeamView';
import { TimerView } from './views/TimerView';

type Tab = 'settings' | 'timer' | 'history' | 'tasks' | 'stats' | 'team' | 'recordings' | 'screenTime';
const TAB_WORDS: Record<Tab, WordKey> = { settings: 'settings', timer: 'timer', history: 'devlog', tasks: 'tasks', stats: 'stats', team: 'team', recordings: 'recordings', screenTime: 'screenTime' };
const TABS: { id: Tab; icon: typeof Timer; label: string }[] = [
  { id: 'settings', icon: Gear, label: 'Settings' },
  { id: 'timer', icon: Timer, label: 'Timer' },
  { id: 'history', icon: History, label: 'Devlog' },
  { id: 'tasks', icon: ListTodo, label: 'Tasks' },
  { id: 'stats', icon: ChartColumn, label: 'Stats' },
  { id: 'team', icon: Users, label: 'Team & projects' },
  { id: 'recordings', icon: Clapperboard, label: 'Recordings' },
  { id: 'screenTime', icon: MonitorSmartphone, label: 'Screen time' },
];

function hexToRgb(hex: string) {
  const n = parseInt(hex.replace('#', ''), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

export default function App() {
  const s = useSettings();
  const st = useStore();
  const tr = useTracker();
  const up = useUpdates();
  const tl = useTimelapse();
  const clips = useClips();
  const unity = useUnityLive();
  const [tab, setTab] = useState<Tab>('timer');
  const [pinned, setPinned] = useState(false);
  const [bugOpen, setBugOpen] = useState(false);
  const [version, setVersion] = useState('');

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = s.theme;
    root.style.setProperty('--accent-rgb', hexToRgb(s.accent));
    root.style.zoom = String(s.uiScale);
    root.dataset.timerFont = s.timerFont;
  }, [s.theme, s.accent, s.uiScale, s.timerFont]);

  useEffect(() => {
    platformInfo().then((i) => setVersion(i.version));
    startDesktop();
    startUpdateChecks();
    startBoardSync();
    startTimelapse();
    startTodoSync();
    startArtReminders();
    startClips();
    startUnity();
    startJamChecks();
    if (isDesktop && s.hostMode) void hostStart(s.hostPort).catch(() => {});
  }, []);

  useEffect(() => {
    if (st.token) {
      startPolling();
      startTracker();
      startPomodoro();
      startAutoNotes();
    }
  }, [st.token]);

  const project = st.projects.find((p) => p.id === currentProjectId());
  const r = tr.running;
  let statusText = 'Not tracking';
  let dotCls = '';
  if (r) {
    statusText = `Tracking ${catInfo(r.category).label}${r.note ? ` · ${r.note}` : ''}`;
    dotCls = 'on';
  } else if (tr.paused) {
    statusText = tr.paused.reason === 'focus' ? 'Paused — not in a work app' : 'Paused — away';
    dotCls = 'warn';
  }

  return (
    <div className="app">
      <header className="titlebar" data-tauri-drag-region>
        <div className="tabs" data-tauri-drag-region>
          {st.token &&
            TABS.filter((t) => (t.id !== 'recordings' && t.id !== 'screenTime') || featureOn(s, t.id)).map((t) => (
              <button key={t.id} className={`iconbtn ${tab === t.id ? 'active' : ''}`} title={w(TAB_WORDS[t.id])} aria-label={w(TAB_WORDS[t.id])} onClick={() => setTab(t.id)}>
                <t.icon size={19} />
              </button>
            ))}
        </div>
        <div className="title" data-tauri-drag-region>
          Logbook{project && st.projects.length > 1 ? <span className="dim" style={{ fontWeight: 600 }}> · {project.name}</span> : ''}
        </div>
        <div className="winbtns" data-tauri-drag-region>
          {st.token && (
            <button className="iconbtn" title="Report a bug in Logbook" aria-label="Report a bug" onClick={() => setBugOpen(true)}>
              <Bug size={17} />
            </button>
          )}
          {isDesktop && (
            <>
              <button
                className="iconbtn"
                title={pinned ? 'Unpin' : 'Keep on top'}
                onClick={() => {
                  void windowAction(pinned ? 'unpin' : 'pin');
                  setPinned(!pinned);
                }}
              >
                {pinned ? <PinOff size={17} /> : <Pin size={17} />}
              </button>
              <button className="iconbtn" title="Minimize" onClick={() => windowAction('minimize')}>
                <Minus size={18} />
              </button>
              <button className="iconbtn close" title="Close to tray (keeps tracking)" onClick={() => windowAction('close')}>
                <X size={18} />
              </button>
            </>
          )}
        </div>
      </header>

      {st.token && st.loaded && !s.presetChosen && <PresetPicker />}
      {!st.token ? (
        <main className="main flush">
          <div style={{ flex: 1 }}>
            <Login />
          </div>
        </main>
      ) : tab === 'settings' ? (
        <main className="main flush">
          <SettingsView />
        </main>
      ) : (
        <main className="main">
          {tab === 'recordings' && <RecordingsView />}
          {tab === 'screenTime' && <ScreenTimeView />}
          {tab === 'timer' && <TimerView />}
          {tab === 'history' && <HistoryView />}
          {tab === 'tasks' && <TasksView goTimer={() => setTab('timer')} />}
          {tab === 'stats' && <StatsView />}
          {tab === 'team' && <TeamView />}
        </main>
      )}

      <footer className="statusbar">
        <div className="left">
          <i className={`dot ${dotCls}`} />
          <span>{st.token ? statusText : 'Not logged in'}</span>
        </div>
        <div className="right">
          {st.token && (
            <span title={st.error ?? ''} style={{ color: st.online ? undefined : 'var(--danger)' }}>
              {st.online ? (st.pending ? `Syncing ${st.pending}…` : 'Synced') : `Offline${st.pending ? ` · ${st.pending} waiting` : ''}`}
            </span>
          )}
          {st.token && st.rejected.length > 0 && (
            <span title="The server refused some changes. See Settings → Server." style={{ color: 'var(--danger)' }}>
              {st.rejected.length} not saved
            </span>
          )}
          <span className="zoom">
            <button onClick={() => setSettings({ uiScale: Math.max(0.7, +(s.uiScale - 0.05).toFixed(2)) })}>−</button>
            {Math.round(s.uiScale * 100)}%
            <button onClick={() => setSettings({ uiScale: Math.min(1.6, +(s.uiScale + 0.05).toFixed(2)) })}>+</button>
          </span>
          {unity.playing && (
            <span className="unity-play" title="Unity is in play mode; it counts as Testing (Settings → Unity)">
              ▶ Play mode
            </span>
          )}
          {clips.status?.running && (
            <button className="clip-pill" disabled={clips.saving} onClick={() => void saveClip()} title={`Instant replay keeps the last ${clips.status.seconds} seconds. Click (or use the clip key) to save them. Settings → Clips`}>
              {clips.saving ? 'Saving…' : `● Clip that (${clips.status.seconds}s)`}
            </button>
          )}
          {tl.capturing && (
            <span className="tl-rec" title="Timelapse is taking screenshots while you work (Settings → Tracking → Timelapse)">
              ● Timelapse
            </span>
          )}
          {up.info?.available && up.phase !== 'failed' && (
            <button className="update-pill" disabled={up.phase === 'updating'} onClick={() => void installUpdate()} title="Installs the new version. Logbook closes and reopens in a few seconds; a running timer keeps going.">
              {up.phase === 'updating' ? 'Updating… Logbook will reopen' : `Update to v${up.info.latest}`}
            </button>
          )}
          {up.phase === 'failed' && (
            <span className="err" title={up.error ?? ''}>
              Update didn’t finish — see Settings → About
            </span>
          )}
          <span>v{version}</span>
        </div>
      </footer>

      {bugOpen && <BugReportModal onClose={() => setBugOpen(false)} />}
      {tr.prompt && (
        <Modal title="Welcome back" onClose={() => resolvePrompt('stop')}>
          <p className="desc">
            You were away for <b>{dur(tr.prompt.awayMs)}</b>
            {tr.prompt.last ? <> while tracking {catInfo(tr.prompt.last.category).label.toLowerCase()}</> : null}. That time was cut out. What now?
          </p>
          <div className="stack" style={{ gap: 8 }}>
            <button className="btn primary" style={{ justifyContent: 'center', padding: 10 }} onClick={() => resolvePrompt('resume')}>
              Keep going (start a new session)
            </button>
            {tr.prompt.last && (
              <button className="btn" style={{ justifyContent: 'center', padding: 10 }} onClick={() => resolvePrompt('count')}>
                I was still working — count the break
              </button>
            )}
            <button className="btn" style={{ justifyContent: 'center', padding: 10 }} onClick={() => resolvePrompt('stop')}>
              I'm done for now
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
