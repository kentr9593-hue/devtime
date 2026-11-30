import { GitCommitHorizontal, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { generateFor } from '../notes';
import { getSettings } from '../settings';
import { currentProjectId, putSession, removeSession, useStore } from '../store';
import { getTracker, patchRunning } from '../tracker';
import { CatSelect, Modal } from '../ui';
import { fromLocalInput, HOUR, toLocalInput, uid, type Category, type Session } from '../util';

/** Add a session by hand, or edit/delete one of yours. */
export function SessionEditor({ session, onClose, initial }: { session: Session | null; onClose: () => void; initial?: { start: number; end: number } }) {
  const st = useStore();
  const now = Date.now();
  const [start, setStart] = useState(toLocalInput(session?.start ?? initial?.start ?? now - HOUR));
  const [end, setEnd] = useState(toLocalInput(session?.end ?? initial?.end ?? now));
  const [category, setCategory] = useState<Category>(session?.category ?? 'code');
  const [taskId, setTaskId] = useState(session?.task_id ?? '');
  const [note, setNote] = useState(session?.note ?? '');
  const [autoNote, setAutoNote] = useState(session?.auto_note ?? '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<'' | 'commits' | 'ai'>('');
  const gen = async (mode: 'commits' | 'ai') => {
    if (!session) return;
    setBusy(mode);
    setErr('');
    try {
      const text = await generateFor({ ...session, note: note.trim() }, mode);
      if (!text) setErr('No commits from you in that time window (it covers the session plus 30 min after).');
      else setAutoNote(text);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const canGen = !!session && session.end !== null && !!getSettings().githubToken;
  const running = session && session.end === null;

  const save = () => {
    const s = fromLocalInput(start);
    const e = running ? null : fromLocalInput(end);
    if (Number.isNaN(s) || (e !== null && Number.isNaN(e))) return setErr('Pick a valid date and time.');
    if (e !== null && e <= s) return setErr('End has to be after start.');
    if (s > Date.now()) return setErr("Start can't be in the future.");
    const pid = session?.project_id ?? currentProjectId();
    if (!pid || !st.user) return setErr('No project selected.');
    if (running && getTracker().running?.id === session.id) {
      patchRunning({ start: s, category, task_id: taskId || null, note: note.trim() });
      return onClose();
    }
    putSession({
      id: session?.id ?? uid(),
      project_id: pid,
      user_id: st.user.id,
      user_name: st.user.display_name,
      task_id: taskId || null,
      category,
      start: s,
      end: e,
      note: note.trim(),
      idle_trimmed: session?.idle_trimmed ?? 0,
      source: session?.source ?? 'manual',
      auto_note: autoNote.trim(),
    });
    onClose();
  };

  return (
    <Modal title={session ? 'Edit session' : 'Add time'} onClose={onClose}>
      <p className="desc">{session ? 'Fix the times or what it was for.' : 'Log time you forgot to track.'}</p>
      <div className="formgrid">
        <label className="lab">
          Start
          <input className="field" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="lab">
          End
          {running ? <input className="field" disabled value="Still running" /> : <input className="field" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />}
        </label>
        <label className="lab">
          Category
          <CatSelect value={category} onChange={setCategory} />
        </label>
        <label className="lab">
          Task
          <select className="field" value={taskId} onChange={(e) => setTaskId(e.target.value)}>
            <option value="">No task</option>
            {st.tasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
        </label>
        <label className="lab full">
          What did you work on?
          <textarea className="field" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Hooked up the inventory UI to the item database" />
        </label>
        {!running && (
          <label className="lab full">
            <span className="row between">
              <span>From your commits</span>
              {canGen && (
                <span className="row" style={{ gap: 6 }}>
                  <button className="btn" style={{ padding: '3px 9px', fontSize: 12.5 }} disabled={!!busy} onClick={() => gen('commits')}>
                    <GitCommitHorizontal size={13} /> {busy === 'commits' ? 'Loading…' : 'Commit list'}
                  </button>
                  <button className="btn" style={{ padding: '3px 9px', fontSize: 12.5 }} disabled={!!busy} onClick={() => gen('ai')}>
                    <Sparkles size={13} /> {busy === 'ai' ? 'Writing…' : 'AI summary'}
                  </button>
                </span>
              )}
            </span>
            <textarea className="field" rows={3} value={autoNote} onChange={(e) => setAutoNote(e.target.value)} placeholder={canGen ? 'Fills in automatically ~15 min after the session, or use the buttons' : 'Connect GitHub in Settings → GitHub & notes'} />
          </label>
        )}
      </div>
      {err && <div className="err">{err}</div>}
      <div className="row between">
        {session && !running ? (
          <button
            className="btn danger"
            onClick={() => {
              removeSession(session.id);
              onClose();
            }}
          >
            Delete
          </button>
        ) : (
          <span />
        )}
        <div className="row">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={save}>
            Save
          </button>
        </div>
      </div>
    </Modal>
  );
}
