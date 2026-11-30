// Day timeline: everyone's sessions as blocks on a bar per person.
// Your own blocks: drag an edge to fix a start/end time, click to edit, drag on empty space to add time you forgot to track.
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { putSession, useStore } from '../store';
import { getTracker, patchRunning } from '../tracker';
import { addDays, catColor, catInfo, dayLabel, dur, HOUR, MIN, startOfDay, timeOfDay, type Session } from '../util';
import { SessionEditor } from './SessionEditor';

const SNAP = 5 * MIN;

interface Drag {
  kind: 'start' | 'end' | 'new' | 'click';
  session: Session | null;
  /** Where the pointer went down (time). */
  anchor: number;
  start: number;
  end: number;
  /** Allowed range (neighbouring sessions, now). */
  min: number;
  max: number;
  moved: boolean;
}

export function Timeline({ who }: { who: string }) {
  const st = useStore();
  const [day, setDay] = useState(() => startOfDay(Date.now()));
  const [now, setNow] = useState(Date.now());
  const [editing, setEditing] = useState<Session | null>(null);
  const [creating, setCreating] = useState<{ start: number; end: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;

  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(i);
  }, []);

  const dayEnd = addDays(day, 1);
  const me = st.user?.id;
  const sessions = useMemo(() => st.sessions.filter((s) => s.start < dayEnd && (s.end ?? now) > day), [st.sessions, day, dayEnd, now]);

  // One lane per person: you first.
  const people = useMemo(() => {
    const list = [...st.members].sort((a, b) => (a.id === me ? -1 : b.id === me ? 1 : a.display_name.localeCompare(b.display_name)));
    return who === 'all' ? list : list.filter((m) => m.id === who);
  }, [st.members, me, who]);

  // Visible hours: 8:00–22:00, widened to fit the day's sessions.
  const [t0, t1] = useMemo(() => {
    let from = 8;
    let to = 22;
    for (const s of sessions) {
      const a = Math.max(s.start, day);
      const b = Math.min(s.end ?? now, dayEnd);
      from = Math.min(from, Math.floor((a - day) / HOUR));
      to = Math.max(to, Math.ceil((b - day) / HOUR));
    }
    return [day + from * HOUR, day + Math.min(24, to) * HOUR];
  }, [sessions, day, dayEnd, now]);
  const span = t1 - t0;
  const pct = (t: number) => ((Math.min(Math.max(t, t0), t1) - t0) / span) * 100;
  const hours: number[] = [];
  const stepH = span > 16 * HOUR ? 2 : 1;
  for (let h = t0; h <= t1; h += stepH * HOUR) hours.push(h);

  const timeAt = (e: React.PointerEvent, lane: HTMLElement) => {
    const r = lane.getBoundingClientRect();
    const t = t0 + ((e.clientX - r.left) / r.width) * span;
    return Math.round(t / SNAP) * SNAP;
  };

  /** Free space around time `t` in my lane, ignoring session `except`. */
  const bounds = (t: number, except: string | null) => {
    let min = t0;
    let max = Math.min(t1, now);
    for (const s of sessions) {
      if (s.user_id !== me || s.id === except) continue;
      const e = s.end ?? now;
      if (e <= t) min = Math.max(min, e);
      if (s.start >= t) max = Math.min(max, s.start);
    }
    return { min, max };
  };

  const down = (e: React.PointerEvent<HTMLDivElement>, kind: Drag['kind'], s: Session | null) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const lane = (e.currentTarget.closest('.tl-lane') as HTMLElement) ?? e.currentTarget;
    lane.setPointerCapture(e.pointerId);
    const t = timeAt(e, lane);
    if (kind === 'new') {
      const insideSession = sessions.some((x) => x.user_id === me && x.start <= t && (x.end ?? now) >= t);
      if (insideSession || t > now) return;
      const b = bounds(t, null);
      setDrag({ kind, session: null, anchor: t, start: t, end: t, min: b.min, max: b.max, moved: false });
    } else if (s) {
      const b = bounds(kind === 'start' ? s.start : (s.end ?? now), s.id);
      setDrag({ kind, session: s, anchor: t, start: s.start, end: s.end ?? now, min: b.min, max: b.max, moved: false });
    }
  };

  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const t = Math.min(Math.max(timeAt(e, e.currentTarget), d.min), d.max);
    const moved = d.moved || Math.abs(t - d.anchor) >= SNAP;
    if (d.kind === 'start') setDrag({ ...d, start: Math.min(t, d.end - MIN), moved });
    else if (d.kind === 'end') setDrag({ ...d, end: Math.max(t, d.start + MIN), moved });
    else if (d.kind === 'new') setDrag({ ...d, start: Math.min(d.anchor, t), end: Math.max(d.anchor, t), moved });
    else setDrag({ ...d, moved });
  };

  const up = () => {
    const d = dragRef.current;
    setDrag(null);
    if (!d) return;
    if (d.kind === 'click' || !d.moved) {
      if (d.session) setEditing(d.session);
      return;
    }
    if (d.kind === 'new') {
      if (d.end - d.start >= SNAP) setCreating({ start: d.start, end: d.end });
      return;
    }
    const s = d.session!;
    if (s.end === null) {
      // Running session: only its start can move.
      if (getTracker().running?.id === s.id) patchRunning({ start: d.start });
      return;
    }
    putSession({ ...s, start: d.start, end: d.end });
  };

  return (
    <div className="timeline">
      <div className="tl-head">
        <button className="iconbtn small" onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">
          <ChevronLeft size={16} />
        </button>
        <b>{dayLabel(day)}</b>
        <span className="dim">{new Date(day).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}</span>
        <button className="iconbtn small" disabled={day >= startOfDay(now)} onClick={() => setDay(addDays(day, 1))} aria-label="Next day">
          <ChevronRight size={16} />
        </button>
        {day !== startOfDay(now) && (
          <button className="btn" onClick={() => setDay(startOfDay(now))}>
            Today
          </button>
        )}
      </div>
      <p className="desc">Drag the edge of one of your blocks to fix when it started or ended. Click a block to edit it. Drag across an empty part of your row to add time you forgot to track.</p>

      <div className="tl-grid">
        <div className="tl-hours">
          {hours.map((h) => (
            <span key={h} style={{ left: `${pct(h)}%` }}>
              {new Date(h).toLocaleTimeString([], { hour: 'numeric' })}
            </span>
          ))}
        </div>
        {people.map((p) => {
          const mine = p.id === me;
          const list = sessions.filter((s) => s.user_id === p.id);
          const total = list.reduce((a, s) => a + Math.min(s.end ?? now, dayEnd) - Math.max(s.start, day), 0);
          return (
            <div className="tl-row" key={p.id}>
              <div className="tl-name">
                <span>{mine ? 'Me' : p.display_name}</span>
                <span className="dim small">{dur(total)}</span>
              </div>
              <div
                className={`tl-lane ${mine ? 'mine' : ''}`}
                onPointerDown={mine ? (e) => down(e, 'new', null) : undefined}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={() => setDrag(null)}
              >
                {hours.map((h) => (
                  <i key={h} className="tl-tick" style={{ left: `${pct(h)}%` }} />
                ))}
                {day === startOfDay(now) && now < t1 && <i className="tl-now" style={{ left: `${pct(now)}%` }} />}
                {list.map((s) => {
                  const live = drag?.session?.id === s.id ? drag : null;
                  const a = live ? live.start : s.start;
                  const b = live ? live.end : (s.end ?? now);
                  const left = pct(a);
                  const width = Math.max(pct(b) - left, 0.4);
                  const color = catColor(s.category);
                  const task = st.tasks.find((t) => t.id === s.task_id)?.title;
                  return (
                    <div
                      key={s.id}
                      className={`tl-block ${s.end === null ? 'running' : ''} ${live ? 'dragging' : ''}`}
                      style={{ left: `${left}%`, width: `${width}%`, background: color }}
                      title={`${catInfo(s.category).label}${task ? ` · ${task}` : ''}\n${timeOfDay(a)} – ${s.end === null && !live ? 'now' : timeOfDay(b)} (${dur(b - a)})${s.note ? `\n${s.note}` : ''}`}
                      onPointerDown={mine ? (e) => down(e, 'click', s) : undefined}
                    >
                      {mine && <div className="tl-handle left" onPointerDown={(e) => down(e, 'start', s)} />}
                      <span className="tl-label">{task ?? catInfo(s.category).label}</span>
                      {mine && s.end !== null && <div className="tl-handle right" onPointerDown={(e) => down(e, 'end', s)} />}
                      {live && live.moved && (
                        <span className="tl-tip">
                          {timeOfDay(a)} – {timeOfDay(b)}
                        </span>
                      )}
                    </div>
                  );
                })}
                {drag?.kind === 'new' && mine && drag.end > drag.start && (
                  <div className="tl-block new" style={{ left: `${pct(drag.start)}%`, width: `${pct(drag.end) - pct(drag.start)}%` }}>
                    <span className="tl-tip">
                      {timeOfDay(drag.start)} – {timeOfDay(drag.end)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {editing && <SessionEditor session={editing} onClose={() => setEditing(null)} />}
      {creating && <SessionEditor session={null} initial={creating} onClose={() => setCreating(null)} />}
    </div>
  );
}
