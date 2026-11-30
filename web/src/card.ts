// The shareable stats card: a PNG of your week, month or year, drawn with the browser's canvas.
import { w } from './words';
import { catColor, catInfo, dur, type Category } from './util';

export interface CardData {
  project: string;
  /** "This week", "November 2026", "2026" */
  period: string;
  /** null = don't show a name */
  name: string | null;
  total_ms: number;
  categories: { category: Category; ms: number }[];
  streak: number;
  tasks_done: number;
  /** Extra lines (the year card's Wrapped highlights). */
  highlights: string[];
}
export type CardFormat = 'square' | 'story';
export const CARD_SIZE: Record<CardFormat, [number, number]> = { square: [1080, 1080], story: [1080, 1920] };

/** `text` shortened with "…" so `measure(result) <= maxWidth` ("" if not even "…" fits). */
export function fitText(measure: (s: string) => number, text: string, maxWidth: number): string {
  if (measure(text) <= maxWidth) return text;
  for (let n = text.length - 1; n > 0; n--) {
    const t = `${text.slice(0, n).trimEnd()}…`;
    if (measure(t) <= maxWidth) return t;
  }
  return measure('…') <= maxWidth ? '…' : '';
}

/** "week-square-2026-11-30" */
export function cardFileName(period: string, format: CardFormat, now: number) {
  const d = new Date(now);
  return `${period}-${format}-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function themeColors() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return { bg: v('--bg-surface', '#16181d'), fg: v('--text', '#f2f2f2'), dim: v('--text-dim', '#9aa0aa'), accent: v('--accent', '#19c233'), track: v('--border-subtle', '#2a2e36') };
}

const FONT = '"Roboto Flex Variable", system-ui, sans-serif';

/** Draw the card. Content is centred vertically, so the story format just gets more space around it. */
export function drawCard(ctx: CanvasRenderingContext2D, data: CardData, format: CardFormat) {
  const [W, H] = CARD_SIZE[format];
  const c = themeColors();
  const pad = 90;
  const inner = W - pad * 2;
  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = c.accent;
  ctx.fillRect(0, 0, W, 14);

  const font = (px: number, weight = 600) => (ctx.font = `${weight} ${px}px ${FONT}`);
  const text = (s: string, x: number, y: number, px: number, color: string, weight = 600, align: CanvasTextAlign = 'left') => {
    font(px, weight);
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(fitText((t) => ctx.measureText(t).width, s, inner), x, y);
  };

  const cats = data.categories.filter((x) => x.ms > 0).slice(0, 3);
  const blockH = 620 + data.highlights.length * 58 + (format === 'story' ? 120 : 0);
  let y = Math.max(pad + 40, (H - blockH) / 2 + 40);

  text(data.project, pad, y, 48, c.fg, 800);
  y += 62;
  text(data.period, pad, y, 38, c.dim, 500);
  y += 190;
  text(dur(data.total_ms), pad, y, 170, c.accent, 800);
  y += 60;
  text(w('tracked'), pad, y, 38, c.dim, 500);
  y += 70;

  // category bar
  const total = data.categories.reduce((a, x) => a + x.ms, 0);
  let x = pad;
  ctx.fillStyle = c.track;
  ctx.fillRect(pad, y, inner, 34);
  for (const k of data.categories) {
    const w = total ? (k.ms / total) * inner : 0;
    ctx.fillStyle = catColor(k.category);
    ctx.fillRect(x, y, w, 34);
    x += w;
  }
  y += 90;
  for (const k of cats) {
    ctx.fillStyle = catColor(k.category);
    ctx.beginPath();
    ctx.arc(pad + 14, y - 13, 14, 0, Math.PI * 2);
    ctx.fill();
    text(catInfo(k.category).label, pad + 44, y, 38, c.fg, 600);
    text(dur(k.ms), W - pad, y, 38, c.dim, 500, 'right');
    y += 58;
  }
  y += 30;
  const facts = [data.streak > 0 ? `🔥 ${data.streak}-day streak` : '', data.tasks_done > 0 ? `✅ ${data.tasks_done} task${data.tasks_done === 1 ? '' : 's'} done` : ''].filter(Boolean).join('    ');
  if (facts) {
    text(facts, pad, y, 38, c.fg, 600);
    y += 64;
  }
  for (const h of data.highlights) {
    text(h, pad, y, 34, c.dim, 500);
    y += 58;
  }
  const foot = [data.name, 'Logbook'].filter(Boolean).join(' · ');
  text(foot, W / 2, H - 60, 30, c.dim, 500, 'center');
}

export async function renderCard(data: CardData, format: CardFormat): Promise<Blob> {
  const [W, H] = CARD_SIZE[format];
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  await document.fonts?.ready;
  drawCard(canvas.getContext('2d')!, data, format);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("couldn't make the picture"))), 'image/png'));
}
