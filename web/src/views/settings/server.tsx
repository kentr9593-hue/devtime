// Settings → Server: connection, host mode, new accounts and backups.
import { RefreshCw, Server } from 'lucide-react';
import { useEffect, useState } from 'react';
import { backupNow, backupRestore, backupsList, backupsOpenFolder, hostStart, hostStatus, isDesktop, type BackupInfo, type HostStatus } from '../../platform';
import { setSettings, useSettings } from '../../settings';
import { api, dismissRejected, refresh, serverUrl, useStore } from '../../store';
import { CopyCommand, NumField, OnOff, Panel } from '../../ui';
import { catInfo, dur } from '../../util';
import { Row, usePlatformInfo, TailscaleHelp } from './shared';

export function ServerPage() {
  const s = useSettings();
  const st = useStore();
  const [host, setHost] = useState<HostStatus | null>(null);
  const [url, setUrl] = useState(s.serverUrl);
  const [info, recheck] = usePlatformInfo();
  useEffect(() => {
    hostStatus().then(setHost);
    const i = window.setInterval(() => hostStatus().then(setHost), 4000);
    return () => window.clearInterval(i);
  }, []);
  const tailscale = host?.addresses.find((a) => a.startsWith('100.'));
  return (
    <>
      <Panel title="Connection">
        <Row k="Connected to" sub={st.online ? `Last synced ${new Date(st.lastSync).toLocaleTimeString()}` : (st.error ?? 'Not connected')}>
          <span className={st.online ? 'ok' : 'err'} style={{ fontWeight: 700 }}>
            {serverUrl()}
          </span>
        </Row>
        <Row k="Unsynced changes" sub="Time tracked while offline waits here and uploads automatically.">
          <b>{st.pending}</b>
          <button className="btn" onClick={() => refresh(true)}>
            <RefreshCw size={14} /> Sync now
          </button>
        </Row>
        {st.rejected.length > 0 && (
          <>
            <p className="err">The server refused {st.rejected.length === 1 ? 'this change' : `these ${st.rejected.length} changes`}, so {st.rejected.length === 1 ? 'it isn’t' : 'they aren’t'} saved:</p>
            <ul className="desc">
              {st.rejected.map((r) => (
                <li key={r.id + r.at}>
                  {r.kind === 'delete' ? 'Deleting a session' : r.body ? `${catInfo(r.body.category).label} session, ${new Date(r.body.start).toLocaleString()} (${dur((r.body.end ?? r.at) - r.body.start)})` : 'A session'}: {r.reason}
                </li>
              ))}
            </ul>
            <Row k="" sub="Add the time again in History if you still need it.">
              <button className="btn" onClick={dismissRejected}>
                Dismiss
              </button>
            </Row>
          </>
        )}
      </Panel>
      {isDesktop && (
        <Panel title="Host the server on this computer" right={<OnOff value={s.hostMode} onChange={(hostMode) => setSettings({ hostMode })} />}>
          <p className="desc">
            The computer that hosts keeps everyone's data and needs to be on for others to sync. It uses very little memory. Others connect over Tailscale (free) — no router setup.
          </p>
          {s.hostMode && (
            <>
              <Row k="Port">
                <NumField value={s.hostPort} min={1024} max={65535} onChange={(hostPort) => setSettings({ hostPort })} />
                <button className="btn" onClick={() => hostStart(s.hostPort).then(setHost)}>
                  Restart
                </button>
              </Row>
              <Row k="Status" sub={host?.data_dir ? `Data: ${host.data_dir}` : undefined}>
                <b className={host?.running ? 'ok' : 'err'}>{host?.running ? `Running on port ${host.port}` : (host?.error ?? 'Stopped')}</b>
              </Row>
              <Row
                k="Address for friends"
                sub={
                  tailscale
                    ? 'Your Tailscale address. Give this to your friends.'
                    : 'Install Tailscale on both computers. For safety the server only accepts connections from this computer and over Tailscale, not from the Wi-Fi or local network.'
                }
              >
                {tailscale ? (
                  <CopyCommand text={`http://${tailscale}:${s.hostPort}`} />
                ) : (
                  <code className="kbd">—</code>
                )}
              </Row>
              {!tailscale && info && <TailscaleHelp info={info} recheck={recheck} />}
            </>
          )}
        </Panel>
      )}
      {st.user?.is_admin && st.online && <SignupsPanel />}
      {isDesktop && s.hostMode && <Backups onRestored={(h) => setHost(h)} />}
      {!s.hostMode && (
        <Panel title="Server address">
          <p className="desc">The address of whoever hosts — for example http://100.101.102.103:7420.</p>
          <div className="row">
            <input className="field" style={{ flex: 1 }} value={url} placeholder={isDesktop ? 'http://100.x.x.x:7420' : window.location.origin} onChange={(e) => setUrl(e.target.value)} />
            <button
              className="btn primary"
              onClick={() => {
                setSettings({ serverUrl: url.trim() });
                void refresh(true);
              }}
            >
              Connect
            </button>
          </div>
          {isDesktop && !st.online && info && <TailscaleHelp info={info} recheck={recheck} />}
        </Panel>
      )}
    </>
  );
}

