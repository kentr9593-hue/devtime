// Central data store: auth, server data, polling sync and the offline outbox.
import { useSyncExternalStore } from 'react';
import { httpRequest, isDesktop } from './platform';
import { projectLabels } from './presets';
import { getSettings, setSettings, subscribeSettings } from './settings';
import { logEvent } from './logs';
import { addDays, DAY, loadRaw, save, setCategoryLabels, startOfDay, type Category, type Session } from './util';

export interface User {
  id: string;
  username: string;
  display_name: string;
  is_admin: boolean;
  weekly_goal_min: number;
}
export interface Project {
  id: string;
  name: string;
  color: string;
  owner_id: string;
  member_count: number;
  github_repo: string;
  ai_instructions: string;
  /** Only filled in for the project owner. */
  discord_webhook?: string;
  discord_set?: boolean;
  discord_live?: boolean;
  discord_daily?: boolean;
  discord_hour?: number;
  discord_builds?: boolean;
  discord_bot_set?: boolean;
  discord_bug_channel?: string;
  /** "ok|<ms>" or "err|<message>" from the host's last look at the bug channel. */
  discord_bug_status?: string;
  /** Presets (hosts from Update 9 on). */
  preset?: string;
  category_labels?: Partial<Record<Category, string>>;
  /** Steam (hosts from Update 8 on; undefined on older hosts). */
  steam_appid?: string;
  steam_set?: boolean;
  /** "ok|<ms>" or "err|<message>" from the host's last ask to Steam. */
  steam_status?: string;
  steam_discord?: boolean;
}
export interface Milestone {
  id: string;
  name: string;
  /** ms, or null for no due date */
  due: number | null;
  created: number;
}
export interface Member {
  id: string;
  username: string;
  display_name: string;
  weekly_goal_min: number;
}
export interface Task {
  id: string;
  title: string;
  category: Category;
  status: 'todo' | 'doing' | 'done';
  created: number;
  updated: number;
  total_ms: number;
  /** Estimate in minutes, 0 = none */
  estimate_min: number;
  /** Short number per project (#12), for commit messages. */
  num: number;
  milestone_id?: string | null;
  /** Where it came from, e.g. "Assets/Scripts/MiningLaser.cs:42" for a TODO comment. */
  ref?: string;
  /** 👍 reactions on the Discord report it came from. */
  votes?: number;
}

/** A session change waiting to upload. `owner` ("<server>|<user id>") is who made it, so it only ever
 *  uploads to that server as that account, even after logging out or switching servers. */
type Change = { kind: 'upsert'; id: string; body: Session } | { kind: 'delete'; id: string };
type Op = Change & { owner: string };

/** A change the server refused (4xx). Kept so it can be shown instead of silently lost. */
export interface Rejected {
  id: string;
  kind: Op['kind'];
  reason: string;
  at: number;
  /** The session as it was sent, so the time isn't lost. */
  body?: Session;
}

export interface State {
  token: string | null;
  user: User | null;
  projects: Project[];
  members: Member[];
  tasks: Task[];
  milestones: Milestone[];
  sessions: Session[]; // server sessions merged with pending local changes
  live: Session[];
  online: boolean;
  lastSync: number;
  pending: number;
  /** Changes the server refused, for this account on this server. */
  rejected: Rejected[];
  loaded: boolean;
  /** Which project the members/tasks/sessions above belong to. */
  loadedProject: string | null;
  error: string | null;
}

const AUTH_KEY = 'devtime.auth';
const OUTBOX_KEY = 'devtime.outbox';
const REJECTED_KEY = 'devtime.rejected';
/** How far back session history is pulled (stats use up to this). */
export const HISTORY_DAYS = 120;

const savedAuth = loadRaw<{ token: string | null; user: User | null }>(AUTH_KEY, { token: null, user: null });

/** "<server>|<user id>" for whoever is logged in now, or null. */
function ownerKey(user: User | null = state.user): string | null {
  return user ? `${serverUrl()}|${user.id}` : null;
}

// Changes saved before owners existed belong to whoever was logged in then.
let outbox: Op[] = loadRaw<Op[]>(OUTBOX_KEY, [])
  .map((o) => (o.owner ? o : { ...o, owner: ownerKey(savedAuth.user) ?? '' }))
  .filter((o) => o.owner);
