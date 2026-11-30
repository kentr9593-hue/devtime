// Auto notes: pull your GitHub commits for each session's time window and turn them into a devlog entry,
// either as a plain commit list or as a short AI summary that follows the project's instructions.
import { httpRequest } from './platform';
import { getSettings, setSettings } from './settings';
import { currentProjectId, getState, mutate, putSession, type Project } from './store';
import { loadRaw, MIN, save, type Session } from './util';

export interface Commit {
  sha: string;
  message: string;
  date: number;
  url: string;
  branch: string;
}

const GH = 'https://api.github.com';

async function gh<T>(path: string, token: string): Promise<T> {
  const r = await httpRequest('GET', GH + path, token || null, undefined, {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  });
  if (r.status === 401) throw new Error('GitHub rejected the token — make a new one in Settings → GitHub & notes.');
  if (r.status === 404) throw new Error("GitHub can't find that repo — check the name, and that your token has access to it.");
  if (r.status === 403 || r.status === 429) throw new Error('GitHub rate limit hit — try again in a bit.');
  if (r.status !== 200) throw new Error(`GitHub error ${r.status}`);
  return JSON.parse(r.body) as T;
}

/** Check a token and return the GitHub username it belongs to. */
export async function githubLogin(token: string): Promise<string> {
  const u = await gh<{ login: string }>('/user', token);
  return u.login;
}

/** Your commits in [from, to] on any of the repo's recently active branches (deduped). */
export async function listCommits(repo: string, from: number, to: number): Promise<Commit[]> {
  const s = getSettings();
  if (!repo) throw new Error('No GitHub repo set for this project (Settings → GitHub & notes).');
  const since = new Date(from).toISOString();
  const until = new Date(to).toISOString();
  const author = s.githubLogin ? `&author=${encodeURIComponent(s.githubLogin)}` : '';
  const branches = await gh<{ name: string }[]>(`/repos/${repo}/branches?per_page=20`, s.githubToken);
  const seen = new Map<string, Commit>();
  for (const b of branches.slice(0, 20)) {
    const list = await gh<{ sha: string; html_url: string; commit: { message: string; author: { date: string } } }[]>(
      `/repos/${repo}/commits?sha=${encodeURIComponent(b.name)}&since=${since}&until=${until}${author}&per_page=100`,
      s.githubToken,
    );
    for (const c of list) {
      if (!seen.has(c.sha)) seen.set(c.sha, { sha: c.sha, message: c.commit.message.trim(), date: Date.parse(c.commit.author.date), url: c.html_url, branch: b.name });
    }
  }
  return [...seen.values()].sort((a, b) => a.date - b.date);
}

