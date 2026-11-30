// TODO / FIXME / HACK / BUG comments in your code become tasks (with the file and line), and when you delete the
// comment the task is marked done. Runs on the computer that has the project folder set (Settings → Projects).
import { useSyncExternalStore } from 'react';
import { isDesktop, scanTodos, type CodeTodo } from './platform';
import { getSettings } from './settings';
import { currentProjectId, getState, mutate, type Task } from './store';
import { loadRaw, save } from './util';

export interface TodoState {
  lastScan: number;
  found: number;
  lastChange: string;
  error: string | null;
}
let state: TodoState = { lastScan: 0, found: 0, lastChange: '', error: null };
const listeners = new Set<() => void>();
function set(p: Partial<TodoState>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
export function useTodoSync() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

const key = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const isTodoTask = (t: Task) => /:\d+$/.test(t.ref ?? '');
const categoryFor = (todo: CodeTodo) => (todo.kind === 'FIXME' || todo.kind === 'BUG' ? 'testing' : 'code');

let running = false;
export async function syncTodos(force = false) {
  const s = getSettings();
  const st = getState();
  const pid = currentProjectId();
  const folder = pid ? (s.projectFolders[pid] ?? '').trim() : '';
  if (!isDesktop || running || !pid || !folder || (!s.todoSync && !force) || st.loadedProject !== pid || !st.online) return;
  running = true;
  try {
    const found = await scanTodos(folder);
    const snapKey = `devtime.todos.${pid}`;
    // Every TODO that ever became a task here, so deleting the task in Devtime doesn't bring it back.
    const snap = loadRaw<Record<string, 1>>(snapKey, {});
    const tasks = new Map(st.tasks.filter(isTodoTask).map((t) => [key(t.title), t]));
    const inCode = new Set<string>();
    const creates: { title: string; category: string; status: string; ref: string }[] = [];
    let moved = 0;
    let finished = 0;
    for (const todo of found) {
      const k = key(todo.text);
      if (!k || inCode.has(k)) continue;
      inCode.add(k);
      const ref = `${todo.file}:${todo.line}`;
      const task = tasks.get(k);
      if (!task) {
        if (!(k in snap)) creates.push({ title: todo.text, category: categoryFor(todo), status: 'todo', ref });
        snap[k] = 1;
      } else if (task.ref !== ref) {
        // The code around it changed: keep the line number current.
        await mutate('PATCH', `/api/tasks/${task.id}`, { ref });
        moved++;
      }
    }
    // Comment deleted → done.
    for (const [k, task] of tasks) {
      if (!inCode.has(k) && task.status !== 'done') {
        await mutate('PATCH', `/api/tasks/${task.id}`, { status: 'done' });
        finished++;
      }
    }
    if (creates.length) await mutate('POST', `/api/projects/${pid}/tasks/import`, creates);
    save(snapKey, snap);
    const parts = [creates.length && `${creates.length} new`, finished && `${finished} done (comment removed)`, moved && `${moved} moved`].filter(Boolean);
    set({ lastScan: Date.now(), found: found.length, error: null, lastChange: parts.length ? `${parts.join(', ')} (${new Date().toLocaleTimeString()})` : state.lastChange });
  } catch (e) {
    set({ error: String(e), lastScan: Date.now() });
  } finally {
    running = false;
  }
}

let timer: number | undefined;
export function startTodoSync() {
  if (timer || !isDesktop) return;
  window.setTimeout(() => void syncTodos(), 12_000);
  timer = window.setInterval(() => void syncTodos(), 3 * 60_000);
}
