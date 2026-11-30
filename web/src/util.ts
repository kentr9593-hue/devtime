export type Category = 'code' | 'art' | 'audio' | 'design' | 'testing' | 'planning' | 'other';

export const CATEGORIES: { id: Category; label: string; dark: string; light: string }[] = [
  { id: 'code', label: 'Code', dark: '#338ced', light: '#257de0' },
  { id: 'art', label: 'Art', dark: '#e76624', light: '#f47230' },
  { id: 'audio', label: 'Audio', dark: '#00a888', light: '#00b894' },
  { id: 'design', label: 'Design', dark: '#d28e05', light: '#f2a600' },
  { id: 'testing', label: 'Testing', dark: '#e24d8b', light: '#ee7fac' },
  { id: 'planning', label: 'Planning', dark: '#0aac23', light: '#008a17' },
  { id: 'other', label: 'Other', dark: '#9887ef', light: '#6a4ce2' },
];

const GAMEDEV_NAMES = CATEGORIES.map((c) => c.label);
/** Show the current project's names for the categories (`null` = the built-in game-dev names).
 *  The names live on the shared list, so every screen that reads it follows. */
export function setCategoryLabels(labels: Partial<Record<Category, string>> | null) {
  CATEGORIES.forEach((c, i) => (c.label = labels?.[c.id] || GAMEDEV_NAMES[i]));
}

export function catInfo(c: string) {
  return CATEGORIES.find((x) => x.id === c) ?? CATEGORIES[CATEGORIES.length - 1];
}
/** The Deep sea theme's main colors (index.css has the same values). */
export const DEEPSEA = { bg: '#081426', surface: '#10213a', text: '#e8eef7', accent: '#d4a62a' };

/** WCAG contrast ratio between two "#rrggbb" colors (4.5 or more is readable body text). */
export function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The category of the first rule whose text is in the app's name (capitals don't matter). */
export function categoryFor(app: string, rules: { match: string; category: Category }[]): Category | null {
  const a = app.toLowerCase();
  return rules.find((r) => r.match.trim() && a.includes(r.match.trim().toLowerCase()))?.category ?? null;
}

export function catColor(c: string) {
  const light = document.documentElement.dataset.theme === 'light';
  const i = catInfo(c);
  return light ? i.light : i.dark;
}

export const MIN = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

export function uid() {
  return (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).replace(/-/g, '');
}

/** 1:05:09 style */
export function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
/** 2h 15m style */
export function dur(ms: number) {
  const m = Math.round(Math.max(0, ms) / MIN);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}
export function hours(ms: number) {
  return (ms / HOUR).toFixed(ms >= 10 * HOUR ? 0 : 1);
}
export function timeOfDay(t: number) {
  return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
export function dayLabel(t: number) {
  const d = startOfDay(t);
  const today = startOfDay(Date.now());
  if (d === today) return 'Today';
  if (d === today - DAY) return 'Yesterday';
  return new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}
export function startOfDay(t: number) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
/** Monday-start week */
export function startOfWeek(t: number) {
  const d = new Date(startOfDay(t));
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return d.getTime();
}
export function addDays(t: number, n: number) {
  const d = new Date(t);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

export interface Session {
  id: string;
  project_id: string;
  user_id: string;
  user_name: string;
  task_id: string | null;
  category: Category;
  start: number;
  end: number | null;
  last_seen?: number;
  note: string;
  idle_trimmed: number;
  source: string;
  /** Generated from GitHub commits or an AI summary. */
  auto_note?: string;
  /** Scenes and files seen in work-app window titles during the session, one per line. */
  worked_on?: string;
  /** Git branch checked out in the project folder while tracking. */
  branch?: string;
  pending?: boolean;
}

export function sessionMs(s: Session, now = Date.now()) {
  return (s.end ?? now) - s.start;
}
/** Portion of a session that falls inside [from, to) */
export function overlapMs(s: Session, from: number, to: number, now = Date.now()) {
  return Math.max(0, Math.min(s.end ?? now, to) - Math.max(s.start, from));
}

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}
export function loadRaw<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
export function save(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage full or blocked */
  }
}

export function toLocalInput(t: number) {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fromLocalInput(v: string) {
  return new Date(v).getTime();
}