interface ServerSettings {
  signups_open: boolean;
  /** Started with --closed: the switch has no effect. */
  signups_locked: boolean;
  users: number;
}

/** The admin (the host's first account) decides whether new people can make accounts. */
function SignupsPanel() {
  const [srv, setSrv] = useState<ServerSettings | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    // Older servers don't have this setting: the panel just stays hidden.
    api<ServerSettings>('GET', '/api/server').then(setSrv, () => setSrv(null));
  }, []);
  if (!srv) return null;
  const change = (signups_open: boolean) =>
    api<ServerSettings>('PATCH', '/api/server', { signups_open }).then(
      (r) => {
        setSrv(r);
        setErr('');
      },
      (e) => setErr((e as Error).message),
    );
  return (
    <Panel title="New accounts" right={<OnOff value={srv.signups_open && !srv.signups_locked} onChange={change} />}>
      <p className="desc">
        {srv.signups_locked
          ? 'This server was started with --closed, so nobody else can sign up.'
          : srv.signups_open
            ? `Anyone who can reach this server can make an account (${srv.users} so far). Turn this off once your team has joined.`
            : 'Sign-ups are closed. Turn this on while a new teammate makes their account, then turn it off again.'}
      </p>
      {err && <p className="err">{err}</p>}
    </Panel>
  );
}

const BACKUP_KIND: Record<BackupInfo['kind'], string> = { daily: 'Daily', manual: 'Manual', 'before-restore': 'Before a restore' };

function ago(ms: number) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

/** Host only: automatic daily copies of everyone's data, with Back up now and Restore. */
function Backups({ onRestored }: { onRestored: (h: HostStatus) => void }) {
  const [list, setList] = useState<BackupInfo[] | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => void backupsList().then(setList).catch(() => setList([]));
  useEffect(load, []);
  const run = async (what: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await what();
      setMsg({ ok: true, text: ok });
    } catch (e) {
      setMsg({ ok: false, text: String(e) });
    }
    setBusy(false);
    setConfirm(null);
    load();
  };
  const newest = list?.[0];
  return (
    <Panel title="Backups">
      <p className="desc">
        A copy of everyone’s data is saved automatically once a day while this computer hosts. The last 7 daily copies are kept, in a <b>backups</b> folder next to the database. Restoring
        replaces the current data with a backup. Logbook saves a copy of the current data first, so a restore can be undone.
      </p>
      <Row k="Last backup" sub={newest ? `${new Date(newest.created).toLocaleString()} · ${list!.length} saved` : 'The first one is made a few seconds after hosting starts.'}>
        <b className={newest ? 'ok' : 'dim'}>{newest ? ago(newest.created) : 'none yet'}</b>
        <button className="btn" disabled={busy} onClick={() => void run(backupNow, 'Backup saved.')}>
          Back up now
        </button>
        <button className="btn" onClick={() => void backupsOpenFolder().catch((e) => setMsg({ ok: false, text: String(e) }))}>
          Open folder
        </button>
      </Row>
      {msg && <p className={msg.ok ? 'ok' : 'err'}>{msg.text}</p>}
      {!!list?.length && (
        <div className="list" style={{ marginTop: 8 }}>
          {list.map((b) => (
            <div className="item" key={b.name}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div>{new Date(b.created).toLocaleString()}</div>
                <div className="dim small">
                  {BACKUP_KIND[b.kind]} · {(b.bytes / 1024).toFixed(0)} KB
                </div>
              </div>
              {confirm === b.name ? (
                <>
                  <span className="err small">Replace everyone’s data with this?</span>
                  <button className="btn" disabled={busy} onClick={() => setConfirm(null)}>
                    Cancel
                  </button>
                  <button
                    className="btn primary"
                    style={{ background: 'var(--danger)' }}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        onRestored(await backupRestore(b.name));
                        await refresh(true);
                      }, 'Restored. Everyone’s Logbook picks up the restored data within a few seconds.')
                    }
                  >
                    {busy ? 'Restoring…' : 'Restore'}
                  </button>
                </>
              ) : (
                <button className="btn" disabled={busy} onClick={() => setConfirm(b.name)}>
                  Restore
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
