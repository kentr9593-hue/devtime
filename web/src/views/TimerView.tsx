import { w } from '../words';
import { Gauge, ListTodo, Pencil, Play, Plus, Square, Timer, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isDesktop } from '../platform';
import { useJam } from '../jam';
import { featureOn, setSettings, useSettings, type TrackingMode } from '../settings';
import { useStore } from '../store';
import { setTemplate, toggle, useTracker } from '../tracker';
import { CatChip, CatIcon, Empty, Panel, Seg } from '../ui';
import { catColor, CATEGORIES, clock, dur, overlapMs, startOfDay, DAY, timeOfDay, type Session } from '../util';
import { SessionEditor } from './SessionEditor';
import { JamPanel } from './JamPanel';
import { countdown, skip, usePomodoro } from '../pomodoro';

export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const i = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(i);
  }, [ms]);
  return now;
}

export function TimerView() {
  const tr = useTracker();
  const st = useStore();
  const s = useSettings();
  const jam = useJam();
  const now = useNow();
  const [editing, setEditing] = useState<Session | null | 'new'>(null);

  const running = tr.running;
  const elapsed = running ? now - running.start : 0;
  const today0 = startOfDay(now);
  const mine = st.sessions.filter((x) => x.user_id === st.user?.id && overlapMs(x, today0, today0 + DAY, now) > 0);
  const total = mine.reduce((a, x) => a + overlapMs(x, today0, today0 + DAY, now), 0);
  const byCat = CATEGORIES.map((c) => ({ c, ms: mine.filter((x) => x.category === c.id).reduce((a, x) => a + overlapMs(x, today0, today0 + DAY, now), 0) })).filter((x) => x.ms > 0);
  const taskTitle = (id: string | null) => st.tasks.find((t) => t.id === id)?.title;

  let status = 'Not tracking';
  if (running) status = running.source === 'auto' ? `Auto-tracking${tr.app ? ` · ${tr.app}` : ''}` : 'Tracking';
  else if (tr.paused?.reason === 'idle') status = `Paused — no input for ${s.idleMinutes}+ min`;
  else if (tr.paused?.reason === 'sleep') status = 'Paused — computer was asleep';
  else if (tr.paused?.reason === 'focus') status = 'Paused — switched away from your tools';
  else if (s.mode === 'focus' && tr.autoEnabled) status = `Waiting for a work app${tr.app ? ` (now: ${tr.app})` : ''}`;

  return (
    <div className="grid">
      <div className="stack">
        <Panel icon={<Timer size={18} />} title={w('timer')} right={<span className="chip">{status}</span>}>
          <div className="timer-face">
            <button className={`bigbtn ${running ? 'stop' : ''}`} onClick={toggle} aria-label={w(running ? 'stop' : 'start')} title={w(running ? 'stopTracking' : 'startTracking')}>
              {running ? <Square size={28} fill="currentColor" /> : <Play size={30} fill="currentColor" style={{ marginLeft: 4 }} />}
            </button>
            <div>
              <div className={`timer-digits ${running ? '' : 'idle'}`}>{clock(elapsed)}</div>
              <div className="dim" style={{ marginTop: 6 }}>
                {running ? `Started ${timeOfDay(running.start)}` : `Today: ${dur(total)}`}
              </div>
            </div>
          </div>
          {s.pomodoro && <PomodoroBar now={now} />}
          <div style={{ marginTop: 16 }} className="catgrid">
            {CATEGORIES.map((c) => (
              <button key={c.id} className={`catbtn ${tr.template.category === c.id ? 'on' : ''}`} style={{ ['--c' as string]: catColor(c.id) }} onClick={() => setTemplate({ category: c.id })}>
                <CatIcon c={c.id} />
                {c.label}
              </button>
            ))}
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <select className="field" style={{ flex: '1 1 160px' }} value={tr.template.taskId ?? ''} onChange={(e) => setTemplate({ taskId: e.target.value || null })}>
              <option value="">No task</option>
              {st.tasks
                .filter((t) => t.status !== 'done' || t.id === tr.template.taskId)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
            </select>
          </div>
          <textarea
            className="field"
            style={{ width: '100%', marginTop: 10, resize: 'vertical' }}
            rows={2}
            placeholder="What are you working on? (optional — your GitHub commits get added to the devlog automatically)"
            value={tr.template.note}
            onChange={(e) => setTemplate({ note: e.target.value })}
          />
        </Panel>
        {(featureOn(s, 'jam') || jam) && <JamPanel now={now} />}

        <Panel
          icon={<Zap size={18} />}
          title={w('autoTracking')}
          right={
            <Seg<TrackingMode>
              value={s.mode}
              onChange={(mode) => setSettings({ mode })}
              options={[
                { v: 'manual', label: 'Off' },
                { v: 'idle', label: 'Idle' },
                { v: 'focus', label: 'Focus app' },
              ]}
            />
          }
        >
          <p className="desc" style={{ margin: 0 }}>
            {s.mode === 'manual' && 'You start and stop the timer yourself. Nothing pauses automatically.'}
            {s.mode === 'idle' && `Pauses after ${s.idleMinutes} min with no keyboard or mouse input and cuts the idle time out. When you come back it will ${s.onReturn === 'resume' ? 'resume on its own' : s.onReturn === 'ask' ? 'ask what to do' : 'stay paused'}.`}
            {s.mode === 'focus' && `Starts by itself when a work app (Unity, VS Code, Aseprite…) is in front and picks the category from it. Also pauses after ${s.idleMinutes} min idle.`}
            {!isDesktop && s.mode !== 'manual' && <> <b>Only works in the desktop app</b> — the browser can't see your keyboard and mouse.</>}
          </p>
          {isDesktop && s.mode !== 'manual' && tr.idleSec === null && <p className="err">This system isn't reporting idle time. See Settings → Tracking.</p>}
        </Panel>
      </div>

      <Panel
        icon={<Gauge size={18} />}
        title={`Today · ${dur(total)}`}
        right={
          <button className="btn" onClick={() => setEditing('new')}>
            <Plus size={15} /> Add time
          </button>
        }
      >
        {byCat.length > 0 && (
          <>
            <div className="hbar" style={{ display: 'flex', gap: 2, background: 'none' }}>
              {byCat.map(({ c, ms }) => (
                <div key={c.id} title={`${c.label}: ${dur(ms)}`} style={{ width: `${(ms / total) * 100}%`, background: catColor(c.id) }} />
              ))}
            </div>
            <div className="legend" style={{ marginBottom: 10 }}>
              {byCat.map(({ c, ms }) => (
                <span key={c.id}>
                  <i style={{ background: catColor(c.id) }} />
                  {c.label} {dur(ms)}
                </span>
              ))}
            </div>
          </>
        )}
        <div className="list">
          {mine.length === 0 && <Empty>Nothing yet today. Hit play when you start working.</Empty>}
          {[...mine].reverse().map((x) => (
            <div className="item" key={x.id}>
              <CatChip c={x.category} />
              <div className="grow">
                <div className="title">{x.note || taskTitle(x.task_id) || x.auto_note?.split('\n')[0].replace(/^• /, '') || <span className="dim">No note yet{x.end && s.autoNotes !== 'off' && s.githubToken ? ' — fills from commits' : ''}</span>}</div>
                <div className="sub">
                  {timeOfDay(x.start)} – {x.end ? timeOfDay(x.end) : 'now'}
                  {x.task_id && x.note && taskTitle(x.task_id) && (
                    <>
                      {' · '}
                      <ListTodo size={11} style={{ verticalAlign: -1 }} /> {taskTitle(x.task_id)}
                    </>
                  )}
                  {x.source === 'auto' && ' · auto'}
                  {x.idle_trimmed > 60_000 && ` · ${dur(x.idle_trimmed)} idle cut`}
                  {x.pending && ' · not synced yet'}
                </div>
              </div>
              <div className="time">{dur(overlapMs(x, today0, today0 + DAY, now))}</div>
              <div className="acts">
                <button className="iconbtn small" onClick={() => setEditing(x)} aria-label="Edit">
                  <Pencil size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </Panel>

      {editing && <SessionEditor session={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** "🍅 Focus · 18:42 left ●●○○ [Skip]" under the timer when Pomodoro mode is on. */
function PomodoroBar({ now }: { now: number }) {
  const p = usePomodoro();
  const s = useSettings();
  if (p.phase === 'off')
    return (
      <div className="pomo dim">
        🍅 Pomodoro is on: start the timer to begin a {s.pomoWork}-minute focus block.
      </div>
    );
  const pct = Math.min(100, ((now - p.since) / p.length) * 100);
  const every = Math.max(1, s.pomoLongEvery);
  const inSet = p.phase === 'break' ? ((p.done - 1) % every) + 1 : p.done % every;
  return (
    <div className={`pomo ${p.phase}`}>
      <span className="pomo-label">{p.phase === 'focus' ? '🍅 Focus' : p.long ? '☕ Long break' : '☕ Break'}</span>
      <span className="pomo-time">{countdown(now)} left</span>
      <span className="pomo-dots" title={`${p.done} focus block${p.done === 1 ? '' : 's'} done`}>
        {Array.from({ length: every }, (_, i) => (
          <i key={i} className={i < inSet ? 'on' : ''} />
        ))}
      </span>
      <button className="btn" onClick={skip}>
        {p.phase === 'focus' ? 'Break now' : 'Skip break'}
      </button>
      <div className="pomo-bar">
        <div style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
