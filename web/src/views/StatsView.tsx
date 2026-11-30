import { w } from '../words';
import { BookOpen, Flag, Boxes, CalendarDays, ChartColumn, Clock3, Flame, Gauge, GitBranch, ListTodo, Users } from 'lucide-react';
import { sizeText, useEditorEvents } from '../unity';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { designPages, type DesignPage } from '../platform';
import { currentProjectId } from '../store';
import { HISTORY_DAYS, useStore } from '../store';
import { CatIcon, Panel, Seg } from '../ui';
import { addDays, catColor, CATEGORIES, DAY, dur, hours, overlapMs, startOfDay, startOfWeek, type Session } from '../util';
import { useNow } from './TimerView';
import { forecast, forecastText } from '../forecast';
import { streaks } from '../insights';
import { BestsPanel } from './stats/BestsPanel';
import { GoalsPanel } from './stats/GoalsPanel';
import { WishlistPanel } from './stats/WishlistPanel';
import { TakeCarePanel } from './stats/TakeCarePanel';
import { WrappedView } from './Wrapped';
import { ShareCard } from './ShareCard';
import type { WrappedData } from '../wrapped';
import { showWrappedBanner } from '../wrapped';
import { featureOn, getSettings, setSettings, useSettings } from '../settings';

type Range = 'week' | 'last7' | '30' | '90';

