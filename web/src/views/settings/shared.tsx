// Small pieces shared by the settings pages.
import { useEffect, useState } from 'react';
import { platformInfo, type PlatformInfo } from '../../platform';
import { InstallHelp } from '../../installs';
import { CopyCommand } from '../../ui';

/** Downloads the newest Windows installer and runs it (also used to update). */
export const WINDOWS_INSTALL =
  '$f="$env:TEMP\\Logbook-setup.exe"; try { irm https://github.com/kentr9593-hue/logbook/releases/latest/download/Logbook-setup.exe -OutFile $f -ErrorAction Stop } catch { irm https://github.com/kentr9593-hue/devtime/releases/latest/download/Logbook-setup.exe -OutFile $f }; Start-Process $f';

/** Adds the "Clip that" key (Super + Alt + C) to the Hyprland config (only once), then reloads it. */
export const HYPRLAND_CLIP = "grep -Eqs '(devtime|logbook) --clip' ~/.config/hypr/hyprland.conf || printf '\\nbind = SUPER ALT, C, exec, logbook --clip\\n' >> ~/.config/hypr/hyprland.conf; hyprctl reload";

/** Adds the start/stop key and start-at-login lines to the Hyprland config (only once), then reloads it. */
export const HYPRLAND_SETUP = "grep -Eqs '(devtime|logbook) --toggle' ~/.config/hypr/hyprland.conf || printf '\\nbind = SUPER ALT, T, exec, logbook --toggle\\nexec-once = logbook --hidden\\n' >> ~/.config/hypr/hyprland.conf; hyprctl reload";

export function Row({ k, sub, children }: { k: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="setrow">
      <div className="k">
        {k}
        {sub && <small>{sub}</small>}
      </div>
      <div className="row">{children}</div>
    </div>
  );
}

export function usePlatformInfo() {
  const [info, setInfo] = useState<PlatformInfo | null>(null);
  const recheck = () => void platformInfo().then(setInfo);
  useEffect(recheck, []);
  return [info, recheck] as const;
}

/** Install Tailscale if it's missing; if it's installed but not connected, how to sign in. */
export function TailscaleHelp({ info, recheck }: { info: PlatformInfo; recheck: () => void }) {
  if (!info.tailscale) return <InstallHelp id="tailscale" info={info} onRecheck={recheck} />;
  return (
    <div className="installhelp">
      <b>Tailscale is installed but not connected</b>
      {info.os === 'linux' ? (
        <>
          <p className="desc">Copy this, paste it into Terminal and press Enter. It turns Tailscale on and prints a link; open the link to sign in.</p>
          <CopyCommand text="sudo systemctl enable --now tailscaled && sudo tailscale up" />
        </>
      ) : (
        <p className="desc">Open the Tailscale app ({info.os === 'macos' ? 'its icon is in the menu bar' : 'its icon is in the taskbar tray'}) and sign in.</p>
      )}
    </div>
  );
}
