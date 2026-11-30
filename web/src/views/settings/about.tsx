// Settings → About: version, updates and uninstalling.
import { ExternalLink, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isDesktop, openUrl, platformInfo, uninstallApp, uninstallPreview, type PlatformInfo, type UninstallPreview } from '../../platform';
import { checkNow, installUpdate, useUpdates } from '../../updates';
import { useSettings } from '../../settings';
import { flushOutbox, useStore } from '../../store';
import { endForQuit } from '../../tracker';
import { CopyCommand, Panel } from '../../ui';
import { WINDOWS_INSTALL, Row } from './shared';

export function About() {
  const [info, setInfo] = useState<PlatformInfo | null>(null);
  useEffect(() => {
    platformInfo().then(setInfo);
  }, []);
  return (
    <>
    <Panel title="Logbook">
      <p className="desc">Time tracker for game dev — code, art and everything else. Self-hosted, no accounts anywhere else.</p>
      <Row k="Version">{info?.version ?? '…'}</Row>
      <Row k="Running on">{info?.os ?? '…'}</Row>
      {isDesktop && info && <Updates os={info.os} />}
    </Panel>
    {isDesktop && info && <Uninstall os={info.os} />}
    </>
  );
}

function Updates({ os }: { os: string }) {
  const up = useUpdates();
  const shell = os === 'windows' ? 'PowerShell' : 'Terminal';
  return (
    <>
      <Row
        k="Updates"
        sub={
          up.checking
            ? 'Checking…'
            : up.error && !up.info
              ? `Couldn’t check: ${up.error}`
              : up.info
                ? up.info.available
                  ? `Version ${up.info.latest} is available.`
                  : `You have the newest version.${up.lastChecked ? ` Checked ${new Date(up.lastChecked).toLocaleTimeString()}.` : ''}`
                : 'Logbook checks for new versions every few hours.'
        }
      >
        {up.info?.available && (
          <button className="linkbtn" onClick={() => void openUrl(up.info!.url)}>
            What’s new <ExternalLink size={12} />
          </button>
        )}
        {up.info?.available ? (
          <button className="btn primary" disabled={up.phase === 'updating'} onClick={() => void installUpdate()}>
            {up.phase === 'updating' ? 'Updating…' : `Update to ${up.info.latest}`}
          </button>
        ) : (
          <button className="btn" disabled={up.checking} onClick={() => void checkNow()}>
            <RefreshCw size={14} /> Check now
          </button>
        )}
      </Row>
      {up.phase === 'updating' && <p className="desc">Logbook closes and reopens on its own in a few seconds{os === 'windows' ? ' (click through the installer)' : ''}. A running timer keeps going.</p>}
      {up.phase === 'failed' && (
        <p className="err">
          The update didn’t finish{up.error ? ` (${up.error})` : ''}.{up.log ? ` Details are in ${up.log}.` : ''} Use the command below instead.
        </p>
      )}
      <p className="desc">Or update by hand: copy this, paste it into {shell} and press Enter. Your time, tasks and settings are kept.</p>
      <CopyCommand text={os === 'windows' ? WINDOWS_INSTALL : 'devtime-update'} />
    </>
  );
}

function Uninstall({ os }: { os: string }) {
  const s = useSettings();
  const st = useStore();
  const [preview, setPreview] = useState<UninstallPreview | null>(null);
  const [code, setCode] = useState(false);
  const [hostOk, setHostOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    setBusy(true);
    setErr('');
    // Save the running session and upload anything unsynced before the data is deleted.
    endForQuit();
    await Promise.race([flushOutbox(), new Promise((r) => setTimeout(r, 3000))]);
    await uninstallApp(code).catch((e) => {
      setErr(String(e));
      setBusy(false);
    });
  };
  return (
    <Panel title="Uninstall">
      {!preview ? (
        <>
          <p className="desc">Removes Logbook and everything it saved on this computer: your settings, local data, caches, the open-at-login entry{os === 'linux' ? ', the app launcher entry and Logbook’s lines in your Hyprland config' : ''}. Nothing is left behind.</p>
          <button className="btn danger" onClick={() => void uninstallPreview().then(setPreview).catch((e) => setErr(String(e)))}>
            <Trash2 size={14} /> Uninstall Logbook…
          </button>
        </>
      ) : (
        <>
          <p className="desc">These will be deleted:</p>
          <div className="copycmd" style={{ display: 'block' }}>
            <code style={{ display: 'block', paddingTop: 0 }}>
              {[...preview.paths, ...(preview.hyprland_lines ? ['Logbook’s lines in ~/.config/hypr/hyprland.conf'] : []), ...(os === 'windows' ? ['The Logbook program (via the Windows uninstaller)'] : [])].join('\n') || '—'}
            </code>
          </div>
          {preview.code_folder && (
            <label className="checkline">
              <input type="checkbox" checked={code} onChange={(e) => setCode(e.target.checked)} />
              <span>
                Also delete the code folder <code className="kbd">{preview.code_folder}</code>. Only needed if you built Logbook yourself. Any code changes there that you haven’t pushed to GitHub are lost.
              </span>
            </label>
          )}
          {s.hostMode && (
            <label className="checkline err">
              <input type="checkbox" checked={hostOk} onChange={(e) => setHostOk(e.target.checked)} />
              <span>This computer is the host, so this deletes <b>everyone’s</b> tracked time and tasks. To keep them, move the host to another computer first (README: “Moving the host”). I understand.</span>
            </label>
          )}
          {st.pending > 0 && !s.hostMode && <p className="err">{st.pending} change(s) haven’t uploaded yet. Logbook tries to upload them first; if the host is offline they’re lost.</p>}
          {err && <p className="err">{err}</p>}
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn" onClick={() => setPreview(null)} disabled={busy}>
              Cancel
            </button>
            <button className="btn primary" style={{ background: 'var(--danger)' }} disabled={busy || (s.hostMode && !hostOk)} onClick={() => void go()}>
              <Trash2 size={14} /> {busy ? 'Removing…' : 'Delete everything and quit'}
            </button>
          </div>
        </>
      )}
    </Panel>
  );
}