export function StatsView() {
  const st = useStore();
  const now = useNow(30_000);
  const [range, setRange] = useState<Range>('week');
  const [who, setWho] = useState('me');
  const settings = useSettings();
  const [wrapped, setWrapped] = useState<number | null>(null);
  const [share, setShare] = useState<{ wrapped: WrappedData | null; year: boolean } | null>(null);
  const banner = showWrappedBanner(now, settings.wrappedDismissed);
  // This year and the four before it (a year with nothing tracked shows "Nothing yet").
  const years = Array.from({ length: 5 }, (_, i) => new Date(now).getFullYear() - i);

  const meId = st.user?.id;
  const people = who === 'me' ? [meId] : who === 'all' ? null : [who];
  const sessions = useMemo(() => st.sessions.filter((s) => !people || people.includes(s.user_id)), [st.sessions, who, meId]);

  const today0 = startOfDay(now);
  const from = range === 'week' ? startOfWeek(now) : addDays(today0, range === 'last7' ? -6 : range === '30' ? -29 : -89);
  const nDays = range === 'week' ? 7 : Math.round((today0 - from) / DAY) + 1;
  const days = Array.from({ length: nDays }, (_, i) => addDays(from, i));
  const to = addDays(from, nDays);

  const sum = (list: Session[], a: number, b: number) => list.reduce((acc, s) => acc + overlapMs(s, a, b, now), 0);
  const perDay = days.map((d) => {
    const next = addDays(d, 1);
    const cats = CATEGORIES.map((c) => ({ c: c.id, ms: sum(sessions.filter((s) => s.category === c.id), d, next) }));
    return { d, cats, total: cats.reduce((a, x) => a + x.ms, 0) };
  });
  const total = perDay.reduce((a, x) => a + x.total, 0);
  const elapsedDays = days.filter((d) => d <= today0).length || 1;
  const catTotals = CATEGORIES.map((c) => ({ c, ms: perDay.reduce((a, x) => a + x.cats.find((y) => y.c === c.id)!.ms, 0) }))
    .filter((x) => x.ms > 0)
    .sort((a, b) => b.ms - a.ms);
  const longest = sessions.filter((s) => s.start >= from && s.start < to).reduce((m, s) => Math.max(m, (s.end ?? now) - s.start), 0);

  const streak = useMemo(() => streaks(sessions, now).current, [sessions, today0]);


  const branchTotals = (() => {
    const m = new Map<string, number>();
    for (const x of sessions) if (x.branch) m.set(x.branch, (m.get(x.branch) ?? 0) + overlapMs(x, from, to, now));
    return [...m.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 8);
  })();

  const taskTotals = st.tasks
    .map((t) => ({ t, ms: sum(sessions.filter((s) => s.task_id === t.id), from, to) }))
    .filter((x) => x.ms > 0)
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 8);
  const memberTotals = st.members.map((m) => ({ m, ms: sum(st.sessions.filter((s) => s.user_id === m.id), from, to) })).sort((a, b) => b.ms - a.ms);

  return (
    <div className="stack">
      <div className="row between">
        <Seg<Range>
          value={range}
          onChange={setRange}
          options={[
            { v: 'week', label: 'This week' },
            { v: 'last7', label: '7 days' },
            { v: '30', label: '30 days' },
            { v: '90', label: '90 days' },
          ]}
        />
        <span className="row" style={{ gap: 8 }}>
          <button className="btn" onClick={() => setShare({ wrapped: null, year: false })} title="A picture of your stats to post">
            {w('share')}
          </button>
          <select className="field" title="Wrapped: your year in review" value="" onChange={(e) => e.target.value && setWrapped(Number(e.target.value))}>
            <option value="">🎁 Wrapped…</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <Seg value={who} onChange={setWho} options={[{ v: 'me', label: 'Me' }, { v: 'all', label: 'Everyone' }, ...st.members.filter((m) => m.id !== meId).map((m) => ({ v: m.id, label: m.display_name }))]} />
        </span>
      </div>

      <TakeCarePanel now={now} />
      {banner && (
        <div className="panel row between" style={{ padding: '12px 16px' }}>
          <b>🎉 Your {banner} Wrapped is ready.</b>
          <span className="row" style={{ gap: 8 }}>
            <button className="btn primary" onClick={() => setWrapped(banner)}>
              Open
            </button>
            <button className="btn ghost" onClick={() => setSettings({ wrappedDismissed: [...settings.wrappedDismissed, banner] })}>
              Not now
            </button>
          </span>
        </div>
      )}
      {wrapped !== null && (
        <WrappedView
          year={wrapped}
          onClose={() => setWrapped(null)}
          onShare={(w) => {
            setWrapped(null);
            setShare({ wrapped: w, year: true });
          }}
        />
      )}
      {share && <ShareCard initial={share.year ? 'year' : 'week'} wrapped={share.wrapped} onClose={() => setShare(null)} />}

      <div className="kpis">
        <Kpi v={`${hours(total)}h`} l={w('total')} />
        <Kpi v={dur(total / elapsedDays)} l={w('dailyAverage')} />
        <Kpi v={`${streak} day${streak === 1 ? '' : 's'}`} l={w('streak')} icon={<Flame size={16} color="var(--warn)" />} />
        <Kpi v={dur(longest)} l={w('longestSession')} />
      </div>

      <Panel icon={<ChartColumn size={18} />} title={w('timePerDay')}>
        <StackedBars data={perDay} now={now} />
        <div className="legend">
          {CATEGORIES.map((c) => (
            <span key={c.id}>
              <i style={{ background: catColor(c.id) }} />
              {c.label}
            </span>
          ))}
        </div>
      </Panel>

      {featureOn(settings, 'steam') && <WishlistPanel />}

      <Panel icon={<CalendarDays size={18} />} title={w('activity')}>
        <Calendar sessions={sessions} now={now} />
      </Panel>

      <div className="grid">
        <GoalsPanel now={now} />
        <BestsPanel now={now} />

        <Panel icon={<CatIcon c="art" size={18} />} title="Code vs art vs the rest">
          {catTotals.length === 0 && <div className="empty">No time in this range.</div>}
          {catTotals.map(({ c, ms }) => (
            <div key={c.id} style={{ marginBottom: 10 }}>
              <div className="row between" style={{ marginBottom: 4, fontSize: 13.5 }}>
                <span className="row" style={{ gap: 7 }}>
                  <i style={{ width: 10, height: 10, borderRadius: 3, background: catColor(c.id), display: 'inline-block' }} />
                  {c.label}
                </span>
                <span className="muted">
                  {dur(ms)} · {Math.round((ms / total) * 100)}%
                </span>
              </div>
              <div className="hbar">
                <div style={{ width: `${(ms / catTotals[0].ms) * 100}%`, background: catColor(c.id) }} />
              </div>
            </div>
          ))}
        </Panel>

        <Panel icon={<ListTodo size={18} />} title={w('topTasks')}>
          {taskTotals.length === 0 && <div className="empty">No time logged to tasks in this range.</div>}
          <div className="list">
            {taskTotals.map(({ t, ms }) => (
              <div className="item" key={t.id}>
                <CatIcon c={t.category} />
                <div className="grow title">{t.title}</div>
                <div className="time">{dur(ms)}</div>
              </div>
            ))}
          </div>
        </Panel>

        {branchTotals.length > 0 && (
          <Panel icon={<GitBranch size={18} />} title="By branch">
            <div className="list">
              {branchTotals.map(([b, ms]) => (
                <div key={b} className="estrow">
                  <div className="row between small">
                    <span className="mono">{b}</span>
                    <span>{dur(ms)}</span>
                  </div>
                  <div className="hbar" style={{ height: 6 }}>
                    <div style={{ width: `${(ms / branchTotals[0][1]) * 100}%`, background: 'var(--accent)' }} />
                  </div>
                </div>
              ))}
            </div>
          </Panel>
        )}

        {st.milestones.some((m) => st.tasks.some((t) => t.milestone_id === m.id)) && (
          <Panel icon={<Flag size={18} />} title="Milestones: burn-up">
            <p className="desc">The line on top is how many tasks the milestone has (it rising is scope creep); the filled area is how many are done. When they meet, it’s finished.</p>
            {st.milestones.map((m) => {
              const f = forecast(m, st.tasks, now);
              if (!f.total) return null;
              const t = forecastText(f, m.due);
              return (
                <div key={m.id} style={{ marginBottom: 14 }}>
                  <div className="row between small">
                    <b>{m.name}</b>
                    <span className={t.bad ? 'err' : 'dim'}>
                      {f.done}/{f.total} · {t.text}
                      {f.added ? ` · +${f.added} added` : ''}
                    </span>
                  </div>
                  <BurnUp points={f.points} />
                </div>
              );
            })}
          </Panel>
        )}

        <DesignProgress />

        <Panel icon={<Gauge size={18} />} title="Estimates vs. actual">
          <EstimateAccuracy tasks={st.tasks} />
        </Panel>

        <Panel icon={<Clock3 size={18} />} title={w('bestHours')}>
          <BestHours sessions={sessions} now={now} />
        </Panel>

        {featureOn(settings, 'unity') && <UnityPanel from={from} to={to} people={people} tracked={sessions.reduce((a, x) => a + overlapMs(x, from, to, now), 0)} />}

        {st.members.length > 1 && (
          <Panel icon={<Users size={18} />} title={w('teamPanel')}>
            <div className="list">
              {memberTotals.map(({ m, ms }) => (
                <div className="item" key={m.id}>
                  <div className="grow title">{m.id === meId ? `${m.display_name} (you)` : m.display_name}</div>
                  <div className="time">{dur(ms)}</div>
                </div>
              ))}
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}

/** How long finished tasks really took compared to their estimates. */
function EstimateAccuracy({ tasks }: { tasks: { id: string; title: string; num: number; category: string; status: string; estimate_min: number; total_ms: number; updated: number }[] }) {
  const done = tasks.filter((t) => t.status === 'done' && t.estimate_min > 0 && t.total_ms > 0).sort((a, b) => b.updated - a.updated);
  if (!done.length) return <div className="empty">Give tasks an estimate (like ~2h) and finish them to see how close your guesses are.</div>;
  const est = done.reduce((a, t) => a + t.estimate_min * 60_000, 0);
  const real = done.reduce((a, t) => a + t.total_ms, 0);
  const ratio = real / est;
  const byCat = CATEGORIES.map((c) => {
    const list = done.filter((t) => t.category === c.id);
    const e = list.reduce((a, t) => a + t.estimate_min * 60_000, 0);
    return { c, n: list.length, r: e ? list.reduce((a, t) => a + t.total_ms, 0) / e : 0 };
  }).filter((x) => x.n > 0);
  const verdict = ratio > 1.1 ? `Tasks take ${ratio.toFixed(1)}× your estimates on average` : ratio < 0.9 ? `Tasks take ${Math.round(ratio * 100)}% of your estimates on average` : 'Your estimates are spot on';
  const max = Math.max(...done.slice(0, 8).map((t) => Math.max(t.total_ms, t.estimate_min * 60_000)));
  return (
    <>
      <p style={{ margin: '0 0 6px' }}>
        <b>{verdict}</b> <span className="dim small">({done.length} finished task{done.length === 1 ? '' : 's'})</span>
      </p>
      {byCat.length > 1 && (
        <p className="dim small" style={{ margin: '0 0 10px' }}>
          {byCat.map((x) => `${x.c.label} ${x.r.toFixed(1)}×`).join(' · ')}
        </p>
      )}
      <div className="list">
        {done.slice(0, 8).map((t) => {
          const e = t.estimate_min * 60_000;
          const over = t.total_ms > e;
          return (
            <div key={t.id} className="estrow">
              <div className="row between small">
                <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {t.num ? <span className="tasknum">#{t.num}</span> : null}
                  {t.title}
                </span>
                <span className={over ? 'err' : 'ok'}>
                  {dur(t.total_ms)} / {dur(e)}
                </span>
              </div>
              <div className="estbar">
                <i className="est" style={{ width: `${(e / max) * 100}%` }} />
                <i className="real" style={{ width: `${(t.total_ms / max) * 100}%`, background: over ? 'var(--danger)' : catColor(t.category) }} />
              </div>
            </div>
          );
        })}
      </div>
      <div className="dim small" style={{ marginTop: 6 }}>Bar = time spent, outline = estimate.</div>
    </>
  );
}

/** When you get the most done: hours of the day × weekdays over the last 8 weeks. */
function BestHours({ sessions, now }: { sessions: Session[]; now: number }) {
  const HOUR = 3_600_000;
  const from = addDays(startOfDay(now), -56);
  const grid = useMemo(() => {
    const g = Array.from({ length: 7 }, () => new Array(24).fill(0) as number[]);
    for (const s of sessions) {
      let a = Math.max(s.start, from);
      const b = s.end ?? now;
      while (a < b) {
        const d = new Date(a);
        const hourEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime();
        const seg = Math.min(b, hourEnd) - a;
        g[(d.getDay() + 6) % 7][d.getHours()] += seg; // Monday first
        a += seg;
      }
    }
    return g;
  }, [sessions, from, now]);
  const max = Math.max(...grid.flat());
  if (max <= 0) return <div className="empty">Track some time to see when you work best.</div>;
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const FULL_DAYS = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];
  const dayTotals = grid.map((r) => r.reduce((a, x) => a + x, 0));
  const bestDay = dayTotals.indexOf(Math.max(...dayTotals));
  // Best 3-hour window across all days.
  const hourTotals = Array.from({ length: 24 }, (_, h) => grid.reduce((a, r) => a + r[h], 0));
  let bestH = 0;
  let bestV = -1;
  for (let h = 0; h < 24; h++) {
    const v = hourTotals[h] + hourTotals[(h + 1) % 24] + hourTotals[(h + 2) % 24];
    if (v > bestV) {
      bestV = v;
      bestH = h;
    }
  }
  const hl = (h: number) => new Date(2000, 0, 1, h % 24).toLocaleTimeString([], { hour: 'numeric' });
  return (
    <>
      <p style={{ margin: '0 0 10px' }}>
        You work the most on <b>{FULL_DAYS[bestDay]}</b>, and between <b>{hl(bestH)}</b> and <b>{hl(bestH + 3)}</b>.
      </p>
      <div className="hourgrid" role="img" aria-label="Time worked by weekday and hour">
        <span />
        {Array.from({ length: 24 }, (_, h) => (
          <span key={h} className="hg-h">
            {h % 3 === 0 ? hl(h).replace(':00', '').replace(' ', '') : ''}
          </span>
        ))}
        {grid.map((row, d) => (
          <Fragment key={d}>
            <span className="hg-d">{DAYS[d]}</span>
            {row.map((ms, h) => (
              <i
                key={h}
                style={{ background: ms > 0 ? `rgba(var(--accent-rgb), ${0.15 + 0.85 * (ms / max)})` : undefined }}
                title={`${DAYS[d]} ${hl(h)}–${hl(h + 1)}: ${dur(ms)} over 8 weeks`}
              />
            ))}
          </Fragment>
        ))}
      </div>
    </>
  );
}

/** GitHub-style grid: one square per day for the last ~17 weeks, darker = more time. */
function Calendar({ sessions, now }: { sessions: Session[]; now: number }) {
  const today0 = startOfDay(now);
  const weeks = Math.floor(HISTORY_DAYS / 7);
  const first = addDays(startOfWeek(now), -7 * (weeks - 1));
  const cells = useMemo(() => {
    const out: { d: number; ms: number }[] = [];
    for (let d = first; d < addDays(startOfWeek(now), 7); d = addDays(d, 1)) {
      const next = addDays(d, 1);
      out.push({ d, ms: d > today0 ? -1 : sessions.reduce((a, s) => a + overlapMs(s, d, next, now), 0) });
    }
    return out;
  }, [sessions, first, today0]);
  const level = (ms: number) => (ms <= 0 ? 0 : ms < 30 * 60_000 ? 1 : ms < 2 * 3_600_000 ? 2 : ms < 4 * 3_600_000 ? 3 : 4);
  const shade = (l: number) => (l === 0 ? undefined : `rgba(var(--accent-rgb), ${[0, 0.3, 0.55, 0.8, 1][l]})`);
  const active = cells.filter((c) => c.ms > 0).length;
  return (
    <>
      <div className="heat" role="img" aria-label="Time worked per day">
        {cells.map((c) => (
          <i
            key={c.d}
            className={c.ms < 0 ? 'future' : c.d === today0 ? 'today' : ''}
            style={{ background: shade(level(c.ms)) }}
            title={`${new Date(c.d).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}: ${c.ms > 0 ? dur(c.ms) : 'nothing'}`}
          />
        ))}
      </div>
      <div className="heat-legend">
        <span style={{ marginRight: 'auto' }}>
          {active} day{active === 1 ? '' : 's'} worked in the last {weeks} weeks
        </span>
        Less
        {[0, 1, 2, 3, 4].map((l) => (
          <i key={l} style={{ background: shade(l) ?? 'var(--bg-elevated)' }} />
        ))}
        More
      </div>
    </>
  );
}

function Kpi({ v, l, icon }: { v: string; l: string; icon?: React.ReactNode }) {
  return (
    <div className="kpi">
      <div className="v row" style={{ gap: 6 }}>
        {v}
        {icon}
      </div>
      <div className="l">{l}</div>
    </div>
  );
}

type DayData = { d: number; cats: { c: string; ms: number }[]; total: number };

function StackedBars({ data, now }: { data: DayData[]; now: number }) {
  const [tip, setTip] = useState<{ x: number; y: number; day: DayData } | null>(null);
  const W = 720;
  const H = 220;
  const padL = 34;
  const padB = 24;
  const padT = 8;
  const maxH = Math.max(1, Math.ceil(Math.max(...data.map((d) => d.total)) / 3_600_000));
  const step = maxH <= 4 ? 1 : maxH <= 10 ? 2 : maxH <= 20 ? 4 : 8;
  const top = Math.ceil(maxH / step) * step;
  const plotH = H - padB - padT;
  const slot = (W - padL) / data.length;
  const bw = Math.max(3, Math.min(42, slot * 0.62));
  const y = (ms: number) => (ms / (top * 3_600_000)) * plotH;
  const labelEvery = data.length > 31 ? 14 : data.length > 14 ? 5 : 1;
  const today0 = startOfDay(now);

  return (
    <div style={{ position: 'relative' }} onMouseLeave={() => setTip(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block', overflow: 'visible' }} role="img" aria-label="Hours per day by category">
        {Array.from({ length: top / step + 1 }, (_, i) => i * step).map((h) => (
          <g key={h}>
            <line x1={padL} x2={W} y1={padT + plotH - y(h * 3_600_000)} y2={padT + plotH - y(h * 3_600_000)} stroke="var(--border-subtle)" strokeWidth={1} />
            <text x={padL - 8} y={padT + plotH - y(h * 3_600_000) + 4} textAnchor="end" fontSize={11} fill="var(--text-dim)">
              {h}h
            </text>
          </g>
        ))}
        {data.map((day, i) => {
          const x = padL + i * slot + (slot - bw) / 2;
          let acc = 0;
          const segs = day.cats.filter((c) => c.ms > 0);
          return (
            <g key={day.d}>
              <rect
                x={padL + i * slot}
                y={padT}
                width={slot}
                height={plotH}
                fill="transparent"
                onMouseMove={(e) => setTip({ x: e.clientX, y: e.clientY, day })}
              />
              {segs.map((c, j) => {
                const h = y(c.ms);
                const yTop = padT + plotH - acc - h;
                acc += h;
                const isTop = j === segs.length - 1;
                const gap = j > 0 ? 2 : 0;
                return (
                  <path
                    key={c.c}
                    d={roundedTop(x, yTop, bw, Math.max(0, h - gap), isTop ? Math.min(4, h / 2) : 0)}
                    fill={catColor(c.c)}
                    pointerEvents="none"
                  />
                );
              })}
              {i % labelEvery === 0 && (
                <text x={padL + i * slot + slot / 2} y={H - 6} textAnchor="middle" fontSize={11} fill={day.d === today0 ? 'var(--text)' : 'var(--text-dim)'} fontWeight={day.d === today0 ? 700 : 400}>
                  {data.length <= 7 ? new Date(day.d).toLocaleDateString([], { weekday: 'short' }) : new Date(day.d).toLocaleDateString([], { month: 'numeric', day: 'numeric' })}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {tip && (
        <div className="tip" style={{ left: tip.x + 14, top: tip.y + 10 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>
            {new Date(tip.day.d).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}
          </div>
          {tip.day.cats
            .filter((c) => c.ms > 0)
            .map((c) => (
              <div className="r" key={c.c}>
                <span className="row" style={{ gap: 6 }}>
                  <i style={{ width: 8, height: 8, borderRadius: 2, background: catColor(c.c), display: 'inline-block' }} />
                  {CATEGORIES.find((x) => x.id === c.c)!.label}
                </span>
                <b>{dur(c.ms)}</b>
              </div>
            ))}
          <div className="r" style={{ borderTop: '1px solid var(--border-subtle)', marginTop: 4, paddingTop: 4 }}>
            <span>Total</span>
            <b>{dur(tip.day.total)}</b>
          </div>
        </div>
      )}
    </div>
  );
}

function roundedTop(x: number, y: number, w: number, h: number, r: number) {
  if (h <= 0) return '';
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

/** Unity editor numbers (from the Logbook Unity package): time spent waiting, play testing, builds, errors. */
function UnityPanel({ from, to, people, tracked }: { from: number; to: number; people: (string | undefined)[] | null; tracked: number }) {
  // Builds use 90 days so the size history has something to compare against.
  const since = useMemo(() => Math.min(from, addDays(startOfDay(Date.now()), -90)), [from]);
  const all = useEditorEvents(since);
  const mine = all.filter((e) => !people || people.includes(e.user_id));
  const inRange = mine.filter((e) => e.at >= from && e.at < to);
  if (!mine.length) return null;
  const waits = { compile: 0, reload: 0, enterplay: 0, import: 0 } as Record<string, number>;
  let play = 0;
  let plays = 0;
  let errors = 0;
  let warnings = 0;
  for (const e of inRange) {
    if (e.kind === 'wait') waits[e.data.what] = (waits[e.data.what] ?? 0) + e.ms;
    else if (e.kind === 'play') {
      play += e.ms;
      plays++;
    } else if (e.kind === 'errors') {
      errors += e.ms;
      warnings += Number(e.data.warnings) || 0;
    }
  }
  const waited = Object.values(waits).reduce((a, x) => a + x, 0);
  const labels: Record<string, string> = { compile: 'Compiling scripts', reload: 'Domain reload', enterplay: 'Entering play mode', import: 'Importing assets' };
  const builds = mine.filter((e) => e.kind === 'build').sort((a, b) => b.at - a.at);
  const okBuilds = builds.filter((b) => b.data.result === 'Succeeded' && b.data.bytes > 0);
  const maxSize = Math.max(1, ...okBuilds.slice(0, 10).map((b) => b.data.bytes));
  /** Size change since the previous successful build for the same platform. */
  const change = (b: (typeof builds)[number]) => {
    const prev = okBuilds.find((o) => o.at < b.at && o.data.platform === b.data.platform);
    if (!prev || !b.data.bytes) return '';
    const d = b.data.bytes - prev.data.bytes;
    if (Math.abs(d) < 1024 * 100) return ' · same size';
    return ` · ${d > 0 ? '+' : '−'}${sizeText(Math.abs(d))}`;
  };
  return (
    <Panel icon={<Boxes size={18} />} title="Unity">
      <div className="stack">
        <div>
          <p style={{ margin: '0 0 8px' }}>
            Waiting on Unity: <b>{dur(waited)}</b>
            {tracked > 0 && waited > 0 ? <span className="dim"> ({waited / tracked < 0.01 ? 'under 1%' : `${Math.round((waited / tracked) * 100)}%`} of tracked time)</span> : null}
          </p>
          {Object.entries(waits)
            .filter(([, ms]) => ms > 0)
            .sort((a, b) => b[1] - a[1])
            .map(([k, ms]) => (
              <div key={k} className="estrow">
                <div className="row between small">
                  <span>{labels[k] ?? k}</span>
                  <span>{dur(ms)}</span>
                </div>
                <div className="hbar" style={{ height: 6 }}>
                  <div style={{ width: `${(ms / waited) * 100}%`, background: 'var(--accent)' }} />
                </div>
              </div>
            ))}
          {waits.reload > waits.compile && waits.reload > 60_000 && (
            <p className="dim small" style={{ marginTop: 6 }}>
              Domain reloads take the most time. In Unity: Edit → Project Settings → Editor → Enter Play Mode Settings → “Do not reload Domain or Scene” makes entering play mode much faster (static fields then keep their values between runs).
            </p>
          )}
        </div>
        <div className="row small" style={{ gap: 18 }}>
          <span>
            Play testing: <b>{dur(play)}</b> <span className="dim">({plays} runs)</span>
          </span>
          <span>
            Console: <b style={{ color: errors ? 'var(--danger)' : undefined }}>{errors} errors</b>, {warnings} warnings
          </span>
        </div>
        {builds.length > 0 && (
          <div>
            <h4 style={{ margin: '4px 0 6px' }}>Builds</h4>
            {builds.slice(0, 10).map((b) => (
              <div key={b.id} className="estrow">
                <div className="row between small">
                  <span>
                    {new Date(b.at).toLocaleDateString([], { month: 'short', day: 'numeric' })} · {b.data.platform}
                    {b.data.result !== 'Succeeded' ? <span className="err"> · {String(b.data.result).toLowerCase()}</span> : null}
                    <span className="dim"> · {b.user}</span>
                  </span>
                  <span>
                    {b.data.bytes ? sizeText(b.data.bytes) : '—'}
                    <span className="dim">{change(b)} · {dur(b.ms)}</span>
                  </span>
                </div>
                {b.data.bytes > 0 && <div className="buildbar" style={{ width: `${(b.data.bytes / maxSize) * 100}%` }} />}
              </div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}

function BurnUp({ points }: { points: { day: number; scope: number; done: number }[] }) {
  const W = 600;
  const H = 90;
  if (points.length < 2) return <div className="dim small">Check back tomorrow for the chart.</div>;
  const max = Math.max(1, ...points.map((p) => p.scope));
  const x = (i: number) => (i / (points.length - 1)) * W;
  const y = (v: number) => H - 4 - (v / max) * (H - 8);
  const line = (k: 'scope' | 'done') => points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" role="img" aria-label="Burn-up chart">
      <path d={`${line('done')} L${W},${H} L0,${H} Z`} fill="rgba(var(--accent-rgb), 0.25)" />
      <path d={line('done')} fill="none" stroke="var(--accent)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      <path d={line('scope')} fill="none" stroke="var(--text-2, #aaa)" strokeWidth={2} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Status order: anything else (e.g. "review") sits between draft and done. */
const STATUS_ORDER = ['idea', 'todo', 'draft', 'wip', 'review', 'done', 'final'];
const statusRank = (s: string) => {
  const i = STATUS_ORDER.indexOf(s);
  return i < 0 ? 3.5 : i;
};
const isDone = (s: string) => s === 'done' || s === 'final' || s === 'complete' || s === 'finished';

/** Design doc progress: Obsidian pages with `status:` in the project folder (the same field the Design Status base shows). */
function DesignProgress() {
  const pid = currentProjectId();
  const folder = pid ? getSettings().projectFolders[pid] ?? '' : '';
  const [pages, setPages] = useState<DesignPage[] | null>(null);
  useEffect(() => {
    if (!folder) return;
    let cancel = false;
    const load = () => void designPages(folder).then((p) => !cancel && setPages(p));
    load();
    const t = window.setInterval(load, 60_000);
    return () => {
      cancel = true;
      window.clearInterval(t);
    };
  }, [folder]);
  if (!folder || !pages || pages.length === 0) return null;
  const statuses = [...new Set(pages.map((p) => p.status))].sort((a, b) => statusRank(a) - statusRank(b));
  const done = pages.filter((p) => isDone(p.status)).length;
  const kinds = [...new Set(pages.map((p) => p.kind || 'other'))].sort();
  const color = (s: string) => (isDone(s) ? 'var(--accent)' : s === 'idea' ? 'var(--border-subtle, #444)' : `rgba(var(--accent-rgb), ${0.25 + 0.5 * (statusRank(s) / 5)})`);
  const recent = [...pages].sort((a, b) => b.modified - a.modified).slice(0, 5);
  return (
    <Panel icon={<BookOpen size={18} />} title="Design doc">
      <p style={{ margin: '0 0 8px' }}>
        <b>{done}</b> of {pages.length} pages done · {pages.reduce((a, p) => a + p.words, 0).toLocaleString()} words
      </p>
      <div className="hbar" style={{ height: 10, display: 'flex' }}>
        {statuses.map((s) => (
          <div key={s} title={`${s}: ${pages.filter((p) => p.status === s).length}`} style={{ width: `${(pages.filter((p) => p.status === s).length / pages.length) * 100}%`, background: color(s) }} />
        ))}
      </div>
      <div className="row small" style={{ gap: 12, margin: '6px 0 10px', flexWrap: 'wrap' }}>
        {statuses.map((s) => (
          <span key={s}>
            <i style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 2, background: color(s), marginRight: 4 }} />
            {s} {pages.filter((p) => p.status === s).length}
          </span>
        ))}
      </div>
      {kinds.length > 1 &&
        kinds.map((k) => {
          const list = pages.filter((p) => (p.kind || 'other') === k);
          const d = list.filter((p) => isDone(p.status)).length;
          return (
            <div key={k} className="estrow">
              <div className="row between small">
                <span>{k}</span>
                <span>
                  {d}/{list.length}
                </span>
              </div>
              <div className="hbar" style={{ height: 6 }}>
                <div style={{ width: `${(d / list.length) * 100}%`, background: 'var(--accent)' }} />
              </div>
            </div>
          );
        })}
      <div className="dim small" style={{ marginTop: 8 }}>
        Recently edited: {recent.map((p) => `${p.title} (${p.status})`).join(', ')}
      </div>
    </Panel>
  );
}
