// Recordings: the markers of each OBS or manual recording, with YouTube chapters and editing notes.
// Everything here is only on this computer.
import { Circle, Copy, FolderOpen, Square, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { editingNotes, lengthMs, stamp, youtubeChapters } from '../chapters';
import {
  isDesktop, markerDelete, markerImage, markerUpdate, obsStatus, onRecordingsChanged, recordingDelete, recordingList, recordingOpenFolder, recordingStart, recordingStop,
  type Marker, type ObsStatus, type Recording,
} from '../platform';
import { useSettings } from '../settings';
import { Empty, Panel } from '../ui';
import { w } from '../words';

export function RecordingsView() {
  const s = useSettings();
  const [list, setList] = useState<Recording[]>([]);
  const [obs, setObs] = useState<ObsStatus | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => void recordingList().then(setList, (e) => setMsg(String(e))), []);
  useEffect(() => {
    if (!isDesktop) return;
    load();
    let stop: (() => void) | undefined;
    let gone = false;
    void onRecordingsChanged(load).then((f) => (gone ? f() : (stop = f)));
    const t = window.setInterval(() => void obsStatus().then(setObs), 3000);
    return () => {
      gone = true;
      stop?.();
      window.clearInterval(t);
    };
  }, [load]);
  if (!isDesktop) return <Empty>Recording markers live on the computer that recorded, so they're only in the desktop app.</Empty>;
  const open = list.find((r) => !r.ended);
  const run = (p: Promise<unknown>) => void p.then(load, (e) => setMsg(String(e)));

  return (
    <div className="stack">
      <Panel
        icon={<Circle size={18} />}
        title={w('recordings')}
        right={
          <span className="row" style={{ gap: 8 }}>
            {open ? (
              <button className="btn" onClick={() => run(recordingStop())}>
                <Square size={14} /> Stop recording
              </button>
            ) : (
              <button className="btn primary" onClick={() => run(recordingStart())}>
                <Circle size={14} /> Start recording
              </button>
            )}
            <button className="btn ghost" onClick={() => run(recordingOpenFolder())}>
              <FolderOpen size={14} /> Open folder
            </button>
          </span>
        }
      >
        <p className="desc" style={{ marginBottom: 0 }}>
          {s.obsEnabled ? (obs?.connected ? `Connected to OBS${obs.recording ? ' · recording' : obs.streaming ? ' · streaming' : ''}.` : `OBS: ${obs?.error ?? 'connecting…'}`) : 'Press Start recording when you hit record (or connect OBS in Settings → Recordings for exact times).'}{' '}
          Drop a marker with {s.markerHotkey || 'the tray menu'}.
        </p>
        {msg && <p className="err">{msg}</p>}
      </Panel>
      {list.length === 0 && <Empty>No recordings yet. Your first marker starts one.</Empty>}
      {list.map((r) => (
        <RecordingPanel key={r.id} r={r} run={run} />
      ))}
    </div>
  );
}

function RecordingPanel({ r, run }: { r: Recording; run: (p: Promise<unknown>) => void }) {
  const [msg, setMsg] = useState('');
  const hours = lengthMs(r) >= 3_600_000;
  const copy = (text: string, done: string) => void navigator.clipboard.writeText(text).then(() => setMsg(done), () => setMsg("Couldn't copy."));
  const chapters = () => {
    const c = youtubeChapters(r.markers, lengthMs(r));
    copy(c.text, ['Chapters copied. Paste them into the video description.', ...c.warnings].join(' '));
  };
  return (
    <Panel
      title={`${new Date(r.started).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · ${r.ended ? stamp(lengthMs(r), hours) : 'running'}${r.source === 'obs' ? ' · OBS' : ''}`}
      right={
        <span className="row" style={{ gap: 8 }}>
          <button className="btn" disabled={!r.markers.length} onClick={chapters}>
            <Copy size={14} /> YouTube chapters
          </button>
          <button className="btn" disabled={!r.markers.length} onClick={() => copy(editingNotes(r), 'Notes copied.')}>
            <Copy size={14} /> Notes
          </button>
          <button className="iconbtn small" title="Open folder" onClick={() => run(recordingOpenFolder(r.id))}>
            <FolderOpen size={14} />
          </button>
          <button className="iconbtn small" title="Delete this recording's markers" onClick={() => window.confirm('Delete these markers and screenshots? (The video itself is not touched.)') && run(recordingDelete(r.id))}>
            <Trash2 size={14} />
          </button>
        </span>
      }
    >
      {r.path && <p className="dim small">{r.path}</p>}
      {r.markers.map((m) => (
        <MarkerRow key={m.id} rec={r.id} m={m} time={stamp(m.at_ms, hours)} run={run} />
      ))}
      {msg && <p className="desc">{msg}</p>}
    </Panel>
  );
}

function MarkerRow({ rec, m, time, run }: { rec: string; m: Marker; time: string; run: (p: Promise<unknown>) => void }) {
  const [label, setLabel] = useState(m.label);
  const [note, setNote] = useState(m.note);
  const [image, setImage] = useState('');
  const [big, setBig] = useState(false);
  useEffect(() => setLabel(m.label), [m.label]);
  useEffect(() => {
    if (m.screenshot) void markerImage(rec, m.id).then(setImage, () => {});
  }, [rec, m.id, m.screenshot]);
  const save = () => (label !== m.label || note !== m.note) && run(markerUpdate(rec, m.id, label, note));
  return (
    <div style={{ marginBottom: 6 }}>
      <div className="row" style={{ gap: 8 }}>
        <b style={{ fontFamily: 'var(--mono)', width: 64 }}>{time}</b>
        <input className="field" style={{ flex: 1 }} value={label} onChange={(e) => setLabel(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} />
        {image && <img src={image} alt="Screenshot" style={{ height: 30, borderRadius: 4, cursor: 'zoom-in' }} onClick={() => setBig(!big)} />}
        <input className="field" style={{ flex: 1 }} value={note} placeholder="Note (cut this, add music…)" onChange={(e) => setNote(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} />
        <button className="iconbtn small" title="Delete marker" onClick={() => run(markerDelete(rec, m.id))}>
          <Trash2 size={13} />
        </button>
      </div>
      {big && image && <img src={image} alt="Screenshot" style={{ maxWidth: '100%', marginTop: 6, cursor: 'zoom-out' }} onClick={() => setBig(false)} />}
    </div>
  );
}
