# Update 9 design: Logbook, presets, pirate wording, Deep sea, recording markers, screen time

Date: 2026-11-30. Status: approaches chosen (categories A, markers C); awaiting the maintainer's approval.

## Intent

Devtime grows from a game-dev time tracker into **Logbook**, a tracker for anyone who makes or studies things on a computer: game devs, people who record videos and streams, students, and gamers. The maintainer is solo and wants many features for different people. Update 9 gives the app its new name, lets each kind of user start with the right setup (a preset), adds two features for the new audiences (recording markers, screen time), and two fun extras (pirate wording, a Deep sea theme).

## Goals

1. **Rename to Logbook** everywhere a person sees the name, without losing anyone's data, settings or login, and with `devtime` still working as a command.
2. **Presets** chosen on first launch and changeable later, per project: Game dev, Video recording, School, Gaming, Custom. A preset sets the project's seven category names, starter focus-app rules, which features are shown first, and wording like "My Game".
3. **Recording markers**: press a key during an OBS recording or stream to drop a timestamp with an automatic or typed label, optionally with a screenshot of the window in front. Afterwards, a Recordings page lists them with notes, and copies YouTube chapters or editing notes.
4. **Screen time**: an all-day, apps-only split of time per app, with focused vs distracting time. Mainly for studying, but useful to anyone.
5. **Pirate wording**: an optional switch that swaps 40–60 key words and short phrases.
6. **Deep sea theme**: navy and gold, next to Dark and Light.

## Non-goals

- No websites in screen time (app names only, never window titles or URLs).
- No more than 7 categories per project, and no free-form category lists (approach A).
- No full translation system. Pirate wording covers key words, not every sentence.
- No recording or video capture by Logbook itself (OBS or another recorder does that; instant replay clips are unchanged).
- Screen time and markers aren't synced to the host.
- Renaming the GitHub repo is not done by this update's code; the maintainer renames it after releasing Update 9 (see "GitHub repo rename").

## Anti-goals (would make it a failure even if it works)

- Anyone losing tracked time, settings, login or unsent sessions because of the rename.
- Two copies of the app installed or starting at login (old Devtime + new Logbook).
- Existing Hyprland binds (`devtime --toggle`, `devtime --clip`, `devtime --hidden`) stopping working.
- Screen time or marker screenshots leaving the computer (host, teammates, bug reports, logs).
- A gamer's marker key or typing box taking focus away from a full-screen game.
- Switching a project's preset losing or deleting past time.

## Constraints

- **Keep the internal app ID** `dev.robertkent.devtime`: it decides the data folder and the saved browser data, so everything carries over. Also keep: localStorage keys (`devtime.*`), `devtime.db` and backup file names (`devtime-…db`, which `backup::Kind::of` requires), `DEVTIME_*` environment variables, crate and module names, the Unity package ID `com.devtime.bridge`, and the Unity bridge file location. The GitHub repo is renamed later by the maintainer (below); the code is made ready for it.
- Server rules from CLAUDE.md: additive schema only, `bump()` on writes, new endpoints called through `optionalApi` so older hosts hide features instead of erroring.
- Category IDs stay `code, art, audio, design, testing, planning, other` in the database and API. Presets only change what's shown.
- User-facing text in the README's plain style. README updated for every feature.
- Mac, Windows and Linux (Hyprland first). Features that can't work on a platform say so.

## Approaches considered

**Categories per preset**

| | How | Trade-off |
|---|---|---|
| **A (picked)** | Keep the 7 category slots; each project stores a preset and optional custom labels; the app (and Discord posts) show the preset's names, colors and icons | Small server change, nothing migrates, older hosts show game-dev names; always 7 categories |
| B | Fully custom categories (any number) in a new table | Flexible, but touches every total, Discord message, Wrapped and goal; much bigger and riskier |

**How markers know the recording time**

| | How | Trade-off |
|---|---|---|
| A | Connect to OBS's built-in WebSocket server | Exact times, recordings appear on their own; OBS only |
| B | A manual "Start recording" button in Logbook | Any recorder; times off by however late you clicked |
| **C (picked)** | Both: OBS when connected, manual otherwise | Works for everyone, exact for OBS users; more work |

The maintainer picked A and C.

## Design

### 1. Rename to Logbook

