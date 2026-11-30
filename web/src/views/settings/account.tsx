// Settings → Account.
import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { logout, updateMe, useStore } from '../../store';
import { Panel } from '../../ui';
import { Row } from './shared';

export function Account() {
  const st = useStore();
  const [name, setName] = useState(st.user?.display_name ?? '');
  const [msg, setMsg] = useState('');
  return (
    <Panel title="Account">
      <Row k="Username" sub="Others add you to projects with this.">
        <code className="kbd">{st.user?.username}</code>
      </Row>
      <Row k="Display name">
        <input className="field" value={name} onChange={(e) => setName(e.target.value)} />
        <button
          className="btn"
          disabled={!name.trim() || name === st.user?.display_name}
          onClick={() =>
            updateMe({ display_name: name.trim() })
              .then(() => setMsg('Saved.'))
              .catch((e) => setMsg(e.message))
          }
        >
          Save
        </button>
      </Row>
      {msg && <p className="desc">{msg}</p>}
      <Row k="Log out" sub="Unsynced time stays on this device and uploads after you log back in.">
        <button className="btn danger" onClick={() => logout()}>
          <LogOut size={15} /> Log out
        </button>
      </Row>
    </Panel>
  );
}
