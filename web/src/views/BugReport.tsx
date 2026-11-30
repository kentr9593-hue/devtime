// "Report a bug" (about Devtime itself): what happened + steps, with version/OS/settings/recent errors attached.
// Reports go to the host; the admin sees them all in Settings → Bug reports and can copy one to paste to Claude.
import { Bug, Check, Copy, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { recentLogs } from '../logs';
import { platformInfo } from '../platform';
import { getSettings } from '../settings';
import { api, currentProjectId, getState, mutate, useStore } from '../store';
import { getTracker } from '../tracker';
import { copyText, Modal, Panel } from '../ui';

export interface BugReportRow {
  id: string;
  user_id: string;
  user_name: string;
  title: string;
  details: string;
  info: string;
  logs: string;
  status: 'open' | 'fixed' | 'wontfix';
  created: number;
}

/** Technical details that help fix a bug (never tokens, passwords or API keys). */
async function techInfo() {
  const s = getSettings();
  const st = getState();
  const tr = getTracker();
  const p = await platformInfo().catch(() => null);
  const project = st.projects.find((x) => x.id === currentProjectId());
  return {
    version: p?.version,
    os: p?.os,
    distro: p?.distro || undefined,
    wayland: p?.wayland,
    hyprland: p?.hyprland,
    idle_method: p?.idle_method,
    focus_method: p?.focus_method,
    missing_helpers: p?.missing,
    screen: `${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}x, ui ${s.uiScale}`,
    online: st.online,
    sync_error: st.error,
    unsynced: st.pending,
    host_mode: s.hostMode,
    project: project?.name,
    tasks: st.tasks.length,
    tracking: tr.running ? { category: tr.running.category, since_min: Math.round((Date.now() - tr.running.start) / 60000) } : null,
    paused: tr.paused?.reason ?? null,
    app_in_front: tr.app,
    settings: {
      mode: s.mode,
      idleMinutes: s.idleMinutes,
      autoCategory: s.autoCategory,
      autoProject: s.autoProject,
      autoTask: s.autoTask,
      autoWorkedOn: s.autoWorkedOn,
      boardSync: s.boardSync,
      pomodoro: s.pomodoro,
      timelapse: s.timelapse,
      autoNotes: s.autoNotes,
      github: !!s.githubToken,
      hotkey: s.hotkey,
    },
  };
}

export function BugReportModal({ onClose }: { onClose: () => void }) {
  const st = useStore();
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [include, setInclude] = useState(true);
  const [info, setInfo] = useState<object | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    void techInfo().then(setInfo);
  }, []);
  const send = async () => {
    setBusy(true);
    setErr('');
    try {
      await api('POST', '/api/bugs', {
        title: title.trim(),
        details: details.trim(),
        info: include ? JSON.stringify(info, null, 2) : '',
        logs: include ? recentLogs() : '',
        project_id: currentProjectId(),
      });
      setDone(true);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const asText = () => formatReport({ id: '', user_id: '', user_name: st.user?.display_name ?? 'me', title, details, info: JSON.stringify(info, null, 2), logs: recentLogs(), status: 'open', created: Date.now() });
  if (done)
    return (
      <Modal title="Thanks!" onClose={onClose}>
        <p className="desc">Your bug report was sent{st.user?.is_admin ? '' : ' to the host'}. It shows up in Settings → Bug reports.</p>
        <button className="btn primary" onClick={onClose}>
          Close
        </button>
      </Modal>
    );
  return (
    <Modal title="Report a bug" onClose={onClose}>
      <label className="dim small formlabel">What went wrong?</label>
      <input className="field full" autoFocus placeholder="e.g. The timer didn't pause when I left" value={title} onChange={(e) => setTitle(e.target.value)} />
      <label className="dim small formlabel">What were you doing, and what did you expect? (optional)</label>
      <textarea className="field full" rows={5} placeholder={'1. I was in Aseprite\n2. I walked away for 10 minutes\n3. The timer kept going'} value={details} onChange={(e) => setDetails(e.target.value)} />
      <label className="checkline">
        <input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} />
        <span>
          Include technical info: app version, system, which features are on, and recent errors. No passwords, tokens or keys.{' '}
          <details>
            <summary className="linkbtn small">Show it</summary>
            <pre className="buginfo">{JSON.stringify(info, null, 2)}{'\n\n'}{recentLogs() || '(no errors logged)'}</pre>
          </details>
        </span>
      </label>
      {err && <p className="err">{err}</p>}
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
        {!st.online && (
          <button className="btn" onClick={() => void copyText(asText()).then(() => setErr('Offline, so the report was copied instead: paste it to Bob or Claude.'))}>
            <Copy size={14} /> Copy instead
          </button>
        )}
        <button className="btn primary" disabled={busy || !title.trim() || !st.online} onClick={() => void send()}>
          <Bug size={14} /> {busy ? 'Sending…' : 'Send report'}
        </button>
      </div>
    </Modal>
  );
}

