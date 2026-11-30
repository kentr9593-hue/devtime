// The Screen time graphs: bars stacked in category colours.
import type { Parts } from '../screentime';
import { CATEGORIES, catColor, dur } from '../util';

export interface Bar {
  key: string;
  /** Under the bar ('' to leave it bare). */
  label: string;
  /** First line of the hover text. */
  title: string;
  parts: Parts;
}

export function StackedBars({ bars, max, average, picked, onPick }: { bars: Bar[]; max: number; average?: number; picked?: string; onPick?: (key: string) => void }) {
  return (
    <div className={`stbars${bars.length > 12 ? ' dense' : ''}`}>
      <div className="plot">
        {bars.map((b) => {
          const used = CATEGORIES.filter((c) => b.parts[c.id]);
          const text = [b.title, ...used.map((c) => `${c.label}: ${dur(b.parts[c.id]!)}`)];
          if (!used.length) text.push('Nothing counted');
          return (
            <button key={b.key} type="button" className={`col${b.key === picked ? ' on' : ''}`} title={text.join('\n')} aria-label={text.join(', ')} onClick={() => onPick?.(b.key)} style={{ cursor: onPick ? 'pointer' : 'default' }}>
              {used.map((c) => (
                <span key={c.id} style={{ height: `${(b.parts[c.id]! / max) * 100}%`, background: catColor(c.id) }} />
              ))}
            </button>
          );
        })}
        {!!average && <div className="avg" style={{ bottom: `${(average / max) * 100}%` }} />}
      </div>
      <div className="labels">
        {bars.map((b) => (
          <span key={b.key}>{b.label}</span>
        ))}
      </div>
      <div className="dim small">Top of the graph: {dur(max)}</div>
    </div>
  );
}

export function Legend({ bars }: { bars: Bar[] }) {
  const used = CATEGORIES.filter((c) => bars.some((b) => b.parts[c.id]));
  return (
    <div className="row" style={{ gap: 12, flexWrap: 'wrap', margin: '6px 0' }}>
      {used.map((c) => (
        <span key={c.id} className="row small" style={{ gap: 5 }}>
          <span className="dot" style={{ background: catColor(c.id) }} />
          {c.label}
        </span>
      ))}
    </div>
  );
}
