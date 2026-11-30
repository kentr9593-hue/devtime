// The little box for naming the marker that was just dropped. The marker is already saved with its
// time, so Esc just keeps the automatic name.
import { useEffect, useState } from 'react';
import { closeThisWindow, markerPending, markerUpdate } from '../platform';

export function MarkerNote() {
  const [pending, setPending] = useState<[string, string, string] | null>(null);
  const [label, setLabel] = useState('');
  useEffect(() => {
    void markerPending().then(setPending);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && void closeThisWindow();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);
  const save = async () => {
    if (pending && label.trim()) await markerUpdate(pending[0], pending[1], label, null);
    await closeThisWindow();
  };
  return (
    <div className="stack" style={{ padding: 10, gap: 6 }}>
      <input className="field" autoFocus value={label} placeholder={pending?.[2] ?? 'Marker label'} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save()} />
      <span className="dim small">Enter saves the name · Esc keeps “{pending?.[2]}”</span>
    </div>
  );
}
