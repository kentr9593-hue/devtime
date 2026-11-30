import { BURNOUT_DEFAULTS, type BurnoutLimits, type BurnoutRule } from '../../burnout';
// Settings → Tracking: auto tracking, idle, hotkeys, work apps and timelapse.
import { Plus, RefreshCw, Timer, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { autostartGet, autostartSet, isDesktop, timelapseDays, timelapseDelete, timelapseMakeVideo, timelapseOpen, timelapseStatus, type PlatformInfo, type TimelapseDay, type TimelapseStatus } from '../../platform';
import { hotkeyLabel, hotkeyStatus } from '../../desktop';
import { InstallHelp } from '../../installs';
import { useTimelapse } from '../../timelapse';
import { DEFAULT_HOTKEY, DEFAULT_RULES, featureOn, setSettings, useSettings, type OnReturn } from '../../settings';
import { useTracker } from '../../tracker';
import { CatSelect, CopyCommand, NumField, OnOff, Panel, Seg } from '../../ui';
import { HYPRLAND_SETUP, Row, usePlatformInfo } from './shared';

export function Tracking() {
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
          <Row k="Switch project by window" sub="When a work app’s window title names one of your projects (its name, its folder’s name, or words you add under Settings → Projects), Logbook switches to that project. A running session is split so each part counts for its project.">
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
        <Row k="Team leaderboard" sub="In the Team view: everyone ranked by how much of their own weekly goal they've done this week (only with 2 or more people).">
          <OnOff value={s.showLeaderboard} onChange={(showLeaderboard) => setSettings({ showLeaderboard })} />
        </Row>
        {!isDesktop && <p className="desc">Reminders only work in the desktop app.</p>}
        {info && missing.includes('notifications') && (s.remindTimerOff || s.breakReminder) && <InstallHelp id="notifications" info={info} onRecheck={recheck} />}
      </Panel>
      <BurnoutPanel />
      {(featureOn(s, 'pomodoro') || s.pomodoro) && (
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
      )}
      {isDesktop && info && (featureOn(s, 'timelapse') || s.timelapse) && <TimelapsePanel info={info} />}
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

export function Desktop({ info }: { info: PlatformInfo }) {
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
      <Row k="Open at login" sub="Starts Logbook hidden in the menu bar / tray when you log in, so auto tracking is always on.">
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
      {wayland && !info.hyprland && <CopyCommand text="logbook --toggle" />}
      {!wayland && !hotkeyStatus.ok && hotkeyStatus.message && <p className="err">Couldn't set that hotkey: {hotkeyStatus.message}. Another app may already use it. Format example: CmdOrCtrl+Alt+Shift+T</p>}
      {info.hyprland && (
        <>
          <p className="desc">Hyprland setup: copy this, paste it into Terminal and press Enter. It adds two lines to your Hyprland config (only if they aren't there yet) and reloads it. After that, Super + Alt + T starts/stops the timer, and Logbook starts hidden when you log in.</p>
          <CopyCommand text={HYPRLAND_SETUP} />
        </>
      )}
      {err && <p className="err">{err}</p>}
    </Panel>
  );
}

export function Apps() {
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
  const video = async (day: string, vertical = false) => {
    setBusy(vertical ? `${day}-v` : day);
    setMsg(null);
    try {
      await timelapseMakeVideo(day, vertical ? s.timelapseVertical : 'normal');
      setMsg({ ok: true, text: `Video saved: ${day}${vertical ? '-vertical' : ''}.mp4` });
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
      {info.os === 'macos' && s.timelapse && <p className="desc">Mac: the first screenshot asks for <b>Screen Recording</b> permission for Logbook (System Settings → Privacy &amp; Security). Allow it, or the screenshots only show your wallpaper.</p>}
      <Row k="Every" sub="How often to take a screenshot while you work. 60 seconds makes 1 hour of work into a 6-second video.">
        <NumField value={s.timelapseSeconds} min={10} max={600} step={5} unit="sec" onChange={(timelapseSeconds) => setSettings({ timelapseSeconds })} />
      </Row>
      <Row k="Vertical videos" sub="For Shorts, Reels and TikTok (9:16). Blurred background keeps the whole screen; Crop cuts out the middle (sharper text in the middle, the rest is lost).">
        <Seg small value={s.timelapseVertical} onChange={(timelapseVertical) => setSettings({ timelapseVertical })} options={[{ v: 'vertical-blur', label: 'Blurred background' }, { v: 'vertical-crop', label: 'Crop' }]} />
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
                  {d.frames} screenshots · {(d.bytes / 1048576).toFixed(1)} MB{d.video ? ' · video made' : ''}{d.vertical ? ' · vertical made' : ''}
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
              {d.vertical && (
                <button className="btn" onClick={() => void timelapseOpen(`${d.day}-vertical.mp4`)}>
                  Play vertical
                </button>
              )}
              <button className="btn" disabled={!!busy || !status?.ffmpeg || d.frames < 2} onClick={() => void video(d.day, true)} title="A 9:16 video for Shorts, Reels and TikTok">
                {busy === `${d.day}-v` ? 'Making…' : d.vertical ? 'Remake vertical' : 'Make vertical'}
              </button>
              <button className="iconbtn small" aria-label="Delete" title="Delete this day’s screenshots and videos" onClick={() => void timelapseDelete(d.day).then(load)}>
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

/** Private warnings when work patterns look unhealthy. */
function BurnoutPanel() {
  const s = useSettings();
  const lim = { ...BURNOUT_DEFAULTS, ...s.burnoutLimits };
  const set = (patch: Partial<BurnoutLimits>) => setSettings({ burnoutLimits: { ...lim, ...patch } });
  const toggle = (r: BurnoutRule, on: boolean) => set({ off: on ? lim.off.filter((x) => x !== r) : [...lim.off, r] });
  const sw = (r: BurnoutRule) => <OnOff value={!lim.off.includes(r)} onChange={(on) => toggle(r, on)} />;
  return (
    <Panel title="Burnout warnings" right={<OnOff value={s.burnout} onChange={(burnout) => setSettings({ burnout })} />}>
      <p className="desc">A gentle notification (and a note on Stats) when your work pattern looks rough. Only you ever see these; nothing is sent to anyone.</p>
      {s.burnout && (
        <>
          <Row k="Long day" sub="More than this tracked in one day.">
            <NumField value={lim.longDayH} min={4} max={20} unit="h" onChange={(longDayH) => set({ longDayH })} />
            {sw('longDay')}
          </Row>
          <Row k="No day off" sub="This many days in a row with 30 minutes or more.">
            <NumField value={lim.noDayOffDays} min={3} max={30} unit="days" onChange={(noDayOffDays) => set({ noDayOffDays })} />
            {sw('noDayOff')}
          </Row>
          <Row k="Late nights" sub="Tracking between midnight and 5 am on this many of the last 7 days.">
            <NumField value={lim.lateNightDays} min={1} max={7} unit="days" onChange={(lateNightDays) => set({ lateNightDays })} />
            {sw('lateNights')}
          </Row>
          <Row k="Heavy week" sub={`This week above this much of your usual (your average over the last 4 weeks), and over ${lim.heavyWeekMinH}h.`}>
            <NumField value={lim.heavyWeekPct} min={110} max={400} step={10} unit="%" onChange={(heavyWeekPct) => set({ heavyWeekPct })} />
            {sw('heavyWeek')}
          </Row>
        </>
      )}
    </Panel>
  );
}
