// Screen time: how long each app was in front, per day. Only this computer sees it.
import { Monitor, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isDesktop, platformInfo, screentimeClear, screentimeDays, type ScreenDay } from '../platform';
import { dayKey, isDistracting, splitDay } from '../screentime';
import { setSettings, useSettings } from '../settings';
import { Empty, NumField, OnOff, Panel, Seg } from '../ui';
import { addDays, dur } from '../util';
import { w } from '../words';

export function ScreenTimeView() {
  const s = useSettings();
  const [days, setDays] = useState<ScreenDay[]>([]);
  const [picked, setPicked] = useState(() => dayKey(Date.now()));
  const [supported, setSupported] = useState(true);
  const load = () => {
    const now = Date.now();
    void screentimeDays(dayKey(addDays(now, -6)), dayKey(now)).then(setDays, () => {});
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
  const max = Math.max(1, ...r.top.map((x) => x.ms));
  const weekMax = Math.max(1, ...days.map((d) => splitDay(d, []).total));
  const name = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: 'short' });
  const mark = (app: string, bad: boolean) => setSettings({ distracting: bad ? [...s.distracting, app] : s.distracting.filter((x) => x.toLowerCase() !== app.toLowerCase()) });

  return (
    <div className="stack">
      <Panel icon={<Monitor size={18} />} title={w('screenTime')} right={<OnOff value={s.screenTime} onChange={(screenTime) => setSettings({ screenTime })} />}>
        <p className="desc">Counts which app is in front, all day, while Logbook is open. App names only (never websites or window titles). It stays on this computer. Time away from the keyboard isn't counted.</p>
        {!supported && <p className="err">This desktop doesn't let apps see which window is in front, so screen time can't be counted here (Hyprland, X11, Mac and Windows work).</p>}
        {!s.screenTime && <p className="dim">It's off. Switch it on to start counting.</p>}
        <Seg small value={picked} onChange={setPicked} options={days.map((d) => ({ v: d.day, label: name(d.day) }))} />
        <div className="row" style={{ gap: 24, margin: '10px 0' }}>
          <div><b style={{ fontSize: 22 }}>{dur(r.total)}</b><div className="dim small">on screen</div></div>
          <div><b style={{ fontSize: 22 }}>{dur(r.focused)}</b><div className="dim small">focused</div></div>
          <div><b style={{ fontSize: 22 }}>{dur(r.distracting)}</b><div className="dim small">distracting</div></div>
        </div>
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
              <div style={{ width: `${(x.ms / max) * 100}%`, background: x.distracting ? 'var(--danger)' : 'var(--accent)' }} />
            </div>
          </div>
        ))}
      </Panel>
      <Panel title="Last 7 days">
        {days.map((d) => {
          const x = splitDay(d, s.distracting);
          return (
            <div key={d.day} className="row" style={{ gap: 8, marginBottom: 6 }}>
              <span style={{ width: 40 }}>{name(d.day)}</span>
              <div className="hbar" style={{ height: 10, flex: 1 }}>
                <div style={{ width: `${(x.total / weekMax) * 100}%`, background: 'var(--accent)' }} />
              </div>
              <span className="dim" style={{ width: 70, textAlign: 'right' }}>{dur(x.total)}</span>
            </div>
          );
        })}
        <div className="row between" style={{ marginTop: 10 }}>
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
