import { w } from '../words';
import { CalendarRange, Download, ScrollText, FileCode2, GitCommitHorizontal, History, Package, Pencil } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { CatChip, Empty, Panel, Seg } from '../ui';
import { featureOn, getSettings } from '../settings';
import { catInfo, dayLabel, dur, sessionMs, startOfDay, timeOfDay, type Session } from '../util';

const catLabel = (c: string) => catInfo(c).label;
import { SessionEditor } from './SessionEditor';
import { Timeline } from './Timeline';
import { WeeklySummary } from './WeeklySummary';
import { PatchNotes } from './PatchNotes';
import { ClipsList } from './Clips';
import { sizeText, useEditorEvents, type EditorEvent } from '../unity';
import { addDays } from '../util';

export function HistoryView() {
  const st = useStore();
  const [who, setWho] = useState<string>('all');
  const [editing, setEditing] = useState<Session | null>(null);
  const [limitDays, setLimitDays] = useState(14);
  const [view, setView] = useState<'list' | 'timeline' | 'clips'>('list');
  const [weekly, setWeekly] = useState(false);
  const [patch, setPatch] = useState(false);

  const filtered = useMemo(() => st.sessions.filter((s) => who === 'all' || s.user_id === who), [st.sessions, who]);
  const days = useMemo(() => {
    const m = new Map<number, Session[]>();
    for (const s of filtered) {
      const d = startOfDay(s.start);
      m.set(d, [...(m.get(d) ?? []), s]);
    }
    return [...m.entries()].sort((a, b) => b[0] - a[0]);
  }, [filtered]);
  const taskTitle = (id: string | null) => st.tasks.find((t) => t.id === id)?.title;
  // Unity builds show up in the devlog on the day they happened.
  const since = useMemo(() => startOfDay(addDays(Date.now(), -120)), []);
  const events = useEditorEvents(since);
  const builds = useMemo(() => {
    const m = new Map<number, EditorEvent[]>();
    for (const e of events) if (e.kind === 'build' && (who === 'all' || e.user_id === who)) m.set(startOfDay(e.at), [...(m.get(startOfDay(e.at)) ?? []), e]);
    return m;
  }, [events, who]);
  // Days with sessions or builds, newest first.
  const shownDays = useMemo(() => {
    const m = new Map(days);
    for (const d of builds.keys()) if (!m.has(d)) m.set(d, []);
    return [...m.entries()].sort((a, b) => b[0] - a[0]);
  }, [days, builds]);

  const exportCsv = () => {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const lines = ['date,start,end,minutes,person,category,task,note,commits,worked_on'];
    for (const s of filtered) {
      const d = new Date(s.start);
      lines.push(
        [d.toLocaleDateString('en-CA'), timeOfDay(s.start), s.end ? timeOfDay(s.end) : '', Math.round(sessionMs(s) / 60000), esc(s.user_name), s.category, esc(taskTitle(s.task_id) ?? ''), esc(s.note), esc(s.auto_note ?? ''), esc((s.worked_on ?? '').split('\n').join(', '))].join(','),
      );
    }
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `devtime-${new Date().toLocaleDateString('en-CA')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Panel
      icon={<History size={18} />}
      title={w('devlog')}
      right={
        <div className="row">
          <Seg
            small
            value={view}
            onChange={setView}
            options={[
              { v: 'list', label: 'List' },
              { v: 'timeline', label: 'Timeline' },
              { v: 'clips', label: 'Clips' },
            ]}
          />
          <Seg
            small
            value={who}
            onChange={setWho}
            options={[{ v: 'all', label: 'Everyone' }, ...st.members.map((m) => ({ v: m.id, label: m.id === st.user?.id ? 'Me' : m.display_name }))]}
          />
          {featureOn(getSettings(), 'patchNotes') && (
          <button className="btn" onClick={() => setPatch(true)} title="Patch notes from finished tasks">
            <ScrollText size={15} /> Patch notes
          </button>
          )}
          <button className="btn" onClick={() => setWeekly(true)} title="Write up this week">
            <CalendarRange size={15} /> Weekly
          </button>
          <button className="btn" onClick={exportCsv}>
            <Download size={15} /> CSV
          </button>
        </div>
      }
    >
      {view === 'timeline' && <Timeline who={who} />}
      {view === 'clips' && <ClipsList />}
      {view === 'list' && <p className="desc">Every session with its note — a running record of what got built and when.</p>}
      {view === 'list' && shownDays.length === 0 && <Empty>No sessions yet.</Empty>}
      {view === 'list' && shownDays.slice(0, limitDays).map(([day, list]) => (
        <div className="daygroup" key={day}>
          <h4>
            <span>{dayLabel(day)}</span>
            <span>{dur(list.reduce((a, s) => a + sessionMs(s), 0))}</span>
          </h4>
          <div className="list">
            {(builds.get(day) ?? []).map((b) => (
              <div className="item" key={b.id}>
                <Package size={16} style={{ color: b.data.result === 'Succeeded' ? 'var(--accent)' : 'var(--danger)', flexShrink: 0 }} />
                <div className="grow">
                  <div className="title">
                    {b.data.result === 'Succeeded' ? 'Built' : `Build ${String(b.data.result ?? '').toLowerCase()}`} for {b.data.platform}
                    {b.data.bytes ? ` · ${sizeText(b.data.bytes)}` : ''}
                  </div>
                  <div className="sub">
                    {b.user} · {timeOfDay(b.at)}
                    {b.data.warnings ? ` · ${b.data.warnings} warnings` : ''}
                  </div>
                </div>
                <div className="time">{dur(b.ms)}</div>
                <div className="acts" />
              </div>
            ))}
            {[...list].reverse().map((s) => (
              <div className="item" key={s.id}>
                <CatChip c={s.category} />
                <div className="grow">
                  <div className="title">{s.note || taskTitle(s.task_id) || (s.auto_note ? `${catLabel(s.category)} session` : <span className="dim">No note</span>)}</div>
                  <div className="sub">
                    {s.user_name} · {timeOfDay(s.start)} – {s.end ? timeOfDay(s.end) : 'now'}
                    {s.task_id && s.note && taskTitle(s.task_id) ? ` · ${taskTitle(s.task_id)}` : ''}
                    {s.pending ? ' · not synced yet' : ''}
                  </div>
                  {s.worked_on && <WorkedOn text={s.worked_on} />}
                  {s.auto_note && (
                    <div className="autonote" style={{ userSelect: 'text' }}>
                      <GitCommitHorizontal size={13} />
                      {withTaskNames(s.auto_note, st.tasks)}
                    </div>
                  )}
                </div>
                <div className="time">{dur(sessionMs(s))}</div>
                <div className="acts">
                  {s.user_id === st.user?.id && (
                    <button className="iconbtn small" onClick={() => setEditing(s)} aria-label="Edit">
                      <Pencil size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
      {view === 'list' && shownDays.length > limitDays && (
        <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
          <button className="btn" onClick={() => setLimitDays(limitDays + 14)}>
            Show older
          </button>
        </div>
      )}
      {editing && <SessionEditor session={editing} onClose={() => setEditing(null)} />}
      {weekly && <WeeklySummary who={who} onClose={() => setWeekly(false)} />}
      {patch && <PatchNotes onClose={() => setPatch(false)} />}
    </Panel>
  );
}

/** "Worked in SampleScene (scene), MiningLaser.cs, … +3 more" (click to show all). */
function WorkedOn({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const items = text.split('\n').filter(Boolean);
  const shown = all ? items : items.slice(0, 6);
  return (
    <div className="workedon" title="Scenes and files open during this session (from window titles)">
      <FileCode2 size={13} />
      <span>
        {shown.join(', ')}
        {items.length > shown.length && (
          <button className="linkbtn" onClick={() => setAll(true)}>
            {' '}
            +{items.length - shown.length} more
          </button>
        )}
      </span>
    </div>
  );
}

/** "Fix laser overheating (fixes #12)" → "… (fixes #12 Mining laser)" so commit references are readable. */
function withTaskNames(text: string, tasks: { num: number; title: string }[]) {
  return text.replace(/(?:#|\bT-?)(\d{1,5})\b/g, (m, n) => {
    const t = tasks.find((x) => x.num === Number(n));
    return t ? `${m} “${t.title}”` : m;
  });
}
