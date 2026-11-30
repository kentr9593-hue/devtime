// Extra programs Logbook can need, with what each one does, its official page, and the install command per system.
import { ExternalLink, RefreshCw } from 'lucide-react';
import { openUrl, type PlatformInfo } from './platform';
import { CopyCommand } from './ui';

type System = 'arch' | 'debian' | 'fedora' | 'macos' | 'windows';

interface Helper {
  name: string;
  /** What it is and why Logbook needs it, in plain words. */
  what: string;
  url: string;
  commands: Partial<Record<System, string>>;
}

const SYSTEM_LABEL: Record<System, string> = {
  arch: 'Arch / Manjaro / EndeavourOS / CachyOS',
  debian: 'Ubuntu / Mint / Pop!_OS / Debian',
  fedora: 'Fedora',
  macos: 'Mac',
  windows: 'Windows',
};

// Works in bash, zsh and fish: start mako now, then add it to the Hyprland config once.
const MAKO_HYPR = "hyprctl dispatch exec mako; grep -qs '^exec-once = mako' ~/.config/hypr/hyprland.conf || echo 'exec-once = mako' >> ~/.config/hypr/hyprland.conf";

function helper(id: string, info: PlatformInfo): Helper | null {
  switch (id) {
    case 'xprintidle':
      return {
        name: 'xprintidle',
        what: 'A tiny open-source program that reports how long it has been since you last touched the keyboard or mouse. Logbook uses it to pause the timer when you walk away. Only X11 desktops need it; Wayland desktops (like Hyprland) have this built in.',
        url: 'https://github.com/g0hl1n/xprintidle',
        commands: {
          arch: 'sudo pacman -S --needed xprintidle',
          debian: 'sudo apt-get install -y xprintidle',
          fedora: 'sudo dnf install -y xprintidle',
        },
      };
    case 'xdotool':
      return {
        name: 'xdotool',
        what: 'A small open-source tool that can tell which window is in front. Logbook uses it on X11 desktops to see which app you are in, for Focus app mode and Switch category by app. It only reads the window name.',
        url: 'https://github.com/jordansissel/xdotool',
        commands: {
          arch: 'sudo pacman -S --needed xdotool',
          debian: 'sudo apt-get install -y xdotool',
          fedora: 'sudo dnf install -y xdotool',
        },
      };
    case 'notifications':
      return {
        name: 'mako (notifications)',
        what: info.hyprland
          ? "A lightweight open-source notification service for Wayland. It's the program that actually draws pop-up notifications on screen. Hyprland doesn't come with one, so without it Logbook's reminders can't appear. The command installs it, makes it start when you log in, and starts it now."
          : "A lightweight open-source notification service for Wayland. It's the program that actually draws pop-up notifications on screen; without one, Logbook's reminders can't appear. After installing, add mako to your desktop's startup programs.",
        url: 'https://github.com/emersion/mako',
        commands: info.hyprland
          ? {
              arch: `sudo pacman -S --needed mako && ${MAKO_HYPR}`,
              debian: `sudo apt-get install -y mako-notifier && ${MAKO_HYPR}`,
              fedora: `sudo dnf install -y mako && ${MAKO_HYPR}`,
            }
          : {
              arch: 'sudo pacman -S --needed mako',
              debian: 'sudo apt-get install -y mako-notifier',
              fedora: 'sudo dnf install -y mako',
            },
      };
    case 'grim':
      return {
        name: 'grim',
        what: 'A small open-source screenshot tool for Wayland desktops like Hyprland and Sway. Logbook uses it to take the timelapse screenshots. It only runs while Timelapse is on and you are tracking.',
        url: 'https://sr.ht/~emersion/grim/',
        commands: { arch: 'sudo pacman -S --needed grim', debian: 'sudo apt-get install -y grim', fedora: 'sudo dnf install -y grim' },
      };
    case 'scrot':
      return {
        name: 'scrot',
        what: 'A small open-source screenshot tool for X11 desktops. Logbook uses it to take the timelapse screenshots. It only runs while Timelapse is on and you are tracking.',
        url: 'https://github.com/resurrecting-open-source-projects/scrot',
        commands: { arch: 'sudo pacman -S --needed scrot', debian: 'sudo apt-get install -y scrot', fedora: 'sudo dnf install -y scrot' },
      };
    case 'ffmpeg':
      return {
        name: 'FFmpeg',
        what: 'The standard free, open-source video tool. Logbook uses it to turn a day of timelapse screenshots into an .mp4 video, and for instant-replay clips (recording on Windows and Mac, and trimming, vertical and GIF exports everywhere). Your screenshots and clips are kept even without it.',
        url: 'https://ffmpeg.org/download.html',
        commands: {
          arch: 'sudo pacman -S --needed ffmpeg',
          debian: 'sudo apt-get install -y ffmpeg',
          fedora: 'sudo dnf install -y ffmpeg-free',
          macos: 'brew install ffmpeg',
          windows: 'winget install -e --id Gyan.FFmpeg',
        },
      };
    case 'gpu-screen-recorder':
      return {
        name: 'GPU Screen Recorder',
        what: 'A free, open-source screen recorder for Linux (like NVIDIA ShadowPlay) that records with your graphics card, so it barely costs any performance. Logbook runs it in replay mode: it keeps only the last minute or so in memory, and nothing is saved until you press Clip that. Works on Wayland (Hyprland) and X11, with NVIDIA, AMD and Intel.',
        url: 'https://git.dec05eba.com/gpu-screen-recorder/about/',
        commands: { arch: 'sudo pacman -S --needed gpu-screen-recorder' },
      };
    case 'tailscale':
      return {
        name: 'Tailscale',
        what: "A free app (from the company Tailscale) that links your computers into a private network, so your friends' Logbook can reach the host from other houses with no router setup. Install it on every computer that uses Logbook and sign in. After the command finishes, it prints a link: open it to sign in.",
        url: 'https://tailscale.com/download',
        commands: {
          arch: 'sudo pacman -S --needed tailscale && sudo systemctl enable --now tailscaled && sudo tailscale up',
          debian: 'curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up',
          fedora: 'curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up',
          windows: 'winget install -e --id Tailscale.Tailscale',
        },
      };
  }
  return null;
}

