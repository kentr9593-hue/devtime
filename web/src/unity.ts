// Events from the Logbook Unity package (play mode, compile/reload waits, builds, errors, scenes, assets).
// Play mode switches the category to Testing; scenes and saved assets go into "worked on"; waits, builds,
// errors and play-mode stretches are saved on the server so Stats can show them for the whole team.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { isDesktop, notify, onUnity, unityStatus, type UnityStatus } from './platform';
import { getSettings } from './settings';
import { api, currentProjectId, getState } from './store';
import { addWorkedOn, getTracker, setCategoryOverride, setTemplate } from './tracker';
import { dur, loadRaw, save, uid, type Category } from './util';

export const UNITY_PACKAGE_URL = 'https://github.com/kentr9593-hue/devtime.git?path=/unity/com.devtime.bridge';

export interface EditorEvent {
  id: string;
  user_id: string;
  user: string;
  kind: 'wait' | 'build' | 'errors' | 'play';
  at: number;
  ms: number;
  data: Record<string, any>;
}

interface Pending {
  project: string;
  id: string;
  kind: string;
  at: number;
  ms: number;
  data: Record<string, unknown>;
}

const OUTBOX = 'devtime.unity.outbox';
let outbox: Pending[] = loadRaw<Pending[]>(OUTBOX, []);

/** Live state for the UI: whether Unity is in play mode, the last build, etc. */
interface LiveState {
  playing: boolean;
  playSince: number;
  lastEvent: number;
  lastBuild: { platform: string; result: string; bytes: number; ms: number; at: number } | null;
  /** Bumped when new events were saved, so Stats reloads. */
  saved: number;
}
let live: LiveState = { playing: false, playSince: 0, lastEvent: 0, lastBuild: null, saved: 0 };
const listeners = new Set<() => void>();
function setLive(p: Partial<LiveState>) {
  live = { ...live, ...p };
  listeners.forEach((l) => l());
}
export function useUnityLive() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => live,
  );
}

/** `eid`: the editor's own id for the event, so one sent twice (around a domain reload) is only saved once. */
function queue(kind: string, ms: number, data: Record<string, unknown> = {}, at = Date.now(), eid?: unknown) {
  const project = currentProjectId();
  if (!project) return;
  const id = typeof eid === 'string' && /^[0-9a-f]{32}$/.test(eid) ? eid : uid();
  if (outbox.some((e) => e.id === id)) return;
  outbox.push({ project, id, kind, at, ms: Math.max(0, Math.round(ms)), data });
  if (outbox.length > 2000) outbox = outbox.slice(-2000);
  save(OUTBOX, outbox);
}

let flushing = false;
export async function flushUnity() {
  if (flushing || !outbox.length || !getState().token) return;
  flushing = true;
  try {
    const projects = [...new Set(outbox.map((e) => e.project))];
    for (const p of projects) {
      const batch = outbox.filter((e) => e.project === p).slice(0, 400);
      try {
        await api('POST', `/api/projects/${p}/events`, { events: batch.map(({ project: _p, ...e }) => e) });
      } catch (e) {
        // 404: an older server without events, or the project is gone. Drop them instead of retrying forever.
        if ((e as { status?: number }).status !== 404 && (e as { status?: number }).status !== 403) continue;
      }
      const sent = new Set(batch.map((e) => e.id));
      outbox = outbox.filter((e) => !sent.has(e.id));
    }
    save(OUTBOX, outbox);
    setLive({ saved: live.saved + 1 });
  } finally {
    flushing = false;
  }
}

let categoryBeforePlay: Category | null = null;

function onPlay(on: boolean) {
  const s = getSettings();
  const now = Date.now();
  if (on) {
    if (live.playing) return;
    setLive({ playing: true, playSince: now });
    if (s.unityPlayTesting) {
      const tr = getTracker();
      categoryBeforePlay = tr.template.category === 'testing' ? null : tr.template.category;
      setCategoryOverride('testing');
      if (tr.template.category !== 'testing') setTemplate({ category: 'testing' });
    }
  } else {
    if (!live.playing) return;
    const ms = now - live.playSince;
    setLive({ playing: false });
    setCategoryOverride(null);
    if (categoryBeforePlay && getTracker().template.category === 'testing') setTemplate({ category: categoryBeforePlay });
    categoryBeforePlay = null;
    // Ignore quick taps of Play; they're mostly just compile checks.
    if (ms >= 3000) queue('play', ms, {}, live.playSince);
  }
}

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Editor event ids already handled (the editor resends a batch that was cut off by a domain reload). */
const seen = new Set<string>();

