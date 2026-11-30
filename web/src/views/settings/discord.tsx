// Settings → Discord: webhook updates and the bug reports channel.
import { Bug, User } from 'lucide-react';
import { useEffect, useState } from 'react';
import { openUrl } from '../../platform';
import { api, currentProjectId, mutate, useStore } from '../../store';
import { OnOff, Panel } from '../../ui';
import { Row } from './shared';

/** Discord updates for the current project (the host's server posts them; the project owner sets them up). */
export function DiscordSettings() {
  const st = useStore();
  const project = st.projects.find((p) => p.id === currentProjectId());
  const isOwner = !!project && !!st.user && (project.owner_id === st.user.id || st.user.is_admin);
  const [hook, setHook] = useState(project?.discord_webhook ?? '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setHook(project?.discord_webhook ?? ''), [project?.id, project?.discord_webhook]);
  if (!project) return <Panel title="Discord"><p className="dim">No project selected.</p></Panel>;
  const tz = -new Date().getTimezoneOffset();
  const save = async (patch: Record<string, unknown>, ok?: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await mutate('PATCH', `/api/projects/${project.id}`, { ...patch, tz_offset: tz });
      if (ok) setMsg({ ok: true, text: ok });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    setBusy(false);
  };
  const test = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await mutate('POST', `/api/projects/${project.id}/discord/test`);
      setMsg({ ok: true, text: 'Sent! Check your Discord channel.' });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    setBusy(false);
  };
  const hours = Array.from({ length: 24 }, (_, h) => h);
  return (
    <>
    <Panel title={`Discord updates · ${project.name}`}>
      <p className="desc">
        Posts to a Discord channel when someone starts working (“🟢 Bob started working on {project.name}: Code · #6 Mining laser”), when they stop (“⚪ Bob stopped after 2h 15m”), and a summary of the
        day. Short breaks and switching categories don’t count as stopping. The host computer sends them, so it needs to be on.
      </p>
      {!isOwner ? (
        <p className={project.discord_set ? 'ok' : 'dim'}>{project.discord_set ? 'Discord updates are on for this project.' : 'Not set up. The project owner can turn this on in their Devtime.'}</p>
      ) : (
        <>
          <details className="howto" open={!project.discord_webhook}>
            <summary>How to get a webhook link (1 minute)</summary>
            <ol>
              <li>In Discord, right-click your server’s channel (e.g. #devlog) → <b>Edit Channel</b>.</li>
              <li>
                Go to <b>Integrations</b> → <b>Webhooks</b> → <b>New Webhook</b>.
              </li>
              <li>
                Click the new webhook, optionally rename it to “Devtime”, then click <b>Copy Webhook URL</b>.
              </li>
              <li>Paste it below and click Save. Anyone with the link can post to that channel, so don’t share it.</li>
            </ol>
          </details>
          <Row k="Webhook link">
            <input className="field" style={{ width: 300 }} value={hook} placeholder="https://discord.com/api/webhooks/…" onChange={(e) => setHook(e.target.value)} />
            <button className="btn primary" disabled={busy || hook.trim() === (project.discord_webhook ?? '')} onClick={() => void save({ discord_webhook: hook.trim() }, hook.trim() ? 'Saved. Click Send test to check it.' : 'Discord updates turned off.')}>
              Save
            </button>
            <button className="btn" disabled={busy || !project.discord_webhook} onClick={() => void test()}>
              Send test
            </button>
          </Row>
          <Row k="Start and stop" sub="A message when someone starts working and when they stop.">
            <OnOff value={project.discord_live ?? true} onChange={(v) => void save({ discord_live: v })} />
          </Row>
          <Row k="Daily summary" sub="Hours per person and category, plus finished tasks. Skipped on days nobody worked.">
            <select className="field" style={{ width: 110 }} value={project.discord_hour ?? 21} onChange={(e) => void save({ discord_hour: Number(e.target.value) })}>
              {hours.map((h) => (
                <option key={h} value={h}>
                  {new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' })}
                </option>
              ))}
            </select>
            <OnOff value={project.discord_daily ?? true} onChange={(v) => void save({ discord_daily: v })} />
          </Row>
        </>
      )}
      {msg && <p className={msg.ok ? 'ok' : 'err'}>{msg.text}</p>}
    </Panel>
    {isOwner && <BugChannel projectId={project.id} />}
    </>
  );
}

/** Discord bug reports channel → tasks (the host reads it with a bot). */
function BugChannel({ projectId }: { projectId: string }) {
  const st = useStore();
  const project = st.projects.find((p) => p.id === projectId)!;
  const [token, setToken] = useState('');
  const [channel, setChannel] = useState(project.discord_bug_channel ?? '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setChannel(project.discord_bug_channel ?? ''), [project.discord_bug_channel]);
  const save = async (patch: Record<string, unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await mutate('PATCH', `/api/projects/${projectId}`, patch);
      setMsg({ ok: true, text: ok });
      setToken('');
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    setBusy(false);
  };
  const [kind, detail] = (project.discord_bug_status ?? '').split(/\|(.*)/s);
  const on = !!project.discord_bot_set && !!project.discord_bug_channel;
  return (
    <Panel title="Bug reports channel → tasks" right={on ? <span className="chip">On</span> : undefined}>
      <p className="desc">
        Every message in a Discord channel you pick (like #bug-reports) becomes a Testing task, including reports from playtesters’ in-game F8 window. 👍 reactions on a report show up as votes on its task, and
        when you finish the task, Devtime replies “✅ Fixed” to the report so the person who found it knows. Replies to a report don’t make new tasks. The host computer checks the channel every minute.
      </p>
      <details className="howto" open={!on}>
        <summary>Set it up (5 minutes, once)</summary>
        <ol>
          <li>
            Go to{' '}
            <a href="#" onClick={(e) => { e.preventDefault(); void openUrl('https://discord.com/developers/applications'); }}>
              discord.com/developers/applications
            </a>{' '}
            → <b>New Application</b>, name it “Devtime”, and click Create.
          </li>
          <li>
            Open <b>Bot</b> on the left. Turn on <b>Message Content Intent</b> and save. Click <b>Reset Token</b>, copy the token and paste it below. (It’s a password for the bot: don’t share it. Devtime
            never shows it again.)
          </li>
          <li>
            Open <b>OAuth2</b> → <b>URL Generator</b>. Tick <b>bot</b>, then under Bot Permissions tick <b>View Channels</b>, <b>Read Message History</b> and <b>Send Messages</b>. Open the link at the bottom and
            add the bot to your server.
          </li>
          <li>
            In Discord: <b>User Settings</b> → <b>Advanced</b> → turn on <b>Developer Mode</b>. Then right-click your bug channel → <b>Copy Channel ID</b> and paste it below.
          </li>
        </ol>
        <p className="dim small">Only new messages count, starting from when you save. Older messages in the channel are left alone.</p>
      </details>
      <Row k="Bot token" sub={project.discord_bot_set ? 'A token is saved. Paste a new one to replace it.' : undefined}>
        <input className="field" type="password" style={{ width: 260 }} value={token} placeholder={project.discord_bot_set ? '•••••••• (saved)' : 'Paste the bot token'} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
        <button className="btn primary" disabled={busy || !token.trim()} onClick={() => void save({ discord_bot_token: token.trim() }, 'Token saved.')}>
          Save
        </button>
        {project.discord_bot_set && (
          <button className="btn" disabled={busy} onClick={() => void save({ discord_bot_token: '' }, 'Token removed. Reports are no longer read.')}>
            Remove
          </button>
        )}
      </Row>
      <Row k="Channel ID">
        <input className="field" style={{ width: 220 }} value={channel} placeholder="e.g. 1234567890123456789" onChange={(e) => setChannel(e.target.value.trim())} />
        <button className="btn primary" disabled={busy || channel === (project.discord_bug_channel ?? '')} onClick={() => void save({ discord_bug_channel: channel }, channel ? 'Channel saved. New messages there become tasks within a minute.' : 'Channel cleared.')}>
          Save
        </button>
      </Row>
      {on && kind === 'ok' && <p className="ok">Working. Last checked {new Date(Number(detail)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.</p>}
      {on && kind === 'err' && <p className="err">Problem: {detail}</p>}
      {on && !kind && <p className="dim">Saved. The host checks the channel within a minute.</p>}
      {msg && <p className={msg.ok ? 'ok' : 'err'}>{msg.text}</p>}
    </Panel>
  );
}
