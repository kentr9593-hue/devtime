import { w } from '../words';
import { forecast, forecastText } from '../forecast';
import { Check, ChevronRight, FileCode2, MessageSquare, FileUp, Flag, ListTodo, Play, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { api, currentProjectId, mutate, refresh, useStore, type Milestone, type Task } from '../store';
import { parseDuration, parseTaskList } from '../tasklist';
import { getTracker, setTemplate, start } from '../tracker';
import { CatChip, CatSelect, Empty, Modal, Panel } from '../ui';
import { catColor, dur, type Category } from '../util';

const COLS: { id: Task['status']; label: string }[] = [
  { id: 'todo', label: 'To do' },
  { id: 'doing', label: 'In progress' },
  { id: 'done', label: 'Done' },
];

export function TasksView({ goTimer }: { goTimer: () => void }) {
  const st = useStore();
  const [title, setTitle] = useState('');
  const [cat, setCat] = useState<Category>('code');
  const [err, setErr] = useState('');
  const [importing, setImporting] = useState(false);
  /** 'all', 'none' (no milestone) or a milestone id */
  const [msFilter, setMsFilter] = useState('all');
  const msValid = msFilter === 'all' || msFilter === 'none' || st.milestones.some((m) => m.id === msFilter);
  const filter = msValid ? msFilter : 'all';
  const shown = st.tasks.filter((t) => filter === 'all' || (filter === 'none' ? !t.milestone_id : t.milestone_id === filter));

  const add = async () => {
    const pid = currentProjectId();
    if (!title.trim() || !pid) return;
    // "Boss fight ~3h" sets an estimate right away.
    const [parsed] = parseTaskList(title, cat);
    try {
      const milestone_id = filter !== 'all' && filter !== 'none' ? filter : undefined;
      await mutate('POST', `/api/projects/${pid}/tasks`, parsed ? { ...parsed, status: 'todo', milestone_id } : { title: title.trim(), category: cat, milestone_id });
      setTitle('');
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const move = (t: Task, status: Task['status']) => mutate('PATCH', `/api/tasks/${t.id}`, { status }).catch((e) => setErr(e.message));
  const [armed, setArmed] = useState<string | null>(null);
  const del = (t: Task) => {
    if (armed !== t.id) return setArmed(t.id); // first click arms, second click deletes
    setArmed(null);
    mutate('DELETE', `/api/tasks/${t.id}`).catch((e) => setErr(e.message));
  };
  const track = (t: Task) => {
    setTemplate({ taskId: t.id, category: t.category });
    if (!getTracker().running) start();
    if (t.status === 'todo') void move(t, 'doing');
    goTimer();
  };

  return (
    <div className="stack">
      <Panel icon={<ListTodo size={18} />} title={w('tasks')}>
        <p className="desc">Features, art pieces, bugs — anything you want to see the time on. Shared with everyone on the project.</p>
        <div className="row">
          <input className="field" style={{ flex: '1 1 220px' }} placeholder="New task, e.g. Enemy patrol AI ~3h" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
          <CatSelect value={cat} onChange={setCat} />
          <button className="btn primary" onClick={add} disabled={!title.trim()}>
            <Plus size={15} /> Add
          </button>
          <button className="btn" onClick={() => setImporting(true)} disabled={!st.online}>
            <FileUp size={15} /> Import list
          </button>
        </div>
        {err && <div className="err">{err}</div>}
        {!st.online && <div className="err">Tasks need the server — you're offline right now.</div>}
      </Panel>
      <Milestones filter={filter} setFilter={setMsFilter} onErr={setErr} />
      <div className="board">
        {COLS.map((col) => {
          const list = shown.filter((t) => t.status === col.id);
          return (
            <Panel key={col.id} title={`${col.label} · ${list.length}`}>
              {list.length === 0 && <Empty>Empty</Empty>}
              {list.map((t) => (
                <div className="card" key={t.id}>
                  <div className="t">
                    {t.num > 0 && <span className="tasknum">#{t.num}</span>}
                    {t.title}
                  </div>
                  {t.ref?.startsWith('discord-msg/') ? (
                    <div className="taskref" title="Reported in your Discord bug channel. When you finish this task, Logbook replies ✅ Fixed to the report.">
                      <MessageSquare size={12} /> From Discord{t.votes ? ` · 👍 ${t.votes}` : ''}
                    </div>
                  ) : (
                    t.ref && (
                      <div className="taskref" title={/:\d+$/.test(t.ref) ? 'This task comes from a comment in your code. Delete the comment and the task is marked done.' : t.ref}>
                        <FileCode2 size={12} /> {t.ref}
                      </div>
                    )
                  )}
                  <div className="row between">
                    <div className="row">
                      <CatChip c={t.category} />
                      <Estimate t={t} onErr={setErr} />
                      {st.milestones.length > 0 && <MilestoneSelect t={t} milestones={st.milestones} onErr={setErr} />}
                    </div>
                    <div className="row" style={{ gap: 2 }}>
                      {col.id !== 'done' && (
                        <button className="iconbtn small" title="Track time on this" onClick={() => track(t)}>
                          <Play size={14} />
                        </button>
                      )}
                      {col.id === 'todo' && (
                        <button className="iconbtn small" title="Start it" onClick={() => move(t, 'doing')}>
                          <ChevronRight size={15} />
                        </button>
                      )}
                      {col.id === 'doing' && (
                        <button className="iconbtn small" title="Mark done" onClick={() => move(t, 'done')}>
                          <Check size={15} />
                        </button>
                      )}
                      {col.id === 'done' && (
                        <button className="iconbtn small" title="Reopen" onClick={() => move(t, 'doing')}>
                          <ChevronRight size={15} style={{ transform: 'rotate(180deg)' }} />
                        </button>
                      )}
                      <button className="iconbtn small" title={armed === t.id ? 'Click again to delete (logged time is kept)' : 'Delete'} onClick={() => del(t)} style={armed === t.id ? { color: 'var(--danger)' } : undefined}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                  {t.estimate_min > 0 && (
                    <div className="hbar est" style={{ height: 4, marginTop: 8 }}>
                      <div style={{ width: `${Math.min(100, (t.total_ms / (t.estimate_min * 60_000)) * 100)}%`, background: t.total_ms > t.estimate_min * 60_000 ? 'var(--danger)' : catColor(t.category) }} />
                    </div>
                  )}
                </div>
              ))}
            </Panel>
          );
        })}
      </div>
      {importing && <ImportModal onClose={() => setImporting(false)} />}
    </div>
  );
}

/** Milestone strip: progress per milestone, click one to show only its tasks. */
function Milestones({ filter, setFilter, onErr }: { filter: string; setFilter: (f: string) => void; onErr: (m: string) => void }) {
  const st = useStore();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [due, setDue] = useState('');
  const [armed, setArmed] = useState<string | null>(null);
  const pid = currentProjectId();
  const add = async () => {
    if (!name.trim() || !pid) return;
    try {
      await mutate('POST', `/api/projects/${pid}/milestones`, { name: name.trim(), due: due ? new Date(`${due}T23:59:00`).getTime() : 0 });
      setName('');
      setDue('');
      setAdding(false);
    } catch (e) {
      onErr((e as Error).message);
    }
  };
  const del = (m: Milestone) => {
    if (armed !== m.id) return setArmed(m.id);
    setArmed(null);
    if (filter === m.id) setFilter('all');
    mutate('DELETE', `/api/milestones/${m.id}`).catch((e) => onErr(e.message));
  };
  if (!st.milestones.length && !adding)
    return (
      <div className="row">
        <button className="btn ghost" onClick={() => setAdding(true)} disabled={!st.online}>
          <Flag size={14} /> Add a milestone
        </button>
        <span className="dim small">Group tasks into goals like “Vertical slice”, with a progress bar and an optional due date.</span>
      </div>
    );
  const now = Date.now();
  return (
    <div className="milestones">
      <button className={`ms-chip ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>
        All tasks
      </button>
      {st.milestones.map((m) => {
        const tasks = st.tasks.filter((t) => t.milestone_id === m.id);
        const done = tasks.filter((t) => t.status === 'done').length;
        const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
        const spent = tasks.reduce((a, t) => a + t.total_ms, 0);
        const est = tasks.reduce((a, t) => a + t.estimate_min * 60_000, 0);
        const days = m.due ? Math.ceil((m.due - now) / 86_400_000) : null;
        const dueText = days === null ? '' : days < 0 ? `${-days}d overdue` : days === 0 ? 'due today' : `${days}d left`;
        const fc = forecast(m, st.tasks, now);
        const fcText = forecastText(fc, m.due);
        return (
          <div key={m.id} className={`ms-card ${filter === m.id ? 'on' : ''}`} onClick={() => setFilter(filter === m.id ? 'all' : m.id)} role="button" tabIndex={0}>
            <div className="row between">
              <b>
                <Flag size={13} /> {m.name}
              </b>
              <button
                className="iconbtn small"
                title={armed === m.id ? 'Click again to delete (its tasks are kept)' : 'Delete milestone'}
                style={armed === m.id ? { color: 'var(--danger)' } : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  del(m);
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
            <div className="hbar" style={{ height: 6, margin: '6px 0' }}>
              <div style={{ width: `${pct}%`, background: pct === 100 ? 'var(--accent)' : 'var(--accent)' }} />
            </div>
            <div className="dim small">
              {done}/{tasks.length} done · {pct}%{est ? ` · ${dur(spent)} of ${dur(est)}` : spent ? ` · ${dur(spent)}` : ''}
              {dueText && <span className={days !== null && days < 0 && pct < 100 ? 'err' : ''}> · {dueText}</span>}
            </div>
            <div className={`small ${fcText.bad ? 'err' : 'dim'}`} title={`${fc.perDay.toFixed(1)} tasks finished per day over the last 2 weeks`}>
              {fcText.text}
              {fc.added > 0 && <span className="dim"> · +{fc.added} added since it started</span>}
            </div>
          </div>
        );
      })}
      <button className={`ms-chip ${filter === 'none' ? 'on' : ''}`} onClick={() => setFilter('none')}>
        No milestone
      </button>
      {adding ? (
        <div className="row ms-add">
          <input className="field" autoFocus placeholder="Milestone, e.g. Vertical slice" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void add()} />
          <input className="field" type="date" value={due} onChange={(e) => setDue(e.target.value)} title="Due date (optional)" />
          <button className="btn primary" onClick={() => void add()} disabled={!name.trim()}>
            Add
          </button>
          <button className="btn" onClick={() => setAdding(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <button className="btn ghost" onClick={() => setAdding(true)} disabled={!st.online}>
          <Plus size={14} /> Milestone
        </button>
      )}
    </div>
  );
}

function MilestoneSelect({ t, milestones, onErr }: { t: Task; milestones: Milestone[]; onErr: (m: string) => void }) {
  return (
    <select
      className="mini-select"
      title="Milestone"
      value={t.milestone_id ?? ''}
      onChange={(e) => mutate('PATCH', `/api/tasks/${t.id}`, { milestone_id: e.target.value }).catch((er) => onErr(er.message))}
    >
      <option value="">No milestone</option>
      {milestones.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      ))}
    </select>
  );
}

/** "1h 20m / 4h" — click it to set or change the estimate. */
function Estimate({ t, onErr }: { t: Task; onErr: (m: string) => void }) {
  const [edit, setEdit] = useState<string | null>(null);
  const save = () => {
    if (edit === null) return;
    const min = edit.trim() === '' ? 0 : parseDuration(edit);
    setEdit(null);
    if (min === null) return onErr('Estimates look like 4h, 90m or 1h30m.');
    if (min !== t.estimate_min) mutate('PATCH', `/api/tasks/${t.id}`, { estimate_min: min }).catch((e) => onErr(e.message));
  };
  if (edit !== null)
    return (
      <input
        className="field"
        autoFocus
        style={{ width: 90, padding: '2px 6px', fontSize: 12.5 }}
        placeholder="e.g. 4h"
        value={edit}
        onChange={(e) => setEdit(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') save();
          if (e.key === 'Escape') setEdit(null);
        }}
      />
    );
  const over = t.estimate_min > 0 && t.total_ms > t.estimate_min * 60_000;
  return (
    <button
      className="linkbtn dim"
      style={{ fontSize: 12.5, color: over ? 'var(--danger)' : undefined }}
      title="Click to set a time estimate"
      onClick={() => setEdit(t.estimate_min ? dur(t.estimate_min * 60_000).replace(' ', '') : '')}
    >
      {dur(t.total_ms)}
      {t.estimate_min > 0 ? ` / ${dur(t.estimate_min * 60_000)}` : ''}
    </button>
  );
}

const EXAMPLE = `## Milestone: Vertical slice
# Code
- [ ] Inventory system ~4h
- [~] Mining laser ~2h30m
- [x] Player movement

# Art
- [ ] Asteroid sprites ~90m
- [ ] Refinery building #design ~2h`;

function ImportModal({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('');
  const [cat, setCat] = useState<Category>('code');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const parsed = parseTaskList(text, cat);
  const go = async () => {
    const pid = currentProjectId();
    if (!pid || !parsed.length) return;
    setBusy(true);
    try {
      const r = await api<{ added: number; skipped: number }>('POST', `/api/projects/${pid}/tasks/import`, parsed);
      await refresh(true);
      setMsg(`Added ${r.added} task${r.added === 1 ? '' : 's'}${r.skipped ? `, skipped ${r.skipped} already on the board` : ''}.`);
      setText('');
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const counts = (['todo', 'doing', 'done'] as const).map((s) => parsed.filter((p) => p.status === s).length);
  return (
    <Modal title="Import a task list" onClose={onClose}>
      <p className="desc">
        Paste a checklist or open a .md / .txt file. <code className="kbd"># Art</code> headings set the category, <code className="kbd">[~]</code> = in progress, <code className="kbd">[x]</code> = done, <code className="kbd">~4h</code> = estimate. Tasks already on the board are skipped.
      </p>
      <textarea className="field" rows={10} style={{ width: '100%', fontFamily: 'ui-monospace, monospace', fontSize: 12.5 }} placeholder={EXAMPLE} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row between" style={{ marginTop: 10 }}>
        <div className="row">
          <input
            ref={file}
            type="file"
            accept=".md,.txt,.markdown,text/plain"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setText(await f.text());
              e.target.value = '';
            }}
          />
          <button className="btn" onClick={() => file.current?.click()}>
            <FileUp size={15} /> Open file
          </button>
          <span className="dim" style={{ fontSize: 13 }}>
            No heading? Use
          </span>
          <CatSelect value={cat} onChange={setCat} />
        </div>
        <button className="btn primary" disabled={busy || !parsed.length} onClick={go}>
          Import {parsed.length || ''}
        </button>
      </div>
      {parsed.length > 0 && (
        <p className="desc" style={{ marginTop: 8, marginBottom: 0 }}>
          {counts[0]} to do · {counts[1]} in progress · {counts[2]} done
          {parsed.some((p) => p.estimate_min) ? ` · ${dur(parsed.reduce((a, p) => a + p.estimate_min, 0) * 60_000)} estimated` : ''}
        </p>
      )}
      {msg && <p className="desc" style={{ marginTop: 8, marginBottom: 0 }}>{msg}</p>}
    </Modal>
  );
}
