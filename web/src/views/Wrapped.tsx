// Wrapped: the year as a sequence of cards. ← → to move, Esc to close.
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { currentProjectId } from '../store';
import { fetchWrapped, wrappedCards, type WrappedData } from '../wrapped';

export function WrappedView({ year, onClose, onShare }: { year: number; onClose: () => void; onShare?: (w: WrappedData) => void }) {
  const [data, setData] = useState<WrappedData | null | undefined>(undefined);
  const [err, setErr] = useState('');
  const [i, setI] = useState(0);
  const pid = currentProjectId();
  useEffect(() => {
    if (!pid) return;
    setI(0);
    fetchWrapped(pid, year).then(setData, (e) => setErr((e as Error).message));
  }, [pid, year]);
  const cards = data ? wrappedCards(data) : [];
  const card = cards[Math.min(i, cards.length - 1)];
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setI((n) => Math.min(n + 1, cards.length - 1));
      if (e.key === 'ArrowLeft') setI((n) => Math.max(n - 1, 0));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [cards.length, onClose]);

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="wrapped">
        <button className="iconbtn small wrapped-close" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
        {err && <p className="err">{err}</p>}
        {data === undefined && !err && <p className="dim">Adding up {year}…</p>}
        {data === null && <p>This server is too old for Wrapped. Ask the host to update Logbook.</p>}
        {card && (
          <>
            <div className="wrapped-card" key={card.id}>
              <div className="wrapped-title">{card.title}</div>
              <div className="wrapped-big">{card.big}</div>
              <div className="wrapped-sub">{card.sub}</div>
              {card.id === 'share' && onShare && data && (
                <button className="btn primary" onClick={() => onShare(data)}>
                  Make a picture of my year
                </button>
              )}
            </div>
            <div className="row between">
              <button className="btn ghost" disabled={i === 0} onClick={() => setI(i - 1)}>
                <ChevronLeft size={16} /> Back
              </button>
              <span className="dots">
                {cards.map((c, n) => (
                  <i key={c.id} className={n === i ? 'on' : ''} />
                ))}
              </span>
              <button className="btn ghost" disabled={i >= cards.length - 1} onClick={() => setI(i + 1)}>
                Next <ChevronRight size={16} />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
