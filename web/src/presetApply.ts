// Give a project a preset: names on the host, starter apps and visible tools on this computer.
import { mergeRules, PRESETS, type PresetId } from './presets';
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
  setSettings({ focusRules: mergeRules(getSettings().focusRules, p.rules), features: { ...p.features } });
}