/** A report as Markdown, ready to paste to Claude. */
export function formatReport(b: BugReportRow) {
  return [
    `## Devtime bug: ${b.title}`,
    `Reported by ${b.user_name} on ${new Date(b.created).toLocaleString()}`,
    b.details ? `\n### What happened\n${b.details}` : '',
    b.info ? `\n### Technical info\n\`\`\`json\n${b.info}\n\`\`\`` : '',
    b.logs ? `\n### Recent log\n\`\`\`\n${b.logs.split('\n').slice(-80).join('\n')}\n\`\`\`` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Settings → Bug reports. */
export function BugReportsPage() {
  const st = useStore();
  const [list, setList] = useState<BugReportRow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [show, setShow] = useState<'open' | 'all'>('open');
  const load = () => void api<BugReportRow[]>('GET', '/api/bugs').then(setList).catch(() => setList([]));
  useEffect(load, []);
  const admin = !!st.user?.is_admin;
  const shown = (list ?? []).filter((b) => show === 'all' || b.status === 'open');
  return (
    <Panel
      title="Bug reports"
      right={
        <button className="btn primary" onClick={() => setReporting(true)}>
          <Bug size={14} /> Report a bug
        </button>
      }
    >
      <p className="desc">
        Bugs in Devtime itself, reported with the 🐞 button at the top of the window.{' '}
        {admin ? 'You see everyone’s. Click Copy for Claude on one and paste it into a chat to get it fixed.' : 'You see the ones you sent; the host sees them all.'}
      </p>
      <div className="row" style={{ marginBottom: 8 }}>
        <button className={`ms-chip ${show === 'open' ? 'on' : ''}`} onClick={() => setShow('open')}>
          Open
        </button>
        <button className={`ms-chip ${show === 'all' ? 'on' : ''}`} onClick={() => setShow('all')}>
          All
        </button>
      </div>
      {list && !shown.length && <p className="dim">No {show === 'open' ? 'open ' : ''}bug reports. 🎉</p>}
      <div className="list">
        {shown.map((b) => (
          <div key={b.id} className="item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div className="row between" style={{ cursor: 'pointer' }} onClick={() => setOpen(open === b.id ? null : b.id)}>
              <div>
                <b>{b.title}</b>
                <div className="dim small">
                  {b.user_name} · {new Date(b.created).toLocaleString()} · {b.status === 'open' ? 'open' : b.status === 'fixed' ? '✓ fixed' : "won't fix"}
                </div>
              </div>
              <div className="row" style={{ gap: 4 }} onClick={(e) => e.stopPropagation()}>
                <button
                  className="btn"
                  onClick={() =>
                    void copyText(formatReport(b)).then(() => {
                      setCopied(b.id);
                      setTimeout(() => setCopied(null), 1500);
                    })
                  }
                >
                  {copied === b.id ? <Check size={14} /> : <Copy size={14} />} {copied === b.id ? 'Copied' : 'Copy for Claude'}
                </button>
                {admin && b.status === 'open' && (
                  <button className="btn" onClick={() => void mutate('PATCH', `/api/bugs/${b.id}`, { status: 'fixed' }).then(load)}>
                    <Check size={14} /> Fixed
                  </button>
                )}
                {admin && b.status !== 'open' && (
                  <button className="btn" onClick={() => void mutate('PATCH', `/api/bugs/${b.id}`, { status: 'open' }).then(load)}>
                    Reopen
                  </button>
                )}
                <button className="iconbtn small" aria-label="Delete" onClick={() => void mutate('DELETE', `/api/bugs/${b.id}`).then(load)}>
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
            {open === b.id && <pre className="buginfo">{formatReport(b)}</pre>}
          </div>
        ))}
      </div>
      {reporting && (
        <BugReportModal
          onClose={() => {
            setReporting(false);
            load();
          }}
        />
      )}
    </Panel>
  );
}
