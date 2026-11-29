import { Bug, Circle, ClipboardList, CodeXml, Music, Palette, PenTool, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { catColor, catInfo, CATEGORIES, type Category } from './util';

export const CAT_ICONS: Record<Category, typeof CodeXml> = {
  code: CodeXml,
  art: Palette,
  audio: Music,
  design: PenTool,
  testing: Bug,
  planning: ClipboardList,
  other: Circle,
};

export function CatIcon({ c, size = 16 }: { c: string; size?: number }) {
  const I = CAT_ICONS[(c as Category) in CAT_ICONS ? (c as Category) : 'other'];
  return <I size={size} />;
}

export function Panel({ icon, title, right, children, className }: { icon?: ReactNode; title: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className ?? ''}`}>
      <div className="panel-head">
        <h3>
          {icon}
          {title}
        </h3>
        {right}
      </div>
      {children}
    </section>
  );
}

export function Seg<T extends string | number>({ value, options, onChange, small }: { value: T; options: { v: T; label: ReactNode }[]; onChange: (v: T) => void; small?: boolean }) {
  return (
    <div className={`seg ${small ? 'small' : ''}`}>
      {options.map((o) => (
        <button key={String(o.v)} className={o.v === value ? 'on' : ''} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function OnOff({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="onoff">
      <button className={`off ${!value ? 'sel' : ''}`} onClick={() => onChange(false)}>
        OFF
      </button>
      <button className={`on ${value ? 'sel' : ''}`} onClick={() => onChange(true)}>
        ON
      </button>
    </div>
  );
}

export function NumField({ value, onChange, unit, min = 0, max = 9999, step = 1 }: { value: number; onChange: (v: number) => void; unit?: string; min?: number; max?: number; step?: number }) {
  return (
    <div className="unit">
      <input
        className="field num"
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (!Number.isNaN(v)) onChange(Math.min(max, Math.max(min, v)));
        }}
      />
      {unit && <span>{unit}</span>}
    </div>
  );
}

export function CatChip({ c }: { c: string }) {
  return (
    <span className="chip">
      <i style={{ background: catColor(c) }} />
      {catInfo(c).label}
    </span>
  );
}

export function CatSelect({ value, onChange }: { value: string; onChange: (c: Category) => void }) {
  return (
    <select className="field" value={value} onChange={(e) => onChange(e.target.value as Category)}>
      {CATEGORIES.map((c) => (
        <option key={c.id} value={c.id}>
          {c.label}
        </option>
      ))}
    </select>
  );
}

export function Modal({ title, children, onClose }: { title: ReactNode; children: ReactNode; onClose: () => void }) {
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="row between">
          <h3>{title}</h3>
          <button className="iconbtn small" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
