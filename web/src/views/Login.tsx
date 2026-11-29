import { Monitor, Server } from 'lucide-react';
import { useState } from 'react';
import { hostStart, isDesktop } from '../platform';
import { setSettings, useSettings } from '../settings';
import { login, serverUrl } from '../store';
import { Panel, Seg } from '../ui';
import { httpRequest } from '../platform';

async function waitForServer(tries = 20) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await httpRequest('GET', serverUrl() + '/api/health', null);
      if (r.status === 200) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

export function Login() {
  const s = useSettings();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [display, setDisplay] = useState('');
  const [password, setPassword] = useState('');
  const [url, setUrl] = useState(s.serverUrl);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async () => {
    setBusy(true);
    setErr('');
    try {
      if (isDesktop && s.hostMode) {
        const st = await hostStart(s.hostPort);
        if (!st.running) throw new Error(st.error ?? 'Could not start the server');
        await waitForServer();
      } else {
        setSettings({ serverUrl: url.trim() });
      }
      await login(username.trim(), password, mode === 'register', display.trim() || undefined);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <Panel title={mode === 'login' ? 'Log in' : 'Create account'} right={<Seg small value={mode} onChange={setMode} options={[{ v: 'login', label: 'Log in' }, { v: 'register', label: 'Sign up' }]} />}>
        {isDesktop && (
          <>
            <p className="desc">Where should your data live?</p>
            <div className="seg" style={{ width: '100%', marginBottom: 12 }}>
              <button className={s.hostMode ? 'on' : ''} style={{ flex: 1, justifyContent: 'center', padding: 10 }} onClick={() => setSettings({ hostMode: true })}>
                <Monitor size={16} /> This computer hosts
              </button>
              <button className={!s.hostMode ? 'on' : ''} style={{ flex: 1, justifyContent: 'center', padding: 10 }} onClick={() => setSettings({ hostMode: false })}>
                <Server size={16} /> Join a server
              </button>
            </div>
          </>
        )}
        <div className="stack" style={{ gap: 10 }}>
          {isDesktop && !s.hostMode && (
            <label className="lab">
              Server address
              <input className="field" placeholder="http://100.x.x.x:7420" value={url} onChange={(e) => setUrl(e.target.value)} />
            </label>
          )}
          <label className="lab">
            Username
            <input className="field" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="off" autoCorrect="off" />
          </label>
          {mode === 'register' && (
            <label className="lab">
              Display name
              <input className="field" placeholder="Shown to your team" value={display} onChange={(e) => setDisplay(e.target.value)} />
            </label>
          )}
          <label className="lab">
            Password
            <input className="field" type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
          </label>
          <button className="btn primary" style={{ justifyContent: 'center', padding: 10 }} disabled={busy || !username || !password} onClick={submit}>
            {busy ? 'Connecting…' : mode === 'login' ? 'Log in' : 'Create account'}
          </button>
          {err && <div className="err">{err}</div>}
          {isDesktop && s.hostMode && mode === 'login' && <p className="desc">First time on this computer? Pick Sign up — the first account becomes the server admin.</p>}
        </div>
      </Panel>
    </div>
  );
}
