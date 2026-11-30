import { w } from '../words';
import { FolderKanban, Medal, Plus, Radio, Trash2, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { leaderboard } from '../insights';
import { setSettings, useSettings } from '../settings';
import { currentProjectId, mutate, refresh, useStore } from '../store';
import { CatChip, Empty, Panel } from '../ui';
import { addDays, clock, dur, overlapMs, startOfWeek } from '../util';
import { useNow } from './TimerView';

export function TeamView() {
  const st = useStore();
  const now = useNow();
  const pid = currentProjectId();
  const project = st.projects.find((p) => p.id === pid);
  const isOwner = project?.owner_id === st.user?.id || st.user?.is_admin;
  const settings = useSettings();
  const [newMember, setNewMember] = useState('');
  const [newProject, setNewProject] = useState('');
  const [rename, setRename] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const week0 = startOfWeek(now);
  const taskTitle = (id: string | null) => st.tasks.find((t) => t.id === id)?.title;

  const run = (p: Promise<unknown>) => p.then(() => setErr('')).catch((e) => setErr(e.message));

  return (
    <div className="grid">
      <div className="stack">
        <Panel icon={<Radio size={18} />} title={w('workingNow')}>
          {st.live.length === 0 && <Empty>Nobody is tracking time right now.</Empty>}
          {st.live.map((s) => (
            <div className="live" key={s.id}>
              <span className="pulse" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700 }}>
                  {s.user_name} {s.user_id === st.user?.id && <span className="dim">(you)</span>}
                </div>
                <div className="dim" style={{ fontSize: 12.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {s.note || taskTitle(s.task_id) || 'No note'}
                </div>
              </div>
              <CatChip c={s.category} />
              <b style={{ fontFamily: 'var(--mono)' }}>{clock(now - s.start)}</b>
            </div>
          ))}
        </Panel>

        {settings.showLeaderboard && st.members.length >= 2 && <Leaderboard now={now} />}

        <Panel icon={<Users size={18} />} title={`People on ${project?.name ?? 'this project'}`}>
          <div className="list">
            {st.members.map((m) => {
              const week = st.sessions.filter((s) => s.user_id === m.id).reduce((a, s) => a + overlapMs(s, week0, addDays(week0, 7), now), 0);
              return (
                <div className="item" key={m.id}>
                  <div className="grow">
                    <div className="title">
                      {m.display_name} {m.id === project?.owner_id && <span className="badge">owner</span>}
                    </div>
                    <div className="sub">@{m.username}</div>
                  </div>
                  <span className="muted">{dur(week)} this week</span>
                  {isOwner && m.id !== project?.owner_id && (
                    <button className="iconbtn small" title="Remove from project" onClick={() => run(mutate('DELETE', `/api/projects/${pid}/members/${m.id}`))}>
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {isOwner && (
            <>
              <p className="desc" style={{ marginTop: 12 }}>
                To add someone: have them open Logbook, connect to your server and create an account, then add their username here.
              </p>
              <div className="row">
                <input className="field" style={{ flex: 1 }} placeholder="Their username" value={newMember} onChange={(e) => setNewMember(e.target.value)} />
                <button
                  className="btn primary"
                  disabled={!newMember.trim()}
                  onClick={() => run(mutate('POST', `/api/projects/${pid}/members`, { username: newMember.trim() }).then(() => setNewMember('')))}
                >
                  <UserPlus size={15} /> Add
                </button>
              </div>
            </>
          )}
          {err && <div className="err">{err}</div>}
        </Panel>
      </div>

      <Panel icon={<FolderKanban size={18} />} title={w('projects')}>
        <p className="desc">Each game (or anything else) gets its own project with its own tasks and people.</p>
        <div className="list">
          {st.projects.map((p) => (
            <div className="item" key={p.id}>
              {rename === p.id ? (
                <input
                  autoFocus
                  className="field"
                  style={{ flex: 1 }}
                  defaultValue={p.name}
                  onBlur={(e) => {
                    setRename(null);
                    if (e.target.value.trim() && e.target.value !== p.name) run(mutate('PATCH', `/api/projects/${p.id}`, { name: e.target.value.trim() }));
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                />
              ) : (
                <div className="grow">
                  <div className="title">{p.name}</div>
                  <div className="sub">
                    {p.member_count} {p.member_count === 1 ? 'person' : 'people'}
                    {p.owner_id === st.user?.id ? ' · yours' : ''}
                  </div>
                </div>
              )}
              {p.owner_id === st.user?.id && rename !== p.id && (
                <button className="btn ghost" onClick={() => setRename(p.id)}>
                  Rename
                </button>
              )}
              {p.id === pid ? (
                <span className="badge" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                  current
                </span>
              ) : (
                <button
                  className="btn"
                  onClick={() => {
                    setSettings({ projectId: p.id });
                    void refresh(true);
                  }}
                >
                  Switch
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <input className="field" style={{ flex: 1 }} placeholder="New project name" value={newProject} onChange={(e) => setNewProject(e.target.value)} />
          <button className="btn primary" disabled={!newProject.trim()} onClick={() => run(mutate('POST', '/api/projects', { name: newProject.trim() }).then(() => setNewProject('')))}>
            <Plus size={15} /> Create
          </button>
        </div>
      </Panel>
    </div>
  );
}

/** This week, ranked by how much of their own weekly goal each person has done (never by raw hours). */
function Leaderboard({ now }: { now: number }) {
  const st = useStore();
  const rows = leaderboard(st.members, st.sessions, now);
  let rank = 0;
  return (
    <Panel
      icon={<Medal size={18} />}
      title={w('weekGoals')}
      right={
        <button className="btn ghost small" onClick={() => setSettings({ showLeaderboard: false })} title="Hide (Settings → Tracking turns it back on)">
          Hide
        </button>
      }
    >
      {rows.map((r) => (
        <div key={r.user_id} style={{ marginBottom: 10 }}>
          <div className="row between" style={{ fontSize: 13.5, marginBottom: 4 }}>
            <span>
              {r.pct === null ? <span className="dim">–</span> : <b>{++rank}.</b>} {r.name} {r.user_id === st.user?.id && <span className="dim">(you)</span>}
            </span>
            <span className="muted">{r.pct === null ? 'no goal set' : `${r.pct}% of their goal`}</span>
          </div>
          {r.pct !== null && (
            <div className="hbar" style={{ height: 8 }}>
              <div style={{ width: `${Math.min(100, r.pct)}%`, background: 'var(--accent)' }} />
            </div>
          )}
        </div>
      ))}
      <p className="desc" style={{ marginBottom: 0 }}>
        Everyone sets their own weekly goal (Stats → Goals), so working the most doesn't win by itself.
      </p>
    </Panel>
  );
}
