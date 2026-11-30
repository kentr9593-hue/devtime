import { AppWindow, Boxes, Bug, ExternalLink, Film, FolderGit2, GitBranch, MessageSquare, Info, LogOut, Plus, RefreshCw, Server, SunMedium, Timer, Trash2, User } from 'lucide-react';
import { connectGithub, lastAutoNoteError, runAutoNotes } from '../notes';
import { useEffect, useState } from 'react';
import { autostartGet, autostartSet, backupNow, boardFind, backupRestore, backupsList, backupsOpenFolder, folderInfo, hostStart, hostStatus, isDesktop, openUrl, platformInfo, timelapseDays, timelapseDelete, timelapseMakeVideo, timelapseOpen, timelapseStatus, uninstallApp, uninstallPreview, type BackupInfo, type FolderInfo, type HostStatus, type PlatformInfo, type TimelapseDay, type TimelapseStatus, type UninstallPreview } from '../platform';
import { hotkeyLabel, hotkeyStatus } from '../desktop';
import { InstallHelp } from '../installs';
import { BugReportsPage } from './BugReport';
import { syncBoard, useBoardSync } from '../board';
import { syncTodos, useTodoSync } from '../todos';
import { scanArt, useStaleExports } from '../art';
import { useTimelapse } from '../timelapse';
import { refreshStatus as refreshClips, useClips } from '../clips';
import { UNITY_PACKAGE_URL, useUnityStatus } from '../unity';
import { checkNow, installUpdate, useUpdates } from '../updates';
import { ACCENTS, DEFAULT_CLIP_HOTKEY, DEFAULT_HOTKEY, DEFAULT_RULES, setSettings, useSettings, type OnReturn, type TimerFont } from '../settings';
import { api, currentProjectId, dismissRejected, flushOutbox, logout, mutate, refresh, serverUrl, updateMe, useStore } from '../store';
import { endForQuit, matchProject, projectWords, useTracker } from '../tracker';
import { CatSelect, CopyCommand, NumField, OnOff, Panel, Seg } from '../ui';
import { catInfo, dur } from '../util';

/** Downloads the newest Windows installer and runs it (also used to update). */
const WINDOWS_INSTALL = 'irm https://github.com/kentr9593-hue/devtime/releases/latest/download/Devtime-setup.exe -OutFile "$env:TEMP\\Devtime-setup.exe"; Start-Process "$env:TEMP\\Devtime-setup.exe"';

/** Adds the "Clip that" key (Super + Alt + C) to the Hyprland config (only once), then reloads it. */
const HYPRLAND_CLIP = "grep -qs 'devtime --clip' ~/.config/hypr/hyprland.conf || printf '\\nbind = SUPER ALT, C, exec, devtime --clip\\n' >> ~/.config/hypr/hyprland.conf; hyprctl reload";

/** Adds the start/stop key and start-at-login lines to the Hyprland config (only once), then reloads it. */
const HYPRLAND_SETUP = "grep -qs 'devtime --toggle' ~/.config/hypr/hyprland.conf || printf '\\nbind = SUPER ALT, T, exec, devtime --toggle\\nexec-once = devtime --hidden\\n' >> ~/.config/hypr/hyprland.conf; hyprctl reload";

type Page = 'account' | 'tracking' | 'apps' | 'projects' | 'unity' | 'clips' | 'github' | 'discord' | 'server' | 'appearance' | 'bugs' | 'about';

export function SettingsView() {
  const [page, setPage] = useState<Page>('tracking');
  const pages: { id: Page; label: string; icon: typeof User }[] = [
    { id: 'tracking', label: 'Tracking', icon: Timer },
    { id: 'apps', label: 'Focus apps', icon: AppWindow },
    { id: 'projects', label: 'Projects', icon: FolderGit2 },
    { id: 'unity', label: 'Unity', icon: Boxes },
    { id: 'clips', label: 'Clips', icon: Film },
    { id: 'github', label: 'GitHub & notes', icon: GitBranch },
    { id: 'discord', label: 'Discord', icon: MessageSquare },
    { id: 'account', label: 'Account', icon: User },
    { id: 'server', label: 'Server', icon: Server },
    { id: 'appearance', label: 'Appearance', icon: SunMedium },
    { id: 'bugs', label: 'Bug reports', icon: Bug },
    { id: 'about', label: 'About', icon: Info },
  ];
  return (
    <>
      <nav className="sidebar">
        {pages.map((p) => (
          <button key={p.id} className={page === p.id ? 'on' : ''} onClick={() => setPage(p.id)}>
            <p.icon size={18} />
            {p.label}
          </button>
        ))}
      </nav>
      <div className="sidepane">
        <div className="stack">
          {page === 'tracking' && <Tracking />}
          {page === 'apps' && <Apps />}
          {page === 'projects' && <ProjectFolders />}
          {page === 'unity' && <UnityPage />}
          {page === 'clips' && <ClipsPage />}
          {page === 'github' && <GithubNotes />}
          {page === 'discord' && <DiscordSettings />}
          {page === 'bugs' && <BugReportsPage />}
          {page === 'account' && <Account />}
          {page === 'server' && <ServerPage />}
          {page === 'appearance' && <Appearance />}
          {page === 'about' && <About />}
        </div>
      </div>
    </>
  );
}

function Row({ k, sub, children }: { k: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="setrow">
      <div className="k">
        {k}
        {sub && <small>{sub}</small>}
      </div>
      <div className="row">{children}</div>
    </div>
  );
}

function usePlatformInfo() {
  const [info, setInfo] = useState<PlatformInfo | null>(null);
  const recheck = () => void platformInfo().then(setInfo);
  useEffect(recheck, []);
  return [info, recheck] as const;
}

