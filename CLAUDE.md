# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Working with the maintainer

- Claude writes the code; the maintainer polishes it.
- The maintainer is on Arch Linux with Hyprland. Give terminal commands for that setup, as **one copy-paste block** (chain steps with `&&` instead of splitting them across several blocks).
- **Git:** commit and push to `main` on GitHub when a change is finished and working (it builds and the tests pass). Write clear commit messages: a short summary line, then a body that explains what changed and why when that isn't obvious.
- **Releases:** run `bash scripts/release.sh` only when the maintainer says "release it". Pushing to `main` doesn't publish anything; GitHub Actions builds the Mac/Linux/Windows apps only for a version tag, which `release.sh` creates.
- **The app is called Logbook** (formerly Devtime). Use "Logbook" in anything a person sees. Kept as "devtime" on purpose, because installed apps and saved data depend on them: the bundle id `dev.robertkent.devtime`, `devtime.*` localStorage keys, `devtime.db` and `devtime-…db` backups, `DEVTIME_*` env vars, Cargo package/crate names, the Unity package `com.devtime.bridge` and its class names, the `~/devtime` folder, and the GitHub repo (until the maintainer renames it; code already tries `logbook` first). The program is `logbook`; `devtime` is a link to it.
- Never read `server/src/lib.rs` whole. Search it (grep) or read only the lines you need.
- Subagents: use `model: haiku` for web-fetch (reading pages) and `model: sonnet` for code reviews, unless the maintainer asks for a stronger review.

## What this is

Devtime is a time tracker for game development teams. A Cargo workspace (`server`, `src-tauri`) plus a React/Vite frontend (`web/`) and a Unity package (`unity/`). One user's desktop app acts as the **host** (runs the sync server in-process); teammates connect to it over Tailscale. No cloud backend.

## Commands

```bash
npm install                      # root; postinstall also installs web/
npm run dev                      # Tauri dev window with Vite live reload (web on :1420)
npm run build                    # full Tauri release build
npm run web                      # web build only: tsc --noEmit + vite build -> web/dist
npm --prefix web run dev         # browser-only UI; Vite proxies /api to 127.0.0.1:7420
cargo run --release -p devtime-server -- --port 7420 --data ./devtime-data   # standalone server

cargo test                       # all Rust tests (server integration tests + unit tests in src-tauri)
cargo test -p devtime-server --test events          # one integration test file
cargo test -p devtime-server restore_while_clients  # one test by name
cargo test -p devtime <name>     # src-tauri unit tests (scan, clips, unity, timelapse, capture, update); server/src/backup.rs and discord.rs/steam.rs also have unit tests
bash scripts/test-install.sh     # installer test in a throwaway HOME
npm --prefix web test            # web unit tests (vitest): insights, burnout, goals, Wrapped cards, card layout, Stats panels
(cd web && npx vitest run src/insights.test.ts)   # one web test file
```

There is no JS linter; `npm run web` (which runs `tsc --noEmit`) is the type check.

- `python3 scripts/unity-meta.py` — run after adding any file under `unity/` (Unity needs a `.meta` per file).
- Releases attach `install.sh` and `SHA256SUMS.txt`; the in-app updater and `devtime-update` run the release's installer (falling back to `main` only for older releases) and verify downloads against the sums.
- `bash scripts/release.sh [x.y.z]` — bumps the version in `package.json`, `web/package.json`, `src-tauri/tauri.conf.json`, both `Cargo.toml`s and `Cargo.lock`, commits **everything** (`git add -A`), tags and pushes. `.github/workflows/release.yml` then builds Mac/Linux/Windows on the tag. Run it **only** when the maintainer says "release it"; keep those version fields in sync if editing by hand.

## Architecture