export function handleUnityEvent(e: any) {
  if (!e || typeof e.kind !== 'string') return;
  if (typeof e.eid === 'string') {
    if (seen.has(e.eid)) return;
    seen.add(e.eid);
    if (seen.size > 5000) seen.clear();
  }
  const s = getSettings();
  setLive({ lastEvent: Date.now() });
  switch (e.kind) {
    case 'hello':
      // A fresh editor (or a domain reload) — it isn't in play mode unless it says so.
      if (!e.playing && live.playing) onPlay(false);
      break;
    case 'play':
      onPlay(!!e.on);
      break;
    case 'wait': {
      const ms = Number(e.ms) || 0;
      const what = ['compile', 'reload', 'enterplay', 'import'].includes(e.what) ? e.what : null;
      if (what && ms >= 200 && ms < 60 * 60_000) queue('wait', ms, { what }, Date.now(), e.eid);
      break;
    }
    case 'errors': {
      const errors = Math.max(0, Number(e.errors) || 0);
      const warnings = Math.max(0, Number(e.warnings) || 0);
      if (errors || warnings) queue('errors', errors, { warnings }, Date.now(), e.eid);
      break;
    }
    case 'build': {
      const b = {
        platform: String(e.platform ?? '?').slice(0, 40),
        result: String(e.result ?? '?').slice(0, 20),
        bytes: Math.max(0, Number(e.bytes) || 0),
        ms: Math.max(0, Number(e.ms) || 0),
        at: Date.now(),
      };
      setLive({ lastBuild: b });
      queue('build', b.ms, { platform: b.platform, result: b.result, bytes: b.bytes, errors: Number(e.errors) || 0, warnings: Number(e.warnings) || 0 }, Date.now(), e.eid);
      void flushUnity();
      if (s.unityBuildNotify) {
        const ok = b.result === 'Succeeded';
        void notify(ok ? `${b.platform} build done` : `${b.platform} build ${b.result.toLowerCase()}`, ok ? `${sizeText(b.bytes)} in ${dur(b.ms)}.` : `After ${dur(b.ms)}. Check the Unity console.`);
      }
      break;
    }
    case 'scene':
      if (s.unityWorkedOn && typeof e.name === 'string' && e.name.trim()) addWorkedOn([`${e.name.trim().slice(0, 60)} (scene)`]);
      break;
    case 'assets':
      if (s.unityWorkedOn && Array.isArray(e.paths))
        addWorkedOn(
          e.paths
            .filter((p: unknown) => typeof p === 'string' && !p.endsWith('.meta'))
            .slice(0, 10)
            .map((p: string) => baseName(p).slice(0, 80)),
        );
      break;
  }
}

export function sizeText(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

let started = false;
export function startUnity() {
  if (started || !isDesktop) return;
  started = true;
  void onUnity(handleUnityEvent);
  window.setInterval(() => void flushUnity(), 30_000);
  // Unity closed or crashed while in play mode: stop counting it as Testing.
  window.setInterval(() => {
    if (live.playing && Date.now() - live.lastEvent > 90_000) onPlay(false);
  }, 15_000);
}

/** Bridge status for Settings → Unity (polled while the page is open). */
export function useUnityStatus() {
  const [st, setSt] = useState<UnityStatus | null>(null);
  useEffect(() => {
    const load = () => void unityStatus().then(setSt).catch(() => {});
    load();
    const t = window.setInterval(load, 3000);
    return () => window.clearInterval(t);
  }, []);
  return st;
}

/** Editor events for the current project since `since` (ms), reloaded when new ones are saved. */
export function useEditorEvents(since: number) {
  const st = getState();
  const pid = currentProjectId();
  const { saved } = useUnityLive();
  const [events, setEvents] = useState<EditorEvent[]>([]);
  useEffect(() => {
    if (!pid || !st.token) return;
    let cancel = false;
    api<EditorEvent[]>('GET', `/api/projects/${pid}/events?since=${since}`)
      .then((ev) => !cancel && setEvents(ev))
      .catch(() => !cancel && setEvents([]));
    return () => {
      cancel = true;
    };
  }, [pid, since, saved, st.token, st.lastSync && Math.floor(st.lastSync / 60_000)]);
  return events;
}