/**
 * A box explaining a program Logbook needs: what it does, a link to its official page, and the
 * install command for this computer with a Copy button.
 */
export function InstallHelp({ id, info, onRecheck }: { id: string; info: PlatformInfo; onRecheck?: () => void }) {
  const h = helper(id, info);
  if (!h) return null;
  const system = (info.os === 'linux' ? info.distro : info.os) as System | '';
  const mine = system ? h.commands[system] : undefined;
  // Unknown Linux: show every Linux command, labelled.
  const all = !mine && info.os === 'linux' ? (Object.entries(h.commands) as [System, string][]).filter(([k]) => k !== 'macos' && k !== 'windows') : [];
  const shell = info.os === 'windows' ? 'PowerShell' : 'Terminal';
  const sudo = (mine ?? all[0]?.[1] ?? '').includes('sudo');
  return (
    <div className="installhelp">
      <div className="installhelp-head">
        <b>Needs {h.name}</b>
        <button className="linkbtn" onClick={() => void openUrl(h.url)}>
          Official page <ExternalLink size={12} />
        </button>
      </div>
      <p className="desc">{h.what}</p>
      {mine && <CopyCommand text={mine} />}
      {all.map(([k, cmd]) => (
        <div key={k}>
          <span className="dim small">{SYSTEM_LABEL[k]}</span>
          <CopyCommand text={cmd} />
        </div>
      ))}
      {mine || all.length ? (
        <p className="dim small">
          Copy it, paste it into {shell} and press Enter.{sudo && ' It asks for your computer password (the letters don’t show while you type).'}
        </p>
      ) : (
        <p className="dim small">Download it from the official page above and open the installer.</p>
      )}
      {onRecheck && (
        <button className="btn" onClick={onRecheck}>
          <RefreshCw size={14} /> Check again
        </button>
      )}
    </div>
  );
}