let rejected: (Rejected & { owner: string })[] = loadRaw(REJECTED_KEY, []);
let serverSessions: Session[] = [];

const mine = <T extends { owner: string }>(list: T[]) => {
  const me = ownerKey();
  return me ? list.filter((o) => o.owner === me) : [];
};

let state: State = {
  token: savedAuth.token,
  user: savedAuth.user,
  projects: [],
  members: [],
  tasks: [],
  milestones: [],
  sessions: [],
  live: [],
  online: false,
  lastSync: 0,
  pending: 0,
  rejected: [],
  loaded: false,
  loadedProject: null,
  error: null,
};
state = { ...state, pending: mine(outbox).length, rejected: mine(rejected) };
const listeners = new Set<() => void>();
/** Category names follow the project being looked at. */
function applyLabels() {
  setCategoryLabels(projectLabels(state.projects.find((p) => p.id === currentProjectId())));
}
function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  applyLabels();
  listeners.forEach((l) => l());
}
export function getState() {
  return state;
}
// Switching projects is a settings change.
subscribeSettings(applyLabels);

export function subscribeStore(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
export function useStore() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

export function serverUrl() {
  const s = getSettings();
  if (s.hostMode && isDesktop) return `http://127.0.0.1:${s.hostPort}`;
  if (s.serverUrl) return s.serverUrl.replace(/\/+$/, '');
  return isDesktop ? 'http://127.0.0.1:7420' : window.location.origin;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let res;
  try {
    res = await httpRequest(method, serverUrl() + path, state.token, body);
  } catch (e) {
    throw new ApiError(0, `Can't reach the server (${serverUrl()})`);
  }
  let data: any = null;
  try {
    data = res.body ? JSON.parse(res.body) : null;
  } catch {
    /* not json */
  }
  if (res.status === 401 && state.token && !path.startsWith('/api/login')) {
    logoutLocal();
  }
  if (res.status < 200 || res.status >= 300) {
    throw new ApiError(res.status, data?.error ?? `Server error ${res.status}`);
  }
  return data as T;
}

/** Like `api`, but `null` when the server doesn't have this endpoint (an older host: 404 or 405). */
export async function optionalApi<T = any>(method: string, path: string, body?: unknown): Promise<T | null> {
  try {
    return await api<T>(method, path, body);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 405)) return null;
    throw e;
  }
}

// ---------- auth ----------
export async function login(username: string, password: string, register: boolean, displayName?: string) {
  const r = await api<{ token: string; user: User }>('POST', register ? '/api/register' : '/api/login', {
    username,
    password,
    display_name: displayName,
  });
  save(AUTH_KEY, { token: r.token, user: r.user });
  set({ token: r.token, user: r.user, error: null });
  persistOutbox(); // show this account's waiting changes, not the last one's
  await refresh(true);
}

function logoutLocal() {
  save(AUTH_KEY, { token: null, user: null });
  serverSessions = [];
  set({ token: null, user: null, projects: [], members: [], tasks: [], sessions: [], live: [], loaded: false, loadedProject: null, pending: 0, rejected: [] });
}
export async function logout() {
  await api('POST', '/api/logout').catch(() => {});
  logoutLocal();
}

export async function updateMe(patch: { display_name?: string; weekly_goal_min?: number }) {
  const user = await api<User>('PATCH', '/api/me', patch);
  save(AUTH_KEY, { token: state.token, user });
  set({ user });
}

// ---------- sync ----------
let lastRev = -1;
let refreshing = false;

function mergeSessions() {
  const map = new Map(serverSessions.map((s) => [s.id, s]));
  for (const op of mine(outbox)) {
    if (op.kind === 'delete') map.delete(op.id);
    else map.set(op.id, { ...op.body, pending: true });
  }
  return [...map.values()].sort((a, b) => a.start - b.start);
}

export function currentProjectId() {
  const pid = getSettings().projectId;
  if (pid && state.projects.some((p) => p.id === pid)) return pid;
  return state.projects[0]?.id ?? null;
}

