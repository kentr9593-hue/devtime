import { DEEPSEA } from '../../util';
import { FEATURES } from '../../presets';
// Settings → Appearance.
import { Timer } from 'lucide-react';
import { ACCENTS, featureOn, setSettings, useSettings, type TimerFont } from '../../settings';
import { OnOff, Panel, Seg } from '../../ui';
import { Row } from './shared';

/** Presets hide tools that don't fit; any of them can be switched back on here. */
function Tools() {
  const s = useSettings();
  return (
    <Panel title="Tools shown">
      {FEATURES.filter((f) => f.id !== 'recordings' && f.id !== 'screenTime').map((f) => (
        <Row key={f.id} k={f.label}>
          <OnOff value={featureOn(s, f.id)} onChange={(on) => setSettings({ features: { ...s.features, [f.id]: on } })} />
        </Row>
      ))}
    </Panel>
  );
}

export function Appearance() {
  const s = useSettings();
  return (
    <>
    <Tools />
    <Panel title="Appearance">
      <Row k="Pirate wording" sub="Arr. Swaps the main words (Tasks become Quests, and so on).">
        <OnOff value={s.pirate} onChange={(pirate) => setSettings({ pirate })} />
      </Row>
      <Row k="Theme">
        <Seg
          value={s.theme}
          // Deep sea comes with gold, unless you picked your own accent.
          onChange={(theme) => setSettings(theme === 'deepsea' && s.accent === ACCENTS[0] ? { theme, accent: DEEPSEA.accent } : { theme })}
          options={[
            { v: 'dark', label: 'Dark' },
            { v: 'light', label: 'Light' },
            { v: 'deepsea', label: 'Deep sea' },
          ]}
        />
      </Row>
      <Row k="Accent color">
        {ACCENTS.map((a) => (
          <button
            key={a}
            aria-label={a}
            onClick={() => setSettings({ accent: a })}
            style={{ width: 26, height: 26, borderRadius: 7, background: a, border: s.accent === a ? '2px solid var(--text)' : '2px solid transparent', cursor: 'pointer' }}
          />
        ))}
      </Row>
      <Row k="Timer font">
        <Seg<TimerFont>
          value={s.timerFont}
          onChange={(timerFont) => setSettings({ timerFont })}
          options={[
            { v: 'bold', label: 'Bold' },
            { v: 'rounded', label: 'Rounded' },
            { v: 'thin', label: 'Thin' },
            { v: 'mono', label: 'Mono' },
          ]}
        />
      </Row>
      <div className="timer-digits" style={{ textAlign: 'center', padding: '10px 0 16px', fontSize: 48 }}>
        1:23:45
      </div>
      <Row k="Interface size" sub="Also adjustable from the bottom bar.">
        <Seg
          value={s.uiScale}
          onChange={(uiScale) => setSettings({ uiScale })}
          options={[0.85, 1, 1.15, 1.3].map((v) => ({ v, label: `${Math.round(v * 100)}%` }))}
        />
      </Row>
    </Panel>
    </>
  );
}
