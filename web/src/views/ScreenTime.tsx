// Screen time: how long each app was in front, per day. Only this computer sees it.
import { Monitor, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isDesktop, platformInfo, screentimeClear, screentimeDays, type ScreenDay } from '../platform';
import { byCategory, dayKey, followToday, hourBars, isDistracting, splitDay, sum, weekSummary } from '../screentime';
import { setSettings, useSettings } from '../settings';
import { Empty, NumField, OnOff, Panel, Seg } from '../ui';
import { addDays, dur, HOUR, MIN } from '../util';
import { w } from '../words';
import { Legend, StackedBars, type Bar } from './ScreenChart';

export function ScreenTimeView() {
  const s = useSettings();
  const [days, setDays] = useState<ScreenDay[]>([]);
  const [picked, setPicked] = useState(() => dayKey(Date.now()));
  const [view, setView] = useState<'day' | 'week'>('week');
  const [supported, setSupported] = useState(true);
  const today = useRef(dayKey(Date.now()));
  const load = () => {
    const now = Date.now();
    const was = today.current;
    const is = (today.current = dayKey(now));
    if (was !== is) setPicked((p) => followToday(p, was, is));
    void screentimeDays(dayKey(addDays(now, -13)), dayKey(now)).then(setDays, () => {});
  };
  useEffect(() => {
    if (!isDesktop) return;
    void platformInfo().then((i) => setSupported(!i.focus_method?.startsWith('Not supported')));
    load();
    const t = window.setInterval(load, 15_000);
    return () => window.clearInterval(t);
  }, []);
  if (!isDesktop) return <Empty>Screen time is counted by the desktop app on this computer.</Empty>;

  const day = days.find((d) => d.day === picked) ?? { day: picked, apps: {} };
  const r = splitDay(day, s.distracting);
  const longest = Math.max(1, ...r.top.map((x) => x.ms));
  const name = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: 'short' });
  const week = days.slice(-7);
  const summary = weekSummary(days);
  const hours = hourBars(day, s.focusRules);
  const bars: Bar[] =
    view === 'week'
      ? week.map((d) => ({ key: d.day, label: name(d.day), title: `${name(d.day)}: ${dur(sum(d.apps))}`, parts: byCategory(d.apps, s.focusRules) }))
      : (hours ?? []).map((parts, h) => {
          const at = new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
          return { key: String(h), label: h % 6 === 0 ? at : '', title: at, parts };
        });
  const tallest = Math.max(0, ...bars.map((b) => sum(b.parts)));
  const max = view === 'week' ? Math.max(MIN, tallest) : Math.max(HOUR, tallest);
  const pickedName = picked === today.current ? 'Today' : new Date(`${picked}T12:00:00`).toLocaleDateString([], { weekday: 'long' });
  const missing = hours ? r.total - hours.reduce((a, h) => a + sum(h), 0) : 0;
  const mark = (app: string, bad: boolean) => setSettings({ distracting: bad ? [...s.distracting, app] : s.distracting.filter((x) => x.toLowerCase() !== app.toLowerCase()) });

  return (
    <div className="stack">
      <Panel icon={<Monitor size={18} />} title={w('screenTime')} right={<OnOff value={s.screenTime} onChange={(screenTime) => setSettings({ screenTime })} />}>
        <p className="desc">Counts which app is in front, all day, while Logbook is open. App names only (never websites or window titles). It stays on this computer. Time away from the keyboard isn't counted.</p>
        {!supported && <p className="err">This desktop doesn't let apps see which window is in front, so screen time can't be counted here (Hyprland, X11, Mac and Windows work).</p>}
        {!s.screenTime && <p className="dim">It's off. Switch it on to start counting.</p>}
        <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
          <Seg small value={view} onChange={setView} options={[{ v: 'day', label: 'Day' }, { v: 'week', label: 'Week' }]} />
          <Seg small value={picked} onChange={setPicked} options={week.map((d) => ({ v: d.day, label: name(d.day) }))} />
        </div>
        {view === 'week' && tallest === 0 && <p className="dim">Nothing counted in the last 7 days.</p>}
        {view === 'week' && tallest > 0 && (
          <div style={{ marginTop: 10 }}>
            <b style={{ fontSize: 22 }}>{dur(summary.average)}</b> <span className="dim">{week.slice(0, -1).some((d) => sum(d.apps) > 0) ? 'daily average, not counting today' : 'so far today'}</span>
            {summary.change !== null && (
              <span className="dim"> · {summary.change === 0 ? 'same as last week' : `${summary.change < 0 ? '↓' : '↑'} ${Math.abs(summary.change)}% from last week`}</span>
            )}
          </div>
        )}
        {view === 'day' && !hours && r.total > 0 && <p className="dim">Hour by hour wasn't recorded for this day.</p>}
        {tallest > 0 && (
          <>
            <StackedBars bars={bars} max={max} average={view === 'week' ? summary.average : undefined} picked={view === 'week' ? picked : undefined} onPick={view === 'week' ? setPicked : undefined} />
            <Legend bars={bars} />
          </>
        )}
        {view === 'day' && missing > MIN && <p className="dim small">Some of this day wasn't recorded hour by hour.</p>}
        <h4 style={{ margin: '14px 0 0' }}>{pickedName}</h4>
        <div className="row" style={{ gap: 24, margin: '10px 0' }}>
          <div><b style={{ fontSize: 22 }}>{dur(r.total)}</b><div className="dim small">on screen</div></div>
          <div><b style={{ fontSize: 22 }}>{dur(r.focused)}</b><div className="dim small">focused</div></div>
          <div><b style={{ fontSize: 22 }}>{dur(r.distracting)}</b><div className="dim small">distracting</div></div>
        </div>
        <h4 style={{ margin: '14px 0 8px' }}>Most used</h4>
        {r.top.length === 0 && <Empty>Nothing counted on this day.</Empty>}
        {r.top.map((x) => (
          <div key={x.app} style={{ marginBottom: 8 }}>
            <div className="row between" style={{ fontSize: 13.5 }}>
              <span>{x.app} <span className="dim">{dur(x.ms)}</span></span>
              {x.app !== 'Other' && (
                <span className="row" style={{ gap: 8 }}>
                  <label className="small dim">limit</label>
                  <NumField value={s.appLimits[x.app] ?? 0} min={0} max={1440} step={15} unit="min" onChange={(m) => setSettings({ appLimits: { ...s.appLimits, [x.app]: m } })} />
                  <button className={`btn small${isDistracting(x.app, s.distracting) ? ' danger' : ' ghost'}`} onClick={() => mark(x.app, !x.distracting)}>
                    {x.distracting ? 'distracting' : 'mark distracting'}
                  </button>
                </span>
              )}
            </div>
            <div className="hbar" style={{ height: 8 }}>
              <div style={{ width: `${(x.ms / longest) * 100}%`, background: x.distracting ? 'var(--danger)' : 'var(--accent)' }} />
            </div>
          </div>
        ))}
      </Panel>
      <Panel title="History">
        <div className="row between">
          <span className="row" style={{ gap: 8 }}>
            Keep <NumField value={s.screenTimeKeepDays} min={7} max={3650} unit="days" onChange={(screenTimeKeepDays) => setSettings({ screenTimeKeepDays })} />
          </span>
          <button className="btn danger" onClick={() => window.confirm('Delete all screen time history on this computer?') && void screentimeClear().then(load)}>
            <Trash2 size={14} /> Delete history
          </button>
        </div>
      </Panel>
    </div>
  );
}
