// Personal goals: loaded from the host (per project), progress from insights.ts,
// and a notification the first time each goal is reached in its period.
import { w } from './words';
import { useEffect, useSyncExternalStore } from 'react';
import { goalProgress, periodRange, type Goal } from './insights';
import { notify } from './platform';
import { currentProjectId, getState, optionalApi } from './store';
import { catInfo, DAY, dur, loadRaw, save } from './util';

/** project id → its goals, or null when the host doesn't have goals yet (older host). */
const cache = new Map<string, Goal[] | null>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
let version = 0;

export async function loadGoals(projectId: string): Promise<Goal[] | null> {
  const goals = await optionalApi<Goal[]>('GET', `/api/projects/${projectId}/goals`).catch(() => cache.get(projectId) ?? []);
  cache.set(projectId, goals);
  version++;
  changed();
  return goals;
}

export function useGoals(projectId: string | null) {
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => version,
    () => version,
  );
  const lastSync = getState().lastSync;
  useEffect(() => {
    if (projectId) void loadGoals(projectId);
    // Reload about once a minute while syncing, so goals made on another computer show up.
  }, [projectId, Math.floor(lastSync / 60_000)]);
  // null (older host) must stay null so the UI can hide goal editing.
  const goals: Goal[] | null = projectId && cache.has(projectId) ? cache.get(projectId)! : [];
  const after = () => (projectId ? loadGoals(projectId).then(() => undefined) : Promise.resolve());
  return {
    goals,
    add: (g: Pick<Goal, 'period' | 'category' | 'target_min'>) => optionalApi('POST', `/api/projects/${projectId}/goals`, g).then(after),
    update: (id: string, patch: Partial<Pick<Goal, 'period' | 'category' | 'target_min'>>) => optionalApi('PATCH', `/api/goals/${id}`, patch).then(after),
    remove: (id: string) => optionalApi('DELETE', `/api/goals/${id}`).then(after),
  };
}

/** One key per goal per period, so each goal is celebrated once a day/week/month. */
export function hitKey(goalId: string, period: Goal['period'], now: number): string {
  return `${goalId}|${periodRange(period, now)[0]}`;
}

const NOTIFIED = 'devtime.goalsNotified';
const lastLoad = new Map<string, number>();

export function goalLabel(g: Pick<Goal, 'period' | 'category' | 'target_min'>) {
  const what = g.category ? `${catInfo(g.category).label.toLowerCase()} ` : '';
  return `${dur(g.target_min * 60_000)} of ${what}time a ${g.period}`;
}

/** Notify for goals reached since the last check (each once per period). Built-in weekly goal id: "weekly". */
export async function checkGoalHits() {
  const st = getState();
  const pid = currentProjectId();
  if (!st.user || !pid) return;
  const now = Date.now();
  // Load the goals here too: they must notify even if Stats was never opened. At most once a minute.
  if (!cache.has(pid) || now - (lastLoad.get(pid) ?? 0) > 60_000) {
    lastLoad.set(pid, now);
    await loadGoals(pid);
  }
  const mine = st.sessions.filter((s) => s.user_id === st.user!.id && s.project_id === pid);
  const goals: Pick<Goal, 'id' | 'period' | 'category' | 'target_min'>[] = [...(cache.get(pid) ?? [])];
  if (st.user.weekly_goal_min > 0) goals.unshift({ id: 'weekly', period: 'week', category: null, target_min: st.user.weekly_goal_min });
  const sent = loadRaw<Record<string, number>>(NOTIFIED, {});
  let dirty = false;
  for (const g of goals) {
    const key = hitKey(g.id, g.period, now);
    if (sent[key] || !goalProgress(g, mine, now).hit) continue;
    sent[key] = now;
    dirty = true;
    void notify(w('goalReached'), `You did ${goalLabel(g)}. Nice work.`);
  }
  for (const [k, t] of Object.entries(sent)) {
    if (now - t > 40 * DAY) {
      delete sent[k];
      dirty = true;
    }
  }
  if (dirty) save(NOTIFIED, sent);
}
