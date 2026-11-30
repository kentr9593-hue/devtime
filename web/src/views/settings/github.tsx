// Settings → GitHub & notes: commits and AI summaries for session notes.
import { RefreshCw } from 'lucide-react';
import { connectGithub, lastAutoNoteError, runAutoNotes } from '../../notes';
import { useEffect, useState } from 'react';
import { setSettings, useSettings } from '../../settings';
import { api, currentProjectId, mutate, useStore } from '../../store';
import { Panel, Seg } from '../../ui';
import { About } from './about';
import { Row } from './shared';

export function GithubNotes() {
  const s = useSettings();
  const st = useStore();
  const project = st.projects.find((p) => p.id === currentProjectId());
  const isOwner = project?.owner_id === st.user?.id || st.user?.is_admin;
  const [token, setToken] = useState('');
  const [repo, setRepo] = useState(project?.github_repo ?? '');
  const [instr, setInstr] = useState(project?.ai_instructions ?? '');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    setRepo(project?.github_repo ?? '');
    setInstr(project?.ai_instructions ?? '');
  }, [project?.id]);
  const saveProject = (patch: object) =>
    mutate('PATCH', `/api/projects/${project!.id}`, patch)
      .then(() => setMsg('Saved.'))
      .catch((e) => setErr(e.message));

  return (
    <>
      <Panel title="Your GitHub account">
        <p className="desc">
          Devtime reads (never writes) your commits so each session gets a list of what you actually did. Make a token at github.com → Settings → Developer settings →{' '}
          <b>Fine-grained tokens</b> → Generate new token. Pick your game's repo, and under Repository permissions set <b>Contents: Read-only</b>. Copy the token and paste it here. It stays on this computer.
        </p>
        <Row k="Connected as" sub={s.githubLogin ? 'Only your own commits are used.' : 'Not connected'}>
          <b className={s.githubLogin ? 'ok' : 'dim'}>{s.githubLogin || '—'}</b>
          {s.githubLogin && (
            <button className="btn" onClick={() => setSettings({ githubToken: '', githubLogin: '' })}>
              Disconnect
            </button>
          )}
        </Row>
        <div className="row">
          <input className="field" style={{ flex: 1 }} type="password" placeholder="github_pat_…" value={token} onChange={(e) => setToken(e.target.value)} />
          <button
            className="btn primary"
            disabled={!token.trim()}
            onClick={() =>
              connectGithub(token)
                .then((login) => {
                  setToken('');
                  setErr('');
                  setMsg(`Connected as ${login}.`);
                })
                .catch((e) => setErr(e.message))
            }
          >
            Connect
          </button>
        </div>
      </Panel>

      <Panel title={`Repo for ${project?.name ?? 'this project'}`}>
        <p className="desc">Shared with everyone on the project. Paste the repo link or owner/name.</p>
        <div className="row">
          <input className="field" style={{ flex: 1 }} placeholder="yourname/your-game" value={repo} disabled={!isOwner} onChange={(e) => setRepo(e.target.value)} />
          {isOwner && (
            <button className="btn primary" disabled={repo === (project?.github_repo ?? '')} onClick={() => saveProject({ github_repo: repo })}>
              Save
            </button>
          )}
        </div>
      </Panel>

      <Panel title="Auto notes">
        <Row k="After each session" sub="About 15 minutes after a session ends (time to commit and push), your commits from that window get added to the devlog. It keeps checking for 3 days in case you push later.">
          <Seg
            value={s.autoNotes}
            onChange={(autoNotes) => setSettings({ autoNotes })}
            options={[
              { v: 'off', label: 'Off' },
              { v: 'commits', label: 'Commit list' },
              { v: 'ai', label: 'AI summary' },
            ]}
          />
        </Row>
        {s.autoNotes !== 'off' && (
          <Row k="Run now" sub={lastAutoNoteError || 'Checks any sessions that are waiting for notes.'}>
            <button className="btn" onClick={() => runAutoNotes().then(() => setMsg(lastAutoNoteError || 'Done.'))}>
              <RefreshCw size={14} /> Check now
            </button>
          </Row>
        )}
      </Panel>

      {s.autoNotes === 'ai' && (
        <Panel title="AI summaries">
          <p className="desc">
            Claude turns your commits (plus your own note, if any) into a short devlog entry. You need an Anthropic API key from console.anthropic.com (pay-as-you-go). With the default Haiku model each summary costs a fraction of a cent. If the AI call fails, you get the plain commit list instead.
          </p>
          <Row k="API key" sub="Stays on this computer.">
            <input className="field" type="password" style={{ width: 260 }} placeholder="sk-ant-…" value={s.anthropicKey} onChange={(e) => setSettings({ anthropicKey: e.target.value.trim() })} />
          </Row>
          <Row k="Model">
            <input className="field" style={{ width: 260 }} value={s.aiModel} onChange={(e) => setSettings({ aiModel: e.target.value.trim() })} />
          </Row>
          <label className="lab" style={{ marginTop: 8 }}>
            Instructions for {project?.name ?? 'this project'} (shared with the team)
            <textarea
              className="field"
              rows={5}
              disabled={!isOwner}
              value={instr}
              onChange={(e) => setInstr(e.target.value)}
              placeholder={'e.g. Write in first person, casual. Mention which system or asset changed. Call the ship "the Prospector". Keep it to 2 sentences.'}
            />
          </label>
          {isOwner && (
            <div className="row" style={{ marginTop: 8, justifyContent: 'flex-end' }}>
              <button className="btn primary" disabled={instr === (project?.ai_instructions ?? '')} onClick={() => saveProject({ ai_instructions: instr })}>
                Save instructions
              </button>
            </div>
          )}
        </Panel>
      )}
      {(msg || err) && <p className={err ? 'err' : 'desc'}>{err || msg}</p>}
    </>
  );
}
