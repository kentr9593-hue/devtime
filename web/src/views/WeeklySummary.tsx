// Weekly devlog: one click turns a week of sessions, tasks, commits and open files into a ready-to-post write-up.
import { Copy, Download, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { askClaude } from '../notes';
import { getSettings } from '../settings';
import { currentProjectId, useStore, type Task } from '../store';
import { copyText, Modal, Seg } from '../ui';
import { addDays, catInfo, DAY, dur, startOfDay, type Session } from '../util';

/** Monday 00:00 of the week containing `t`. */
export function weekStart(t: number) {
  const d = startOfDay(t);
  const dow = (new Date(d).getDay() + 6) % 7; // Monday = 0
  return addDays(d, -dow);
}

const fmtDay = (t: number) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });

export function buildWeekly(opts: { project: string; from: number; to: number; sessions: Session[]; tasks: Task[]; who: string | null; now?: number }): string {
  const now = opts.now ?? Date.now();
  const list = opts.sessions.filter((s) => s.start < opts.to && (s.end ?? now) > opts.from && (!opts.who || s.user_id === opts.who));
  const ms = (s: Session) => Math.min(s.end ?? now, opts.to) - Math.max(s.start, opts.from);
  const total = list.reduce((a, s) => a + ms(s), 0);
  const sumBy = (k: (s: Session) => string) => {
    const m = new Map<string, number>();
    for (const s of list) m.set(k(s), (m.get(k(s)) ?? 0) + ms(s));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const byPerson = sumBy((s) => s.user_name);
  const byCat = sumBy((s) => s.category);
  const taskName = (t: Task) => `${t.num ? `#${t.num} ` : ''}${t.title}`;
  const byTask = sumBy((s) => s.task_id ?? '').filter(([id]) => id);
  const finished = opts.tasks.filter((t) => t.status === 'done' && t.updated >= opts.from && t.updated < opts.to);
  const inProgress = opts.tasks.filter((t) => t.status === 'doing');
  const commits = [...new Set(list.flatMap((s) => (s.auto_note ?? '').split('\n')).map((l) => l.replace(/^[•\-*]\s*/, '').trim()).filter(Boolean))];
  const fileCount = new Map<string, number>();
  for (const s of list) for (const f of (s.worked_on ?? '').split('\n').filter(Boolean)) fileCount.set(f, (fileCount.get(f) ?? 0) + 1);
  const files = [...fileCount.entries()].sort((a, b) => b[1] - a[1]).map(([f]) => f);
  const notes = [...new Set(list.map((s) => s.note.trim()).filter(Boolean))];

  const out: string[] = [];
  out.push(`# ${opts.project} devlog: ${fmtDay(opts.from)} – ${fmtDay(opts.to - DAY)}`);
  out.push('');
  if (!list.length) {
    out.push('No time tracked this week.');
    return out.join('\n');
  }
  out.push(`**${dur(total)}** of work${byPerson.length > 1 ? ` (${byPerson.map(([n, v]) => `${n} ${dur(v)}`).join(', ')})` : ''}.`);
  out.push(byCat.map(([c, v]) => `${catInfo(c).label} ${dur(v)}`).join(' · '));
  if (finished.length) {
    out.push('', '## Finished');
    for (const t of finished) out.push(`- ${taskName(t)}`);
  }
  if (byTask.length) {
    out.push('', '## Most time');
    for (const [id, v] of byTask.slice(0, 6)) {
      const t = opts.tasks.find((x) => x.id === id);
      if (t) out.push(`- ${taskName(t)}: ${dur(v)}${t.status === 'done' ? ' (done)' : ''}`);
    }
  }
  const stillOpen = inProgress.filter((t) => !finished.includes(t));
  if (stillOpen.length) {
    out.push('', '## Still in progress');
    for (const t of stillOpen.slice(0, 8)) out.push(`- ${taskName(t)}`);
  }
  if (commits.length) {
    out.push('', '## What got built');
    for (const c of commits.slice(0, 25)) out.push(`- ${c}`);
    if (commits.length > 25) out.push(`- …and ${commits.length - 25} more commits`);
  }
  if (notes.length) {
    out.push('', '## Notes');
    for (const n of notes.slice(0, 15)) out.push(`- ${n}`);
  }
  if (files.length) {
    out.push('', '## Worked in');
    out.push(files.slice(0, 15).join(', ') + (files.length > 15 ? `, +${files.length - 15} more` : ''));
  }
  return out.join('\n');
}

export function WeeklySummary({ who, onClose }: { who: string; onClose: () => void }) {
  const st = useStore();
  const [week, setWeek] = useState<'this' | 'last'>('this');
  const [edited, setEdited] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const from = week === 'this' ? weekStart(Date.now()) : addDays(weekStart(Date.now()), -7);
  const to = addDays(from, 7);
  const project = st.projects.find((p) => p.id === currentProjectId())?.name ?? 'Game';
  const generated = useMemo(
    () => buildWeekly({ project, from, to, sessions: st.sessions, tasks: st.tasks, who: who === 'all' ? null : who }),
    [project, from, to, st.sessions, st.tasks, who],
  );
  const text = edited ?? generated;

  const save = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `devlog-${new Date(from).toLocaleDateString('en-CA')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const ai = async () => {
    setBusy(true);
    setMsg('');
    try {
      const instructions = st.projects.find((p) => p.id === currentProjectId())?.ai_instructions?.trim();
      const out = await askClaude(
        [
          `Rewrite this game devlog summary for "${project}" as a friendly weekly devlog post. Keep every fact, task name and number accurate; don't invent anything. Markdown, short sections, no preamble.`,
          instructions ? `Follow these instructions from the developer:\n${instructions}` : '',
          text,
        ]
          .filter(Boolean)
          .join('\n\n'),
        1200,
      );
      setEdited(out);
    } catch (e) {
      setMsg(String(e));
    }
    setBusy(false);
  };

  return (
    <Modal title="Weekly devlog" onClose={onClose}>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
        <Seg
          small
          value={week}
          onChange={(w) => {
            setWeek(w);
            setEdited(null);
          }}
          options={[
            { v: 'this', label: 'This week' },
            { v: 'last', label: 'Last week' },
          ]}
        />
        {edited !== null && (
          <button className="linkbtn small" onClick={() => setEdited(null)}>
            Start over
          </button>
        )}
      </div>
      <textarea className="field weekly" value={text} onChange={(e) => setEdited(e.target.value)} spellCheck />
      {msg && <p className={msg === 'Copied.' ? 'ok' : 'err'}>{msg}</p>}
      <div className="row" style={{ marginTop: 8, justifyContent: 'flex-end' }}>
        {getSettings().anthropicKey && (
          <button className="btn" disabled={busy} onClick={() => void ai()}>
            <Sparkles size={14} /> {busy ? 'Writing…' : 'Rewrite with AI'}
          </button>
        )}
        <button className="btn" onClick={save}>
          <Download size={14} /> Save .md
        </button>
        <button className="btn primary" onClick={() => void copyText(text).then(() => setMsg('Copied.'))}>
          <Copy size={14} /> Copy
        </button>
      </div>
    </Modal>
  );
}
