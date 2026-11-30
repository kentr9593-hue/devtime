// Two-way sync with a task board kept in Obsidian (Kanban plugin format: "## Backlog / ## Doing / ## Done" lists of "- [ ] card").
// Cards on the board become Devtime tasks. Moving a card moves the task, and finishing a task in Devtime moves its card to Done.
import { useSyncExternalStore } from 'react';
import { boardRead, boardWrite, isDesktop } from './platform';
import { getSettings } from './settings';
import { currentProjectId, getState, mutate } from './store';
import { parseTaskList } from './tasklist';
import { loadRaw, save } from './util';

type Status = 'todo' | 'doing' | 'done';

export interface Card {
  /** Line index of the card in the file. */
  line: number;
  /** How many lines the card takes (indented lines under it belong to it). */
  size: number;
  text: string;
  title: string;
  status: Status;
}

export interface Lane {
  name: string;
  line: number;
  status: Status;
}

/** Which Devtime status a list on the board stands for, from its name. */
export function laneStatus(name: string): Status {
  if (/done|complete|finished|shipped|closed/i.test(name)) return 'done';
  if (/doing|progress|wip|now|current|active|working/i.test(name)) return 'doing';
  return 'todo';
}

/** Card text → task title: [[Core Loop]] → Core Loop, [[a/b|Shown]] → Shown, no dates or formatting. */
export function cardTitle(text: string): string {
  return text
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, (_, l: string) => l.split('/').pop() ?? l)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/@\{[^}]*\}/g, '')
    .replace(/[*_`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseBoard(text: string): { lanes: Lane[]; cards: Card[] } {
  const lines = text.split('\n');
  const lanes: Lane[] = [];
  const cards: Card[] = [];
  let lane: Lane | null = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('%% kanban:settings')) break;
    const h = l.match(/^##\s+(.+?)\s*$/);
    if (h) {
      lane = { name: h[1], line: i, status: laneStatus(h[1]) };
      lanes.push(lane);
      continue;
    }
    const c = l.match(/^- \[([ xX])\]\s+(.*)$/);
    if (c && lane) {
      let size = 1;
      while (i + size < lines.length && /^\s+\S/.test(lines[i + size]) && !lines[i + size].startsWith('%%')) size++;
      cards.push({ line: i, size, text: c[2], title: cardTitle(c[2]), status: lane.status });
    }
  }
  return { lanes, cards };
}

/** Move a card to the first list for `to`, ticking or unticking it. Returns the new file text (unchanged if there's no such list). */
export function moveCard(text: string, card: Card, to: Status): string {
  const lines = text.split('\n');
  const { lanes } = parseBoard(text);
  const target = lanes.find((l) => l.status === to);
  if (!target) return text;
  const block = lines.slice(card.line, card.line + card.size);
  block[0] = block[0].replace(/^- \[[ xX]\]/, to === 'done' ? '- [x]' : '- [ ]');
  lines.splice(card.line, card.size);
  // Top of the target list: after its heading, a blank line, and the plugin's "**Complete**" marker if there is one.
  let at = target.line < card.line ? target.line + 1 : target.line + 1 - card.size;
  if (lines[at] === '') at++;
  if (lines[at]?.trim() === '**Complete**') at++;
  lines.splice(at, 0, ...block);
  return lines.join('\n');
}

const key = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** A card as a task: "Rough out Mining #design ~2h" → title "Rough out Mining", category design, 2h estimate. */
const asTask = (card: Card) => parseTaskList(`- [ ] ${card.title}`)[0] ?? null;

// ---------- sync ----------
export interface BoardSyncState {
  lastSync: number;
  error: string | null;
  cards: number;
  lastChange: string;
}
let state: BoardSyncState = { lastSync: 0, error: null, cards: 0, lastChange: '' };
const listeners = new Set<() => void>();
function set(p: Partial<BoardSyncState>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
export function useBoardSync() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

let syncing = false;
/** One sync round for the current project (desktop app, with a folder and board set). */
export async function syncBoard(force = false) {
  const s = getSettings();
  const pid = currentProjectId();
  const st = getState();
  const folder = pid ? (s.projectFolders[pid] ?? '').trim() : '';
  const rel = pid ? (s.projectBoards[pid] ?? '').trim() : '';
  if (!isDesktop || syncing || !pid || !folder || !rel || (!s.boardSync && !force) || st.loadedProject !== pid || !st.online) return;
  syncing = true;
  try {
    const snapKey = `devtime.board.${pid}`;
    // Status of each card at the last sync, so we know which side changed since.
    const snap = loadRaw<Record<string, Status>>(snapKey, {});
    let file = await boardRead(folder, rel);
    const { cards } = parseBoard(file.text);
    const tasks = new Map(st.tasks.map((t) => [key(t.title), t]));
    const creates: { title: string; category: string; status: Status; estimate_min: number }[] = [];
    const patches: { id: string; status: Status }[] = [];
    const moves: { title: string; to: Status; k: string }[] = [];
    for (const card of cards) {
      const parsed = asTask(card);
      if (!parsed) continue;
      const k = key(parsed.title);
      if (!k) continue;
      const task = tasks.get(k);
      if (!task) {
        // New on the board → add it (unless it was synced before and then deleted in Devtime).
        if (!(k in snap)) {
          creates.push({ title: parsed.title, category: parsed.category, status: card.status, estimate_min: parsed.estimate_min });
          snap[k] = card.status;
        }
        continue;
      }
      if (task.status === card.status) {
        snap[k] = card.status;
        continue;
      }
      const last = snap[k];
      const boardChanged = last !== card.status;
      const taskChanged = last !== task.status;
      const boardWins = boardChanged && !taskChanged ? true : taskChanged && !boardChanged ? false : file.mtime > task.updated;
      if (boardWins) {
        patches.push({ id: task.id, status: card.status });
        snap[k] = card.status;
      } else {
        moves.push({ title: card.title, to: task.status, k });
      }
    }
    if (moves.length) {
      let text = file.text;
      for (const m of moves) {
        const card = parseBoard(text).cards.find((c) => c.title === m.title);
        if (card) text = moveCard(text, card, m.to);
      }
      try {
        file = { text, mtime: await boardWrite(folder, rel, text, file.mtime) };
        for (const m of moves) snap[m.k] = m.to;
      } catch (e) {
        // Edited in Obsidian at the same moment: try again next round.
        if (String(e).includes('changed')) return;
        throw e;
      }
    }
    for (const p of patches) await mutate('PATCH', `/api/tasks/${p.id}`, { status: p.status });
    if (creates.length) await mutate('POST', `/api/projects/${pid}/tasks/import`, creates);
    save(snapKey, snap);
    const parts = [creates.length && `${creates.length} added`, patches.length && `${patches.length} updated from the board`, moves.length && `${moves.length} moved on the board`].filter(Boolean);
    set({ lastSync: Date.now(), error: null, cards: cards.length, lastChange: parts.length ? `${parts.join(', ')} (${new Date().toLocaleTimeString()})` : state.lastChange });
  } catch (e) {
    set({ error: String(e), lastSync: Date.now() });
  } finally {
    syncing = false;
  }
}

let timer: number | undefined;
export function startBoardSync() {
  if (timer || !isDesktop) return;
  window.setTimeout(() => void syncBoard(), 8000);
  timer = window.setInterval(() => void syncBoard(), 20_000);
}