function Tracking() {
  const s = useSettings();
  const tr = useTracker();
  const [info, recheck] = usePlatformInfo();
  const missing = info?.missing ?? [];
  return (
    <>
      <Panel title="Auto tracking">
        <Row k="Mode" sub="Off = fully manual. Idle = pause when you stop touching the computer. Focus app = also start/stop based on which app is in front.">
          <Seg
            value={s.mode}
            onChange={(mode) => setSettings({ mode })}
            options={[
              { v: 'manual', label: 'Off' },
              { v: 'idle', label: 'Idle' },
              { v: 'focus', label: 'Focus app' },
            ]}
          />
        </Row>
        {isDesktop && (
          <Row
            k="Switch category by app"
            sub={
              s.mode === 'focus'
                ? 'Focus app mode already does this.'
                : 'While you track, the category follows the app in front, using the list in Focus apps (Unity → Code, Aseprite → Art…). Browsers, Discord and other apps not on that list keep the current category.'
            }
          >
            {s.mode === 'focus' ? <b className="dim">always on</b> : <OnOff value={s.autoCategory} onChange={(autoCategory) => setSettings({ autoCategory })} />}
          </Row>
        )}
        {isDesktop && (
          <Row k="Switch project by window" sub="When a work app’s window title names one of your projects (its name, its folder’s name, or words you add under Settings → Projects), Devtime switches to that project. A running session is split so each part counts for its project.">
            <OnOff value={s.autoProject} onChange={(autoProject) => setSettings({ autoProject })} />
          </Row>
        )}
        {isDesktop && (
          <Row k="Task from git branch" sub="When you check out a branch like feature/mining-laser in a project’s folder, the task “Mining laser” is picked. Set each project’s folder under Settings → Projects.">
            <OnOff value={s.autoTask} onChange={(autoTask) => setSettings({ autoTask })} />
          </Row>
        )}
        {isDesktop && (
          <Row k="Note open scenes and files" sub="Adds the scenes and files you had open in work apps (MiningLaser.cs, SampleScene, ship.aseprite) to each session in the Devlog. Read from window titles only.">
            <OnOff value={s.autoWorkedOn} onChange={(autoWorkedOn) => setSettings({ autoWorkedOn })} />
          </Row>
        )}
        {isDesktop && ((s.mode !== 'focus' && s.autoCategory) || s.autoProject) && (
          <Row k="Switch after" sub="How long an app has to stay in front before the category or project changes. The switch counts from when you opened the app. Keeps a quick mouse pass over a window (focus-follows-mouse on Hyprland) from changing it.">
            <NumField value={s.autoCategorySeconds} min={0} max={600} step={5} unit="sec" onChange={(autoCategorySeconds) => setSettings({ autoCategorySeconds })} />
          </Row>
        )}
        <Row k="Idle after" sub="No keyboard or mouse input for this long pauses the timer. The idle stretch is cut out of your time.">
          <NumField value={s.idleMinutes} min={1} max={120} unit="min" onChange={(idleMinutes) => setSettings({ idleMinutes })} />
        </Row>
        <Row k="When you come back" sub="What happens on your first input after an idle pause or after the computer sleeps.">
          <Seg<OnReturn>
            value={s.onReturn}
            onChange={(onReturn) => setSettings({ onReturn })}
            options={[
              { v: 'ask', label: 'Ask me' },
              { v: 'resume', label: 'Resume' },
              { v: 'stay', label: 'Stay paused' },
            ]}
          />
        </Row>
        <Row k="Shortest session kept" sub="Sessions shorter than this are thrown away (misclicks).">
          <NumField value={s.minSessionSeconds} min={0} max={600} unit="sec" onChange={(minSessionSeconds) => setSettings({ minSessionSeconds })} />
        </Row>
        {isDesktop && (
          <Row k="Timer in menu bar / tray" sub="Shows the running time next to the tray icon (macOS and some Linux bars).">
            <OnOff value={s.trayTimer} onChange={(trayTimer) => setSettings({ trayTimer })} />
          </Row>
        )}
      </Panel>
      {isDesktop && info && <Desktop info={info} />}
      <Panel title="Reminders">
        <Row k="Timer is off" sub="A notification when a work app from Focus apps (Unity, Aseprite…) has been in front this long and you aren't tracking.">
          <NumField value={s.remindTimerOffMinutes} min={1} max={60} unit="min" onChange={(remindTimerOffMinutes) => setSettings({ remindTimerOffMinutes })} />
          <OnOff value={s.remindTimerOff} onChange={(remindTimerOff) => setSettings({ remindTimerOff })} />
        </Row>
        <Row k="Take a break" sub="A nudge after this long tracking without a break.">
          <NumField value={s.breakMinutes} min={15} max={480} step={5} unit="min" onChange={(breakMinutes) => setSettings({ breakMinutes })} />
          <OnOff value={s.breakReminder} onChange={(breakReminder) => setSettings({ breakReminder })} />
        </Row>
        {!isDesktop && <p className="desc">Reminders only work in the desktop app.</p>}
        {info && missing.includes('notifications') && (s.remindTimerOff || s.breakReminder) && <InstallHelp id="notifications" info={info} onRecheck={recheck} />}
      </Panel>
      <Panel title="Pomodoro" right={<OnOff value={s.pomodoro} onChange={(pomodoro) => setSettings({ pomodoro })} />}>
        <p className="desc">Work in focus blocks with short breaks in between. The Timer page and the tray show the countdown, and you get a notification when it’s time for a break and when it’s over.</p>
        <Row k="Focus block">
          <NumField value={s.pomoWork} min={5} max={120} step={5} unit="min" onChange={(pomoWork) => setSettings({ pomoWork })} />
        </Row>
        <Row k="Break">
          <NumField value={s.pomoBreak} min={1} max={30} unit="min" onChange={(pomoBreak) => setSettings({ pomoBreak })} />
        </Row>
        <Row k="Long break" sub="Instead of a normal break after every few focus blocks.">
          <NumField value={s.pomoLong} min={5} max={60} step={5} unit="min" onChange={(pomoLong) => setSettings({ pomoLong })} />
          <NumField value={s.pomoLongEvery} min={2} max={8} unit="blocks" onChange={(pomoLongEvery) => setSettings({ pomoLongEvery })} />
        </Row>
        <Row k="Pause the timer during breaks" sub="Breaks don’t count as work time, and the timer starts again when the break ends. Off = breaks are only reminders.">
          <OnOff value={s.pomoAutoPause} onChange={(pomoAutoPause) => setSettings({ pomoAutoPause })} />
        </Row>
      </Panel>
      {isDesktop && info && <TimelapsePanel info={info} />}
      <Panel title="Detection status">
        {!isDesktop ? (
          <p className="desc">You're using the browser version, which can't see keyboard/mouse activity. Auto tracking needs the desktop app.</p>
        ) : (
          <>
            <Row k="Idle detection" sub={info?.idle_method ?? 'checking…'}>
              <b className={tr.idleSec === null ? 'dim' : 'ok'}>{tr.idleSec === null ? (s.mode === 'manual' ? 'off' : 'not available') : `idle ${Math.round(tr.idleSec)}s`}</b>
            </Row>
            <Row k="Focused app" sub={info?.focus_method ?? 'checking…'}>
              <b className={tr.app ? 'ok' : 'dim'}>{s.mode !== 'focus' && !s.autoCategory && !s.autoProject && !s.autoWorkedOn ? 'only checked when an option above uses it' : (tr.app ?? 'unknown')}</b>
            </Row>
            {info && s.mode !== 'manual' && missing.includes('xprintidle') && <InstallHelp id="xprintidle" info={info} onRecheck={recheck} />}
            {info && (s.mode === 'focus' || s.autoCategory) && missing.includes('xdotool') && <InstallHelp id="xdotool" info={info} onRecheck={recheck} />}
            {info?.os === 'linux' && (
              <p className="desc">
                Hyprland/Sway/KDE use the Wayland idle protocol, X11 needs <code className="kbd">xprintidle</code>. Focused app uses <code className="kbd">hyprctl</code> on Hyprland. On Hyprland with focus-follows-mouse, Idle mode with Switch category by app is the better pick.
              </p>
            )}
          </>
        )}
      </Panel>
    </>
  );
}

