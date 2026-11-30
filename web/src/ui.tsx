import { Bug, Check, Circle, ClipboardList, Copy, CodeXml, Music, Palette, PenTool, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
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

/** Copy text to the clipboard. Falls back to a hidden textarea where the Clipboard API isn't allowed. */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

/** A command (or other text) in a box with a Copy button, so it can be pasted into Terminal in one go. */
export function CopyCommand({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copycmd">
      <code>{text}</code>
      <button
        className="btn"
        onClick={() =>
          void copyText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : label}
      </button>
    </div>
  );
}