**Changes:**
- **Product name** `Logbook` in `tauri.conf.json` (`productName`, window title).
- **Program name** `logbook`: the binary, the Linux desktop entry `logbook.desktop`, the icon name, `pkill -x`, the Mac `Logbook.app`, and the Windows `Logbook-setup.exe`. Release assets are renamed to match (`logbook-macos-universal.zip`, `logbook-linux-x86_64.tar.gz`, `Logbook-setup.exe`).
- **All user-facing text:** web UI, tray, notifications, Discord posts (username "Logbook"; "reported a Logbook bug"), server messages, installer and updater output, README, Unity package display names and log prefixes, bug report text, the user agent.
- **Updater:** `logbook-update`, plus `devtime-update` as a shortcut to it.

**The `devtime` command** keeps working: the installer installs `logbook` and makes `devtime` a link to it (Linux/Mac `~/.local/bin/devtime` → `logbook`). Command-line flags are unchanged (`--toggle`, `--clip`, `--hidden`, `--check-idle`, `--uninstall`, new `--marker`). Hyprland lines written by older versions keep working, and new instructions use `logbook`.

**Cleaning up the old app (first run of Logbook, once; remembered in settings):**
- Turn off the old "Devtime" start-at-login entry, so only one copy starts: Mac LaunchAgent, Windows Run key, Linux `~/.config/autostart/Devtime.desktop`. If it was on, turn it on for Logbook.
- Mac: the installer removes `/Applications/Devtime.app` after installing `Logbook.app`.
- Linux: the installer removes `devtime.desktop` and the old icon, and replaces the binary with the link.
- Windows: the new installer installs to the Logbook folder. On first run, if the old per-user Devtime install exists, run its uninstaller silently. The data folder is untouched because it's keyed by the app ID.
- Existing release downloads keep their old names, so the updater in already-installed apps still finds the newest release. **Builder's call:** confirm `install.sh`, `run_update` and `release.yml` handle both old and new asset names for one release cycle (publish both names, or teach old updaters through the installer they download).

**Logo and icon:** keep the current icon (the maintainer may change it later).

