// First launch: what will you use Logbook for? (Changeable later in Settings → Projects.)
import { useEffect, useState } from 'react';
import { applyPreset } from '../presetApply';
import { alreadySetUp, PRESET_IDS, PRESETS, type PresetId } from '../presets';
import { setSettings } from '../settings';
import { currentProjectId, mutate, useStore } from '../store';
import { CATEGORIES } from '../util';

export function PresetPicker() {
  const st = useStore();
  const project = st.projects.find((p) => p.id === currentProjectId());
  const [askScreenTime, setAskScreenTime] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const done = (screenTime?: boolean) => setSettings(screenTime === undefined ? { presetChosen: true } : { presetChosen: true, screenTime });
  // Decided once, when it opens: a project set up from another computer is left as it is (this
  // computer just takes its tools), and choosing here mustn't close the screen-time question.
  const [skip] = useState(() => !!project && alreadySetUp(project));
  useEffect(() => {
    if (!skip || !project) return;
    void applyPreset(project.id, (project.preset ?? 'gamedev') as PresetId).catch(() => {});
    done();
  }, [skip]);
  if (!project || skip) return null;

  const choose = async (id: PresetId) => {
    setBusy(true);
    try {
      await applyPreset(project.id, id);
      const mine = project.owner_id === st.user?.id;
      if (mine && project.name === 'My Game' && PRESETS[id].starter !== 'My Game') await mutate('PATCH', `/api/projects/${project.id}`, { name: PRESETS[id].starter });
      if (PRESETS[id].offerScreenTime) setAskScreenTime(true);
      else done();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <div className="overlay">
      <div className="modal" style={{ maxHeight: '100%', overflow: 'auto' }}>
        {askScreenTime ? (
          <>
            <h3>Turn on screen time?</h3>
            <p>It counts how long each app is in front, all day, so you can see where your time goes. Only app names (never websites), and it stays on this computer.</p>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn primary" onClick={() => done(true)}>
                Turn it on
              </button>
              <button className="btn" onClick={() => done(false)}>
                Not now
              </button>
            </div>
          </>
        ) : (
          <>
            <h3>What will you use Logbook for?</h3>
            <p className="desc">This names your categories and shows the tools that fit. You can change it later in Settings → Projects.</p>
            {PRESET_IDS.map((id) => (
              <button key={id} className="btn" disabled={busy} onClick={() => void choose(id)} style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 8 }}>
                <b>{PRESETS[id].name}</b> <span className="dim">{PRESETS[id].about}</span>
                <div className="small">{id === 'custom' ? 'Name the seven categories yourself' : CATEGORIES.slice(0, 6).map((c) => PRESETS[id].labels[c.id]).join(' · ')}</div>
              </button>
            ))}
            {err && <p className="err">{err}</p>}
            <button className="btn ghost" onClick={() => done()}>
              Skip
            </button>
          </>
        )}
      </div>
    </div>
  );
}
