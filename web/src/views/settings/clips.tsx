// Settings → Clips: instant replay.
import { useEffect, useState } from 'react';
import { isDesktop } from '../../platform';
import { hotkeyLabel, hotkeyStatus } from '../../desktop';
import { InstallHelp } from '../../installs';
import { refreshStatus as refreshClips, useClips } from '../../clips';
import { DEFAULT_CLIP_HOTKEY, setSettings, useSettings } from '../../settings';
import { CopyCommand, OnOff, Panel, Seg } from '../../ui';
import { HYPRLAND_CLIP, Row, usePlatformInfo } from './shared';

// ---------- Clips ----------
export function ClipsPage() {
  const s = useSettings();
  const [info, recheck] = usePlatformInfo();
  const clips = useClips();
  const [key, setKey] = useState(s.clipHotkey);
  const [, force] = useState(0);
  useEffect(() => void refreshClips(), [s.clips]);
  if (!isDesktop) return <Panel title="Clips"><p className="dim">Clips record this computer’s screen, so they’re only in the Devtime app.</p></Panel>;
  if (!info) return null;
  const st = clips.status;
  const wayland = !!info.wayland;
  const linux = info.os === 'linux';
  const gsr = st?.tool === 'gpu-screen-recorder';
  const saveKey = (k: string) => {
    setSettings({ clipHotkey: k.trim() });
    setTimeout(() => force((n) => n + 1), 400);
  };
  return (
    <>
      <Panel title="Instant replay" right={<OnOff value={s.clips} onChange={(clips) => setSettings({ clips })} />}>
        <p className="desc">
          Like the replay button on a console: while it’s on, Devtime keeps the last {s.clipSeconds} seconds of your screen in memory. When something cool or broken happens, press the clip key and those
          seconds are saved as a video. Nothing is saved until you clip, and old footage is thrown away as new footage comes in. Saved clips are in <b>History → Clips</b>, where you can trim them, make a
          vertical (9:16) version for TikTok/Shorts or a GIF, post them to Discord, or turn one into a bug task.
        </p>
        {st?.missing && <InstallHelp id={st.missing} info={info} onRecheck={() => { recheck(); void refreshClips(); }} />}
        {st?.missing === 'gpu-screen-recorder' && <p className="desc">On Wayland (Hyprland), clips need GPU Screen Recorder. Without it, only X11 desktops can record.</p>}
        {s.clips && st?.running && <p className="ok">Recording the last {st.seconds} seconds with {st.tool}.</p>}
        {s.clips && st && !st.running && !st.missing && <p className="err">Not recording{st.error ? `: ${st.error}` : clips.error ? `: ${clips.error}` : '.'}</p>}
        <Row k="Keep the last" sub="Longer uses more memory: about 20–40 MB per minute.">
          <Seg
            value={String(s.clipSeconds)}
            onChange={(v) => setSettings({ clipSeconds: Number(v) })}
            options={[30, 60, 90, 120].map((n) => ({ v: String(n), label: `${n}s` }))}
          />
        </Row>
        <Row
          k="Clip key"
          sub={
            wayland
              ? info.hyprland
                ? 'Wayland doesn’t let apps grab keys. The command below sets Super + Alt + C up in Hyprland instead.'
                : 'Wayland doesn’t let apps grab keys. In your desktop’s keyboard shortcut settings, add a shortcut that runs the command below.'
              : `Works from any app, even in fullscreen games. Right now: ${s.clipHotkey ? hotkeyLabel(s.clipHotkey, info.os) : 'off'}. The tray menu also has Clip that.`
          }
        >
          {!wayland && (
            <>
              <input className="field" style={{ width: 210 }} value={key} placeholder={DEFAULT_CLIP_HOTKEY} onChange={(e) => setKey(e.target.value)} />
              <button className="btn" disabled={key.trim() === s.clipHotkey} onClick={() => saveKey(key)}>
                Save
              </button>
            </>
          )}
        </Row>
        {!wayland && s.clips && !hotkeyStatus.ok && hotkeyStatus.message && <p className="err">Couldn't set a hotkey: {hotkeyStatus.message}</p>}
        {wayland && !info.hyprland && <CopyCommand text="devtime --clip" />}
        {info.hyprland && (
          <>
            <p className="desc">Hyprland setup: copy this, paste it into Terminal and press Enter. It adds one line to your Hyprland config (only if it isn’t there yet) and reloads it. After that, Super + Alt + C saves a clip.</p>
            <CopyCommand text={HYPRLAND_CLIP} />
          </>
        )}
        {linux && gsr && (
          <>
            <Row
              k="Ask which screen to record"
              sub="Off: records your whole screen directly (on Wayland it may ask for your password once to allow that). On: your desktop’s screen-share window asks which screen or window to record each time the replay starts."
            >
              <OnOff value={s.clipPortal} onChange={(clipPortal) => setSettings({ clipPortal })} />
            </Row>
            <Row k="Computer sound" sub="Include game and music audio from your speakers or headphones (not your microphone).">
              <OnOff value={s.clipAudio} onChange={(clipAudio) => setSettings({ clipAudio })} />
            </Row>
          </>
        )}
        {info.os === 'macos' && s.clips && <p className="desc">Mac: the first recording asks for <b>Screen Recording</b> permission for Devtime (System Settings → Privacy &amp; Security). Allow it, then turn Clips off and on again.</p>}
        {(info.os === 'windows' || info.os === 'macos' || (linux && !gsr && !st?.missing)) && (
          <p className="desc">This uses FFmpeg to record the main screen without sound. It runs on the processor (CPU), so on slower computers you may notice it in games; turn Clips off when you don’t need it.</p>
        )}
        {st && <p className="dim small">Clips are saved in {st.dir}</p>}
      </Panel>
    </>
  );
}