/** Re-pull everything for the current project. */
export async function refresh(force = false) {
  if (!state.token || refreshing) return;
  refreshing = true;
  try {
    // Read once, before downloading: a change that lands during the download bumps it again,
    // so the next poll still notices it.
    const { rev } = await api<{ rev: number }>('GET', '/api/rev');
    await flushOutbox();
    if (!force && rev === lastRev && state.loaded) {
      set({ online: true, lastSync: Date.now(), error: null });
      return;
    }
    const projects = await api<Project[]>('GET', '/api/projects');
    set({ projects });
    const pid = currentProjectId();
    if (pid && pid !== getSettings().projectId) setSettings({ projectId: pid });
    if (pid) {
      const from = startOfDay(addDays(Date.now(), -HISTORY_DAYS));
      const [members, tasks, sessions, live, milestones] = await Promise.all([
        api<Member[]>('GET', `/api/projects/${pid}/members`),
        api<Task[]>('GET', `/api/projects/${pid}/tasks`),
        api<Session[]>('GET', `/api/projects/${pid}/sessions?from=${from}&to=${Date.now() + DAY}`),
        api<Session[]>('GET', `/api/projects/${pid}/live`),
        // Older servers don't have milestones yet.
        api<Milestone[]>('GET', `/api/projects/${pid}/milestones`).catch(() => [] as Milestone[]),
      ]);
      serverSessions = sessions;
      set({ members, tasks, live, milestones, sessions: mergeSessions(), loadedProject: pid });
    }
    lastRev = rev;
    set({ online: true, loaded: true, lastSync: Date.now(), error: null });
  } catch (e) {
    const err = e as ApiError;
    if (err.message !== state.error) logEvent('sync', `${err.status} ${err.message}`);
    set({ online: err.status !== 0, error: err.message, loaded: state.loaded || err.status !== 0 });
  } finally {
    refreshing = false;
  }
}

let poller: number | undefined;
export function startPolling() {
  if (poller) return;
  refresh(true);
  poller = window.setInterval(() => refresh(), 5000);
}

// ---------- outbox (offline-safe writes) ----------
function persistOutbox() {
  save(OUTBOX_KEY, outbox);
  save(REJECTED_KEY, rejected);
  set({ pending: mine(outbox).length, rejected: mine(rejected), sessions: mergeSessions() });
}

function queue(op: Change) {
  const owner = ownerKey();
  if (!owner) return logEvent('sync', `not logged in: dropped ${op.kind} ${op.id}`);
  outbox = outbox.filter((o) => !(o.id === op.id && o.owner === owner));
  outbox.push({ ...op, owner });
  persistOutbox();
  void flushOutbox();
}

/** Save a session. Goes to the outbox first so nothing is lost while offline. */
export function putSession(s: Session) {
  queue({ kind: 'upsert', id: s.id, body: { ...s, pending: undefined } });
}
export function removeSession(id: string) {
  serverSessions = serverSessions.filter((s) => s.id !== id);
  queue({ kind: 'delete', id });
}

/** Forget refused changes (after the person has seen them). */
export function dismissRejected() {
  const me = ownerKey();
  rejected = rejected.filter((r) => r.owner !== me);
  persistOutbox();
}

let flushing = false;
export async function flushOutbox() {
  const me = ownerKey();
  if (flushing || !state.token || !me) return;
  flushing = true;
  try {
    for (;;) {
      const op = outbox.find((o) => o.owner === me);
      if (!op) break;
      try {
        if (op.kind === 'upsert') {
          const saved = await api<Session>('POST', '/api/sessions', op.body);
          serverSessions = serverSessions.filter((s) => s.id !== saved.id).concat(saved);
        } else {
          await api('DELETE', `/api/sessions/${op.id}`);
        }
      } catch (e) {
        const err = e as ApiError;
        if (err.status === 0 || err.status >= 500 || err.status === 401 || err.status === 429) break; // try again later
        // Any other 4xx: the server will never accept it. Keep it where it can be seen.
        logEvent('sync', `server refused ${op.kind} ${op.id}: ${err.status} ${err.message}`);
        rejected = rejected
          .filter((r) => r.id !== op.id || r.owner !== op.owner)
          .concat({ id: op.id, kind: op.kind, reason: err.message, at: Date.now(), body: op.kind === 'upsert' ? op.body : undefined, owner: op.owner })
          .slice(-50);
      }
      // Remove it unless it was replaced by a newer change while uploading (then that one goes next).
      outbox = outbox.filter((o) => o !== op);
    }
  } finally {
    flushing = false;
    persistOutbox();
  }
}

// ---------- simple mutations (need the server) ----------
export async function mutate(method: string, path: string, body?: unknown) {
  const r = await api(method, path, body);
  await refresh(true);
  return r;
}
