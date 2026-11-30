// Patch notes: finished tasks (and optionally commits) since a date, grouped and formatted for Steam, itch.io/GitHub, or plain text.
import { Copy, Download, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { askClaude } from '../notes';
import { getSettings } from '../settings';
import { currentProjectId, useStore, type Task } from '../store';
import { copyText, Modal, Seg } from '../ui';
import { addDays, startOfDay, type Session } from '../util';

type Format = 'steam' | 'markdown' | 'plain';

const SECTIONS: { title: string; cats: string[] }[] = [
  { title: 'New & improved', cats: ['code'] },
  { title: 'Fixes', cats: ['testing'] },
  { title: 'Design & balance', cats: ['design'] },
  { title: 'Art & audio', cats: ['art', 'audio'] },
  { title: 'Other', cats: ['planning', 'other'] },
];

const clean = (s: string) =>
  s
    .replace(/\s*\((?:\d+h\s*)?\d+m\)\s*$/, '') // "(35m)" commit timing
    .replace(/\s*\(?(?:fix(?:es|ed)?|close[sd]?|resolve[sd]?)?\s*#\d+\)?/gi, '')
    .trim();

export function buildPatchNotes(o: { version: string; date: number; tasks: Task[]; commits: string[]; format: Format }): string {
  const groups = SECTIONS.map((sec) => ({ title: sec.title, items: o.tasks.filter((t) => sec.cats.includes(t.category)).map((t) => clean(t.title)) })).filter((g) => g.items.length);
  if (o.commits.length) groups.push({ title: 'Under the hood', items: o.commits });
  const day = new Date(o.date).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' });
  const head = o.version.trim() ? `Version ${o.version.trim()}` : 'Update';
  if (!groups.length) return `${head}\n\nNo finished tasks in this range yet.`;
  if (o.format === 'steam')
    return [`[h2]${head} (${day})[/h2]`, ...groups.flatMap((g) => [`[h3]${g.title}[/h3]`, '[list]', ...g.items.map((i) => `[*] ${i}`), '[/list]'])].join('\n');
  if (o.format === 'markdown') return [`## ${head} (${day})`, ...groups.flatMap((g) => ['', `### ${g.title}`, ...g.items.map((i) => `- ${i}`)])].join('\n');
  return [`${head} (${day})`, ...groups.flatMap((g) => ['', `${g.title}:`, ...g.items.map((i) => `- ${i}`)])].join('\n');
}

export function PatchNotes({ onClose }: { onClose: () => void }) {
  const st = useStore();
  const [version, setVersion] = useState('');
  const [since, setSince] = useState(() => new Date(addDays(startOfDay(Date.now()), -14)).toLocaleDateString('en-CA'));
  const [milestone, setMilestone] = useState('');
  const [format, setFormat] = useState<Format>('steam');
  const [withCommits, setWithCommits] = useState(false);
  const [edited, setEdited] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const from = new Date(`${since}T00:00:00`).getTime();
  const tasks = useMemo(() => st.tasks.filter((t) => t.status === 'done' && t.updated >= from && (!milestone || t.milestone_id === milestone)), [st.tasks, from, milestone]);
  const commits = useMemo(() => {
    if (!withCommits) return [];
    const lines = st.sessions.filter((s: Session) => s.start >= from && s.auto_note).flatMap((s) => (s.auto_note ?? '').split('\n'));
    return [...new Set(lines.map((l) => clean(l.replace(/^[•\-*]\s*/, ''))).filter((l) => l && !/^merge /i.test(l)))].slice(0, 30);
  }, [st.sessions, from, withCommits]);
  const generated = buildPatchNotes({ version, date: Date.now(), tasks, commits, format });
  const text = edited ?? generated;
  const reset = () => setEdited(null);
  const ai = async () => {
    setBusy(true);
    setMsg('');
    try {
      const project = st.projects.find((p) => p.id === currentProjectId())?.name ?? 'the game';
      const out = await askClaude(
        `Rewrite these patch notes for players of "${project}". Keep the same format (${format === 'steam' ? 'Steam BBCode tags' : format === 'markdown' ? 'Markdown' : 'plain text'}) and sections. Make each line player-facing and clear (what changed for the player, not code details); merge duplicates; drop purely internal items. Don't invent changes. No preamble.\n\n${text}`,
        1500,
      );
      setEdited(out);
    } catch (e) {
      setMsg(String(e));
    }
    setBusy(false);
  };
  const save = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `patch-notes${version ? `-${version}` : ''}.${format === 'markdown' ? 'md' : 'txt'}`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Modal title="Patch notes" onClose={onClose}>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
        <input className="field" style={{ width: 110 }} placeholder="Version, e.g. 0.3" value={version} onChange={(e) => (setVersion(e.target.value), reset())} />
        <label className="dim small row" style={{ gap: 4 }}>
          Finished since
          <input className="field" type="date" value={since} onChange={(e) => (setSince(e.target.value), reset())} />
        </label>
        {st.milestones.length > 0 && (
          <select className="field" style={{ width: 'auto' }} value={milestone} onChange={(e) => (setMilestone(e.target.value), reset())}>
            <option value="">All milestones</option>
            {st.milestones.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="row between" style={{ marginBottom: 8 }}>
        <Seg
          small
          value={format}
          onChange={(f) => (setFormat(f), reset())}
          options={[
            { v: 'steam', label: 'Steam' },
            { v: 'markdown', label: 'itch.io / GitHub' },
            { v: 'plain', label: 'Plain' },
          ]}
        />
        <label className="checkline" style={{ margin: 0 }}>
          <input type="checkbox" checked={withCommits} onChange={(e) => (setWithCommits(e.target.checked), reset())} />
          <span className="small">Add commits</span>
        </label>
      </div>
      <textarea className="field weekly" value={text} onChange={(e) => setEdited(e.target.value)} />
      <p className="dim small">
        {tasks.length} finished task{tasks.length === 1 ? '' : 's'}. Sorted by category: Code → New &amp; improved, Testing → Fixes, Design, Art &amp; audio.
      </p>
      {msg && <p className={msg === 'Copied.' ? 'ok' : 'err'}>{msg}</p>}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        {getSettings().anthropicKey && (
          <button className="btn" disabled={busy} onClick={() => void ai()}>
            <Sparkles size={14} /> {busy ? 'Writing…' : 'Make it player-friendly'}
          </button>
        )}
        <button className="btn" onClick={save}>
          <Download size={14} /> Save
        </button>
        <button className="btn primary" onClick={() => void copyText(text).then(() => setMsg('Copied.'))}>
          <Copy size={14} /> Copy
        </button>
      </div>
    </Modal>
  );
}
