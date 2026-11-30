// Share: a picture of your week, month or year to post (square for posts, tall for stories).
import { Copy, Download, FolderOpen, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cardFileName, renderCard, type CardData, type CardFormat } from '../card';
import { periodRange, streaks } from '../insights';
import { cardOpen, cardPost, cardSave, isDesktop, uploadFile } from '../platform';
import { currentProjectId, getState, serverUrl, useStore } from '../store';
import { Modal, OnOff, Seg } from '../ui';
import { CATEGORIES, overlapMs } from '../util';
import { fetchWrapped, type WrappedData } from '../wrapped';

export type CardPeriod = 'week' | 'month' | 'year';

/** The card's numbers: week and month from the sessions the app has, the year from Wrapped. */
function buildCard(period: CardPeriod, now: number, showName: boolean, year: WrappedData | null): CardData | null {
  const st = getState();
  const project = st.projects.find((p) => p.id === currentProjectId())?.name ?? 'My game';
  const name = showName ? (st.user?.display_name ?? null) : null;
  const mine = st.sessions.filter((s) => s.user_id === st.user?.id);
  if (period === 'year') {
    if (!year) return null;
    const m = year.me;
    const hl = [m.longest_day ? `Longest day: ${Math.round(m.longest_day.ms / 3_600_000)}h` : '', m.top_tasks[0] ? `Top task: #${m.top_tasks[0].num} ${m.top_tasks[0].title}` : ''].filter(Boolean);
    return { project, period: `${year.year}`, name, total_ms: m.total_ms, categories: m.categories, streak: m.longest_streak, tasks_done: m.tasks_done, highlights: hl };
  }
  const [from, to] = periodRange(period, now);
  const categories = CATEGORIES.map((c) => ({ category: c.id, ms: mine.filter((s) => s.category === c.id).reduce((a, s) => a + overlapMs(s, from, to, now), 0) }))
    .filter((c) => c.ms > 0)
    .sort((a, b) => b.ms - a.ms);
  return {
    project,
    period: period === 'week' ? 'This week' : new Date(now).toLocaleDateString([], { month: 'long', year: 'numeric' }),
    name,
    total_ms: categories.reduce((a, c) => a + c.ms, 0),
    categories,
    streak: streaks(mine, now).current,
    tasks_done: st.tasks.filter((t) => t.status === 'done' && t.updated >= from && t.updated < to).length,
    highlights: [],
  };
}

const toBase64 = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });

export function ShareCard({ initial = 'week', wrapped = null, onClose }: { initial?: CardPeriod; wrapped?: WrappedData | null; onClose: () => void }) {
  const st = useStore();
  const [period, setPeriod] = useState<CardPeriod>(initial);
  const [format, setFormat] = useState<CardFormat>('square');
  const [showName, setShowName] = useState(true);
  const [year, setYear] = useState<WrappedData | null>(wrapped);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const pid = currentProjectId();
  const project = st.projects.find((p) => p.id === pid);
  const now = Date.now();

  useEffect(() => {
    if (period === 'year' && !year && pid) void fetchWrapped(pid, new Date().getFullYear()).then(setYear, () => setYear(null));
  }, [period, pid]);
  useEffect(() => {
    const data = buildCard(period, now, showName, year);
    if (!data) return;
    let gone = false;
    void renderCard(data, format).then((b) => {
      if (gone) return;
      setBlob(b);
      setUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return URL.createObjectURL(b);
      });
    });
    return () => {
      gone = true;
    };
  }, [period, format, showName, year]);

  const name = cardFileName(period, format, now);
  const run = (label: string, f: () => Promise<unknown>) => {
    setBusy(true);
    setMsg('');
    f().then(
      () => setMsg(label),
      (e) => setMsg((e as Error).message ?? String(e)),
    ).finally(() => setBusy(false));
  };
  const save = () =>
    run(isDesktop ? 'Saved to the cards folder.' : 'Downloaded.', async () => {
      if (!blob) return;
      if (isDesktop) return cardSave(name, await toBase64(blob));
      const a = document.createElement('a');
      a.href = url;
      a.download = `card-${name}.png`;
      a.click();
    });
  const copy = () => run('Copied. Paste it anywhere.', async () => blob && navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]));
  const post = () =>
    run('Posted to Discord.', async () => {
      if (!blob || !pid || !st.token) return;
      if (isDesktop) {
        const file = await cardSave(name, await toBase64(blob));
        return cardPost(serverUrl(), st.token, pid, file, '');
      }
      return uploadFile(serverUrl(), st.token, pid, `card-${name}.png`, blob, '');
    });

  return (
    <Modal title="Share your stats" onClose={onClose}>
      <div className="stack" style={{ gap: 10 }}>
        <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <Seg<CardPeriod> small value={period} onChange={setPeriod} options={[{ v: 'week', label: 'Week' }, { v: 'month', label: 'Month' }, { v: 'year', label: 'Year' }]} />
          <Seg<CardFormat> small value={format} onChange={setFormat} options={[{ v: 'square', label: 'Square (posts)' }, { v: 'story', label: 'Tall (stories)' }]} />
        </div>
        <label className="row" style={{ gap: 8 }}>
          <OnOff value={showName} onChange={setShowName} /> Show my name
        </label>
        <div style={{ display: 'grid', placeItems: 'center', background: 'var(--bg)', borderRadius: 12, padding: 10, minHeight: 200 }}>
          {period === 'year' && year === null ? <p className="dim">This server is too old for year cards.</p> : url ? <img src={url} alt="Stats card" style={{ maxWidth: '100%', maxHeight: 360, borderRadius: 8 }} /> : <p className="dim">Drawing…</p>}
        </div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button className="btn primary" disabled={!blob || busy} onClick={save}>
            <Download size={14} /> {isDesktop ? 'Save' : 'Download'}
          </button>
          {'ClipboardItem' in window && (
            <button className="btn" disabled={!blob || busy} onClick={copy}>
              <Copy size={14} /> Copy image
            </button>
          )}
          {project?.discord_set && (
            <button className="btn" disabled={!blob || busy} onClick={post}>
              <Send size={14} /> Post to Discord
            </button>
          )}
          {isDesktop && (
            <button className="btn ghost" onClick={() => void cardOpen()}>
              <FolderOpen size={14} /> Open folder
            </button>
          )}
        </div>
        {msg && <p className="desc">{msg}</p>}
      </div>
    </Modal>
  );
}
