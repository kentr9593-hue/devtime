// Give a project a preset: names on the host, starter apps and visible tools on this computer.
import { mergeRules, PRESETS, type PresetId } from './presets';
import { SCHOOL_DISTRACTIONS } from './screentime';
import { getSettings, setSettings } from './settings';
import { getState, mutate } from './store';

export async function applyPreset(projectId: string, preset: PresetId): Promise<void> {
  const st = getState();
  const project = st.projects.find((p) => p.id === projectId);
  const owner = !!project && (project.owner_id === st.user?.id || !!st.user?.is_admin);
  // Only the owner changes the project itself; older hosts have no presets. Switching clears own names
  // (they belonged to the old preset); choosing the same preset keeps them.
  if (owner && project.preset !== undefined && project.preset !== preset) await mutate('PATCH', `/api/projects/${projectId}`, { preset, category_labels: {} });
  const p = PRESETS[preset];
  const s = getSettings();
  // School starts with the usual distractions marked (screen time page); yours are kept.
  const distracting = preset === 'school' && !s.distracting.length ? [...SCHOOL_DISTRACTIONS] : s.distracting;
  setSettings({ focusRules: mergeRules(s.focusRules, p.rules), features: { ...p.features }, distracting });
}
