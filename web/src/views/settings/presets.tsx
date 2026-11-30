// Settings → Projects → Preset: what the current project calls its categories.
import { useEffect, useState } from 'react';
import { applyPreset } from '../../presetApply';
import { PRESET_IDS, PRESETS, projectLabels, type PresetId } from '../../presets';
import { currentProjectId, mutate, useStore } from '../../store';
import { Panel } from '../../ui';
import { CATEGORIES, type Category } from '../../util';

export function PresetPanel() {
  const st = useStore();
  const project = st.projects.find((p) => p.id === currentProjectId());
  const [names, setNames] = useState<Partial<Record<Category, string>>>({});
  const [msg, setMsg] = useState('');
  useEffect(() => setNames(projectLabels(project)), [project?.id, project?.preset, JSON.stringify(project?.category_labels)]);
  if (!project || project.preset === undefined) return null; // older host: no presets
  const isOwner = project.owner_id === st.user?.id || st.user?.is_admin;
  const current = project.preset as PresetId;
  const fail = (e: unknown) => setMsg((e as Error).message);
  const choose = (id: PresetId) => applyPreset(project.id, id).then(() => setMsg(`${project.name} now uses ${PRESETS[id].name}.`), fail);
  const saveNames = () => mutate('PATCH', `/api/projects/${project.id}`, { category_labels: Object.fromEntries(Object.entries(names).filter(([, v]) => v?.trim())) }).then(() => setMsg('Names saved.'), fail);

  return (
    <Panel title={`Preset for ${project.name}`}>
      <p className="desc">A preset names the seven categories, adds apps that switch between them, and shows the tools that fit. Time you already tracked keeps its slot and shows under the new name.</p>
      {PRESET_IDS.map((id) => (
        <button key={id} className={`btn preset${current === id ? ' primary' : ''}`} disabled={!isOwner} onClick={() => void choose(id)} style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 6 }}>
          <b>{PRESETS[id].name}</b> <span className="small">{CATEGORIES.slice(0, 6).map((c) => PRESETS[id].labels[c.id]).join(' · ')}</span>
        </button>
      ))}
      {!isOwner && <p className="dim small">Only the project's owner can change its preset.</p>}
      {isOwner && current === 'custom' && (
        <div className="stack" style={{ gap: 6, marginTop: 8 }}>
          {CATEGORIES.map((c) => (
            <input key={c.id} className="field" maxLength={24} value={names[c.id] ?? ''} onChange={(e) => setNames({ ...names, [c.id]: e.target.value })} />
          ))}
          <button className="btn primary" onClick={() => void saveNames()}>
            Save names
          </button>
        </div>
      )}
      {msg && <p className="desc">{msg}</p>}
    </Panel>
  );
}
