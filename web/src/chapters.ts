// Turning a recording's markers into YouTube chapters and editing notes.
import type { Marker, Recording } from './platform';

/** "04:31", or "0:04:31" for videos an hour or longer. */
export function stamp(ms: number, hours: boolean): string {
  const s = Math.floor(ms / 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return hours ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`;
}

/** How long the recording was, as far as we know. */
export function lengthMs(r: Recording): number {
  const last = r.markers.reduce((a, m) => Math.max(a, m.at_ms), 0);
  return Math.max(last, r.ended ? r.ended - r.started : 0);
}

const GAP = 10_000;

/** YouTube's rules: the first chapter at 00:00, chapters at least 10 seconds apart, at least 3 of them. */
export function youtubeChapters(markers: Pick<Marker, 'at_ms' | 'label'>[], length_ms: number): { text: string; warnings: string[] } {
  const sorted = [...markers].sort((a, b) => a.at_ms - b.at_ms);
  const list: { at: number; labels: string[] }[] = [];
  let merged = 0;
  if (!sorted.length || sorted[0].at_ms >= GAP) list.push({ at: 0, labels: ['Intro'] });
  for (const m of sorted) {
    const prev = list[list.length - 1];
    if (!prev) list.push({ at: 0, labels: [m.label] });
    else if (m.at_ms - prev.at < GAP) {
      prev.labels.push(m.label);
      merged++;
    } else list.push({ at: m.at_ms, labels: [m.label] });
  }
  const warnings: string[] = [];
  if (merged) warnings.push(`${merged} marker${merged === 1 ? ' was' : 's were'} less than 10 seconds after another, so they share a chapter.`);
  if (list.length < 3) warnings.push('YouTube only shows chapters when there are at least 3.');
  const hours = Math.max(length_ms, list[list.length - 1].at) >= 3_600_000;
  return { text: list.map((c) => `${stamp(c.at, hours)} ${c.labels.join(' / ')}`).join('\n'), warnings };
}

export function editingNotes(r: Recording): string {
  const hours = lengthMs(r) >= 3_600_000;
  return r.markers.map((m) => `${stamp(m.at_ms, hours)}  ${m.label}${m.note ? ` — ${m.note}` : ''}${m.screenshot ? `  [screenshot: ${m.screenshot}]` : ''}`).join('\n');
}
