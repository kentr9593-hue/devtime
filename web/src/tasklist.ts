// Parses pasted task lists (Markdown checklists, numbered lists, plain lines) for Tasks → Import list.
import { CATEGORIES, type Category } from './util';

export interface ParsedTask {
  title: string;
  category: Category;
  status: 'todo' | 'doing' | 'done';
  estimate_min: number;
  /** From a "## Milestone: Vertical slice" heading above it. */
  milestone?: string;
}

const CAT_WORDS: Record<string, Category> = {
  code: 'code', coding: 'code', programming: 'code', dev: 'code',
  art: 'art', graphics: 'art', sprites: 'art', animation: 'art',
  audio: 'audio', sound: 'audio', music: 'audio', sfx: 'audio',
  design: 'design', 'game design': 'design', ui: 'design', ux: 'design',
  testing: 'testing', test: 'testing', qa: 'testing', bugs: 'testing', bug: 'testing',
  planning: 'planning', plan: 'planning', docs: 'planning',
  other: 'other', misc: 'other',
};
for (const c of CATEGORIES) CAT_WORDS[c.id] = c.id;

function catFromWord(w: string): Category | null {
  return CAT_WORDS[w.trim().toLowerCase()] ?? null;
}

/** "4h", "90m", "1h30m", "1h 30m", "1.5h" → minutes. */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, '');
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t) * 60); // bare number = hours
  const m = t.match(/^(?:(\d+(?:\.\d+)?)h(?:rs?|ours?)?)?(?:(\d+)m(?:in(?:utes?)?)?)?$/);
  if (!m || (!m[1] && !m[2])) return null;
  return Math.round(Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0));
}

const EST_RE = /(?:~\s*(\d+(?:\.\d+)?\s*h(?:\s*\d+\s*m)?|\d+\s*m)|\(\s*(\d+(?:\.\d+)?\s*h(?:\s*\d+\s*m)?|\d+\s*m(?:in)?)\s*\))/i;

export function parseTaskList(text: string, fallback: Category = 'code'): ParsedTask[] {
  const out: ParsedTask[] = [];
  let section: Category = fallback;
  let milestone: string | undefined;
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    const ms = heading?.[1].match(/^milestone(?:\s*[:\-–]\s*|\s+)(.+)$/i);
    if (ms) {
      milestone = ms[1].replace(/[*_]/g, '').trim();
      continue;
    }
    if (heading) {
      const c = catFromWord(heading[1].replace(/[:*_]/g, ''));
      if (c) section = c;
      continue;
    }
    let status: ParsedTask['status'] = 'todo';
    const box = line.match(/^(?:[-*+]|\d+[.)])?\s*\[([ xX~\-/>])\]\s*(.*)$/);
    if (box) {
      const mark = box[1].toLowerCase();
      status = mark === 'x' ? 'done' : mark === '~' || mark === '/' || mark === '-' || mark === '>' ? 'doing' : 'todo';
      line = box[2];
    } else {
      line = line.replace(/^(?:[-*+•]|\d+[.)])\s+/, '');
    }
    let estimate_min = 0;
    const est = line.match(EST_RE);
    if (est) {
      estimate_min = parseDuration(est[1] ?? est[2]) ?? 0;
      line = line.replace(est[0], ' ');
    }
    let category = section;
    line = line.replace(/(^|\s)#([a-z][\w-]*)/gi, (whole, pre, word) => {
      const c = catFromWord(word);
      if (c) {
        category = c;
        return pre;
      }
      return whole;
    });
    const title = line.replace(/\s+/g, ' ').replace(/\s+[-–:]\s*$/, '').trim();
    if (title) out.push({ title, category, status, estimate_min, ...(milestone ? { milestone } : {}) });
  }
  return out;
}