function Desktop({ info }: { info: PlatformInfo }) {
  const s = useSettings();
  const [login, setLogin] = useState<boolean | null>(null);
  const [key, setKey] = useState(s.hotkey);
  const [err, setErr] = useState('');
  const [, force] = useState(0);
  useEffect(() => {
    autostartGet().then(setLogin);
  }, []);
  const saveKey = (k: string) => {
    setSettings({ hotkey: k.trim() });
    setTimeout(() => force((n) => n + 1), 400); // show the registration result
  };
  const wayland = !!info.wayland;
  return (
    <Panel title="Desktop">
      <Row k="Open at login" sub="Starts Devtime hidden in the menu bar / tray when you log in, so auto tracking is always on.">
        {info.hyprland ? (
          <span className="dim">Hyprland: use the command below</span>
        ) : (
          <OnOff
            value={!!login}
            onChange={(on) =>
              autostartSet(on)
                .then((v) => {
                  setLogin(v);
                  setErr('');
                })
                .catch((e) => setErr(String(e)))
            }
          />
        )}
      </Row>
      <Row k="Start/stop hotkey" sub={wayland ? (info.hyprland ? 'Wayland doesn\'t let apps grab keys. The command below sets Super + Alt + T up in Hyprland instead.' : 'Wayland doesn\'t let apps grab keys. In your desktop\'s keyboard shortcut settings, add a shortcut that runs the command below.') : `Works from any app. Right now: ${s.hotkey ? hotkeyLabel(s.hotkey, info.os) : 'off'}. Leave empty to turn it off.`}>
        {!wayland && (
          <>
            <input className="field" style={{ width: 210 }} value={key} placeholder={DEFAULT_HOTKEY} onChange={(e) => setKey(e.target.value)} />
            <button className="btn" disabled={key.trim() === s.hotkey} onClick={() => saveKey(key)}>
              Save
            </button>
            {s.hotkey !== DEFAULT_HOTKEY && (
              <button
                className="btn"
                onClick={() => {
                  setKey(DEFAULT_HOTKEY);
                  saveKey(DEFAULT_HOTKEY);
                }}
              >
                Default
              </button>
            )}
          </>
        )}
      </Row>
      {wayland && !info.hyprland && <CopyCommand text="devtime --toggle" />}
      {!wayland && !hotkeyStatus.ok && hotkeyStatus.message && <p className="err">Couldn't set that hotkey: {hotkeyStatus.message}. Another app may already use it. Format example: CmdOrCtrl+Alt+Shift+T</p>}
      {info.hyprland && (
        <>
          <p className="desc">Hyprland setup: copy this, paste it into Terminal and press Enter. It adds two lines to your Hyprland config (only if they aren't there yet) and reloads it. After that, Super + Alt + T starts/stops the timer, and Devtime starts hidden when you log in.</p>
          <CopyCommand text={HYPRLAND_SETUP} />
        </>
      )}
      {err && <p className="err">{err}</p>}
    </Panel>
  );
}

function Apps() {
  const s = useSettings();
  const tr = useTracker();
  const rules = s.focusRules;
  const update = (i: number, patch: Partial<(typeof rules)[number]>) => setSettings({ focusRules: rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return (
    <Panel
      title="Focus apps"
      right={
        <button className="btn" onClick={() => setSettings({ focusRules: DEFAULT_RULES })}>
          <RefreshCw size={14} /> Defaults
        </button>
      }
    >
      <p className="desc">
        In Focus app mode, or with Switch category by app turned on (Settings → Tracking), when the app in front has a name containing one of these, time is tracked under that category. Top rule wins. {tr.app && <>Right now the focused app is <b>{tr.app}</b>.</>}
      </p>
      <Row k="Grace period" sub="How long you can be in a non-work app (browser, Discord…) before auto tracking pauses.">
        <NumField value={s.focusGraceSeconds} min={0} max={1800} unit="sec" onChange={(focusGraceSeconds) => setSettings({ focusGraceSeconds })} />
      </Row>
      <div className="list" style={{ marginTop: 8 }}>
        {rules.map((r, i) => (
          <div className="item" key={i}>
            <input className="field" style={{ flex: 1 }} value={r.match} placeholder="App name contains…" onChange={(e) => update(i, { match: e.target.value })} />
            <CatSelect value={r.category} onChange={(category) => update(i, { category })} />
            <button className="iconbtn small" onClick={() => setSettings({ focusRules: rules.filter((_, j) => j !== i) })} aria-label="Remove">
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn" onClick={() => setSettings({ focusRules: [...rules, { match: tr.app ?? '', category: 'code' }] })}>
          <Plus size={15} /> Add {tr.app ? `“${tr.app}”` : 'rule'}
        </button>
      </div>
    </Panel>
  );
}

/** Per project, on this computer: its folder (for the git branch) and words that identify its windows. */
function ProjectFolders() {
  const s = useSettings();
  const st = useStore();
  const tr = useTracker();
  const cur = currentProjectId();
  return (
    <Panel title="Projects on this computer">
      <p className="desc">
        Tell Devtime where each project lives on this computer. The folder is used for <b>Task from git branch</b>, and its name (plus any extra words) for <b>Switch project by window</b>. These
        settings are only for this computer.
      </p>
      <Row k="Sync with task board" sub="Keeps an Obsidian Kanban board (like GDD/09 Tasks/Board.md) and Devtime’s tasks in step: new cards become tasks, moving a card moves the task, and finishing a task moves its card to Done. Set the board file per project below.">
        <OnOff value={s.boardSync} onChange={(boardSync) => setSettings({ boardSync })} />
      </Row>
      <Row k="TODO comments become tasks" sub="TODO, FIXME, HACK and BUG comments in the project’s code (e.g. // TODO: tune laser overheating) show up as tasks with their file and line. Delete the comment and the task is marked done. FIXME and BUG go under Testing.">
        <OnOff value={s.todoSync} onChange={(todoSync) => setSettings({ todoSync })} />
      </Row>
      <Row k="Remind me to re-export art" sub="While you track Art, a notification when an .aseprite/.psd/.kra/.blend file you edited is newer than its exported .png/.gif/.fbx.">
        <OnOff value={s.staleExportReminder} onChange={(staleExportReminder) => setSettings({ staleExportReminder })} />
      </Row>
      {st.projects.length === 0 && <p className="dim">No projects yet.</p>}
      {st.projects.map((p) => (
        <ProjectFolderRow key={p.id} id={p.id} name={p.name} current={p.id === cur} folder={s.projectFolders[p.id] ?? ''} words={s.projectWords[p.id] ?? ''} branch={p.id === cur ? tr.branch : null} matchWords={projectWords(p)} />
      ))}
      <ScanStatus />
      {tr.app && (
        <p className="desc" style={{ marginTop: 10 }}>
          Window in front right now: <b>{tr.app}</b>
          {matchProject(tr.app) ? <> → <b>{st.projects.find((p) => p.id === matchProject(tr.app))?.name}</b></> : ' (no project)'}
        </p>
      )}
    </Panel>
  );
}

function ProjectFolderRow(props: { id: string; name: string; current: boolean; folder: string; words: string; branch: string | null; matchWords: string[] }) {
  const s = useSettings();
  const [folder, setFolder] = useState(props.folder);
  const [words, setWords] = useState(props.words);
  const [info, setInfo] = useState<FolderInfo | null>(null);
  useEffect(() => {
    const t = setTimeout(() => void folderInfo(folder).then(setInfo), 300);
    return () => clearTimeout(t);
  }, [folder]);
  const save = () => setSettings({ projectFolders: { ...s.projectFolders, [props.id]: folder.trim() }, projectWords: { ...s.projectWords, [props.id]: words.trim() } });
  const status = !folder.trim()
    ? { cls: 'dim', text: 'No folder set' }
    : !info
      ? { cls: 'dim', text: 'Checking…' }
      : !info.exists
        ? { cls: 'err', text: 'Folder not found' }
        : !info.is_git
          ? { cls: 'dim', text: 'Found, but it isn’t a git repo (no branch to read)' }
          : { cls: 'ok', text: info.branch ? `Git repo · on branch ${info.branch}` : 'Git repo · no branch checked out' };
  return (
    <div className="projfolder">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <b>{props.name}</b>
        {props.current && <span className="badge" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>current</span>}
      </div>
      <label className="dim small">Folder</label>
      <input className="field" value={folder} placeholder={`~/${props.name.replace(/\s+/g, '-')}`} onChange={(e) => setFolder(e.target.value)} onBlur={save} />
      <span className={`small ${status.cls}`}>{status.text}</span>
      <BoardPicker id={props.id} folder={folder} current={props.current} />
      <label className="dim small">Extra window words (optional, comma-separated)</label>
      <input className="field" value={words} placeholder="e.g. AsteroidMiner, AM" onChange={(e) => setWords(e.target.value)} onBlur={save} />
      <span className="dim small">Windows match when their title contains: {props.matchWords.length ? props.matchWords.join(', ') : '—'} (spaces, dashes and capitals ignored)</span>
    </div>
  );
}

/** Current project: TODO scan result and art files that need re-exporting. */
function ScanStatus() {
  const todo = useTodoSync();
  const art = useStaleExports();
  const st = useStore();
  const pid = currentProjectId();
  const s = useSettings();
  const folder = pid ? s.projectFolders[pid] : '';
  useEffect(() => {
    if (folder) void scanArt();
  }, [folder]);
  if (!folder) return null;
  const stale = art.list.filter((x) => x.export);
  const never = art.list.filter((x) => !x.export);
  const gap = (x: { source_changed: number; exported: number | null }) => {
    const m = Math.round((x.source_changed - (x.exported ?? x.source_changed)) / 60_000);
    return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)} days`;
  };
  return (
    <div className="projfolder">
      <b>{st.projects.find((p) => p.id === pid)?.name}: code and art</b>
      <div className="row between">
        <span className={`small ${todo.error ? 'err' : 'dim'}`}>
          {todo.error ? todo.error : todo.lastScan ? `${todo.found} TODO comments in the code · scanned ${new Date(todo.lastScan).toLocaleTimeString()}${todo.lastChange ? ` · last change: ${todo.lastChange}` : ''}` : 'TODO comments: not scanned yet'}
        </span>
        <button className="btn" onClick={() => void syncTodos(true)}>
          Scan now
        </button>
      </div>
      <div className="row between" style={{ marginTop: 6 }}>
        <span className="small">{stale.length ? <b className="err">{stale.length} art file{stale.length === 1 ? '' : 's'} changed since the last export</b> : <span className="ok">All exported art is up to date</span>}{never.length ? <span className="dim"> · {never.length} never exported</span> : null}</span>
        <button className="btn" onClick={() => void scanArt()}>
          Check art
        </button>
      </div>
      {stale.slice(0, 8).map((x) => (
        <div key={x.source} className="dim small mono">
          {x.source} → {x.export} (edited {gap(x)} after it was exported)
        </div>
      ))}
    </div>
  );
}

function BoardPicker({ id, folder, current }: { id: string; folder: string; current: boolean }) {
  const s = useSettings();
  const sync = useBoardSync();
  const [rel, setRel] = useState(s.projectBoards[id] ?? '');
  const [found, setFound] = useState<string[] | null>(null);
  const save = (v: string) => {
    setRel(v);
    setSettings({ projectBoards: { ...s.projectBoards, [id]: v.trim() } });
  };
  const status = !rel.trim()
    ? null
    : !current
      ? { cls: 'dim', text: 'Syncs while this is the current project.' }
      : sync.error
        ? { cls: 'err', text: sync.error }
        : sync.lastSync
          ? { cls: 'ok', text: `${sync.cards} cards · synced ${new Date(sync.lastSync).toLocaleTimeString()}${sync.lastChange ? ` · last change: ${sync.lastChange}` : ''}` }
          : { cls: 'dim', text: 'Waiting for the first sync…' };
  return (
    <>
      <label className="dim small">Task board file (inside the folder, optional)</label>
      <div className="row">
        <input className="field" style={{ flex: 1 }} value={rel} placeholder="Docs/GDD/09 Tasks/Board.md" onChange={(e) => setRel(e.target.value)} onBlur={() => save(rel)} />
        <button className="btn" disabled={!folder.trim()} onClick={() => void boardFind(folder).then(setFound)}>
          Find
        </button>
        {current && rel.trim() && (
          <button className="btn" onClick={() => void syncBoard(true)}>
            Sync now
          </button>
        )}
      </div>
      {found && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {found.length === 0 ? (
            <span className="dim small">No Kanban boards found in that folder.</span>
          ) : (
            found.map((f) => (
              <button
                key={f}
                className="btn"
                onClick={() => {
                  save(f);
                  setFound(null);
                }}
              >
                {f}
              </button>
            ))
          )}
        </div>
      )}
      {status && <span className={`small ${status.cls}`}>{status.text}</span>}
    </>
  );
}

function TimelapsePanel({ info }: { info: PlatformInfo }) {
  const s = useSettings();
  const tl = useTimelapse();
  const [status, setStatus] = useState<TimelapseStatus | null>(null);
  const [days, setDays] = useState<TimelapseDay[]>([]);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => {
    void timelapseStatus().then(setStatus).catch(() => {});
    void timelapseDays().then(setDays).catch(() => {});
  };
  useEffect(load, [tl.frames]);
  const video = async (day: string) => {
    setBusy(day);
    setMsg(null);
    try {
      await timelapseMakeVideo(day);
      setMsg({ ok: true, text: `Video saved: ${day}.mp4` });
    } catch (e) {
      setMsg({ ok: false, text: String(e) });
    }
    setBusy('');
    load();
  };
  return (
    <Panel title="Timelapse" right={<OnOff value={s.timelapse} onChange={(timelapse) => setSettings({ timelapse })} />}>
      <p className="desc">
        Takes a screenshot every so often while the timer runs and a work app from Focus apps is in front, never while you’re in a browser or away. Each day becomes a short video. Everything stays in
        a folder on this computer. While it’s taking screenshots, the bottom bar shows <span className="tl-rec">● Timelapse</span>.
      </p>
      {status?.missing === 'unsupported' && <p className="err">Timelapse doesn’t work on this desktop yet (it supports Hyprland, Sway, X11, Mac and Windows).</p>}
      {status?.missing && status.missing !== 'unsupported' && <InstallHelp id={status.missing} info={info} onRecheck={load} />}
      {info.os === 'macos' && s.timelapse && <p className="desc">Mac: the first screenshot asks for <b>Screen Recording</b> permission for Devtime (System Settings → Privacy &amp; Security). Allow it, or the screenshots only show your wallpaper.</p>}
      <Row k="Every" sub="How often to take a screenshot while you work. 60 seconds makes 1 hour of work into a 6-second video.">
        <NumField value={s.timelapseSeconds} min={10} max={600} step={5} unit="sec" onChange={(timelapseSeconds) => setSettings({ timelapseSeconds })} />
      </Row>
      {tl.error && <p className="err">Last screenshot failed: {tl.error}</p>}
      {status && !status.ffmpeg && days.length > 0 && <InstallHelp id="ffmpeg" info={info} onRecheck={load} />}
      {msg && <p className={msg.ok ? 'ok' : 'err'}>{msg.text}</p>}
      {days.length > 0 && (
        <div className="list" style={{ marginTop: 8 }}>
          {days.map((d) => (
            <div className="item" key={d.day}>
              <div style={{ flex: 1 }}>
                <div>{new Date(`${d.day}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}</div>
                <div className="dim small">
                  {d.frames} screenshots · {(d.bytes / 1048576).toFixed(1)} MB{d.video ? ' · video made' : ''}
                </div>
              </div>
              {d.video && (
                <button className="btn" onClick={() => void timelapseOpen(`${d.day}.mp4`)}>
                  Play
                </button>
              )}
              <button className="btn" disabled={!!busy || !status?.ffmpeg || d.frames < 2} onClick={() => void video(d.day)}>
                {busy === d.day ? 'Making…' : d.video ? 'Remake video' : 'Make video'}
              </button>
              <button className="iconbtn small" aria-label="Delete" title="Delete this day’s screenshots and video" onClick={() => void timelapseDelete(d.day).then(load)}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="row" style={{ marginTop: 8 }}>
        <button className="btn" onClick={() => void timelapseOpen()}>
          Open folder
        </button>
      </div>
    </Panel>
  );
}

/** Discord updates for the current project (the host's server posts them; the project owner sets them up). */
function DiscordSettings() {
  const st = useStore();
  const project = st.projects.find((p) => p.id === currentProjectId());
  const isOwner = !!project && !!st.user && (project.owner_id === st.user.id || st.user.is_admin);
  const [hook, setHook] = useState(project?.discord_webhook ?? '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setHook(project?.discord_webhook ?? ''), [project?.id, project?.discord_webhook]);
  if (!project) return <Panel title="Discord"><p className="dim">No project selected.</p></Panel>;
  const tz = -new Date().getTimezoneOffset();
  const save = async (patch: Record<string, unknown>, ok?: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await mutate('PATCH', `/api/projects/${project.id}`, { ...patch, tz_offset: tz });
      if (ok) setMsg({ ok: true, text: ok });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    setBusy(false);
  };
  const test = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await mutate('POST', `/api/projects/${project.id}/discord/test`);
      setMsg({ ok: true, text: 'Sent! Check your Discord channel.' });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    setBusy(false);
  };
  const hours = Array.from({ length: 24 }, (_, h) => h);
  return (
    <>
    <Panel title={`Discord updates · ${project.name}`}>
      <p className="desc">
        Posts to a Discord channel when someone starts working (“🟢 Bob started working on {project.name}: Code · #6 Mining laser”), when they stop (“⚪ Bob stopped after 2h 15m”), and a summary of the
        day. Short breaks and switching categories don’t count as stopping. The host computer sends them, so it needs to be on.
      </p>
      {!isOwner ? (
        <p className={project.discord_set ? 'ok' : 'dim'}>{project.discord_set ? 'Discord updates are on for this project.' : 'Not set up. The project owner can turn this on in their Devtime.'}</p>
      ) : (
        <>
          <details className="howto" open={!project.discord_webhook}>
            <summary>How to get a webhook link (1 minute)</summary>
            <ol>
              <li>In Discord, right-click your server’s channel (e.g. #devlog) → <b>Edit Channel</b>.</li>
              <li>
                Go to <b>Integrations</b> → <b>Webhooks</b> → <b>New Webhook</b>.
              </li>
              <li>
                Click the new webhook, optionally rename it to “Devtime”, then click <b>Copy Webhook URL</b>.
              </li>
              <li>Paste it below and click Save. Anyone with the link can post to that channel, so don’t share it.</li>
            </ol>
          </details>
          <Row k="Webhook link">
            <input className="field" style={{ width: 300 }} value={hook} placeholder="https://discord.com/api/webhooks/…" onChange={(e) => setHook(e.target.value)} />
            <button className="btn primary" disabled={busy || hook.trim() === (project.discord_webhook ?? '')} onClick={() => void save({ discord_webhook: hook.trim() }, hook.trim() ? 'Saved. Click Send test to check it.' : 'Discord updates turned off.')}>
              Save
            </button>
            <button className="btn" disabled={busy || !project.discord_webhook} onClick={() => void test()}>
              Send test
            </button>
          </Row>
          <Row k="Start and stop" sub="A message when someone starts working and when they stop.">
            <OnOff value={project.discord_live ?? true} onChange={(v) => void save({ discord_live: v })} />
          </Row>
          <Row k="Daily summary" sub="Hours per person and category, plus finished tasks. Skipped on days nobody worked.">
            <select className="field" style={{ width: 110 }} value={project.discord_hour ?? 21} onChange={(e) => void save({ discord_hour: Number(e.target.value) })}>
              {hours.map((h) => (
                <option key={h} value={h}>
                  {new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' })}
                </option>
              ))}
            </select>
            <OnOff value={project.discord_daily ?? true} onChange={(v) => void save({ discord_daily: v })} />
          </Row>
        </>
      )}
      {msg && <p className={msg.ok ? 'ok' : 'err'}>{msg.text}</p>}
    </Panel>
    {isOwner && <BugChannel projectId={project.id} />}
    </>
  );
}

/** Discord bug reports channel → tasks (the host reads it with a bot). */
function BugChannel({ projectId }: { projectId: string }) {
  const st = useStore();
  const project = st.projects.find((p) => p.id === projectId)!;
  const [token, setToken] = useState('');
  const [channel, setChannel] = useState(project.discord_bug_channel ?? '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setChannel(project.discord_bug_channel ?? ''), [project.discord_bug_channel]);
  const save = async (patch: Record<string, unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await mutate('PATCH', `/api/projects/${projectId}`, patch);
      setMsg({ ok: true, text: ok });
      setToken('');
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    setBusy(false);
  };
  const [kind, detail] = (project.discord_bug_status ?? '').split(/\|(.*)/s);
  const on = !!project.discord_bot_set && !!project.discord_bug_channel;
  return (
    <Panel title="Bug reports channel → tasks" right={on ? <span className="chip">On</span> : undefined}>
      <p className="desc">
        Every message in a Discord channel you pick (like #bug-reports) becomes a Testing task, including reports from playtesters’ in-game F8 window. 👍 reactions on a report show up as votes on its task, and
        when you finish the task, Devtime replies “✅ Fixed” to the report so the person who found it knows. Replies to a report don’t make new tasks. The host computer checks the channel every minute.
      </p>
      <details className="howto" open={!on}>
        <summary>Set it up (5 minutes, once)</summary>
        <ol>
          <li>
            Go to{' '}
            <a href="#" onClick={(e) => { e.preventDefault(); void openUrl('https://discord.com/developers/applications'); }}>
              discord.com/developers/applications
            </a>{' '}
            → <b>New Application</b>, name it “Devtime”, and click Create.
          </li>
          <li>
            Open <b>Bot</b> on the left. Turn on <b>Message Content Intent</b> and save. Click <b>Reset Token</b>, copy the token and paste it below. (It’s a password for the bot: don’t share it. Devtime
            never shows it again.)
          </li>
          <li>
            Open <b>OAuth2</b> → <b>URL Generator</b>. Tick <b>bot</b>, then under Bot Permissions tick <b>View Channels</b>, <b>Read Message History</b> and <b>Send Messages</b>. Open the link at the bottom and
            add the bot to your server.
          </li>
          <li>
            In Discord: <b>User Settings</b> → <b>Advanced</b> → turn on <b>Developer Mode</b>. Then right-click your bug channel → <b>Copy Channel ID</b> and paste it below.
          </li>
        </ol>
        <p className="dim small">Only new messages count, starting from when you save. Older messages in the channel are left alone.</p>
      </details>
      <Row k="Bot token" sub={project.discord_bot_set ? 'A token is saved. Paste a new one to replace it.' : undefined}>
        <input className="field" type="password" style={{ width: 260 }} value={token} placeholder={project.discord_bot_set ? '•••••••• (saved)' : 'Paste the bot token'} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
        <button className="btn primary" disabled={busy || !token.trim()} onClick={() => void save({ discord_bot_token: token.trim() }, 'Token saved.')}>
          Save
        </button>
        {project.discord_bot_set && (
          <button className="btn" disabled={busy} onClick={() => void save({ discord_bot_token: '' }, 'Token removed. Reports are no longer read.')}>
            Remove
          </button>
        )}
      </Row>
      <Row k="Channel ID">
        <input className="field" style={{ width: 220 }} value={channel} placeholder="e.g. 1234567890123456789" onChange={(e) => setChannel(e.target.value.trim())} />
        <button className="btn primary" disabled={busy || channel === (project.discord_bug_channel ?? '')} onClick={() => void save({ discord_bug_channel: channel }, channel ? 'Channel saved. New messages there become tasks within a minute.' : 'Channel cleared.')}>
          Save
        </button>
      </Row>
      {on && kind === 'ok' && <p className="ok">Working. Last checked {new Date(Number(detail)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.</p>}
      {on && kind === 'err' && <p className="err">Problem: {detail}</p>}
      {on && !kind && <p className="dim">Saved. The host checks the channel within a minute.</p>}
      {msg && <p className={msg.ok ? 'ok' : 'err'}>{msg.text}</p>}
    </Panel>
  );
}

function Account() {
  const st = useStore();
  const [name, setName] = useState(st.user?.display_name ?? '');
  const [msg, setMsg] = useState('');
  return (
    <Panel title="Account">
      <Row k="Username" sub="Others add you to projects with this.">
        <code className="kbd">{st.user?.username}</code>
      </Row>
      <Row k="Display name">
        <input className="field" value={name} onChange={(e) => setName(e.target.value)} />
        <button
          className="btn"
          disabled={!name.trim() || name === st.user?.display_name}
          onClick={() =>
            updateMe({ display_name: name.trim() })
              .then(() => setMsg('Saved.'))
              .catch((e) => setMsg(e.message))
          }
        >
          Save
        </button>
      </Row>
      {msg && <p className="desc">{msg}</p>}
      <Row k="Log out" sub="Unsynced time stays on this device and uploads after you log back in.">
        <button className="btn danger" onClick={() => logout()}>
          <LogOut size={15} /> Log out
        </button>
      </Row>
    </Panel>
  );
}

function ServerPage() {
  const s = useSettings();
  const st = useStore();
  const [host, setHost] = useState<HostStatus | null>(null);
  const [url, setUrl] = useState(s.serverUrl);
  const [info, recheck] = usePlatformInfo();
  useEffect(() => {
    hostStatus().then(setHost);
    const i = window.setInterval(() => hostStatus().then(setHost), 4000);
    return () => window.clearInterval(i);
  }, []);
  const tailscale = host?.addresses.find((a) => a.startsWith('100.'));
  return (
    <>
      <Panel title="Connection">
        <Row k="Connected to" sub={st.online ? `Last synced ${new Date(st.lastSync).toLocaleTimeString()}` : (st.error ?? 'Not connected')}>
          <span className={st.online ? 'ok' : 'err'} style={{ fontWeight: 700 }}>
            {serverUrl()}
          </span>
        </Row>
        <Row k="Unsynced changes" sub="Time tracked while offline waits here and uploads automatically.">
          <b>{st.pending}</b>
          <button className="btn" onClick={() => refresh(true)}>
            <RefreshCw size={14} /> Sync now
          </button>
        </Row>
        {st.rejected.length > 0 && (
          <>
            <p className="err">The server refused {st.rejected.length === 1 ? 'this change' : `these ${st.rejected.length} changes`}, so {st.rejected.length === 1 ? 'it isn’t' : 'they aren’t'} saved:</p>
            <ul className="desc">
              {st.rejected.map((r) => (
                <li key={r.id + r.at}>
                  {r.kind === 'delete' ? 'Deleting a session' : r.body ? `${catInfo(r.body.category).label} session, ${new Date(r.body.start).toLocaleString()} (${dur((r.body.end ?? r.at) - r.body.start)})` : 'A session'}: {r.reason}
                </li>
              ))}
            </ul>
            <Row k="" sub="Add the time again in History if you still need it.">
              <button className="btn" onClick={dismissRejected}>
                Dismiss
              </button>
            </Row>
          </>
        )}
      </Panel>
      {isDesktop && (
        <Panel title="Host the server on this computer" right={<OnOff value={s.hostMode} onChange={(hostMode) => setSettings({ hostMode })} />}>
          <p className="desc">
            The computer that hosts keeps everyone's data and needs to be on for others to sync. It uses very little memory. Others connect over Tailscale (free) — no router setup.
          </p>
          {s.hostMode && (
            <>
              <Row k="Port">
                <NumField value={s.hostPort} min={1024} max={65535} onChange={(hostPort) => setSettings({ hostPort })} />
                <button className="btn" onClick={() => hostStart(s.hostPort).then(setHost)}>
                  Restart
                </button>
              </Row>
              <Row k="Status" sub={host?.data_dir ? `Data: ${host.data_dir}` : undefined}>
                <b className={host?.running ? 'ok' : 'err'}>{host?.running ? `Running on port ${host.port}` : (host?.error ?? 'Stopped')}</b>
              </Row>
              <Row
                k="Address for friends"
                sub={
                  tailscale
                    ? 'Your Tailscale address. Give this to your friends.'
                    : 'Install Tailscale on both computers. For safety the server only accepts connections from this computer and over Tailscale, not from the Wi-Fi or local network.'
                }
              >
                {tailscale ? (
                  <CopyCommand text={`http://${tailscale}:${s.hostPort}`} />
                ) : (
                  <code className="kbd">—</code>
                )}
              </Row>
              {!tailscale && info && <TailscaleHelp info={info} recheck={recheck} />}
            </>
          )}
        </Panel>
      )}
      {st.user?.is_admin && st.online && <SignupsPanel />}
      {isDesktop && s.hostMode && <Backups onRestored={(h) => setHost(h)} />}
      {!s.hostMode && (
        <Panel title="Server address">
          <p className="desc">The address of whoever hosts — for example http://100.101.102.103:7420.</p>
          <div className="row">
            <input className="field" style={{ flex: 1 }} value={url} placeholder={isDesktop ? 'http://100.x.x.x:7420' : window.location.origin} onChange={(e) => setUrl(e.target.value)} />
            <button
              className="btn primary"
              onClick={() => {
                setSettings({ serverUrl: url.trim() });
                void refresh(true);
              }}
            >
              Connect
            </button>
          </div>
          {isDesktop && !st.online && info && <TailscaleHelp info={info} recheck={recheck} />}
        </Panel>
      )}
    </>
  );
}

interface ServerSettings {
  signups_open: boolean;
  /** Started with --closed: the switch has no effect. */
  signups_locked: boolean;
  users: number;
}

/** The admin (the host's first account) decides whether new people can make accounts. */
function SignupsPanel() {
  const [srv, setSrv] = useState<ServerSettings | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    // Older servers don't have this setting: the panel just stays hidden.
    api<ServerSettings>('GET', '/api/server').then(setSrv, () => setSrv(null));
  }, []);
  if (!srv) return null;
  const change = (signups_open: boolean) =>
    api<ServerSettings>('PATCH', '/api/server', { signups_open }).then(
      (r) => {
        setSrv(r);
        setErr('');
      },
      (e) => setErr((e as Error).message),
    );
  return (
    <Panel title="New accounts" right={<OnOff value={srv.signups_open && !srv.signups_locked} onChange={change} />}>
      <p className="desc">
        {srv.signups_locked
          ? 'This server was started with --closed, so nobody else can sign up.'
          : srv.signups_open
            ? `Anyone who can reach this server can make an account (${srv.users} so far). Turn this off once your team has joined.`
            : 'Sign-ups are closed. Turn this on while a new teammate makes their account, then turn it off again.'}
      </p>
      {err && <p className="err">{err}</p>}
    </Panel>
  );
}

const BACKUP_KIND: Record<BackupInfo['kind'], string> = { daily: 'Daily', manual: 'Manual', 'before-restore': 'Before a restore' };

function ago(ms: number) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

/** Host only: automatic daily copies of everyone's data, with Back up now and Restore. */
function Backups({ onRestored }: { onRestored: (h: HostStatus) => void }) {
  const [list, setList] = useState<BackupInfo[] | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => void backupsList().then(setList).catch(() => setList([]));
  useEffect(load, []);
  const run = async (what: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await what();
      setMsg({ ok: true, text: ok });
    } catch (e) {
      setMsg({ ok: false, text: String(e) });
    }
    setBusy(false);
    setConfirm(null);
    load();
  };
  const newest = list?.[0];
  return (
    <Panel title="Backups">
      <p className="desc">
        A copy of everyone’s data is saved automatically once a day while this computer hosts. The last 7 daily copies are kept, in a <b>backups</b> folder next to the database. Restoring
        replaces the current data with a backup. Devtime saves a copy of the current data first, so a restore can be undone.
      </p>
      <Row k="Last backup" sub={newest ? `${new Date(newest.created).toLocaleString()} · ${list!.length} saved` : 'The first one is made a few seconds after hosting starts.'}>
        <b className={newest ? 'ok' : 'dim'}>{newest ? ago(newest.created) : 'none yet'}</b>
        <button className="btn" disabled={busy} onClick={() => void run(backupNow, 'Backup saved.')}>
          Back up now
        </button>
        <button className="btn" onClick={() => void backupsOpenFolder().catch((e) => setMsg({ ok: false, text: String(e) }))}>
          Open folder
        </button>
      </Row>
      {msg && <p className={msg.ok ? 'ok' : 'err'}>{msg.text}</p>}
      {!!list?.length && (
        <div className="list" style={{ marginTop: 8 }}>
          {list.map((b) => (
            <div className="item" key={b.name}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div>{new Date(b.created).toLocaleString()}</div>
                <div className="dim small">
                  {BACKUP_KIND[b.kind]} · {(b.bytes / 1024).toFixed(0)} KB
                </div>
              </div>
              {confirm === b.name ? (
                <>
                  <span className="err small">Replace everyone’s data with this?</span>
                  <button className="btn" disabled={busy} onClick={() => setConfirm(null)}>
                    Cancel
                  </button>
                  <button
                    className="btn primary"
                    style={{ background: 'var(--danger)' }}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        onRestored(await backupRestore(b.name));
                        await refresh(true);
                      }, 'Restored. Everyone’s Devtime picks up the restored data within a few seconds.')
                    }
                  >
                    {busy ? 'Restoring…' : 'Restore'}
                  </button>
                </>
              ) : (
                <button className="btn" disabled={busy} onClick={() => setConfirm(b.name)}>
                  Restore
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

/** Install Tailscale if it's missing; if it's installed but not connected, how to sign in. */
function TailscaleHelp({ info, recheck }: { info: PlatformInfo; recheck: () => void }) {
  if (!info.tailscale) return <InstallHelp id="tailscale" info={info} onRecheck={recheck} />;
  return (
    <div className="installhelp">
      <b>Tailscale is installed but not connected</b>
      {info.os === 'linux' ? (
        <>
          <p className="desc">Copy this, paste it into Terminal and press Enter. It turns Tailscale on and prints a link; open the link to sign in.</p>
          <CopyCommand text="sudo systemctl enable --now tailscaled && sudo tailscale up" />
        </>
      ) : (
        <p className="desc">Open the Tailscale app ({info.os === 'macos' ? 'its icon is in the menu bar' : 'its icon is in the taskbar tray'}) and sign in.</p>
      )}
    </div>
  );
}

function Appearance() {
  const s = useSettings();
  return (
    <Panel title="Appearance">
      <Row k="Theme">
        <Seg
          value={s.theme}
          onChange={(theme) => setSettings({ theme })}
          options={[
            { v: 'dark', label: 'Dark' },
            { v: 'light', label: 'Light' },
          ]}
        />
      </Row>
      <Row k="Accent color">
        {ACCENTS.map((a) => (
          <button
            key={a}
            aria-label={a}
            onClick={() => setSettings({ accent: a })}
            style={{ width: 26, height: 26, borderRadius: 7, background: a, border: s.accent === a ? '2px solid var(--text)' : '2px solid transparent', cursor: 'pointer' }}
          />
        ))}
      </Row>
      <Row k="Timer font">
        <Seg<TimerFont>
          value={s.timerFont}
          onChange={(timerFont) => setSettings({ timerFont })}
          options={[
            { v: 'bold', label: 'Bold' },
            { v: 'rounded', label: 'Rounded' },
            { v: 'thin', label: 'Thin' },
            { v: 'mono', label: 'Mono' },
          ]}
        />
      </Row>
      <div className="timer-digits" style={{ textAlign: 'center', padding: '10px 0 16px', fontSize: 48 }}>
        1:23:45
      </div>
      <Row k="Interface size" sub="Also adjustable from the bottom bar.">
        <Seg
          value={s.uiScale}
          onChange={(uiScale) => setSettings({ uiScale })}
          options={[0.85, 1, 1.15, 1.3].map((v) => ({ v, label: `${Math.round(v * 100)}%` }))}
        />
      </Row>
    </Panel>
  );
}

function About() {
  const [info, setInfo] = useState<PlatformInfo | null>(null);
  useEffect(() => {
    platformInfo().then(setInfo);
  }, []);
  return (
    <>
    <Panel title="Devtime">
      <p className="desc">Time tracker for game dev — code, art and everything else. Self-hosted, no accounts anywhere else.</p>
      <Row k="Version">{info?.version ?? '…'}</Row>
      <Row k="Running on">{info?.os ?? '…'}</Row>
      {isDesktop && info && <Updates os={info.os} />}
    </Panel>
    {isDesktop && info && <Uninstall os={info.os} />}
    </>
  );
}

function Updates({ os }: { os: string }) {
  const up = useUpdates();
  const shell = os === 'windows' ? 'PowerShell' : 'Terminal';
  return (
    <>
      <Row
        k="Updates"
        sub={
          up.checking
            ? 'Checking…'
            : up.error && !up.info
              ? `Couldn’t check: ${up.error}`
              : up.info
                ? up.info.available
                  ? `Version ${up.info.latest} is available.`
                  : `You have the newest version.${up.lastChecked ? ` Checked ${new Date(up.lastChecked).toLocaleTimeString()}.` : ''}`
                : 'Devtime checks for new versions every few hours.'
        }
      >
        {up.info?.available && (
          <button className="linkbtn" onClick={() => void openUrl(up.info!.url)}>
            What’s new <ExternalLink size={12} />
          </button>
        )}
        {up.info?.available ? (
          <button className="btn primary" disabled={up.phase === 'updating'} onClick={() => void installUpdate()}>
            {up.phase === 'updating' ? 'Updating…' : `Update to ${up.info.latest}`}
          </button>
        ) : (
          <button className="btn" disabled={up.checking} onClick={() => void checkNow()}>
            <RefreshCw size={14} /> Check now
          </button>
        )}
      </Row>
      {up.phase === 'updating' && <p className="desc">Devtime closes and reopens on its own in a few seconds{os === 'windows' ? ' (click through the installer)' : ''}. A running timer keeps going.</p>}
      {up.phase === 'failed' && (
        <p className="err">
          The update didn’t finish{up.error ? ` (${up.error})` : ''}.{up.log ? ` Details are in ${up.log}.` : ''} Use the command below instead.
        </p>
      )}
      <p className="desc">Or update by hand: copy this, paste it into {shell} and press Enter. Your time, tasks and settings are kept.</p>
      <CopyCommand text={os === 'windows' ? WINDOWS_INSTALL : 'devtime-update'} />
    </>
  );
}

function Uninstall({ os }: { os: string }) {
  const s = useSettings();
  const st = useStore();
  const [preview, setPreview] = useState<UninstallPreview | null>(null);
  const [code, setCode] = useState(false);
  const [hostOk, setHostOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    setBusy(true);
    setErr('');
    // Save the running session and upload anything unsynced before the data is deleted.
    endForQuit();
    await Promise.race([flushOutbox(), new Promise((r) => setTimeout(r, 3000))]);
    await uninstallApp(code).catch((e) => {
      setErr(String(e));
      setBusy(false);
    });
  };
  return (
    <Panel title="Uninstall">
      {!preview ? (
        <>
          <p className="desc">Removes Devtime and everything it saved on this computer: your settings, local data, caches, the open-at-login entry{os === 'linux' ? ', the app launcher entry and Devtime’s lines in your Hyprland config' : ''}. Nothing is left behind.</p>
          <button className="btn danger" onClick={() => void uninstallPreview().then(setPreview).catch((e) => setErr(String(e)))}>
            <Trash2 size={14} /> Uninstall Devtime…
          </button>
        </>
      ) : (
        <>
          <p className="desc">These will be deleted:</p>
          <div className="copycmd" style={{ display: 'block' }}>
            <code style={{ display: 'block', paddingTop: 0 }}>
              {[...preview.paths, ...(preview.hyprland_lines ? ['Devtime’s lines in ~/.config/hypr/hyprland.conf'] : []), ...(os === 'windows' ? ['The Devtime program (via the Windows uninstaller)'] : [])].join('\n') || '—'}
            </code>
          </div>
          {preview.code_folder && (
            <label className="checkline">
              <input type="checkbox" checked={code} onChange={(e) => setCode(e.target.checked)} />
              <span>
                Also delete the code folder <code className="kbd">{preview.code_folder}</code>. Only needed if you built Devtime yourself. Any code changes there that you haven’t pushed to GitHub are lost.
              </span>
            </label>
          )}
          {s.hostMode && (
            <label className="checkline err">
              <input type="checkbox" checked={hostOk} onChange={(e) => setHostOk(e.target.checked)} />
              <span>This computer is the host, so this deletes <b>everyone’s</b> tracked time and tasks. To keep them, move the host to another computer first (README: “Moving the host”). I understand.</span>
            </label>
          )}
          {st.pending > 0 && !s.hostMode && <p className="err">{st.pending} change(s) haven’t uploaded yet. Devtime tries to upload them first; if the host is offline they’re lost.</p>}
          {err && <p className="err">{err}</p>}
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn" onClick={() => setPreview(null)} disabled={busy}>
              Cancel
            </button>
            <button className="btn primary" style={{ background: 'var(--danger)' }} disabled={busy || (s.hostMode && !hostOk)} onClick={() => void go()}>
              <Trash2 size={14} /> {busy ? 'Removing…' : 'Delete everything and quit'}
            </button>
          </div>
        </>
      )}
    </Panel>
  );
}

function GithubNotes() {
  const s = useSettings();
  const st = useStore();
  const project = st.projects.find((p) => p.id === currentProjectId());
  const isOwner = project?.owner_id === st.user?.id || st.user?.is_admin;
  const [token, setToken] = useState('');
  const [repo, setRepo] = useState(project?.github_repo ?? '');
  const [instr, setInstr] = useState(project?.ai_instructions ?? '');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    setRepo(project?.github_repo ?? '');
    setInstr(project?.ai_instructions ?? '');
  }, [project?.id]);
  const saveProject = (patch: object) =>
    mutate('PATCH', `/api/projects/${project!.id}`, patch)
      .then(() => setMsg('Saved.'))
      .catch((e) => setErr(e.message));

  return (
    <>
      <Panel title="Your GitHub account">
        <p className="desc">
          Devtime reads (never writes) your commits so each session gets a list of what you actually did. Make a token at github.com → Settings → Developer settings →{' '}
          <b>Fine-grained tokens</b> → Generate new token. Pick your game's repo, and under Repository permissions set <b>Contents: Read-only</b>. Copy the token and paste it here. It stays on this computer.
        </p>
        <Row k="Connected as" sub={s.githubLogin ? 'Only your own commits are used.' : 'Not connected'}>
          <b className={s.githubLogin ? 'ok' : 'dim'}>{s.githubLogin || '—'}</b>
          {s.githubLogin && (
            <button className="btn" onClick={() => setSettings({ githubToken: '', githubLogin: '' })}>
              Disconnect
            </button>
          )}
        </Row>
        <div className="row">
          <input className="field" style={{ flex: 1 }} type="password" placeholder="github_pat_…" value={token} onChange={(e) => setToken(e.target.value)} />
          <button
            className="btn primary"
            disabled={!token.trim()}
            onClick={() =>
              connectGithub(token)
                .then((login) => {
                  setToken('');
                  setErr('');
                  setMsg(`Connected as ${login}.`);
                })
                .catch((e) => setErr(e.message))
            }
          >
            Connect
          </button>
        </div>
      </Panel>

      <Panel title={`Repo for ${project?.name ?? 'this project'}`}>
        <p className="desc">Shared with everyone on the project. Paste the repo link or owner/name.</p>
        <div className="row">
          <input className="field" style={{ flex: 1 }} placeholder="yourname/your-game" value={repo} disabled={!isOwner} onChange={(e) => setRepo(e.target.value)} />
          {isOwner && (
            <button className="btn primary" disabled={repo === (project?.github_repo ?? '')} onClick={() => saveProject({ github_repo: repo })}>
              Save
            </button>
          )}
        </div>
      </Panel>

      <Panel title="Auto notes">
        <Row k="After each session" sub="About 15 minutes after a session ends (time to commit and push), your commits from that window get added to the devlog. It keeps checking for 3 days in case you push later.">
          <Seg
            value={s.autoNotes}
            onChange={(autoNotes) => setSettings({ autoNotes })}
            options={[
              { v: 'off', label: 'Off' },
              { v: 'commits', label: 'Commit list' },
              { v: 'ai', label: 'AI summary' },
            ]}
          />
        </Row>
        {s.autoNotes !== 'off' && (
          <Row k="Run now" sub={lastAutoNoteError || 'Checks any sessions that are waiting for notes.'}>
            <button className="btn" onClick={() => runAutoNotes().then(() => setMsg(lastAutoNoteError || 'Done.'))}>
              <RefreshCw size={14} /> Check now
            </button>
          </Row>
        )}
      </Panel>

      {s.autoNotes === 'ai' && (
        <Panel title="AI summaries">
          <p className="desc">
            Claude turns your commits (plus your own note, if any) into a short devlog entry. You need an Anthropic API key from console.anthropic.com (pay-as-you-go). With the default Haiku model each summary costs a fraction of a cent. If the AI call fails, you get the plain commit list instead.
          </p>
          <Row k="API key" sub="Stays on this computer.">
            <input className="field" type="password" style={{ width: 260 }} placeholder="sk-ant-…" value={s.anthropicKey} onChange={(e) => setSettings({ anthropicKey: e.target.value.trim() })} />
          </Row>
          <Row k="Model">
            <input className="field" style={{ width: 260 }} value={s.aiModel} onChange={(e) => setSettings({ aiModel: e.target.value.trim() })} />
          </Row>
          <label className="lab" style={{ marginTop: 8 }}>
            Instructions for {project?.name ?? 'this project'} (shared with the team)
            <textarea
              className="field"
              rows={5}
              disabled={!isOwner}
              value={instr}
              onChange={(e) => setInstr(e.target.value)}
              placeholder={'e.g. Write in first person, casual. Mention which system or asset changed. Call the ship "the Prospector". Keep it to 2 sentences.'}
            />
          </label>
          {isOwner && (
            <div className="row" style={{ marginTop: 8, justifyContent: 'flex-end' }}>
              <button className="btn primary" disabled={instr === (project?.ai_instructions ?? '')} onClick={() => saveProject({ ai_instructions: instr })}>
                Save instructions
              </button>
            </div>
          )}
        </Panel>
      )}
      {(msg || err) && <p className={err ? 'err' : 'desc'}>{err || msg}</p>}
    </>
  );
}

// ---------- Clips ----------
function ClipsPage() {
  const s = useSettings();
  const [info, recheck] = usePlatformInfo();
  const clips = useClips();
  const [key, setKey] = useState(s.clipHotkey);
  const [, force] = useState(0);
  useEffect(() => void refreshClips(), [s.clips]);
  if (!isDesktop) return <Panel title="Clips"><p className="dim">Clips record this computer’s screen, so they’re only in the Devtime app.</p></Panel>;
  if (!info) return null;
  const st = clips.status;
  const wayland = !!info.wayland;
  const linux = info.os === 'linux';
  const gsr = st?.tool === 'gpu-screen-recorder';
  const saveKey = (k: string) => {
    setSettings({ clipHotkey: k.trim() });
    setTimeout(() => force((n) => n + 1), 400);
  };
  return (
    <>
      <Panel title="Instant replay" right={<OnOff value={s.clips} onChange={(clips) => setSettings({ clips })} />}>
        <p className="desc">
          Like the replay button on a console: while it’s on, Devtime keeps the last {s.clipSeconds} seconds of your screen in memory. When something cool or broken happens, press the clip key and those
          seconds are saved as a video. Nothing is saved until you clip, and old footage is thrown away as new footage comes in. Saved clips are in <b>History → Clips</b>, where you can trim them, make a
          vertical (9:16) version for TikTok/Shorts or a GIF, post them to Discord, or turn one into a bug task.
        </p>
        {st?.missing && <InstallHelp id={st.missing} info={info} onRecheck={() => { recheck(); void refreshClips(); }} />}
        {st?.missing === 'gpu-screen-recorder' && <p className="desc">On Wayland (Hyprland), clips need GPU Screen Recorder. Without it, only X11 desktops can record.</p>}
        {s.clips && st?.running && <p className="ok">Recording the last {st.seconds} seconds with {st.tool}.</p>}
        {s.clips && st && !st.running && !st.missing && <p className="err">Not recording{st.error ? `: ${st.error}` : clips.error ? `: ${clips.error}` : '.'}</p>}
        <Row k="Keep the last" sub="Longer uses more memory: about 20–40 MB per minute.">
          <Seg
            value={String(s.clipSeconds)}
            onChange={(v) => setSettings({ clipSeconds: Number(v) })}
            options={[30, 60, 90, 120].map((n) => ({ v: String(n), label: `${n}s` }))}
          />
        </Row>
        <Row
          k="Clip key"
          sub={
            wayland
              ? info.hyprland
                ? 'Wayland doesn’t let apps grab keys. The command below sets Super + Alt + C up in Hyprland instead.'
                : 'Wayland doesn’t let apps grab keys. In your desktop’s keyboard shortcut settings, add a shortcut that runs the command below.'
              : `Works from any app, even in fullscreen games. Right now: ${s.clipHotkey ? hotkeyLabel(s.clipHotkey, info.os) : 'off'}. The tray menu also has Clip that.`
          }
        >
          {!wayland && (
            <>
              <input className="field" style={{ width: 210 }} value={key} placeholder={DEFAULT_CLIP_HOTKEY} onChange={(e) => setKey(e.target.value)} />
              <button className="btn" disabled={key.trim() === s.clipHotkey} onClick={() => saveKey(key)}>
                Save
              </button>
            </>
          )}
        </Row>
        {!wayland && s.clips && !hotkeyStatus.ok && hotkeyStatus.message && <p className="err">Couldn't set a hotkey: {hotkeyStatus.message}</p>}
        {wayland && !info.hyprland && <CopyCommand text="devtime --clip" />}
        {info.hyprland && (
          <>
            <p className="desc">Hyprland setup: copy this, paste it into Terminal and press Enter. It adds one line to your Hyprland config (only if it isn’t there yet) and reloads it. After that, Super + Alt + C saves a clip.</p>
            <CopyCommand text={HYPRLAND_CLIP} />
          </>
        )}
        {linux && gsr && (
          <>
            <Row
              k="Ask which screen to record"
              sub="Off: records your whole screen directly (on Wayland it may ask for your password once to allow that). On: your desktop’s screen-share window asks which screen or window to record each time the replay starts."
            >
              <OnOff value={s.clipPortal} onChange={(clipPortal) => setSettings({ clipPortal })} />
            </Row>
            <Row k="Computer sound" sub="Include game and music audio from your speakers or headphones (not your microphone).">
              <OnOff value={s.clipAudio} onChange={(clipAudio) => setSettings({ clipAudio })} />
            </Row>
          </>
        )}
        {info.os === 'macos' && s.clips && <p className="desc">Mac: the first recording asks for <b>Screen Recording</b> permission for Devtime (System Settings → Privacy &amp; Security). Allow it, then turn Clips off and on again.</p>}
        {(info.os === 'windows' || info.os === 'macos' || (linux && !gsr && !st?.missing)) && (
          <p className="desc">This uses FFmpeg to record the main screen without sound. It runs on the processor (CPU), so on slower computers you may notice it in games; turn Clips off when you don’t need it.</p>
        )}
        {st && <p className="dim small">Clips are saved in {st.dir}</p>}
      </Panel>
    </>
  );
}

// ---------- Unity ----------
function UnityPage() {
  const s = useSettings();
  const st = useStore();
  const bridge = useUnityStatus();
  const project = st.projects.find((p) => p.id === currentProjectId());
  const isOwner = !!project && !!st.user && (project.owner_id === st.user.id || st.user.is_admin);
  if (!isDesktop) return <Panel title="Unity"><p className="dim">The Unity package talks to the Devtime app on the same computer, so set it up there.</p></Panel>;
  const connected = !!bridge && bridge.last_seen !== null && bridge.last_seen < 90;
  const ed = bridge?.editor ?? null;
  return (
    <>
      <Panel title="Unity editor">
        <p className="desc">
          A small Unity package that tells Devtime what the editor is doing: play mode (counted as Testing), how long you wait for scripts to compile, domain reloads and entering play mode, every build
          (platform, size, how long it took), console errors, and which scene and assets you worked on. It only talks to Devtime on this computer and doesn’t change your project or game builds.
        </p>
        {connected ? (
          <p className="ok">
            Connected{ed?.project ? ` to ${ed.project}` : ''}
            {ed?.unity ? ` (Unity ${ed.unity})` : ''}.
          </p>
        ) : (
          <p className="dim">{bridge?.listening ? 'Not connected. Open your project in Unity after installing the package below.' : 'Starting…'}</p>
        )}
        <details className="howto" open={!connected}>
          <summary>Install the package (1 minute, once per Unity project)</summary>
          <ol>
            <li>
              Open your project in Unity and go to <b>Window</b> → <b>Package Manager</b>.
            </li>
            <li>
              Click the <b>+</b> button (top left) → <b>Add package from git URL…</b>
            </li>
            <li>Paste this link and click <b>Add</b>:</li>
          </ol>
          <CopyCommand text={UNITY_PACKAGE_URL} />
          <ol start={4}>
            <li>Wait for Unity to finish importing. This page then says Connected. Unity needs Git installed for git URLs (it is if you use GitHub Desktop or the git command).</li>
            <li>
              Optional: <b>Edit</b> → <b>Preferences</b> → <b>Devtime</b> shows the connection and lets you pause it.
            </li>
          </ol>
          <p className="dim small">To update the package later: Package Manager → Devtime Bridge → Update (or remove and add it again).</p>
        </details>
        <Row k="Play mode counts as Testing" sub="While the game is running in the editor, the timer switches to Testing, and back when you stop.">
          <OnOff value={s.unityPlayTesting} onChange={(unityPlayTesting) => setSettings({ unityPlayTesting })} />
        </Row>
        <Row k="Note scenes and assets" sub="Adds the open scene and the assets you save to the session’s “worked on” list.">
          <OnOff value={s.unityWorkedOn} onChange={(unityWorkedOn) => setSettings({ unityWorkedOn })} />
        </Row>
        <Row k="Notify when a build finishes" sub="A notification with the size and how long it took, so you can do something else while it builds.">
          <OnOff value={s.unityBuildNotify} onChange={(unityBuildNotify) => setSettings({ unityBuildNotify })} />
        </Row>
        {project?.discord_set && isOwner && (
          <Row k="Post builds to Discord" sub="“📦 Bob built Asteroid Miner for Windows: 142 MB in 3m”">
            <OnOff value={project.discord_builds ?? true} onChange={(v) => void mutate('PATCH', `/api/projects/${project.id}`, { discord_builds: v })} />
          </Row>
        )}
        <p className="dim small">Wait times, play testing, builds and errors are in Stats → Unity. Builds also show up in History.</p>
      </Panel>
      <Panel title="Bug reports from playtesters">
        <p className="desc">
          The same package includes <b>Devtime Bug Reporter</b>, a component you add to your game. When a playtester presses <b>F8</b>, a small window opens; they type what went wrong and click Send. The
          report goes to a Discord channel with a screenshot, the scene, the game version, platform, FPS and the last console messages. Playtesters don’t need Devtime, an account, or anything else.
        </p>
        <details className="howto">
          <summary>Set it up</summary>
          <ol>
            <li>
              In Discord, make a channel for reports (e.g. #bug-reports). Right-click it → <b>Edit Channel</b> → <b>Integrations</b> → <b>Webhooks</b> → <b>New Webhook</b> → <b>Copy Webhook URL</b>.
            </li>
            <li>Install the Devtime package in your Unity project (steps above).</li>
            <li>
              In your first scene, make an empty GameObject (right-click in the Hierarchy → <b>Create Empty</b>), name it “Bug Reporter”, then <b>Add Component</b> → <b>Devtime Bug Reporter</b>.
            </li>
            <li>Paste the webhook link into its <b>Webhook Url</b> field. Optionally change the key (F8), turn off screenshots, or pause the game while the window is open.</li>
            <li>Build your game and send it to playtesters. It keeps working when scenes change.</li>
          </ol>
          <p className="desc">
            Heads up: the webhook link is inside the game files, so someone who digs through them could post to that channel. Use a channel that’s only for reports, and if it ever gets spammed, delete the
            webhook in Discord and make a new one. Turn on <b>Only In Development Builds</b> on the component if you don’t want it in public releases.
          </p>
        </details>
      </Panel>
    </>
  );
}
