// Stats → Take care: your burnout warnings right now. Only you see these.
import { w } from '../../words';
import { HeartPulse } from 'lucide-react';
import { currentWarnings } from '../../burnoutWatch';
import { useSettings } from '../../settings';
import { Panel } from '../../ui';

export function TakeCarePanel({ now }: { now: number }) {
  useSettings(); // re-render when limits change
  const warnings = currentWarnings(now);
  if (warnings.length === 0) return null;
  return (
    <Panel icon={<HeartPulse size={18} color="var(--warn)" />} title={w('takeCare')}>
      {warnings.map((w) => (
        <p key={w.rule} style={{ margin: '0 0 6px' }}>
          {w.message}
        </p>
      ))}
      <p className="desc" style={{ marginBottom: 0 }}>
        Only you see this. Change the limits or turn these off in Settings → Tracking → Burnout warnings.
      </p>
    </Panel>
  );
}