**server/** (`devtime-server`, axum + rusqlite). `lib.rs` has the router, shared state, errors and helpers (`auth`, `require_member`, `bump`); each area is a module (`db.rs` schema/migrations, `accounts.rs`, `projects.rs`, `tasks.rs`, `sessions.rs`, `events.rs`, `bugs.rs`, `goals.rs`, `wrapped.rs` (yearly summary, read-only), `steam.rs` (daily wishlist poller; `DEVTIME_STEAM_API` / `DEVTIME_STEAM_DELAY_MS` for tests), `web.rs`). Modules start with `use super::*;` and their handlers are `pub(crate)`.
- Network access: only loopback and Tailscale addresses (`tailnet_or_local` middleware) unless `--any-network`. No CORS layer on purpose. Logins are throttled per username; Argon2 runs in `spawn_blocking`, never while holding the DB mutex.
- Schema migrations are additive: `CREATE TABLE IF NOT EXISTS` in `SCHEMA`, then `add_column(...)` calls in `open_db`. Add new columns there with a default; never rewrite existing tables.
- A single global `rev` counter is bumped (`bump()`) on every mutation; clients poll `GET /api/rev` and only refetch when it changes. Any new write handler must call `bump`.
- Running sessions are heartbeated via `POST /api/sessions` (upsert); sessions with no heartbeat for `STALE_MS` (10 min) are closed at `last_seen`.
- `web/dist` is embedded into the binary with `rust-embed` (`allow_missing`), so browsers can use the host URL directly. Build the web app before a server build if you need the UI served.
- `backup.rs`: DB backups/restore (restore works while clients are connected, see `tests/restore_live.rs`). `discord.rs`: webhook posts (live start/stop, daily summary, builds) and a bot that pulls bug reports from a Discord channel into tasks.
- Entry points: `run`/`serve_on` (standalone `main.rs`) and `serve_until` (graceful shutdown, used by the desktop host mode and tests). Integration tests spin up a real server on `127.0.0.1:0` and fake Discord with a raw TCP listener.

**src-tauri/** (Tauri 2 desktop shell, crate `devtime`). `lib.rs` has `run()` (plugins, CLI flags `--toggle`, `--clip`, `--hidden`, `--check-idle`, `--uninstall`, and the `generate_handler!` list, which names commands by module path) and `data_dir`. Commands live in `system.rs` (HTTP bridge, platform info, `on_path`/`open_path`/`hide_console` helpers), `tray.rs` (tray menu, hotkeys), `host.rs` (**host mode**: starts/stops `devtime_server::serve_until` on the app's own DB; backups), `folders.rs` (git branch, Kanban boards, scans), `capture.rs` (timelapse/clip commands), `update.rs` (GitHub releases, checksum check). Feature logic: `idle.rs`/`focus.rs` (OS idle time and focused app, incl. Wayland/Hyprland), `clips.rs` (instant replay), `timelapse.rs`, `scan.rs` (TODO-comment scanning into tasks), `unity.rs` (localhost bridge, below), `uninstall.rs`.
- `http_request` command: the desktop UI routes all server HTTP through Rust to avoid CORS/mixed-content issues in the webview.

**web/** (React 19 + TS, no router, no state library). Feature modules are plain TS singletons started from `App.tsx` (`startPolling`, `startTracker`, `startUnity`, `startClips`, ...) and exposed to components via `useSyncExternalStore` hooks.
- `store.ts`: auth, server data, 5 s polling against `/api/rev`, and an **offline outbox** (session upserts/deletes queued in localStorage, flushed before each refresh). Session edits must go through the outbox path so they survive offline.
- `platform.ts`: the only place that calls Tauri `invoke`; every function falls back gracefully when `isDesktop` is false (plain browser). Keep that contract. `window.__devtimeFake` lets browser tests fake idle/focus.
- `settings.ts`: per-device settings in localStorage (`devtime.settings`), not synced to the server.
- Presets: `presets.ts` (pure tables; server copy in `projects.rs`), `presetApply.ts`; category names live on the shared `CATEGORIES` list. `words.ts` is pirate wording.
- Markers/screen time are desktop-only and local: `src-tauri/src/obs.rs` (obs-websocket v5), `recordings.rs`, `screentime.rs`; web side `markers.ts`, `chapters.ts`, `screentime.ts`. Neither may be sent to the host or put in bug reports.
- `scripts/install.sh` on `main` is run by installed apps: it must keep working with the newest published release.
- `tracker.ts`: the timer/idle/auto-category logic. Views live in `web/src/views/`; each Settings page is its own file in `web/src/views/settings/` (shared bits in `shared.tsx`).
- Goals/streaks/leaderboard (`insights.ts`) and burnout warnings (`burnout.ts` rules, `burnoutWatch.ts` notifications) are computed client-side from the downloaded 120 days; only Wrapped asks the server (`wrapped.ts`). New endpoints are called through `optionalApi` (null on 404/405) so older hosts just hide the feature. Burnout data must never leave the app. The stats card is drawn with canvas in `card.ts`.
- The offline outbox tags each change with its owner (`<server>|<user id>`) and only uploads it as that account to that server; 4xx refusals go to `state.rejected` (shown in the UI), not the bin.
- New server fields should be tolerated as absent by the client (older hosts may not have them; see the milestones `.catch` in `store.ts`).

**unity/com.devtime.bridge/** — Unity package. Editor side posts play-mode/compile/build/error/scene events to the desktop app's localhost bridge (`src-tauri/src/unity.rs`: random port + token written to `<app data>/unity-bridge.json`; requests carrying an `Origin` header are refused). Runtime side is an in-game bug reporter.

## Conventions

- The README is written for non-technical users (copy-paste steps). Keep user-facing text, error messages and README edits in that plain style.
- Categories are fixed: `code, art, audio, design, testing, planning, other` (`CATEGORIES` in server lib.rs, mirrored in `web/src/util.ts`).
