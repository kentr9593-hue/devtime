// History → Clips: saved instant replays, with trim, vertical (9:16), GIF, post to Discord, and "make a bug task".
import { Bug, Film, FolderOpen, Play, Send, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { saveClip, useClips } from '../clips';
import { clipDelete, clipDuration, clipExport, clipList, clipOpen, clipPost, isDesktop, type ClipFile } from '../platform';
import { useSettings } from '../settings';
import { currentProjectId, getState, mutate, serverUrl, useStore } from '../store';
import { Empty } from '../ui';

function when(ms: number) {
  const d = new Date(ms);
  return `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

export function ClipsList() {
  const s = useSettings();
  const clips = useClips();
  const [files, setFiles] = useState<ClipFile[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => void clipList().then(setFiles).catch(() => setFiles([]));
  useEffect(load, [clips.saved]);

  if (!isDesktop) return <Empty>Clips are saved on the computer that recorded them; open the Logbook app there.</Empty>;
  return (
    <div className="stack">
      <p className="desc">
        {s.clips
          ? `Instant replay is on: the last ${s.clipSeconds} seconds are always kept. Save them with the clip key, the tray menu, the ● Clip that button at the bottom, or the button here.`
          : 'Instant replay is off. Turn it on in Settings → Clips to save the last 30–120 seconds whenever something cool (or broken) happens.'}
      </p>
      <div className="row">
        <button className="btn primary" disabled={!clips.status?.running || clips.saving} onClick={() => void saveClip()}>
          <Film size={15} /> {clips.saving ? 'Saving…' : 'Clip that'}
        </button>
        <button className="btn" onClick={() => void clipOpen()}>
          <FolderOpen size={15} /> Open folder
        </button>
      </div>
      {clips.error && <p className="err">{clips.error}</p>}
      {msg && <p className={msg.ok ? 'ok' : 'err'}>{msg.text}</p>}
      {files.length === 0 ? (
        <Empty>No clips yet.</Empty>
      ) : (
        <div className="list">
          {files.map((f) => (
            <ClipRow key={f.file} clip={f} onChange={load} onMsg={setMsg} />
          ))}
        </div>
      )}
    </div>
  );
}

function ClipRow({ clip, onChange, onMsg }: { clip: ClipFile; onChange: () => void; onMsg: (m: { ok: boolean; text: string } | null) => void }) {
  const st = useStore();
  const [len, setLen] = useState<number | null>(null);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [busy, setBusy] = useState('');
  const [ask, setAsk] = useState<null | 'post' | 'bug'>(null);
  const [text, setText] = useState('');
  const [sure, setSure] = useState(false);
  const isGif = clip.file.endsWith('.gif');
  const project = st.projects.find((p) => p.id === currentProjectId());
  useEffect(() => {
    if (isGif) return;
    void clipDuration(clip.file).then((d) => {
      if (d) {
        setLen(d);
        setEnd(Math.round(d * 10) / 10);
      }
    });
  }, [clip.file]);

  const run = async (label: string, f: () => Promise<string | void>) => {
    setBusy(label);
    onMsg(null);
    try {
      const text = await f();
      if (text) onMsg({ ok: true, text });
      onChange();
    } catch (e) {
      onMsg({ ok: false, text: String((e as Error)?.message ?? e) });
    }
    setBusy('');
  };
  const trimmed = len !== null && (start > 0.05 || end < len - 0.05);
  const exp = (vertical: boolean, gif: boolean) =>
    run(gif ? 'gif' : vertical ? 'vertical' : 'cut', async () => {
      const out = await clipExport(clip.file, start, end || len || 0, vertical, gif);
      return `Saved ${out}`;
    });
  const send = () =>
    run(ask ?? '', async () => {
      const pid = currentProjectId();
      if (!pid) throw new Error('no project selected');
      if (ask === 'post') {
        await clipPost(serverUrl(), getState().token ?? '', pid, clip.file, text.trim());
        setAsk(null);
        return 'Posted to Discord.';
      }
      if (!text.trim()) throw new Error('give the task a title');
      await mutate('POST', `/api/projects/${pid}/tasks`, { title: text.trim(), category: 'code', ref: clip.file });
      setAsk(null);
      return `Task added. It shows ${clip.file} so you can find the clip.`;
    });

  return (
    <div className="item clip-card">
      <div className="grow">
        <div className="title">{clip.file}</div>
        <div className="sub">
          {when(clip.created)} · {(clip.bytes / 1048576).toFixed(1)} MB{len ? ` · ${Math.round(len)}s` : ''}
          {clip.bytes > 10 * 1048576 ? ' · over Discord’s 10 MB: trim it or make a GIF to post' : ''}
        </div>
      </div>
      <button className="btn" onClick={() => void clipOpen(clip.file)} title="Play in your video player">
        <Play size={14} /> Play
      </button>
      {!isGif && len !== null && (
        <span className="trim" title="Trim: seconds from the start of the clip">
          <input className="field" type="number" min={0} max={end} step={0.5} value={start} onChange={(e) => setStart(Math.max(0, Math.min(Number(e.target.value), end - 0.5)))} />
          <span className="dim">to</span>
          <input className="field" type="number" min={start} max={len} step={0.5} value={end} onChange={(e) => setEnd(Math.min(len, Math.max(Number(e.target.value), start + 0.5)))} />
          <span className="dim">s</span>
        </span>
      )}
      {!isGif && (
        <>
          <button className="btn" disabled={!!busy || !trimmed} onClick={() => void exp(false, false)} title="Save the trimmed part as a new clip">
            {busy === 'cut' ? 'Saving…' : 'Save cut'}
          </button>
          <button className="btn" disabled={!!busy} onClick={() => void exp(true, false)} title="9:16 for TikTok, Shorts and Reels (center of the screen, 1080 wide)">
            {busy === 'vertical' ? 'Making…' : 'Vertical'}
          </button>
          <button className="btn" disabled={!!busy} onClick={() => void exp(false, true)} title="A small looping GIF (640 wide, 15 fps). Keep it short.">
            {busy === 'gif' ? 'Making…' : 'GIF'}
          </button>
        </>
      )}
      <button className="btn" disabled={!!busy || !project?.discord_set || clip.bytes > 10 * 1048576} onClick={() => { setText(''); setAsk('post'); }} title={project?.discord_set ? 'Post to the project’s Discord channel' : 'Set up Discord first (Settings → Discord)'}>
        <Send size={14} /> Discord
      </button>
      <button className="btn" disabled={!!busy} onClick={() => { setText('Bug: '); setAsk('bug'); }} title="Make a task for a bug this clip shows">
        <Bug size={14} /> Task
      </button>
      {sure ? (
        <button className="btn danger" onClick={() => void clipDelete(clip.file).then(onChange)} onMouseLeave={() => setSure(false)}>
          Delete
        </button>
      ) : (
        <button className="iconbtn small" aria-label="Delete" title="Delete this clip" onClick={() => setSure(true)}>
          <Trash2 size={14} />
        </button>
      )}
      {ask && (
        <div className="row" style={{ width: '100%' }}>
          <input
            className="field"
            style={{ flex: 1 }}
            autoFocus
            value={text}
            placeholder={ask === 'post' ? 'Message to post with the clip (optional)' : 'Task title'}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void send()}
          />
          <button className="btn primary" disabled={!!busy} onClick={() => void send()}>
            {busy ? 'Sending…' : ask === 'post' ? 'Post' : 'Add task'}
          </button>
          <button className="btn" onClick={() => setAsk(null)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
