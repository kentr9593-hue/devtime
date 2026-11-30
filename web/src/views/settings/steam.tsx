// Settings → Steam: wishlist numbers from Steamworks (for the game's developers only).
import { useState } from 'react';
import { openUrl } from '../../platform';
import { currentProjectId, mutate, useStore } from '../../store';
import { OnOff, Panel } from '../../ui';
import { Row } from './shared';

const link = (url: string, text: string) => (
  <a
    href="#"
    onClick={(e) => {
      e.preventDefault();
      void openUrl(url);
    }}
  >
    {text}
  </a>
);

export function SteamSettings() {
  const st = useStore();
  const project = st.projects.find((p) => p.id === currentProjectId());
  const [appid, setAppid] = useState(project?.steam_appid ?? '');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!project) return null;
  const isOwner = project.owner_id === st.user?.id || st.user?.is_admin;
  if (!isOwner) {
    return (
      <Panel title="Steam wishlists">
        <p className="desc">Only the project's owner can set up Steam. Once they have, the wishlist numbers show on the Stats page for everyone on the project.</p>
      </Panel>
    );
  }
  if (project.steam_set === undefined) {
    return (
      <Panel title="Steam wishlists">
        <p className="desc">The host is running an older Devtime. Update the host to use Steam wishlists.</p>
      </Panel>
    );
  }
  const save = async (patch: Record<string, unknown>, ok: string) => {
    setBusy(true);
    try {
      await mutate('PATCH', `/api/projects/${project.id}`, patch);
      setMsg({ ok: true, text: ok });
      setKey('');
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    setBusy(false);
  };
  const [kind, detail] = (project.steam_status ?? '').split(/\|(.*)/s);
  const on = !!project.steam_set && !!project.steam_appid;
  return (
    <Panel title="Steam wishlists" right={on ? <span className="chip">On</span> : undefined}>
      <p className="desc">
        See how many people have your game on their Steam wishlist, on the Stats page. Steam only gives these numbers to the game's own developers, through a special key. The host computer asks Steam once
        every 30 minutes; Steam updates the numbers once a day.
      </p>
      <details className="howto" open={!on}>
        <summary>Set it up (5 minutes, once)</summary>
        <ol>
          <li>
            Your <b>app ID</b> is the number in your game's Steam store address, for example store.steampowered.com/app/<b>480</b>/. Paste it below.
          </li>
          <li>
            Go to {link('https://partner.steamgames.com/pub/groups/', 'partner.steamgames.com → Users & Permissions → Manage Groups')} and click <b>Create Financial API Group</b>.
          </li>
          <li>
            Open the new group. Its page shows a <b>Web API key</b>. Copy it and paste it below. It's a password for your sales data: don't share it. Devtime keeps it on the host and never shows it again.
          </li>
          <li>Optional but safer: on the same page, limit the key to the host computer's internet address.</li>
        </ol>
      </details>
      <Row k="Steam app ID">
        <input className="field" style={{ width: 160 }} value={appid} placeholder="e.g. 480" onChange={(e) => setAppid(e.target.value.trim())} />
        <button className="btn primary" disabled={busy || appid === (project.steam_appid ?? '')} onClick={() => void save({ steam_appid: appid }, appid ? 'App ID saved.' : 'App ID cleared.')}>
          Save
        </button>
      </Row>
      <Row k="Financial API key" sub={project.steam_set ? 'A key is saved. Paste a new one to replace it.' : undefined}>
        <input className="field" type="password" style={{ width: 280 }} value={key} placeholder={project.steam_set ? '•••••••• (saved)' : 'Paste the key'} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
        <button className="btn primary" disabled={busy || !key.trim()} onClick={() => void save({ steam_key: key.trim() }, 'Key saved. The first numbers arrive within a minute or two.')}>
          Save
        </button>
        {project.steam_set && (
          <button className="btn" disabled={busy} onClick={() => void save({ steam_key: '' }, 'Key removed. Devtime no longer asks Steam.')}>
            Remove
          </button>
        )}
      </Row>
      <Row k="In the daily Discord summary" sub="Adds a line like “💜 Wishlists: 1,234 (+15 yesterday)” when the daily summary is on.">
        <OnOff value={project.steam_discord !== false} onChange={(steam_discord) => void save({ steam_discord }, steam_discord ? 'Added to the daily summary.' : 'Left out of the daily summary.')} />
      </Row>
      {on && kind === 'ok' && <p className="ok">Working. Last checked {new Date(Number(detail)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.</p>}
      {on && kind === 'err' && <p className="err">Problem: {detail}</p>}
      {on && !kind && <p className="dim">Saved. The host asks Steam within a minute or two.</p>}
      {msg && <p className={msg.ok ? 'ok' : 'err'}>{msg.text}</p>}
    </Panel>
  );
}