/** "• Add laser VFX #6 (35m)": each commit with the time since the previous one (or since the session started). */
export function commitList(commits: Commit[], sessionStart?: number) {
  let prev = sessionStart ?? null;
  return commits
    .map((c) => {
      const mins = prev !== null ? Math.round((c.date - prev) / MIN) : null;
      prev = c.date;
      const took = mins !== null && mins > 0 && mins < 12 * 60 ? ` (${mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`})` : '';
      return `• ${c.message.split('\n')[0]}${took}`;
    })
    .join('\n');
}

/** Short devlog entry written by Claude, following the project's instructions. */
export async function aiSummary(commits: Commit[], session: Session, project: Project | undefined): Promise<string> {
  const s = getSettings();
  if (!s.anthropicKey) throw new Error('Add an Anthropic API key in Settings → GitHub & notes to use AI summaries.');
  const minutes = Math.round(((session.end ?? Date.now()) - session.start) / MIN);
  const prompt = [
    `You write short devlog entries for a game dev time tracker. Project: "${project?.name ?? 'game'}".`,
    project?.ai_instructions?.trim() ? `Follow these instructions from the developer:\n${project.ai_instructions.trim()}` : '',
    `Session: ${minutes} minutes of ${session.category} work.`,
    session.note ? `Their own note for this session: ${session.note}` : '',
    session.worked_on ? `Scenes and files they had open (from window titles): ${session.worked_on.split('\n').join(', ')}` : '',
    `Commits made during the session:\n${commits.map((c) => `- ${c.message}`).join('\n')}`,
    'Write the entry now. Plain text, no heading, no preamble. Default to 1-3 short sentences or a few bullets unless the instructions say otherwise.',
  ]
    .filter(Boolean)
    .join('\n\n');
  return askClaude(prompt, 400);
}

/** Send one prompt to Claude with the key from Settings → GitHub & notes and return the text answer. */
export async function askClaude(prompt: string, maxTokens: number): Promise<string> {
  const s = getSettings();
  if (!s.anthropicKey) throw new Error('Add an Anthropic API key in Settings → GitHub & notes to use AI.');
  const r = await httpRequest(
    'POST',
    'https://api.anthropic.com/v1/messages',
    null,
    { model: s.aiModel || 'claude-haiku-5-5', max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] },
    { 'x-api-key': s.anthropicKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
  );
  const data = (() => {
    try {
      return JSON.parse(r.body);
    } catch {
      return null;
    }
  })();
  if (r.status !== 200) throw new Error(`AI summary failed: ${data?.error?.message ?? `error ${r.status}`}`);
  return (data.content ?? [])
    .filter((b: { type: string }) => b.type === 'text')
    .map((b: { text: string }) => b.text)
    .join('')
    .trim();
}

// ---------- window for a session ----------
// ---------- #12 in commit messages ----------
const CLOSE_WORDS = /^(?:fix|fixes|fixed|close|closes|closed|resolve|resolves|resolved|finish|finishes|finished|done)$/i;

/** Task references in a commit message: "#12" (worked on) and "fixes #12" (finished). Also accepts T12. */
export function taskRefs(message: string): { num: number; closes: boolean }[] {
  const out = new Map<number, boolean>();
  // GitHub's own "Merge pull request #9 from …" refers to the pull request, not a task.
  message = message.replace(/^Merge pull request #\d+/i, '');
  const re = /(?:\b([a-z]+):?\s+)?(?:#|\bT-?)(\d{1,5})\b/gi;
  for (const m of message.matchAll(re)) {
    const num = Number(m[2]);
    const closes = !!m[1] && CLOSE_WORDS.test(m[1]);
    out.set(num, (out.get(num) ?? false) || closes);
  }
  return [...out.entries()].map(([num, closes]) => ({ num, closes }));
}

/** "#12" moves task 12 from To do to Doing; "fixes #12" marks it Done. */
export async function linkCommitsToTasks(commits: Commit[], projectId: string) {
  const st = getState();
  if (st.loadedProject !== projectId) return;
  const want = new Map<number, boolean>();
  for (const c of commits) for (const r of taskRefs(c.message)) want.set(r.num, (want.get(r.num) ?? false) || r.closes);
  for (const [num, closes] of want) {
    const task = st.tasks.find((t) => t.num === num);
    if (!task) continue;
    if (closes && task.status !== 'done') await mutate('PATCH', `/api/tasks/${task.id}`, { status: 'done' });
    else if (!closes && task.status === 'todo') await mutate('PATCH', `/api/tasks/${task.id}`, { status: 'doing' });
  }
}

/** Commits often land right after you stop, so the window runs a bit past the end (but not into your next session). */
const AFTER = 30 * MIN;
const BEFORE = 0;
function windowFor(s: Session, mine: Session[]): [number, number] {
  const next = mine.find((x) => x.start > s.start && x.id !== s.id);
  const end = (s.end ?? Date.now()) + AFTER;
  return [s.start - BEFORE, next ? Math.min(end, next.start) : end];
}

/** Generate the auto note for one session right now. Returns the text (empty if no commits). */
export async function generateFor(session: Session, mode: 'commits' | 'ai' = getSettings().autoNotes === 'ai' ? 'ai' : 'commits'): Promise<string> {
  const st = getState();
  const project = st.projects.find((p) => p.id === session.project_id);
  const mine = st.sessions.filter((x) => x.user_id === st.user?.id).sort((a, b) => a.start - b.start);
  const [from, to] = windowFor(session, mine);
  const commits = await listCommits(project?.github_repo ?? '', from, to);
  if (commits.length === 0) return '';
  await linkCommitsToTasks(commits, session.project_id).catch(() => {});
  let text = commitList(commits, session.start);
  if (mode === 'ai') text = await aiSummary(commits, session, project);
  putSession({ ...session, auto_note: text });
  return text;
}

// ---------- background job ----------
const TRIED_KEY = 'devtime.autonotes.tried';
const WAIT_AFTER_END = 15 * MIN; // give you time to commit + push
const GIVE_UP_AFTER = 3 * 24 * 60 * MIN;
const RETRY_EVERY = 60 * MIN;
let running = false;
export let lastAutoNoteError = '';

export async function runAutoNotes() {
  const s = getSettings();
  const st = getState();
  if (running || s.autoNotes === 'off' || !s.githubToken || !st.user || !st.online) return;
  const project = st.projects.find((p) => p.id === currentProjectId());
  if (!project?.github_repo) return;
  running = true;
  const tried = loadRaw<Record<string, number>>(TRIED_KEY, {});
  const now = Date.now();
  try {
    const due = st.sessions.filter(
      (x) =>
        x.user_id === st.user!.id &&
        x.project_id === project.id &&
        x.end !== null &&
        !x.auto_note &&
        !x.pending &&
        now - x.end > WAIT_AFTER_END &&
        now - x.end < GIVE_UP_AFTER &&
        now - (tried[x.id] ?? 0) > RETRY_EVERY,
    );
    for (const x of due.slice(0, 10)) {
      tried[x.id] = now;
      try {
        await generateFor(x);
        lastAutoNoteError = '';
      } catch (e) {
        lastAutoNoteError = (e as Error).message;
        // AI failed? fall back to the plain commit list so the devlog still gets something.
        if (s.autoNotes === 'ai') await generateFor(x, 'commits').catch(() => {});
        if (!lastAutoNoteError.startsWith('AI')) break; // GitHub problem: stop for now
      }
    }
  } finally {
    for (const [k, v] of Object.entries(tried)) if (now - v > GIVE_UP_AFTER) delete tried[k];
    save(TRIED_KEY, tried);
    running = false;
  }
}

let timer: number | undefined;
export function startAutoNotes() {
  if (timer) return;
  window.setTimeout(runAutoNotes, 10_000);
  timer = window.setInterval(runAutoNotes, 5 * MIN);
}

export async function connectGithub(token: string) {
  const login = await githubLogin(token.trim());
  setSettings({ githubToken: token.trim(), githubLogin: login });
  return login;
}
