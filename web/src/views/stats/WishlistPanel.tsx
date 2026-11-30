// Stats → Steam wishlists: the total over time (line) and wishlists added each day (bars).
import { w } from '../../words';
import { Heart } from 'lucide-react';
import { useEffect, useState } from 'react';
import { currentProjectId, useStore } from '../../store';
import { Panel, Seg } from '../../ui';
import { fetchWishlists, wishlistSeries, type Wishlists } from '../../wishlists';

const W = 640;
const H = 170;
const fmt = (n: number) => n.toLocaleString();

export function WishlistPanel() {
  const st = useStore();
  const pid = currentProjectId();
  const project = st.projects.find((p) => p.id === pid);
  const [data, setData] = useState<Wishlists | null>(null);
  const [range, setRange] = useState<'90' | 'all'>('90');
  const on = !!project?.steam_set && !!project.steam_appid;
  useEffect(() => {
    if (!pid || !on) return;
    fetchWishlists(pid).then(setData, () => setData(null));
    // Reload when the server reports a change (new days arrive a few times a day).
  }, [pid, on, Math.floor(st.lastSync / 600_000)]);
  if (!on || !data || data.days.length === 0) return null;

  const all = wishlistSeries(data.days);
  const series = range === '90' ? all.slice(-90) : all;
  const maxTotal = Math.max(1, ...series.map((d) => d.total));
  const maxAdds = Math.max(1, ...series.map((d) => d.adds));
  const step = W / Math.max(1, series.length);
  const y = (v: number) => H - 6 - (v / maxTotal) * (H - 16);
  const line = series.map((d, i) => `${i ? 'L' : 'M'}${(i + 0.5) * step},${y(d.total)}`).join('');

  return (
    <Panel icon={<Heart size={18} />} title={w('wishlists')} right={<Seg small value={range} onChange={setRange} options={[{ v: '90', label: '90 days' }, { v: 'all', label: 'All time' }]} />}>
      <div className="row" style={{ gap: 24, marginBottom: 8 }}>
        <div>
          <b style={{ fontSize: 24 }}>{fmt(data.total)}</b>
          <div className="dim small">Wishlists (approx.)</div>
        </div>
        <div>
          <b style={{ fontSize: 24 }}>+{fmt(data.yesterday_adds)}</b>
          <div className="dim small">added yesterday</div>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }} role="img" aria-label="Wishlists over time">
        {series.map((d, i) => {
          const h = (d.adds / maxAdds) * (H * 0.45);
          return <rect key={d.date} x={i * step + step * 0.15} y={H - h} width={Math.max(1, step * 0.7)} height={h} fill="var(--accent)" opacity={0.3}>
            <title>{`${d.date}: +${d.adds}, total ${fmt(d.total)}`}</title>
          </rect>;
        })}
        <path d={line} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" />
      </svg>
      <div className="row between dim small">
        <span>{series[0].date}</span>
        <span>{series[series.length - 1].date} (GMT days)</span>
      </div>
    </Panel>
  );
}