**GitHub repo rename (`kentr9593-hue/devtime` → `kentr9593-hue/logbook`).** GitHub redirects renamed repos for web pages, git and the API, but it doesn't document whether `releases/latest/download/…` and `raw.githubusercontent.com` links redirect. So:
1. In this update, every place that finds updates or the installer tries `kentr9593-hue/logbook` first, then falls back to `kentr9593-hue/devtime`: `update.rs` (`check_update`, `run_update`, `check_download`), `install.sh` (`DOWNLOADS`, `RAW_SCRIPT`, the source repo and the `logbook-update` script), and the Windows PowerShell command in the README. A 404 from the new name means "try the old one".
2. Update 9 is released from the `devtime` repo as usual, so existing Devtime installs find it.
3. Afterwards the maintainer renames the repo on GitHub, then checks an old download link with `curl -sIL` to see whether redirects work. Updated copies don't need the redirect.
4. Never create a new repo named `devtime` afterwards (it breaks GitHub's redirects).
5. README install and update commands use the new repo name, with a note to use the old command if the new one fails before the rename.

### 2. Presets

**Per project:** new `projects` columns `preset TEXT NOT NULL DEFAULT 'gamedev'` and `category_labels TEXT NOT NULL DEFAULT ''` (JSON `{ "code": "Scripting", … }` overrides, used by Custom and for renaming). The owner/admin changes them in `PATCH /api/projects/{id}`; `list_projects` returns them.

| Preset | code | art | audio | design | testing | planning | other |
|---|---|---|---|---|---|---|---|
| Game dev | Code | Art | Audio | Design | Testing | Planning | Other |
| Video recording | Scripting | Recording | Editing | Thumbnails | Setup | Publishing | Other |
| School | Class | Homework | Studying | Reading | Writing | Projects | Other |
| Gaming | Playing | Practice | Streaming | Clips & editing | Setup | Social | Other |
| Custom | starts as Game dev; every name editable | | | | | | |

**Builder's call:** colors and icons per preset slot. Keep the existing colors so charts stay consistent; pick fitting lucide icons.

**Where labels show:** everywhere a category name appears (Timer, tray, Tasks, Stats, Wrapped, stats card, Devlog, CSV, weekly summary, patch notes, goals). `catInfo(c)` becomes project-aware: it reads the current project's labels. Discord posts use the project's labels (`discord::cat_label` gets the project). Wrapped and the stats card show labels for the project they're about.

**Starter focus-app rules per preset** (added to the device's focus rules when a project gets that preset; the user can edit them):
- Video: OBS → Recording, DaVinci Resolve / Premiere / Kdenlive → Editing, Photoshop / GIMP / Canva → Thumbnails.
- School: Word / LibreOffice Writer / Google Docs window / Obsidian → Writing, Anki → Studying, Zoom / Teams → Class.
- Gaming: Steam game processes → Playing, OBS → Streaming, Discord → Social.

**Builder's call:** exact match strings, following the existing `DEFAULT_RULES` format.

**Features shown first** (per device; everything hidden can be turned on in Settings):
- Game dev: as today.
- Video: Recordings, markers and clips prominent; Unity, Steam wishlists, TODO scanning, art exports and patch notes hidden.
- School: Pomodoro, goals, streaks and screen time prominent; game-dev features hidden.
- Gaming: screen time, clips and the stats card prominent; game-dev features hidden.

**Wording per preset:** the starter project name ("My Game", "My channel", "My class", "My games") and game-specific tip text.

**First-launch picker:** after the first sign-in on a device (or on first launch in host mode), a full-window picker shows the five presets with their category names. Choosing one sets the current project's preset (if the user owns it), applies the starter rules and feature visibility, and offers to turn on screen time for School and Gaming. Existing users updating from Devtime don't see it: they're set to Game dev silently. Settings → Projects changes a project's preset later. A note says past time keeps its slot and is shown under the new names.

**Older hosts:** without the new columns, the app shows Game dev names and hides the preset setting.

### 3. Recording markers

**Dropping a marker:**
- A global key (default `Ctrl+Alt+M`; Mac `Cmd+Option+Shift+M`), the tray menu "Add marker", or `logbook --marker` (Hyprland bind instructions in Settings, like `--clip`).
- **Automatic label:** the app in front plus its window title, shortened to 60 characters, or the current task's title when the timer runs; otherwise "Marker N".
- A second key (default `Ctrl+Alt+Shift+M`) or `logbook --marker-note` opens a small always-on-top box to type the label. Enter saves, Esc cancels. **It must not open when a full-screen app is in front on Hyprland** (`hyprctl activewindow` `fullscreen`); then the marker is saved with the automatic label and a notification says so.
- **Screenshot with each marker** (setting, off by default): a screenshot of the window in front. Hyprland: `grim -g` with the active window's position and size. Windows: the foreground window's rectangle. Mac: the screen (`screencapture`), after Screen Recording permission. X11: the active window via the existing screenshot tools if they support it, else the screen. Saved as a small JPEG.

**Recording time (approach C):**
- **OBS connected:** Logbook connects to OBS's WebSocket server (OBS 28+, protocol v5; host `localhost`, port 4455, password from Settings → Recordings). It listens for `RecordStateChanged` and `StreamStateChanged` to start and end recordings automatically, and uses the output timecode from `GetRecordStatus` / `GetStreamStatus` for each marker. If OBS supports `CreateRecordChapter` (OBS 30.2+, hybrid MP4), it also adds a chapter to the file (a setting, on by default). It reconnects quietly when OBS restarts. Status shows in Settings.
- **No OBS connection:** markers dropped with no recording running start a manual recording at that moment ("Recording started with your first marker"). There's also a **Start recording / Stop recording** button on the Recordings page and in the tray. Times are relative to that start.
- **Builder's call:** the Rust WebSocket client crate (for example `tokio-tungstenite`), in a new `src-tauri/src/obs.rs`.

**Storage:** on this computer only, in `<app data>/recordings/<recording id>/` with `recording.json` (start time, source obs/manual, OBS output path if known, end time, markers `[{id, at_ms, label, auto: bool, note, screenshot?: file}]`) and the screenshots. Never sent to the host.

**Recordings page** (new page; prominent for Video and Gaming):
- A list of recordings with date, length and marker count.
- Each recording's markers: time, label (editable), note (editable), screenshot thumbnail (click for full size), delete.
- **Copy YouTube chapters** and **Copy notes** (time, label, note, and "screenshot: file name"). **Open folder**. Delete recording.
- YouTube chapters rules: the first chapter at 00:00 ("Intro" when there's no marker in the first 10 s); at least 3 chapters, otherwise a notice; chapters at least 10 s apart (closer markers merged, with a notice); `H:MM:SS` once the video passes an hour, else `MM:SS`.

### 4. Screen time

- **Background sampling in Rust** (`src-tauri/src/screentime.rs`), every 5 seconds while the app runs and screen time is on. It records the **app name only**: a new `focus::active_app_name()` gives the class on Hyprland and X11, the executable name on Windows and the app name on Mac, never the title. When idle for over 2 minutes (`idle::seconds`), nothing counts.
- **Storage:** per local day, `<app data>/screentime/YYYY-MM-DD.json` `{ app: ms }`, flushed every minute and on quit. Kept for 90 days (setting), and deletable in Settings.
- **Distracting apps:** a per-device list of app names, editable on the page (a toggle per app). The School preset starts with Discord, Steam, common games, and social and video apps (by app name). The page shows focused vs distracting time.
- **Daily limits** (optional, per app): a notification once a day when an app passes its limit ("Discord: 1h today").
- **Screen time page:** today's total, a bar per app (top 15 + "Other"), focused vs distracting time, a day picker for the last 7 days, and a week view with the total per day.
- **Off by default.** The first-launch picker offers it for School and Gaming. Not available where the app in front can't be detected (non-Hyprland Wayland); the page says so.
- **Private:** never sent to the host, teammates, bug reports or logs.

### 5. Pirate wording

- A setting (Settings → Appearance → "Pirate wording", off by default).
- `web/src/words.ts`: a `w(key)` lookup used for tab names, main buttons, the tray menu (the web sends labels with the tray state), notification titles, Wrapped titles and the stats card. 40–60 entries. Examples: Tasks → Quests, Start tracking → Set sail, Stop tracking → Drop anchor, Goals → Bounties, Settings → Captain's cabin, Stats → Ship's log, Team → Crew, streak → days at sea, Take a break → Shore leave, Goal reached → Bounty claimed.
- **Builder's call:** the full list.
- Long help text and README stay normal.

### 6. Deep sea theme

- `data-theme='deepsea'` in `index.css`: deep navy backgrounds, lighter navy surfaces, pale text, and gold as the default accent. The accent picker still works.
- Settings → Appearance theme choice: Dark / Light / Deep sea.
- `catColor` uses the dark color set for Deep sea.
- **Builder's call:** exact colors, checked for readable contrast (body text at least 4.5:1).

## README

- The new name throughout.
- A note at the top for Devtime users: "Devtime is now Logbook; nothing to do, your data is kept; `devtime` still works".
- Presets.
- Recording markers with OBS setup (Tools → WebSocket Server Settings → Enable, copy the password).
- Screen time, pirate wording, Deep sea.
- Updated install and update commands, and Hyprland binds (old ones still work).
- Troubleshooting: OBS won't connect; screen time unavailable on this desktop; two copies after updating.

## Testing

- **Server:** preset and label columns (validation, owner-only, returned in projects); Discord posts use project labels.
- **Web (vitest):** preset tables (all 7 slots, Custom overrides); `catInfo` with project labels; the YouTube chapter builder (00:00 rule, 10-second merge, hour format, fewer than 3); screen time aggregation (focused/distracting split, limits once a day); `w()` with the pirate setting on and off; the first-launch picker isn't shown to upgraded users.
- **Rust:** OBS WebSocket auth (challenge/salt hash) and event parsing against a fake WebSocket server; screen time sampler aggregation and day rollover (pure functions); `active_app_name` parsing per platform output; recording JSON read/write; the old-autostart cleanup function on a temp directory (Linux path).
- **Installer:** a bash test of the rename steps against a temp HOME: `logbook` installed, `devtime` link, old desktop entry removed.
- **Manual:** OBS on Linux/Hyprland (connect, record, markers, chapters); updating from Devtime 0.2.x on Linux (one app, binds work, data kept).

## Left to the builder

The calls marked **Builder's call** above, plus layout and icons, the order of work (the rename first is recommended, so later features use the new name), and how to split commits.
