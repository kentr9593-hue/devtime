# Logbook

**Devtime is now Logbook.** If you already have Devtime, just update: your tracked time, settings and login carry over, the old app is removed, and the `devtime` and `devtime-update` commands (and your keybinds) keep working.

A time tracker for people who make or study things on a computer. It started for game dev (**code, art, audio, design, testing and planning**) and has presets for video recording, school and gaming. It records what you worked on (your notes, plus your GitHub commits), shared task lists, stats, and who on your team is working right now.

Everything stays on your own computers. One computer is the **host** and keeps the data; everyone else connects to it over Tailscale (free). There are no servers to rent and no accounts on any website.

**How to use these instructions:** every grey box is one step. Click into it, copy all of it, paste it into Terminal (PowerShell on Windows), press Enter, and wait until it finishes before moving to the next box. If it asks for a password, type your computer's login password. The letters won't show while you type, which is normal.

---

## Contents

1. [Install on Mac or Linux (one command)](#1-install-on-mac-or-linux)
2. [Install on Windows](#2-install-on-windows)
3. [Install step by step, Mac](#3-install-step-by-step-mac) (builds from source)
4. [Install step by step, Linux](#4-install-step-by-step-linux) (builds from source: Arch, Ubuntu/Mint/Pop!_OS, Fedora)
5. [First launch: host or join](#5-first-launch)
6. [Connecting with friends: Tailscale](#6-connecting-with-friends-tailscale)
7. [Updating](#7-updating)
8. [How to use it](#8-how-to-use-it)
9. [Task lists you can import](#9-task-list-format)
10. [Auto notes from GitHub](#10-auto-notes-from-github)
11. [Hyprland setup](#11-hyprland-setup)
12. [Moving the host to another computer](#12-moving-the-host-to-another-computer)
13. [Unity](#13-unity): the Unity package, and bug reports from playtesters
14. [Instant replay clips](#14-instant-replay-clips)
15. [Troubleshooting](#15-troubleshooting)
16. [For developers](#16-for-developers)

---

## 1. Install on Mac or Linux

This one command downloads the finished app, installs it, and opens it. It works on **Mac** and on **Arch, Ubuntu, Linux Mint, Pop!_OS, Debian and Fedora**.

**Open Terminal:**
- Mac: press `Cmd + Space`, type `Terminal`, press Enter.
- Linux: press `Ctrl + Alt + T`, or search your apps for "Terminal". (Hyprland: use your terminal keybind, often `Super + Enter` or `Super + Q`.)

**Paste this and press Enter:**

```
{ curl -fsSL https://raw.githubusercontent.com/kentr9593-hue/logbook/main/scripts/install.sh || curl -fsSL https://raw.githubusercontent.com/kentr9593-hue/devtime/main/scripts/install.sh; } | bash
```

- It takes under a minute. On Linux it may ask for your password once to install a few system libraries the app uses.
- **Already have an older version (zip or built from source)?** Just run the command above. It replaces the app. Your tracked time isn't stored with the app, so nothing is lost.
- When it says **Done!**, Logbook opens. Go to [First launch](#5-first-launch).

The step-by-step instructions further down **build Logbook from its source code** instead, which takes 10–20 minutes the first time. You only need them if you want to change the code yourself, or if the command above can't find a download for your computer (it then builds from source on its own).

---

## 2. Install on Windows

**Step 1: Open PowerShell.** Press the Windows key, type `PowerShell`, and press Enter. (You don't need "Run as administrator".)

**Step 2: Paste this and press Enter.** It downloads the newest Logbook installer and opens it.

```
$f="$env:TEMP\Logbook-setup.exe"; try { irm https://github.com/kentr9593-hue/logbook/releases/latest/download/Logbook-setup.exe -OutFile $f -ErrorAction Stop } catch { irm https://github.com/kentr9593-hue/devtime/releases/latest/download/Logbook-setup.exe -OutFile $f }; Start-Process $f
```

**Step 3:** Click through the installer (**Next** → **Install** → **Finish**). Logbook opens, and its icon appears in the taskbar tray (click the **^** arrow next to the clock if you don't see it).

- If Windows shows **"Windows protected your PC"**, click **More info** → **Run anyway**. It shows that because the app isn't signed with a paid Microsoft certificate.
- You can also download `Logbook-setup.exe` by hand from https://github.com/kentr9593-hue/devtime/releases and double-click it.

Then go to [First launch](#5-first-launch).

---

## 3. Install step by step: Mac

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

**Step 4: Download Logbook.** (If you have an old `devtime` folder from a zip, this first moves it to `devtime-old`.)

```
cd ~ && { [ -d ~/devtime ] && [ ! -d ~/devtime/.git ] && mv ~/devtime ~/devtime-old; true; } && { git clone https://github.com/kentr9593-hue/logbook.git devtime || git clone https://github.com/kentr9593-hue/devtime.git; } && cd ~/devtime && ls
```

**Step 5: Build and install it.** This takes 5–10 minutes the first time, and Logbook opens when it's done.

```
bash ~/devtime/scripts/install.sh --source
```

**Step 6:** Continue to [First launch](#5-first-launch).

---

## 4. Install step by step: Linux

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

**Step 4: Download Logbook.**

```
cd ~ && { git clone https://github.com/kentr9593-hue/logbook.git devtime || git clone https://github.com/kentr9593-hue/devtime.git; } && cd ~/devtime && ls
```

**Step 5: Build and install it.** It shows up in your app launcher as **Logbook**, and you can also start it by typing `logbook`.

```
bash ~/devtime/scripts/install.sh --source
```

**Step 6:** If you use **Hyprland**, also do the [Hyprland setup](#11-hyprland-setup). Then continue to [First launch](#5-first-launch).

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

**Step 4: Download Logbook.**

```
cd ~ && { git clone https://github.com/kentr9593-hue/logbook.git devtime || git clone https://github.com/kentr9593-hue/devtime.git; } && cd ~/devtime && ls
```

**Step 5: Build and install it.**

```
bash ~/devtime/scripts/install.sh --source
```

**Step 6:** Continue to [First launch](#5-first-launch).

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

**Step 4: Download Logbook.**

```
cd ~ && { git clone https://github.com/kentr9593-hue/logbook.git devtime || git clone https://github.com/kentr9593-hue/devtime.git; } && cd ~/devtime && ls
```

**Step 5: Build and install it.**

```
bash ~/devtime/scripts/install.sh --source
```

**Step 6:** Continue to [First launch](#5-first-launch).

---

## 5. First launch

When Logbook opens, it asks where your data should live:

- **This computer hosts**: pick this on the computer that keeps everyone's data (Bob's). Then click **Sign up** and make an account (passwords need at least 8 characters). The first account becomes the admin.
  - Mac: if it asks to "accept incoming network connections", click **Allow**. Windows: if the firewall asks, click **Allow access**. That's what lets your friends connect.
- **Join a server**: pick this on everyone else's computer. Paste the host's address (the host finds it in **Settings → Server**, with a **Copy** button; it looks like `http://100.101.102.103:7420`). Then **Sign up**.

After a friend signs up, the host adds them: **Team & projects** (people icon) → type their username → **Add**.

**Closing sign-ups.** Once everyone has an account, the admin can turn off **Settings → Server → New accounts** so nobody else can sign up. Turn it on again for a minute when a new teammate joins.

> No install at all? Anyone can also open the host's address in a web browser, including on a phone (with Tailscale on it), and use Logbook there. The browser version only has manual start/stop; auto tracking needs the desktop app.

**If something extra is needed.** When Logbook needs another program to work on your computer (for example Tailscale, or a notification service on Hyprland), the Settings page shows a **Needs …** box. It says what the program does, links to its official page, and gives the install command for your system with a **Copy** button.

---

## 6. Connecting with friends: Tailscale

Tailscale is a free app (from the company Tailscale, https://tailscale.com) that links your computers together securely, even in different houses. There's no router setup. Install it on **every** computer that uses Logbook and sign in with the same kind of account (Google, GitHub, etc.). Logbook's **Settings → Server** page also shows the right command for your computer.

**Mac:** download it from https://tailscale.com/download/mac, open it, and sign in from the menu bar icon.

**Windows** (in PowerShell; or download it from https://tailscale.com/download/windows):

```
winget install -e --id Tailscale.Tailscale
```

**Arch Linux:**

```
sudo pacman -S --needed tailscale && sudo systemctl enable --now tailscaled && sudo tailscale up
```

**Ubuntu / Mint / Pop!_OS / Debian / Fedora:**

```
curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up
```

On Linux the last command prints a link. Open it in your browser to sign in. On Mac and Windows, sign in from the Tailscale icon.

**Only over Tailscale.** For safety, the host only accepts connections from its own computer and over Tailscale. Someone on the same Wi-Fi or dorm network can't connect without Tailscale, even if they know the address.

**Letting a friend in:** the host goes to https://login.tailscale.com/admin/machines, clicks the **⋯** next to their computer, picks **Share…**, and sends the link to their friend. After the friend accepts, the address in **Settings → Server** works for them.

---

## 7. Updating

**The easy way:** when a new version is out, Logbook shows a notification and an **Update to …** button in its bottom bar (also in **Settings → About**). Click it. Logbook closes and reopens on the new version a few seconds later, and a running timer keeps going. On Windows, the installer opens; click through it.

Updates come from the newest release on GitHub, and Logbook checks each download against the release's checksum list before installing it, so a damaged or changed download is never installed.

If the button doesn't work, update by hand:

**Mac and Linux:** open Terminal and run:

```
logbook-update
```

If it says `command not found` (for example, right after the first install), use the full version instead:

```
{ curl -fsSL https://raw.githubusercontent.com/kentr9593-hue/logbook/main/scripts/install.sh || curl -fsSL https://raw.githubusercontent.com/kentr9593-hue/devtime/main/scripts/install.sh; } | bash
```

**Windows:** open PowerShell and run the install command again:

```
$f="$env:TEMP\Logbook-setup.exe"; try { irm https://github.com/kentr9593-hue/logbook/releases/latest/download/Logbook-setup.exe -OutFile $f -ErrorAction Stop } catch { irm https://github.com/kentr9593-hue/devtime/releases/latest/download/Logbook-setup.exe -OutFile $f }; Start-Process $f
```

The update command is also in Logbook under **Settings → About**, with a **Copy** button. It downloads the newest version and reopens Logbook, usually in a few seconds. Your tracked time, tasks and settings are kept; they're stored separately from the app. If you're the host, everyone else syncs again as soon as your Logbook reopens.

---

## 8. How to use it

### The menu bar / tray icon
Click the Logbook icon in the menu bar (Mac) or system tray (Linux, Windows). From there you can:
- See what's running (the top line, e.g. `● 0:42:13 Code`)
- **Start / Stop tracking**
- **Working on**: switch category (Code, Art…). If the timer is running, your time from that moment counts as the new category.
- **Task**: switch which task the time goes to
- **Auto tracking**: change mode (Off / Idle / Focus app), turn **Switch category by app** on or off, and set the idle timeout
- **Open Logbook** / **Quit Logbook**

On Mac, the running time also shows next to the icon (`0:42:13 Code`). Closing the window doesn't stop tracking; the app keeps running in the menu bar. Use **Quit Logbook** to fully close it (that also stops the timer).

### Auto tracking modes
| Mode | What it does |
|---|---|
| **Off** | You start and stop the timer yourself. |
| **Idle** (default) | Pauses after a few minutes with no keyboard or mouse use (you pick how many; default 5) and cuts that time out. When you come back it can **ask you**, **resume**, or **stay paused**. "Ask" includes *"I was still working, count the break"* for when you were sketching on paper or thinking. |
| **Focus app** | Starts and stops on its own based on which app is in front, and picks the category from it (Unity / VS Code → Code, Aseprite / Blender → Art…). Edit the list in **Settings → Focus apps**. A quick look at Discord won't pause it (60-second grace period). |

**Switch category by app** (Settings → Tracking, or the tray's Auto tracking menu) works with **Off** and **Idle** too. You still start and stop the timer the way you normally do, but while it's running, the category follows the app you're in, using the same Focus apps list. Go from Unity to Aseprite and your time switches from Code to Art.
- An app has to stay in front for a bit before the category changes (30 seconds by default; change it under **Switch after**). That way, passing the mouse over a window on Hyprland doesn't switch anything. The new category counts from the moment you opened the app.
- Browsers, Discord and other apps that aren't in the list keep whatever category you were on.
- If you pick a category yourself, it stays until you move to a different kind of app.
- Starting the timer while you're in a listed app starts it in that app's category.

**More automatic options** (Settings → Tracking, desktop app):
- **Switch project by window:** when a work app's window title names one of your projects, Logbook switches to it. For example, VS Code showing `MiningLaser.cs - Asteroid-Miner` switches to Asteroid Miner. It matches the project's name, its folder's name, and any extra words you add, ignoring spaces, dashes and capitals. A running session is split so each part counts for the right project. It uses the same **Switch after** delay. Browser tabs never count.
- **Task from git branch:** when you check out a branch like `feature/mining-laser` or `12-mining-laser`, the task "Mining laser" is picked. Branches like `main` leave your task alone, and picking a task yourself sticks until you switch branches.
- **Note open scenes and files:** each session in the Devlog lists the scenes and files you had open in work apps, like `SampleScene (scene), MiningLaser.cs, ship.aseprite`. They come from window titles only, and the AI summary uses them too.

Both need to know where each project lives: **Settings → Projects** has a folder box per project (for example `~/Asteroid-Miner`). It shows whether the folder was found and which branch is checked out, plus an optional box for extra window words. These settings are per computer.

If the computer goes to sleep or Logbook is closed while tracking, the session ends at the last moment Logbook saw you.

### More features
- **Start/stop hotkey:** `Cmd + Option + Shift + T` (Mac) or `Ctrl + Alt + Shift + T` (Windows, Linux X11). You can change it in **Settings → Tracking → Desktop**. On Hyprland and other Wayland desktops, see [Hyprland setup](#11-hyprland-setup).
- **Open at login:** **Settings → Tracking → Desktop**. Logbook starts hidden in the menu bar. (Hyprland: see [Hyprland setup](#11-hyprland-setup).)
- **Reminders:** a notification if you've been working in Unity/Aseprite/etc. for 5 minutes without the timer running, and a break nudge after 90 minutes straight. You can change both or turn them off in **Settings → Tracking → Reminders**.
- **Tasks** (checklist icon): to do / in progress / done, each with a number like **#12**, with time per task and optional estimates (click the time on a card to set one, like `4h` or `90m`). Typing `~3h` at the end of a new task sets its estimate. **Import list** adds many tasks at once; see the next section.
- **Devlog** (clock icon): every session with notes, commits and the files you had open. **CSV** exports it. **Weekly** writes up the week (hours, finished tasks, what got built, files you worked in) as Markdown you can copy or save. With an Anthropic key set, **Rewrite with AI** turns it into a friendlier devlog post. Switch to **Timeline** to see each day as a bar per person. On your own row you can:
  - drag the edge of a block to fix when it started or ended (for example, if you forgot to stop the timer)
  - click a block to edit it
  - drag across empty space to add time you forgot to track
- **Stats** (chart icon): hours per day by category, code vs art split, goals, personal bests, activity calendar, top tasks, team totals (more below in [Goals, Wrapped and sharing](#goals-wrapped-and-sharing)). It also shows:
  - **Estimates vs. actual:** how long finished tasks really took compared to your estimates, overall and per category
  - **Best hours:** which weekdays and times of day you get the most done, from the last 8 weeks
- **Milestones** (Tasks page): group tasks into goals like "Vertical slice", each with an optional due date. Every milestone shows a progress bar (tasks done, time spent vs. estimates, days left). Click one to see only its tasks, and pick a task's milestone from the small menu on its card. In an imported list, a heading like `## Milestone: Vertical slice` puts the tasks under it into that milestone.
- **Pomodoro** (Settings → Tracking, off by default): work in focus blocks (25 min) with breaks (5 min, and a 15-minute break after every 4th block; all adjustable). The Timer page and tray show a 🍅/☕ countdown with a **Break now / Skip break** button, and you get a notification at each switch. With **Pause the timer during breaks** on, breaks don't count as work time and the timer starts again by itself.
- **Discord** (Settings → Discord, set up by the project owner): posts to a Discord channel when someone starts working and when they stop (with their time per category), plus a daily summary at an hour you pick. Short breaks and switching categories don't count as stopping. The host computer sends these, so it has to be on. To get the webhook link, right-click your channel in Discord → **Edit Channel** → **Integrations** → **Webhooks** → **New Webhook** → **Copy Webhook URL**, then paste it in Logbook and click **Send test**.
- **Team & projects** (people icon): who's working right now, project members, and multiple projects.
- **Settings → Appearance:** dark/light, accent color, timer font, size.
- **Timelapse** (Settings → Tracking, off by default): a screenshot every 60 seconds (you choose) while the timer runs and a work app is in front, never in a browser or while you're away. Each day becomes a short video with **Make video**. The bottom bar shows **● Timelapse** while it's taking screenshots, and everything stays on your computer. It needs `grim` (Hyprland/Sway) or `scrot` (X11) for screenshots and `ffmpeg` for videos; Logbook shows the install command if one is missing. On a Mac, allow Screen Recording for Logbook when asked. Each day can also become a **vertical (9:16) video** for Shorts, Reels and TikTok: **Make vertical** next to the day. **Blurred background** (the default) shows the whole screen in the middle over a blurred copy of itself; **Crop** cuts out the middle of the screen instead.
- **TODO comments become tasks** (Settings → Projects, on by default once the project's folder is set): `// TODO: tune laser overheating`, `FIXME`, `HACK` and `BUG` comments in your code show up as tasks with their file and line (FIXME and BUG under Testing). Delete the comment and the task is marked done. It checks every 3 minutes, or click **Scan now**. A TODO task you delete in Logbook isn't added back.
- **Patch notes** (Devlog → **Patch notes**): finished tasks since a date (optionally one milestone, optionally with commits), grouped into New & improved / Fixes / Design & balance / Art & audio, formatted for **Steam** (BBCode), **itch.io / GitHub** (Markdown) or plain text. With an Anthropic key set, **Make it player-friendly** rewrites them for players.
- **Time per branch and per commit:** sessions remember the git branch you were on (Stats → **By branch**), and commit lists in the devlog show how long each commit took, like `• Add laser VFX #6 (35m)`.
- **Art export reminders:** Settings → Projects lists `.aseprite` / `.psd` / `.kra` / `.blend` files that changed after their newest exported `.png` / `.gif` / `.fbx` (matched by name, e.g. `ship_idle.aseprite` → `ship_idle_sheet.png`). While you track Art, you get a notification when a file you just edited needs re-exporting.
- **Report a bug** (🐞 button at the top of the window): describe what went wrong. Logbook attaches the app version, your system, which features are on, and recent errors (never passwords, tokens or keys) and sends it to the host. The host's admin sees everyone's reports in **Settings → Bug reports**, where **Copy for Claude** copies a report ready to paste into a chat to get it fixed. If the project has Discord set up, a 🐞 message is posted there too.
- **Ship-date forecast** (Tasks → milestone cards, Stats → **Milestones: burn-up**): from how many tasks got finished in the last 2 weeks, each milestone shows "On pace for Dec 11" (red when that's after its due date) and how many tasks were added since it started. The burn-up chart shows scope (dashed line) against done (filled), so scope creep is easy to spot.
- **Game jam mode** (Timer → **Start a game jam**): pick 48 hours, 72 hours, a week or an end time. You get a big countdown, a box for the theme, how much time the team has put in, and notifications at 24h, 6h, 1h and 15 minutes left. **Summary** makes a Markdown write-up (time per person and category, tasks done) for your jam page or devlog.
- **Design doc progress** (Stats → **Design doc**): reads the Obsidian notes in the project folder that have `status:` in their frontmatter (like `status: draft`), the same field the Design Status base uses. Shows how many pages are done, progress per `type:` (mechanic, world…), the word count and recently edited pages. Templates are skipped.
- **Discord bug reports → tasks** (Settings → Discord, project owner): every new message in a channel you pick (like #bug-reports), including playtesters' F8 reports from the game, becomes a Testing task marked **From Discord**. 👍 reactions show as votes on the task, and finishing the task makes Logbook reply "✅ Fixed (task #8)" to the report. It needs a free Discord bot; the steps are in Logbook with links. Replies to a report don't make new tasks.
- **Unity:** a Unity package makes play mode count as Testing and records compile/reload waits, builds, console errors, and the scenes and assets you worked on. It also includes an in-game bug report window for playtesters. See [Unity](#13-unity).
- **Instant replay clips:** keep the last 30–120 seconds of your screen and save them with a key press, then trim, make a vertical or GIF version, or post to Discord. See [Instant replay clips](#14-instant-replay-clips).
- **Backups (host only):** the host saves a copy of everyone's data once a day and keeps the last 7. They're in a `backups` folder next to `devtime.db`. **Settings → Server → Backups** has **Back up now**, **Open folder**, and **Restore** for each copy. Before restoring, Logbook saves a copy of the current data, so you can undo a restore by restoring that copy. Everyone's Logbook picks up the restored data within a few seconds.

---

### Goals, Wrapped and sharing

**Goals** (Stats → Goals). Your weekly hours goal is the first one. **Add goal** makes more for the project you're on: hours a **day**, **week** or **month**, for any work or for one category ("4h of art a week"). Each goal has a progress bar, and the desktop app sends a notification the first time you reach it each day/week/month. Only you see your goals.

**Streaks and personal bests** (Stats → Personal bests): your current and longest streak, best day, best week, this week compared with your usual (your average over the last 8 weeks), and the most tasks finished in a week. A streak day is a day you met your daily goal (one for any work), or tracked 15 minutes or more if you don't have one. Today never breaks a streak; it only counts once it's over. These use the last 120 days.

**Team leaderboard** (Team page, with 2 or more people): everyone ranked by **how much of their own weekly goal** they've done this week. It doesn't show hours, so working the most doesn't win by itself; someone with a 5-hour goal who did 5 hours beats someone at 30 of 40. People without a weekly goal are listed at the bottom as "no goal set". Hide it with **Hide**, or **Settings → Tracking → Team leaderboard**.

**Wrapped** (Stats → **🎁 Wrapped…**): your year as a set of cards: total time, top category, busiest month, your best weekday and hour, longest streak and longest day, top task, tasks finished, Unity builds and play sessions, and the team's year. Use **Next / Back** or the arrow keys. From December 1 to January 31 a banner on Stats opens this year's (close it with **Not now**). You can open this year or any of the four before it. The host adds up the year, so it needs the host to run this version of Logbook.

**Burnout warnings** (on by default). A friendly notification, and a **Take care** note at the top of Stats, when:
- you've tracked more than **10 hours** today,
- you've worked **7 days in a row** without a day off (a day off is under 30 minutes),
- you've tracked time **between midnight and 5 am** on 3 of the last 7 days, or
- this week is over **150%** of your usual and over 20 hours.

Each one notifies at most once a day. Change the numbers, turn single warnings off, or turn them all off in **Settings → Tracking → Burnout warnings**. They're worked out on your computer from your own time only: nobody else sees them and they're never sent anywhere (not even in bug reports).

**Sharing a stats card** (Stats → **Share**, or the last Wrapped card): a picture of your **week**, **month** or **year** in your theme colors, **square** (for posts) or **tall** (for stories, Shorts and Reels). Turn **Show my name** off to leave your name out. **Save** puts it in Logbook's `cards` folder (**Open folder** shows it; in a browser it downloads), **Copy image** copies it to paste anywhere, and **Post to Discord** sends it to the project's channel (when the project has Discord set up).

### Steam wishlists

If your game has a Steam page, Logbook can show how many people have it on their wishlist (Stats → **Steam wishlists**: the total, how many were added yesterday, and a chart). Steam only gives these numbers to the game's developers, so the project owner sets it up once in **Settings → Steam**:

1. Copy your **app ID**: the number in your game's store address, like `store.steampowered.com/app/`**`480`**`/`. Paste it in **Steam app ID** and click **Save**.
2. Go to https://partner.steamgames.com/pub/groups/ (Steamworks → **Users & Permissions** → **Manage Groups**) and click **Create Financial API Group**.
3. Open the new group. Copy its **Web API key**, paste it in **Financial API key**, and click **Save**. Treat it like a password: Logbook keeps it on the host and never shows it again.
4. Optional but safer: on that group page, limit the key to the host computer's internet address.

The host asks Steam every 30 minutes. Steam updates the numbers once a day (for the day before, in GMT), and the first time it fetches every day since your page went up, so a long history takes a few minutes. The total is approximate: it's every wishlist add minus removals, purchases and gifts. Turn on **In the daily Discord summary** to add a line like `💜 Wishlists: 1,234 (+15 yesterday)` to the daily Discord post.

---

### Presets

The first time you open Logbook it asks what you'll use it for. A **preset** names the seven categories, adds apps that switch between them, and shows the tools that fit:

| Preset | Categories |
|---|---|
| Game dev | Code · Art · Audio · Design · Testing · Planning · Other |
| Video recording | Scripting · Recording · Editing · Thumbnails · Setup · Publishing · Other |
| School | Class · Homework · Studying · Reading · Writing · Projects · Other |
| Gaming | Playing · Practice · Streaming · Clips & editing · Setup · Social · Other |
| Custom | You name them |

Each project has its own preset. Change it in **Settings → Projects**; time you already tracked keeps its slot and shows under the new name. Hidden tools can be switched back on in **Settings → Appearance → Tools shown**. (The host needs this version too.)

### Recording markers

Press a key while you record or stream, and afterwards get YouTube chapters and editing notes (**Recordings** page).

- **Drop a marker:** `Ctrl + Alt + M` (Mac `Cmd + Option + M`), the tray menu, or `logbook --marker`. `Ctrl + Alt + Shift + M` (or `logbook --marker-note`) also opens a small box to name it. The time is saved the moment you press the key. Over a full-screen window on Hyprland the box is skipped so your game keeps focus.
- **OBS (exact times):** in OBS, **Tools → WebSocket Server Settings → Enable WebSocket server → Show Connect Info**, copy the password, and paste it in **Settings → Recordings → OBS**. Recordings then start and stop on their own. OBS 30.2+ with Hybrid MP4 can also write the markers into the video as chapters.
- **Other recorders:** press **Start recording** on the Recordings page when you hit record (your first marker also starts one).
- **Afterwards:** rename markers, add notes ("cut this"), then **YouTube chapters** or **Notes** to copy.
- **Screenshots** with each marker are optional (**Settings → Recordings**). Markers and screenshots stay on your computer.

**Hyprland** keys: copy the line in **Settings → Recordings**, or:

```
printf '\nbind = CTRL ALT, M, exec, logbook --marker\nbind = CTRL ALT SHIFT, M, exec, logbook --marker-note\n' >> ~/.config/hypr/hyprland.conf && hyprctl reload
```

### Screen time

The **Screen time** page counts which app is in front, all day, while Logbook is open: a **Week** graph (a bar per day, your daily average and the change from the week before) and a **Day** graph (a bar per hour), your most used apps, focused against "distracting" apps (you choose which), and optional daily limits with a reminder. The graph colours follow your focus app rules in Settings; apps that match none show as Other. Hour-by-hour bars start from when you update. It is **off** until you switch it on. It records app names only (never websites or window titles), stops counting after 2 minutes away from the keyboard, keeps 90 days (you can change that or delete it), and never leaves your computer. It works on Mac, Windows, Hyprland and X11.

### Looks and wording

**Settings → Appearance** has a **Deep sea** theme (navy and gold) next to Dark and Light, and a **Pirate wording** switch (Tasks become Quests, Start becomes Set sail…).

---

## 9. Task list format

**Tasks → Import list**: paste text or open a `.md` / `.txt` file. Claude can write these for you; just ask for "a Logbook task list".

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
| `## Milestone: Vertical slice` | Milestone for the tasks under it (created if it doesn't exist) |

Plain lines and `1.` numbered lists work too. Importing the same list again skips tasks that are already on the board.

---

## 10. Auto notes from GitHub

Logbook can fill in each session's devlog entry from what you actually committed.

1. On github.com, go to your profile picture → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. Give it a name, pick **Only select repositories** → your game's repo, and under **Repository permissions** set **Contents** to **Read-only**. Click **Generate** and copy the token.
3. In Logbook go to **Settings → GitHub & notes**, paste the token, and click **Connect**.
4. Paste your repo link and click **Save**. The project owner only does this once for the whole team.
5. Pick a mode:
   - **Commit list:** about 15 minutes after a session ends, your commits from that time are added to the devlog. It looks at every branch, only your commits, and keeps checking for 3 days in case you push later.
   - **AI summary:** Claude writes a short entry from your commits and note, following instructions you write for the project. This needs an API key from https://console.anthropic.com (pay-as-you-go; a fraction of a cent per summary).

You can also open any session (pencil icon) and click **Commit list** or **AI summary** to do it right away.

**Linking commits to tasks:** put a task's number in a commit message.
- `Add laser beam VFX #12` moves task #12 to **In progress** if it was still To do.
- `Fixes #12: laser overheats` marks it **Done**. `fix`, `fixed`, `closes`, `resolves`, `finished` and `done` work too.
- Write the word before each number: `fixes #3, fixes #4`.

This happens when the commits are picked up for the devlog (about 15 minutes after a session), so auto notes need to be on. The devlog shows task names next to the numbers. If your repo uses GitHub Issues, note that GitHub also links `#12` to issue 12.

**Task board in Obsidian:** in **Settings → Projects**, set the project's folder, then click **Find** next to **Task board file** and pick your Kanban board (for example `Docs/GDD/09 Tasks/Board.md`). Logbook then keeps them in step every 20 seconds:
- New cards become tasks. `#art` on a card sets the category and `~2h` sets an estimate.
- Moving a card between **Backlog / Doing / Done** moves the task.
- Finishing or starting a task in Logbook moves its card on the board.
- A task you delete in Logbook isn't added back from the board.

It only writes to the board file, never to anything else, and it waits if you're editing the board in Obsidian at that moment.

---

## 11. Hyprland setup

Hyprland doesn't let apps make their own global hotkeys or start at login, so two lines go in your Hyprland config. You also need a tray in your bar to see the Logbook icon.

**Step 1: Add the start/stop key and start-at-login.** This adds the two lines to the end of your Hyprland config (only if they aren't there yet) and reloads it. After that, `Super + Alt + T` starts/stops the timer and Logbook starts hidden when you log in. The same command is in Logbook under **Settings → Tracking → Desktop**, with a **Copy** button.

```
grep -qs 'logbook --toggle' ~/.config/hypr/hyprland.conf || printf '\nbind = SUPER ALT, T, exec, logbook --toggle\nexec-once = logbook --hidden\n' >> ~/.config/hypr/hyprland.conf; hyprctl reload
```

**Step 2: Make sure your bar has a tray.** If you can see other app icons (Discord, Steam…) in your bar, you're done. If not and you use Waybar, open its config:

```
nano ~/.config/waybar/config.jsonc
```

Find the line that starts with `"modules-right": [` and add `"tray",` right after the `[`. Save (`Ctrl + O`, Enter, `Ctrl + X`), then restart Waybar:

```
pkill waybar; hyprctl dispatch exec waybar
```

(If that file doesn't exist, your Waybar config may be `~/.config/waybar/config` instead; use that name in the `nano` step.)

**Step 3: Notifications.** Reminders need a notification service, which Hyprland doesn't include. If you don't have one (`mako`, `dunst` and `swaync` are common), Logbook shows a **Needs mako** box under **Settings → Tracking → Reminders** with the install command. On Arch it's:

```
sudo pacman -S --needed mako && hyprctl dispatch exec mako; grep -qs '^exec-once = mako' ~/.config/hypr/hyprland.conf || echo 'exec-once = mako' >> ~/.config/hypr/hyprland.conf
```

([mako](https://github.com/emersion/mako) is a small open-source program that draws pop-up notifications on Wayland.)

**Tip:** Hyprland focuses whatever window your mouse is over, so use **Idle** mode with **Switch category by app** turned on rather than Focus app mode.

**Check that idle detection works.** This prints what Logbook sees for 30 seconds; stop touching the mouse and watch the idle number count up:

```
logbook --check-idle
```

---

## 12. Moving the host to another computer

Everything is in one file, `devtime.db`.

**Step 1:** On the old host, quit Logbook (menu bar / tray icon → **Quit Logbook**).

**Step 2:** Copy the data file to your Desktop. (Want the older copies too? The `backups` folder next to it holds the daily backups; copy it along if you like.)

On a Mac host:

```
cp ~/Library/Application\ Support/dev.robertkent.devtime/devtime.db ~/Desktop/devtime.db
```

On a Linux host:

```
cp ~/.local/share/dev.robertkent.devtime/devtime.db ~/Desktop/devtime.db
```

On a Windows host (PowerShell):

```
Copy-Item "$env:APPDATA\dev.robertkent.devtime\devtime.db" "$HOME\Desktop\devtime.db"
```

**Step 3:** Move `devtime.db` to the new computer (USB stick, Google Drive, Discord…) and put it in your Downloads folder.

**Step 4:** On the new computer, install Logbook but don't open it yet (or quit it). Then put the file in place.

New host is Linux:

```
pkill -x logbook; mkdir -p ~/.local/share/dev.robertkent.devtime && cp ~/Downloads/devtime.db ~/.local/share/dev.robertkent.devtime/devtime.db
```

New host is a Mac:

```
mkdir -p ~/Library/Application\ Support/dev.robertkent.devtime && cp ~/Downloads/devtime.db ~/Library/Application\ Support/dev.robertkent.devtime/devtime.db
```

New host is Windows (PowerShell):

```
New-Item -ItemType Directory -Force "$env:APPDATA\dev.robertkent.devtime" | Out-Null; Copy-Item "$HOME\Downloads\devtime.db" "$env:APPDATA\dev.robertkent.devtime\devtime.db"
```

**Step 5:** Open Logbook on the new computer, pick **This computer hosts**, and **Log in** with your existing account.

**Step 6:** On every other computer: **Settings → Server**. Turn host mode **off** if it was on, paste the new host's address, and click **Connect**.

---

## 13. Unity

### The Logbook package (for you and your team)

A small Unity package that tells Logbook what the editor is doing:
- **Play mode counts as Testing.** While the game runs in the editor, the timer switches to Testing, and back when you stop. The bottom bar shows **▶ Play mode**.
- **Waiting on Unity:** how long compiling scripts, domain reloads and entering play mode take (Stats → **Unity**). If domain reloads take the most time, Stats tells you about Unity's "Enter Play Mode Settings", which make entering play mode much faster.
- **Builds:** platform, result, size and how long each build took. Builds show up in the Devlog, Stats shows the size history (`142.0 MB · +7.5 MB`), you get a notification when a build finishes, and the project's Discord channel gets "📦 Bob built Asteroid Miner for Windows: 142 MB in 3m" (Settings → Unity → **Post builds to Discord**).
- **Console errors and warnings** per day, and **the scene and assets** you worked on go into the session's "worked on" list.

It only talks to the Logbook app on the same computer (`127.0.0.1`, using a random key Logbook saves in its app data folder) and doesn't change your project or your game builds.

**Install it (once per Unity project):**
1. Open your project in Unity and go to **Window → Package Manager**.
2. Click **+** (top left) → **Add package from git URL…**
3. Paste this link and click **Add**:

```
https://github.com/kentr9593-hue/devtime.git?path=/unity/com.devtime.bridge
```

4. Wait for Unity to finish importing. In Logbook, **Settings → Unity** now says **Connected**. (Unity needs Git installed for git links; it is if you use the `git` command or GitHub Desktop.)

**Edit → Preferences → Logbook** in Unity shows the connection and lets you pause it. To update the package later: Package Manager → **Logbook Bridge** → **Update**.

### Bug reports from playtesters

The package also includes **Logbook Bug Reporter**, a component you put **in your game**. Playtesters don't need Logbook or an account. When a playtester presses **F8**, a small window opens over the game. They type what went wrong (and their name if they want) and click **Send**. The report goes to a Discord channel with:
- a screenshot of the game from right before the window opened
- the scene, the game version, platform, graphics card, resolution and FPS
- the last 50 console messages as `log.txt` (errors with their stack traces)

**Set it up:**
1. In Discord, make a channel for reports (for example #bug-reports). Right-click it → **Edit Channel** → **Integrations** → **Webhooks** → **New Webhook** → **Copy Webhook URL**.
2. Install the Logbook package in your Unity project (steps above).
3. In your first scene, right-click in the Hierarchy → **Create Empty**, name it "Bug Reporter", then **Add Component** → **Logbook Bug Reporter**.
4. Paste the webhook link into **Webhook Url**. Options on the component:
   - **Key**: which key opens the window (F8)
   - **Include Screenshot**: on by default
   - **Pause While Open**: freezes the game while they type
   - **Only In Development Builds**: leave it out of public releases
   - **Log Lines**: how many console lines to attach
5. Build the game and send it to playtesters. It keeps working when scenes change. To open it from your own pause menu button instead, call `DevtimeBugReporter.Instance.Open()`.

It works with both Unity input systems (the old Input Manager and the new Input System package).

**Heads up:** the webhook link is inside the game's files, so someone who digs through them could post to that channel. Use a channel that's only for reports. If it ever gets spammed, delete the webhook in Discord and make a new one.

---

## 14. Instant replay clips

Like the replay button on a console. With **Settings → Clips** on, Logbook keeps the last 30, 60, 90 or 120 seconds of your screen in memory. When something cool or broken happens, save them with:
- the clip key: `Ctrl + Alt + Shift + C` (`Cmd + Option + Shift + C` on Mac), or `Super + Alt + C` on Hyprland after the setup command below
- **Clip that** in the tray menu
- the **● Clip that** button in the bottom bar

Nothing is saved until you clip. Clips are in **Devlog → Clips**, and each one is added to the session you were tracking. For each clip you can:
- **Play** it, or set a start and end time and **Save cut** to trim it
- make a **Vertical** (9:16, 1080×1920) version for TikTok, Shorts or Reels, or a small looping **GIF**
- post it to the project's **Discord** channel (up to 10 MB; any team member can, without seeing the webhook link)
- turn it into a bug **Task**

What it uses:
- **Linux:** [GPU Screen Recorder](https://git.dec05eba.com/gpu-screen-recorder/about/), a free open-source recorder that uses your graphics card, so it barely costs any performance. It works on Hyprland and X11 with NVIDIA, AMD and Intel. On Arch: `sudo pacman -S --needed gpu-screen-recorder`. Logbook shows a **Needs GPU Screen Recorder** box with the command if it's missing. Options: **Ask which screen to record** (use the desktop's screen-share window instead of the whole screen) and **Computer sound**.
- **Windows and Mac:** [FFmpeg](https://ffmpeg.org/download.html) records the main screen without sound. It uses the processor, so turn Clips off on slower computers when you don't need it. Windows: `winget install -e --id Gyan.FFmpeg`. Mac: `brew install ffmpeg`, then allow Screen Recording for Logbook when asked.
- Trimming, vertical and GIF use FFmpeg on every system.

**Hyprland clip key:** this adds one line to your Hyprland config (only if it isn't there yet) and reloads it. After that, `Super + Alt + C` saves a clip. The same command is in **Settings → Clips**.

```
grep -qs 'logbook --clip' ~/.config/hypr/hyprland.conf || printf '\nbind = SUPER ALT, C, exec, logbook --clip\n' >> ~/.config/hypr/hyprland.conf; hyprctl reload
```

---

## 15. Troubleshooting

**OBS won't connect**: check OBS is open, its WebSocket server is enabled, and the password matches **Show Connect Info** (resetting it in OBS changes it).

**Screen time says it can't be counted here**: some Linux desktops (Wayland other than Hyprland) don't let apps see which window is in front.

**Two copies after updating** (a Devtime and a Logbook, or Devtime still opening): quit Devtime from its tray icon, then open Logbook. Its first start turns off Devtime's open-at-login entry. On Windows you can then remove "Devtime" in Windows Settings → Apps; if it asks whether to delete app data, leave that **unticked** (Logbook uses the same data). Don't use Devtime's own **Uninstall** button inside the app: it deletes your data.

**"command not found: logbook-update"**: open a new Terminal window and try again, or run `{ curl -fsSL https://raw.githubusercontent.com/kentr9593-hue/logbook/main/scripts/install.sh || curl -fsSL https://raw.githubusercontent.com/kentr9593-hue/devtime/main/scripts/install.sh; } | bash`.

**"This server only accepts connections over Tailscale"**: you're connecting over Wi-Fi or a local network. Turn on Tailscale on both computers and use the host's `100.x.x.x` address from **Settings → Server**.

**"Too many wrong passwords; try again in … seconds"**: after 5 wrong passwords in a row, that account waits a little before the next try (30 seconds, doubling up to 15 minutes). Wait, then type it carefully.

**"Sign-ups are closed on this server"**: ask the host to turn on **Settings → Server → New accounts** while you sign up.

**Settings → Steam says "Steam refused the key"**: the key needs to come from a **Financial API Group** (a normal Steam Web API key won't work). If you limited the key to certain internet addresses, add the host computer's address on the group page.

**Settings → Steam says "Steam doesn't know that app ID"**: check the number in your store page address, and that the key's Steamworks account owns that game.

**No wishlist numbers yet**: Steam only has numbers for days that are over (GMT), and the first fetch can take a few minutes for an older store page. The host has to be running for the numbers to update.

**"N not saved" in the bottom bar**: the server refused some tracked time (for example, you were removed from that project). **Settings → Server** lists each one with the reason, so you can add the time again in History.

**The install stopped with an error**: copy everything from Terminal and send it to Bob (or paste it to Claude).

**I can't see the tray icon (Linux)**: your bar needs a system tray. On Hyprland with Waybar, see step 2 of [Hyprland setup](#11-hyprland-setup). You can always open the window by running `logbook` or from your app launcher.

**Can't connect to the host**: check that the host computer is on, Logbook is open (or in the menu bar / tray) there, and Tailscale is connected on both computers. The status bar at the bottom of Logbook shows **Offline** until it reconnects. Your time is saved in the meantime and uploads automatically.

**Idle detection says "not available" (Linux)**: open **Settings → Tracking → Detection status**. If a program is missing, a **Needs …** box there has the install command. You can also run `logbook --check-idle`. Wayland desktops other than Hyprland, Sway, KDE and GNOME 47+ may not support it yet.

**Unity says it isn't connected**: make sure Logbook is open (it can be hidden in the tray), then in Unity go to **Edit → Preferences → Logbook** and click **Reconnect**. If Package Manager says it can't add the package, install Git and restart Unity Hub.

**Clips don't record (Linux)**: open **Settings → Clips**; the red line under the switch says why. If GPU Screen Recorder stopped right away, turn on **Ask which screen to record** and pick your screen in the window that opens.

**No reminder notifications (Linux)**: you need a notification service. Logbook shows a **Needs mako** box under **Settings → Tracking → Reminders** if you don't have one; see step 3 of [Hyprland setup](#11-hyprland-setup).

**Uninstall (removes everything)**: in Logbook, go to **Settings → About → Uninstall Logbook…**. It lists every file and folder it will delete, then removes the app and everything it saved: settings, local data, caches, the open-at-login entry, and on Linux the app launcher entry and Logbook's lines in your Hyprland config. Nothing is left behind. If the computer is the host, it warns you first, because that deletes everyone's tracked time (see [Moving the host](#12-moving-the-host-to-another-computer)).
- The code folder `~/devtime` (only there if you built Logbook yourself) is kept unless you tick **Also delete the code folder**.
- Programs you installed separately (Tailscale, mako, xprintidle, GPU Screen Recorder, FFmpeg) stay, since other apps may use them.
- The Unity package stays in your Unity projects. Remove it there with Package Manager → **Logbook Bridge** → **Remove**.

From Terminal instead (Mac and Linux), this shows the list and asks you to type `yes`:

```
logbook --uninstall
```

To delete the code folder too:

```
logbook --uninstall --include-code
```

**Windows:** use **Settings → About → Uninstall Logbook…** in Logbook. If you uninstall from Windows **Settings → Apps** instead, tick **Delete the application data** in the uninstaller so your data folder is removed too.

---

## 16. For developers

```
server/      Rust sync server (axum + SQLite). Runs inside the app (host mode) or on its own.
web/         The UI (React + TypeScript + Vite). Used by the desktop app and served to browsers.
src-tauri/   Desktop shell (Tauri 2): idle/focus detection, tray menu, hotkeys, autostart, notifications, host mode,
             instant replay clips, and the localhost bridge the Unity package talks to.
unity/       The Unity package (com.devtime.bridge): editor bridge + in-game bug reporter.
             After adding a file there, run `python3 scripts/unity-meta.py` (Unity needs a .meta file for each one).
scripts/     install.sh: downloads the finished app (or builds it with --source); also the updater.
             release.sh: publishes a new version.
.github/     release.yml: GitHub builds the Mac, Linux and Windows apps for each release.
```

- Live-reload dev mode: `cd ~/devtime && npm run dev`
- Server only, without a window (e.g. on an always-on Linux box): `cd ~/devtime && cargo run --release -p devtime-server -- --port 7420 --data ~/devtime-data`. It only accepts connections from that computer and over Tailscale; add `--any-network` to allow every network, or `--closed` so only the first account can sign up.
- Command-line flags for the app: `logbook --toggle` (start/stop the timer in the running app), `logbook --clip` (save an instant replay clip), `logbook --hidden` (start in the tray), `logbook --check-idle` (test idle/focus detection), `logbook --uninstall` (remove everything).
- Build and install your own local changes (Mac/Linux): `logbook-update --source`

### Renaming the GitHub repo to `logbook` (once)

1. Publish the first Logbook release from the `devtime` repo as usual, so installed copies find it.
2. On GitHub: the repo → **Settings** → rename it to `logbook`.
3. Check that an old download link still works:

```
curl -sIL https://github.com/kentr9593-hue/devtime/releases/latest/download/Logbook-setup.exe | grep -i "^HTTP\|^location"
```

4. Never create a new repo called `devtime` afterwards (it would break GitHub's redirects).

### Publishing a new version

GitHub builds the finished Mac, Linux and Windows apps for you (the `.github/workflows/release.yml` file). To publish, open Terminal and run:

```
cd ~/devtime && bash scripts/release.sh
```

That bumps the version (0.2.1 → 0.2.2), commits everything you changed, and pushes it with a version tag. GitHub then builds the apps (about 10–15 minutes); you can watch it on the repo's **Actions** tab. When it finishes, the new version appears under **Releases** (`logbook-macos-universal.zip`, `logbook-linux-x86_64.tar.gz` and `Logbook-setup.exe`), and everyone gets it with `logbook-update` (or the PowerShell command on Windows). For a bigger jump, give the version yourself: `bash scripts/release.sh 0.3.0`.
