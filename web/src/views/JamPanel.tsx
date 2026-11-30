// Game jam mode on the Timer page: countdown to the deadline, the theme, time put in, and a summary at the end.
import { Flag } from 'lucide-react';
import { useState } from 'react';
import { endJam, jamSummary, setJamTheme, startJam, useJam, type Jam } from '../jam';
import { currentProjectId } from '../store';
import { copyText, Modal, Panel, Seg } from '../ui';
import { catInfo, dur } from '../util';

function left(ms: number) {
  if (ms <= 0) return 'Time’s up';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function JamPanel({ now }: { now: number }) {
  const jam = useJam();
  const [setup, setSetup] = useState(false);
  const [summary, setSummary] = useState(false);
  if (!jam && !setup)
    return (
      <button className="btn ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setSetup(true)}>
        <Flag size={14} /> Start a game jam
      </button>
    );
  if (!jam) return <JamSetup onClose={() => setSetup(false)} />;
  const remaining = jam.end - now;
  const total = jam.end - jam.start;
  const pct = Math.min(100, Math.max(0, ((now - jam.start) / total) * 100));
  const sum = jamSummary(jam, now);
  return (
    <Panel icon={<Flag size={18} />} title={jam.name} right={<span className={`chip ${remaining <= 3_600_000 ? 'err' : ''}`}>{remaining > 0 ? `${left(remaining)} left` : 'Over'}</span>}>
      <div className="jam-left">{left(remaining)}</div>
      <div className="hbar" style={{ height: 8, margin: '8px 0' }}>
        <div style={{ width: `${pct}%`, background: remaining <= 3_600_000 ? 'var(--danger)' : 'var(--accent)' }} />
      </div>
      <div className="row" style={{ gap: 8 }}>
        <span className="dim">Theme</span>
        <input className="field" style={{ flex: 1 }} value={jam.theme} placeholder="Type the theme when it’s announced" onChange={(e) => setJamTheme(e.target.value)} />
      </div>
      <p className="small" style={{ margin: '8px 0' }}>
        Ends {new Date(jam.end).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })} · team put in <b>{dur(sum.total)}</b>
        {sum.perPerson.length > 1 ? ` (${sum.perPerson.map(([n, ms]) => `${n} ${dur(ms)}`).join(', ')})` : ''} · {sum.tasksDone.length} tasks done
      </p>
      <div className="row">
        <button className="btn" onClick={() => setSummary(true)}>
          Summary
        </button>
        <EndButton over={remaining <= 0} />
      </div>
      {summary && <JamSummaryModal jam={jam} now={now} onClose={() => setSummary(false)} />}
    </Panel>
  );
}

function JamSetup({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [theme, setTheme] = useState('');
  const [hours, setHours] = useState('48');
  const [custom, setCustom] = useState('');
  const end = hours === 'custom' ? (custom ? new Date(custom).getTime() : 0) : Date.now() + Number(hours) * 3_600_000;
  return (
    <Panel icon={<Flag size={18} />} title="Start a game jam">
      <p className="desc">A countdown to the deadline on this page and in notifications (24h, 6h, 1h and 15 minutes left), the theme, how much time the team put in, and a summary you can paste into your jam page or devlog.</p>
      <div className="stack" style={{ gap: 8 }}>
        <input className="field" placeholder="Jam name, e.g. Ludum Dare 58" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <input className="field" placeholder="Theme (optional, add it later)" value={theme} onChange={(e) => setTheme(e.target.value)} />
        <div className="row">
          <Seg
            value={hours}
            onChange={setHours}
            options={[
              { v: '48', label: '48 hours' },
              { v: '72', label: '72 hours' },
              { v: '168', label: '1 week' },
              { v: 'custom', label: 'Ends at…' },
            ]}
          />
          {hours === 'custom' && <input className="field" type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} />}
        </div>
        <div className="row">
          <button
            className="btn primary"
            disabled={end <= Date.now()}
            onClick={() => {
              startJam(name, theme, end, currentProjectId());
              onClose();
            }}
          >
            Start
          </button>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </Panel>
  );
}

function JamSummaryModal({ jam, now, onClose }: { jam: Jam; now: number; onClose: () => void }) {
  const s = jamSummary(jam, now);
  const [copied, setCopied] = useState(false);
  const md = [
    `## ${jam.name}${jam.theme ? ` — theme: ${jam.theme}` : ''}`,
    '',
    `**${dur(s.total)}** of work in ${dur(Math.min(now, jam.end) - jam.start)}${s.longest ? ` (longest stretch ${dur(s.longest)})` : ''}`,
    '',
    s.perPerson.length ? `**Team:** ${s.perPerson.map(([n, ms]) => `${n} ${dur(ms)}`).join(' · ')}` : '',
    s.perCat.length ? `**Time:** ${s.perCat.map(([c, ms]) => `${catInfo(c).label} ${dur(ms)}`).join(' · ')}` : '',
    '',
    s.tasksDone.length ? '**Done:**' : '',
    ...s.tasksDone.map((t) => `- ${t.title}`),
  ]
    .filter((l, i, a) => l !== '' || a[i - 1] !== '')
    .join('\n')
    .trim();
  return (
    <Modal title={`${jam.name} summary`} onClose={onClose}>
      <textarea className="field" readOnly value={md} style={{ width: '100%', height: 260, fontFamily: 'var(--mono, monospace)' }} />
      <div className="row" style={{ marginTop: 8 }}>
        <button
          className="btn primary"
          onClick={() =>
            void copyText(md).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
          }
        >
          {copied ? 'Copied' : 'Copy (Markdown)'}
        </button>
      </div>
    </Modal>
  );
}

function EndButton({ over }: { over: boolean }) {
  const [sure, setSure] = useState(false);
  return (
    <button className="btn danger" onClick={() => (over || sure ? endJam() : setSure(true))} onMouseLeave={() => setSure(false)}>
      {over ? 'Close jam' : sure ? 'Click again to end it' : 'End jam'}
    </button>
  );
}
