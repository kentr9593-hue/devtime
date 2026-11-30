// Settings → Recordings: marker keys, screenshots and the OBS connection.
import { useEffect, useState } from 'react';
import { isDesktop, obsStatus, type ObsStatus } from '../../platform';
import { DEFAULT_OBS_URL, setSettings, useSettings } from '../../settings';
import { CopyCommand, OnOff, Panel } from '../../ui';
import { Row, usePlatformInfo } from './shared';

const HYPRLAND_MARKERS = "grep -qs 'logbook --marker' ~/.config/hypr/hyprland.conf || printf '\\nbind = CTRL ALT, M, exec, logbook --marker\\nbind = CTRL ALT SHIFT, M, exec, logbook --marker-note\\n' >> ~/.config/hypr/hyprland.conf; hyprctl reload";

export function RecordingSettings() {
  const s = useSettings();
  const [info] = usePlatformInfo();
  const [obs, setObs] = useState<ObsStatus | null>(null);
  const [url, setUrl] = useState(s.obsUrl);
  const [password, setPassword] = useState(s.obsPassword);
  useEffect(() => {
    if (!isDesktop) return;
    const t = window.setInterval(() => void obsStatus().then(setObs), 2000);
    return () => window.clearInterval(t);
  }, []);
  if (!isDesktop) return <Panel title="Recordings"><p className="dim">Recording markers are only in the desktop app.</p></Panel>;
  return (
    <>
      <Panel title="Markers">
        <Row k="Drop a marker" sub="Saves the time with a name taken from the window in front.">
          <input className="field" style={{ width: 220 }} value={s.markerHotkey} onChange={(e) => setSettings({ markerHotkey: e.target.value })} />
        </Row>
        <Row k="Marker with a name" sub="Opens a small box to type the name.">
          <input className="field" style={{ width: 220 }} value={s.markerNoteHotkey} onChange={(e) => setSettings({ markerNoteHotkey: e.target.value })} />
        </Row>
        {info?.wayland && (
          <>
            <p className="desc">{info.hyprland ? 'On Hyprland the keys come from your Hyprland config. Copy this, paste it into Terminal and press Enter:' : 'On Wayland, make keybinds in your desktop settings for these commands:'}</p>
            <CopyCommand text={info.hyprland ? HYPRLAND_MARKERS : 'logbook --marker'} />
          </>
        )}
        <Row k="Screenshot with each marker" sub="A picture for context. On Hyprland, just the window in front; elsewhere the screen. Stays on this computer.">
          <OnOff value={s.markerScreenshots} onChange={(markerScreenshots) => setSettings({ markerScreenshots })} />
        </Row>
      </Panel>
      <Panel title="OBS" right={<OnOff value={s.obsEnabled} onChange={(obsEnabled) => setSettings({ obsEnabled })} />}>
        <p className="desc">
          In OBS: <b>Tools</b> → <b>WebSocket Server Settings</b> → tick <b>Enable WebSocket server</b> → <b>Show Connect Info</b>, and copy the password here. Markers then use OBS's own recording time.
        </p>
        <Row k="Address" sub="Empty? Press Tab to fill in the usual one.">
          <input
            className="field"
            style={{ width: 240 }}
            value={url}
            placeholder={DEFAULT_OBS_URL}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              // Tab in an empty box fills in the usual address. Shift+Tab still just moves back.
              if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || url) return;
              e.preventDefault();
              setUrl(DEFAULT_OBS_URL);
            }}
          />
        </Row>
        <Row k="Password">
          <input className="field" type="password" style={{ width: 240 }} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" />
          <button className="btn primary" onClick={() => setSettings({ obsUrl: url.trim(), obsPassword: password, obsEnabled: true })}>
            Connect
          </button>
        </Row>
        <Row k="Add chapters to the video" sub="Newer OBS (30.2+, Hybrid MP4) can write each marker into the file as a chapter.">
          <OnOff value={s.obsChapters} onChange={(obsChapters) => setSettings({ obsChapters })} />
        </Row>
        {s.obsEnabled && <p className={obs?.connected ? 'ok' : 'err'}>{obs?.connected ? 'Connected.' : (obs?.error ?? 'Connecting…')}</p>}
      </Panel>
    </>
  );
}
