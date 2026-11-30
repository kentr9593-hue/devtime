// Burnout warnings for whoever is logged in: the current list, and a notification at most once per rule per day.
import { w as word } from './words';
import { BURNOUT_DEFAULTS, checkBurnout } from './burnout';
import { notify } from './platform';
import { getSettings } from './settings';
import { getState } from './store';
import { loadRaw, MIN, save, startOfDay } from './util';

const NOTIFIED = 'devtime.burnoutNotified';
let lastCheck = 0;

/** Your warnings right now (empty when switched off). */
export function currentWarnings(now = Date.now()) {
  const s = getSettings();
  const st = getState();
  if (!s.burnout || !st.user) return [];
  return checkBurnout(
    st.sessions.filter((x) => x.user_id === st.user!.id),
    now,
    { ...BURNOUT_DEFAULTS, ...s.burnoutLimits },
  );
}

/** Desktop notification, at most once per rule per day. Checked every few minutes. */
export function checkBurnoutNotify(now = Date.now()) {
  if (now - lastCheck < 5 * MIN) return;
  lastCheck = now;
  const sent = loadRaw<Record<string, number>>(NOTIFIED, {});
  const today = startOfDay(now);
  let dirty = false;
  for (const w of currentWarnings(now)) {
    const key = `${w.rule}|${today}`;
    if (sent[key]) continue;
    sent[key] = now;
    dirty = true;
    void notify(word('takeCare'), w.message);
  }
  for (const [k, t] of Object.entries(sent)) {
    if (now - t > 8 * 86_400_000) {
      delete sent[k];
      dirty = true;
    }
  }
  if (dirty) save(NOTIFIED, sent);
}
