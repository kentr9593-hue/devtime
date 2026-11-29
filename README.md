# Devtime

A time tracker for making games. It tracks how long you spend on **code, art, audio, design, testing and planning**, what you worked on (your notes, plus your GitHub commits), shared task lists, stats, and who on your team is working right now.

Everything stays on your own computers. One computer is the **host** and keeps the data; everyone else connects to it over Tailscale (free). There are no servers to rent and no accounts on any website.

**How to use these instructions:** every grey box is one step. Click into it, copy all of it, paste it into Terminal, press Enter, and wait until it finishes before moving to the next box. If it asks for a password, type your computer's login password. The letters won't show while you type, which is normal.

---

## Contents

1. [Install: the easy way (one command)](#1-install-the-easy-way)
2. [Install: step by step, Mac](#2-install-step-by-step-mac)
3. [Install: step by step, Linux](#3-install-step-by-step-linux) (Arch, Ubuntu/Mint/Pop!_OS, Fedora)
4. [First launch: host or join](#4-first-launch)
5. [Connecting with friends: Tailscale](#5-connecting-with-friends-tailscale)
6. [Updating](#6-updating)
7. [How to use it](#7-how-to-use-it)
8. [Task lists you can import](#8-task-list-format)
9. [Auto notes from GitHub](#9-auto-notes-from-github)
10. [Hyprland setup](#10-hyprland-setup)
11. [Moving the host to another computer](#11-moving-the-host-to-another-computer)
12. [Troubleshooting](#12-troubleshooting)
13. [For developers](#13-for-developers)

---

## 1. Install: the easy way

This one command installs everything Devtime needs, builds the app, and opens it. It works on **Mac** and on **Arch, Ubuntu, Linux Mint, Pop!_OS, Debian and Fedora**.

**Open Terminal:**
- Mac: press `Cmd + Space`, type `Terminal`, press Enter.
- Linux: press `Ctrl + Alt + T`, or search your apps for "Terminal". (Hyprland: use your terminal keybind, often `Super + Enter` or `Super + Q`.)

**Paste this and press Enter:**

```
curl -fsSL https://raw.githubusercontent.com/kentr9593-hue/devtime/main/scripts/install.sh | bash
```

- The first install takes about **10–20 minutes**, mostly building the app. Later updates are much faster.
- **Mac only:** if a window pops up asking to install "developer tools", click **Install**. When that finishes, paste the same command again.
- **Already have the old zip version?** Just run the command above. It moves the old `~/devtime` folder out of the way (to `~/devtime-old-…`) and replaces it. Your tracked time isn't stored in that folder, so nothing is lost.
- When it says **Done!**, Devtime opens. Go to [First launch](#4-first-launch).

If that doesn't work for you, follow the step-by-step instructions for your system below instead. They do exactly the same thing.

---

## 2. Install step by step: Mac

**Step 1: Install Apple's developer tools.** Click **Install** in the window that pops up and wait for it to finish. If it says they're already installed, that's fine; go to step 2.

```
xcode-select --install
```

**Step 2: Install Rust.**

```
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y && source "$HOME/.cargo/env" && rustc --version
```

**Step 3: Install Node.js.** It should print a version number at the end, like `v24.x.x`.

```
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.41.0/install.sh | bash && \. "$HOME/.nvm/nvm.sh" && nvm install --lts && node -v
```

**Step 4: Download Devtime.** (If you have an old `devtime` folder from a zip, this first moves it to `devtime-old`.)

```
cd ~ && { [ -d ~/devtime ] && [ ! -d ~/devtime/.git ] && mv ~/devtime ~/devtime-old; true; } && git clone https://github.com/kentr9593-hue/devtime.git && cd ~/devtime && ls
```

**Step 5: Build and install it.** This takes 5–10 minutes the first time, and Devtime opens when it's done.

```
bash ~/devtime/scripts/install.sh
```

**Step 6:** Continue to [First launch](#4-first-launch).

---

## 3. Install step by step: Linux

Not sure which Linux you have? Run this; the `NAME=` line tells you:

```
cat /etc/os-release | head -3
```

### Arch Linux (also Manjaro, EndeavourOS, CachyOS)

**Step 1: Install system packages.**

```
sudo pacman -S --needed git base-devel curl wget file openssl webkit2gtk-4.1 libappindicator-gtk3 librsvg xdotool
```

**Step 2: Install Rust.**

```
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y && source "$HOME/.cargo/env" && rustc --version
```

**Step 3: Install Node.js.**

```
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.41.0/install.sh | bash && \. "$HOME/.nvm/nvm.sh" && nvm install --lts && node -v
```

**Step 4: Download Devtime.**

```
cd ~ && git clone https://github.com/kentr9593-hue/devtime.git && cd ~/devtime && ls
```

**Step 5: Build and install it.** It shows up in your app launcher as **Devtime**, and you can also start it by typing `devtime`.

```
bash ~/devtime/scripts/install.sh
```

**Step 6:** If you use **Hyprland**, also do the [Hyprland setup](#10-hyprland-setup). Then continue to [First launch](#4-first-launch).

### Ubuntu, Linux Mint, Pop!_OS, Debian, Zorin, elementary

These need Ubuntu 22.04 / Mint 21 / Debian 12 or newer.

**Step 1: Install system packages.**

```
sudo apt-get update && sudo apt-get install -y git build-essential curl wget file libssl-dev libwebkit2gtk-4.1-dev libxdo-dev libayatana-appindicator3-dev librsvg2-dev xdotool xprintidle
```

**Step 2: Install Rust.**

```
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y && source "$HOME/.cargo/env" && rustc --version
```

**Step 3: Install Node.js.**

```
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.41.0/install.sh | bash && \. "$HOME/.nvm/nvm.sh" && nvm install --lts && node -v
```

**Step 4: Download Devtime.**

```
cd ~ && git clone https://github.com/kentr9593-hue/devtime.git && cd ~/devtime && ls
```

**Step 5: Build and install it.**

```
bash ~/devtime/scripts/install.sh
```

**Step 6:** Continue to [First launch](#4-first-launch).

### Fedora

**Step 1: Install system packages.**

```
sudo dnf install -y git gcc gcc-c++ make curl wget file openssl-devel webkit2gtk4.1-devel libappindicator-gtk3-devel librsvg2-devel libxdo-devel xdotool
```

**Step 2: Install Rust.**

```
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y && source "$HOME/.cargo/env" && rustc --version
```

**Step 3: Install Node.js.**

```
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.41.0/install.sh | bash && \. "$HOME/.nvm/nvm.sh" && nvm install --lts && node -v
```

**Step 4: Download Devtime.**

```
cd ~ && git clone https://github.com/kentr9593-hue/devtime.git && cd ~/devtime && ls
```

**Step 5: Build and install it.**

```
bash ~/devtime/scripts/install.sh
```

**Step 6:** Continue to [First launch](#4-first-launch).

---

## 4. First launch

When Devtime opens, it asks where your data should live:

- **This computer hosts**: pick this on the computer that keeps everyone's data (Bob's). Then click **Sign up** and make an account. The first account becomes the admin.
  - Mac: if it asks to "accept incoming network connections", click **Allow**. That's what lets your friends connect.
- **Join a server**: pick this on everyone else's computer. Paste the host's address (the host finds it in **Settings → Server**, it looks like `http://100.101.102.103:7420`). Then **Sign up**.

After a friend signs up, the host adds them: **Team & projects** (people icon) → type their username → **Add**.

> No install at all? Anyone can also open the host's address in a web browser, including on a phone, and use Devtime there. The browser version only has manual start/stop; auto tracking needs the desktop app.

---

## 5. Connecting with friends: Tailscale

Tailscale is a free app that links your computers together securely, even in different houses. There's no router setup. Install it on **every** computer that uses Devtime and sign in with the same kind of account (Google, GitHub, etc.).

**Mac:** download it from https://tailscale.com/download/mac, open it, and sign in from the menu bar icon.

**Arch Linux:**

```
sudo pacman -S --needed tailscale && sudo systemctl enable --now tailscaled && sudo tailscale up
```

**Ubuntu / Mint / Pop!_OS / Debian / Fedora:**

```
curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up
```

The last command prints a link. Open it in your browser to sign in.

**Letting a friend in:** the host goes to https://login.tailscale.com/admin/machines, clicks the **⋯** next to their computer, picks **Share…**, and sends the link to their friend. After the friend accepts, the address in **Settings → Server** works for them.

---

## 6. Updating

Open Terminal and run:

```
devtime-update
```

If it says `command not found` (for example, right after the first install), use the full version instead:

```
bash ~/devtime/scripts/install.sh
```

It downloads the newest version, rebuilds, and reopens Devtime. Your tracked time, tasks and settings are kept; they're stored separately from the app. If you're the host, everyone else syncs again as soon as your Devtime reopens.

---

## 7. How to use it

### The menu bar / tray icon
Click the Devtime icon in the menu bar (Mac) or system tray (Linux). From there you can:
- See what's running (the top line, e.g. `● 0:42:13 Code`)
- **Start / Stop tracking**
- **Working on**: switch category (Code, Art…). If the timer is running, your time from that moment counts as the new category.
- **Task**: switch which task the time goes to
- **Auto tracking**: change mode (Off / Idle / Focus app) and the idle timeout
- **Open Devtime** / **Quit Devtime**

On Mac, the running time also shows next to the icon (`0:42:13 Code`). Closing the window doesn't stop tracking; the app keeps running in the menu bar. Use **Quit Devtime** to fully close it (that also stops the timer).

### Auto tracking modes
| Mode | What it does |
|---|---|
| **Off** | You start and stop the timer yourself. |
| **Idle** (default) | Pauses after a few minutes with no keyboard or mouse use (you pick how many; default 5) and cuts that time out. When you come back it can **ask you**, **resume**, or **stay paused**. "Ask" includes *"I was still working, count the break"* for when you were sketching on paper or thinking. |
| **Focus app** | Starts and stops on its own based on which app is in front, and picks the category from it (Unity / VS Code → Code, Aseprite / Blender → Art…). Edit the list in **Settings → Focus apps**. A quick look at Discord won't pause it (60-second grace period). |

If the computer goes to sleep or Devtime is closed while tracking, the session ends at the last moment Devtime saw you.

### More features
- **Start/stop hotkey:** `Cmd + Option + Shift + T` (Mac) or `Ctrl + Alt + Shift + T` (Linux X11). You can change it in **Settings → Tracking → Desktop**. On Hyprland and other Wayland desktops, see [Hyprland setup](#10-hyprland-setup).
- **Open at login:** **Settings → Tracking → Desktop**. Devtime starts hidden in the menu bar. (Hyprland: see [Hyprland setup](#10-hyprland-setup).)
- **Reminders:** a notification if you've been working in Unity/Aseprite/etc. for 5 minutes without the timer running, and a break nudge after 90 minutes straight. You can change both or turn them off in **Settings → Tracking → Reminders**.
- **Tasks** (checklist icon): to do / in progress / done, with time per task and optional estimates (click the time on a card to set one, like `4h` or `90m`). Typing `~3h` at the end of a new task sets its estimate. **Import list** adds many tasks at once; see the next section.
- **Devlog** (clock icon): every session with notes and commits. **CSV** exports it.
- **Stats** (chart icon): hours per day by category, code vs art split, streak, weekly goal, activity calendar, top tasks, team totals.
- **Team & projects** (people icon): who's working right now, project members, and multiple projects.
- **Settings → Appearance:** dark/light, accent color, timer font, size.

---

## 8. Task list format

**Tasks → Import list**: paste text or open a `.md` / `.txt` file. Claude can write these for you; just ask for "a Devtime task list".

```
# Code
- [ ] Inventory system ~4h
- [~] Mining laser ~2h30m
- [x] Player movement

# Art
- [ ] Asteroid sprites ~90m
- [ ] Refinery building #design ~2h
```

| Write | Means |
|---|---|
| `# Code`, `## Art`, `# Audio`… | Category for the lines under it |
| `#art`, `#audio`, `#testing`… on a line | Category just for that task |
| `- [ ]` | To do |
| `- [~]` | In progress |
| `- [x]` | Done |
| `~4h`, `~90m`, `~1h30m`, `(3h)` | Time estimate |

Plain lines and `1.` numbered lists work too. Importing the same list again skips tasks that are already on the board.

---

## 9. Auto notes from GitHub

Devtime can fill in each session's devlog entry from what you actually committed.

1. On github.com, go to your profile picture → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. Give it a name, pick **Only select repositories** → your game's repo, and under **Repository permissions** set **Contents** to **Read-only**. Click **Generate** and copy the token.
3. In Devtime go to **Settings → GitHub & notes**, paste the token, and click **Connect**.
4. Paste your repo link and click **Save**. The project owner only does this once for the whole team.
5. Pick a mode:
   - **Commit list:** about 15 minutes after a session ends, your commits from that time are added to the devlog. It looks at every branch, only your commits, and keeps checking for 3 days in case you push later.
   - **AI summary:** Claude writes a short entry from your commits and note, following instructions you write for the project. This needs an API key from https://console.anthropic.com (pay-as-you-go; a fraction of a cent per summary).

You can also open any session (pencil icon) and click **Commit list** or **AI summary** to do it right away.

---

## 10. Hyprland setup

Hyprland doesn't let apps make their own global hotkeys or start at login, so you add two lines to your Hyprland config. You also need a tray in your bar to see the Devtime icon.

**Step 1: Open the config file in a text editor.**

```
nano ~/.config/hypr/hyprland.conf
```

**Step 2:** Scroll to the bottom and add these two lines (`Super + Alt + T` starts/stops the timer; the second line starts Devtime hidden when you log in):

```
bind = SUPER ALT, T, exec, devtime --toggle
exec-once = devtime --hidden
```

**Step 3:** Save with `Ctrl + O`, press Enter, then exit with `Ctrl + X`. Reload Hyprland:

```
hyprctl reload
```

**Step 4: Make sure your bar has a tray.** If you can see other app icons (Discord, Steam…) in your bar, you're done. If not and you use Waybar, open its config:

```
nano ~/.config/waybar/config.jsonc
```

Find the line that starts with `"modules-right": [` and add `"tray",` right after the `[`. Save (`Ctrl + O`, Enter, `Ctrl + X`), then restart Waybar:

```
pkill waybar; hyprctl dispatch exec waybar
```

(If that file doesn't exist, your Waybar config may be `~/.config/waybar/config` instead; use that name in the `nano` step.)

**Tip:** Hyprland focuses whatever window your mouse is over, so use **Idle** mode rather than Focus app mode.

**Check that idle detection works.** This prints what Devtime sees for 30 seconds; stop touching the mouse and watch the idle number count up:

```
devtime --check-idle
```

---

## 11. Moving the host to another computer

Everything is in one file, `devtime.db`.

**Step 1:** On the old host, quit Devtime (menu bar icon → **Quit Devtime**).

**Step 2:** Copy the data file to your Desktop.

On a Mac host:

```
cp ~/Library/Application\ Support/dev.robertkent.devtime/devtime.db ~/Desktop/devtime.db
```

On a Linux host:

```
cp ~/.local/share/dev.robertkent.devtime/devtime.db ~/Desktop/devtime.db
```

**Step 3:** Move `devtime.db` to the new computer (USB stick, Google Drive, Discord…) and put it in your Downloads folder.

**Step 4:** On the new computer, install Devtime but don't open it yet (or quit it). Then put the file in place.

New host is Linux:

```
pkill -x devtime; mkdir -p ~/.local/share/dev.robertkent.devtime && cp ~/Downloads/devtime.db ~/.local/share/dev.robertkent.devtime/devtime.db
```

New host is a Mac:

```
mkdir -p ~/Library/Application\ Support/dev.robertkent.devtime && cp ~/Downloads/devtime.db ~/Library/Application\ Support/dev.robertkent.devtime/devtime.db
```

**Step 5:** Open Devtime on the new computer, pick **This computer hosts**, and **Log in** with your existing account.

**Step 6:** On every other computer: **Settings → Server**. Turn host mode **off** if it was on, paste the new host's address, and click **Connect**.

---

## 12. Troubleshooting

**"command not found: devtime-update"**: open a new Terminal window and try again, or run `bash ~/devtime/scripts/install.sh`.

**The install stopped with an error**: copy everything from Terminal and send it to Bob (or paste it to Claude).

**I can't see the tray icon (Linux)**: your bar needs a system tray. On Hyprland with Waybar, see step 4 of [Hyprland setup](#10-hyprland-setup). You can always open the window by running `devtime` or from your app launcher.

**Can't connect to the host**: check that the host computer is on, Devtime is open (or in the menu bar) there, and Tailscale is connected on both computers. The status bar at the bottom of Devtime shows **Offline** until it reconnects. Your time is saved in the meantime and uploads automatically.

**Idle detection says "not available" (Linux)**: run `devtime --check-idle`. On X11 desktops, make sure `xprintidle` is installed. Wayland desktops other than Hyprland, Sway, KDE and GNOME 47+ may not support it yet.

**No reminder notifications (Linux)**: you need a notification daemon. Hyprland setups usually have `mako`, `dunst` or `swaync`; if none is running, install one (Arch: `sudo pacman -S --needed mako`) and add `exec-once = mako` to your Hyprland config.

**Uninstall (Mac)**: drag Devtime from Applications to the Trash. To also delete all your data:

```
rm -rf ~/devtime ~/.local/bin/devtime ~/.local/bin/devtime-update ~/Library/Application\ Support/dev.robertkent.devtime
```

**Uninstall (Linux)**: to also delete all your data:

```
pkill -x devtime; rm -rf ~/devtime ~/.local/bin/devtime ~/.local/bin/devtime-update ~/.local/share/applications/devtime.desktop ~/.local/share/dev.robertkent.devtime
```

---

## 13. For developers

```
server/      Rust sync server (axum + SQLite). Runs inside the app (host mode) or on its own.
web/         The UI (React + TypeScript + Vite). Used by the desktop app and served to browsers.
src-tauri/   Desktop shell (Tauri 2): idle/focus detection, tray menu, hotkey, autostart, notifications, host mode.
scripts/     install.sh: installs prerequisites, pulls, builds, installs. Also the updater.
```

- Live-reload dev mode: `cd ~/devtime && npm run dev`
- Server only, without a window (e.g. on an always-on Linux box): `cd ~/devtime && cargo run --release -p devtime-server -- --port 7420 --data ~/devtime-data`
- Command-line flags for the app: `devtime --toggle` (start/stop the timer in the running app), `devtime --hidden` (start in the tray), `devtime --check-idle` (test idle/focus detection).
- Releasing an update: bump `version` in `package.json`, `web/package.json` and `src-tauri/tauri.conf.json`, commit, and push to `main`. Everyone gets it the next time they run `devtime-update`.
