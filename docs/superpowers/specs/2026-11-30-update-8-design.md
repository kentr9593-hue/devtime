# Update 8 design: goals, leaderboards, Wrapped, burnout warnings, stats card, Steam wishlists, vertical timelapse

Date: 2026-11-30. Status: approved approach (C, mixed); this document awaits the maintainer's approval.

## Intent

Devtime is used by a solo developer today but is built for many kinds of people (solo devs, small teams, people who stream or post their progress). Update 8 adds a set of motivation and sharing features so each kind of user finds something for them. The maintainer may not use all of them personally; each feature must stand on its own, work for one person as well as a team, and be easy to ignore or switch off.

## Goals

1. **Goals and leaderboards**: more kinds of goals than the existing weekly hours goal, streaks, personal bests, and a team leaderboard that can't be won by overworking.
2. **Wrapped**: a yearly recap as a series of cards.
3. **Burnout warnings**: gentle, private nudges when work patterns look unhealthy.
4. **Shareable stats card**: an image of your week, month or year to post anywhere.
5. **Steam wishlists**: the game's wishlist numbers inside Devtime, for developers who have a Steam page.
6. **Vertical timelapse**: a 9:16 version of the daily timelapse video for Shorts, Reels and TikTok.

## Non-goals

- No global or public leaderboards across servers. Leaderboards are within one project on one host.
- No sales or revenue numbers from Steam (the same key could get them; out of scope). No other stores.
- No Wrapped video export. Wrapped cards can be shared as images through the stats card.
- No forced breaks or lockouts. Burnout warnings only inform.
- No change to how sessions sync (review item #7 stays a separate update).

## Anti-goals (would make it a failure even if it works)

- A leaderboard that ranks raw hours, or that makes working the most the way to win.
- Burnout information shown to anyone but the person it's about (never on the leaderboard, Team view, Discord or bug reports).
- The Steam key ever leaving the host: never sent to clients, never shown in the UI after saving, never in bug reports or logs.
- Any of these features nagging someone who doesn't want them. Everything optional has an off switch.

## Constraints

- **Approach C (chosen by the maintainer):** goals, streaks, leaderboards and burnout warnings are computed in the app from the sessions it already downloads (last 120 days, `HISTORY_DAYS` in `web/src/store.ts`). Only Wrapped needs a whole year; it gets one server endpoint that returns a small summary, not sessions. Nothing extra is downloaded on each sync.
- **Older hosts:** a newer app talking to an older host must keep working. New server endpoints are called with `.catch()` fallbacks and their UI is hidden when they 404, as milestones already do in `store.ts`.
- **Server rules:** new write handlers call `bump()`; schema changes are additive (`CREATE TABLE IF NOT EXISTS` in `server/src/db.rs`, `add_column` for new columns); new areas get their own module (`server/src/<area>.rs`, `use super::*;`).
- **User-facing text** stays in the README's plain style. The README is updated for every feature.
- Must work in the desktop app on Mac, Windows and Linux (incl. Hyprland), and as far as possible in the browser version. Features that need the desktop app (notifications, saving files, video) say so and hide in the browser.

## Approaches considered (where the numbers are added up)

| | How | Trade-off |
|---|---|---|
| A | Server adds up everything; new endpoints for every total | Any history length, light clients, but the most server code, and nothing works until the host updates |
| B | App adds up everything; download a full year of sessions | Little server code, but every sync downloads 3x more data, worsening review item #7 |
| **C (picked)** | App uses its 120 days for goals/leaderboards/burnout; one server endpoint for Wrapped's yearly summary | Nothing extra downloaded, smallest server change, works with older hosts; cost: two places that add up time |

The maintainer picked C.

## Design

### Shared: `web/src/insights.ts`

Pure functions (no React, no network) over `Session[]`, used by goals, streaks, leaderboards, burnout and the stats card: time per local day, per week (weeks start Monday, matching `weekStart` in `views/WeeklySummary.tsx`), per category, streaks, personal bests. Running sessions count up to now. Days are local days. Keeping this pure lets it be unit tested.

**Testing tool (builder's call, recommended):** add `vitest` as a web dev dependency with an `npm --prefix web test` script for `insights.ts`, burnout rules and the card's layout maths. The repo has no JS test runner today; update CLAUDE.md's commands if added.

### 1. Goals and leaderboards

**Goals.** A goal is: a target in minutes, a period (`day`, `week` or `month`), optionally one category, and the project it belongs to. Examples: "2h a day", "4h of art a week", "40h a month". **My call: every goal belongs to one project.** The app only downloads the current project's sessions, so an "all projects" goal couldn't be counted under approach C. The existing weekly goal already counts only the current project, so this matches it.

- Stored on the server so they follow the person: new table `goals(id, user_id, project_id, period, category NULL, target_min, created)`. Endpoints, only ever for your own goals in projects you're a member of: `GET /api/projects/{id}/goals`, `POST /api/projects/{id}/goals`, `PATCH /api/goals/{id}`, `DELETE /api/goals/{id}`. A new `server/src/goals.rs`.
- The existing weekly hours goal (`users.weekly_goal_min`) stays exactly as it is and is shown as the first goal. It isn't migrated into the table, so older hosts keep working.
- Progress is computed in the app from the current project's sessions (approach C). The Goals panel shows the current project's goals.
- When a goal is reached: one notification per goal per period (desktop), and a ✓ on the goal.
- UI: the existing "Weekly goal" panel on Stats becomes a "Goals" panel listing all goals with progress bars, plus "Add goal". Older host (404 on the goals endpoints): only the weekly goal is shown, as today.

**Streaks.** A day counts toward a streak if it meets your daily goal, or, with no daily goal, has at least 15 minutes tracked. Current streak and longest streak (within the 120 days) shown on Stats. A streak isn't broken by today until today is over.

**Personal bests (solo "leaderboard").** Best day, best week, longest streak, most tasks finished in a week, within the downloaded history. "This week vs your average of the last 8 weeks." Shown on Stats for everyone.

**Team leaderboard.** In the Team view: this week's members ranked by **percent of their own weekly goal** (`weekly_goal_min`), not hours. People without a weekly goal (0) are listed at the bottom as "no goal set", not ranked. Shown only when the project has 2+ members. Hours are not shown on the leaderboard itself. A Settings switch "Show leaderboard" (per device, default on) hides it.

- Members' weekly goals: `GET /api/projects/{id}/members` already returns `weekly_goal_min`; teammates' sessions are already downloaded. No server change needed.

### 2. Wrapped

- **Server:** `GET /api/projects/{id}/wrapped?year=2026&tz=-300` (tz = minutes to add to UTC for the viewer's local time, like `tz_offset` for Discord). Member-only. Returns two blocks, `me` (the requesting user) and `team` (all members; omitted for 1-member projects):
  - total time; time per category; per month (12); per weekday (7); per hour of day (24, local);
  - days tracked; longest streak (days with ≥15 min); longest single day (date and time);
  - top 5 tasks by time (number, title, time); tasks finished that year (count; `tasks.status='done'` with `updated` in the year);
  - Unity: builds (count), play-mode sessions (count), time waiting on compiles (from `editor_events`);
  - team block only: time per member.
  - Sessions crossing year or day boundaries are clipped. One fixed tz offset for the whole year (DST shifts an hour for part of the year; accepted, and noted in a code comment).
  - Computed with SQL plus a little Rust in a new `server/src/wrapped.rs`; it reads but writes nothing (no `bump`).
- **App:** "Wrapped" as a full-window card sequence (one idea per card, next/previous with buttons and arrow keys): total → top category → busiest month → best weekday and hour → longest streak and longest day → top tasks → tasks finished → Unity (if any) → team (if any) → share card.
- **When:** from December 1 a "Your 2026 Wrapped is ready" banner on Stats (dismissable, until January 31). Any year with tracked time can be opened from Stats → Wrapped → year picker. Older host (404): the Wrapped button is hidden.
- **Share:** the last card offers the stats card (feature 4) in its "year" form.

### 3. Burnout warnings

- **Private and local.** Computed in the app from your own sessions only (`user_id` = you). Never sent anywhere.
- **Rules** (defaults; each adjustable and each can be switched off; master switch default on):
  - **Long day:** more than 10 h tracked today.
  - **No day off:** 7 days in a row with 30+ minutes tracked each.
  - **Late nights:** tracking between 00:00 and 05:00 local on 3 or more of the last 7 days.
  - **Heavy week:** this week (so far) above 150% of your average for the previous 4 weeks, and over 20 h (so small numbers don't trigger it).
- **How it shows:** a desktop notification at most once per rule per day, worded kindly and briefly ("You've tracked 10h today. Good place to stop?"), and a "Take care" panel at the top of Stats listing what's triggered, with a link to the settings. Browser version: panel only.
- **Where it runs:** with the existing reminder loop in `web/src/desktop.ts` (`checkReminders`, every 15 s; the burnout check itself only needs to run every few minutes) and when Stats renders.
- **Settings:** Settings → Tracking → "Burnout warnings": master switch, per-rule switches and limits. Stored in per-device settings (`web/src/settings.ts`).

### 4. Shareable stats card

- **What:** a PNG of your week, month or year, in **square** (1080×1080, posts) or **story** (1080×1920, stories/Shorts) format. Content: project name and period; total time; a category bar with the top 3 categories and their times; current streak; tasks finished; for "year", the Wrapped highlights. Uses the app's theme colors and accent. Your name is optional (a checkbox, default on).
- **How:** drawn with the browser's canvas in `web/src/card.ts` (no new libraries); week and month from `insights.ts`, year from the Wrapped endpoint.
- **Actions:**
  - **Save:** desktop writes it to `<app data>/cards/card-<period>-<date>.png` (new Tauri command in `capture.rs`) and offers "Open folder"; browser downloads it.
  - **Copy image:** clipboard (`ClipboardItem`) where the webview supports it; the button is hidden where it doesn't.
  - **Post to Discord:** through the existing `POST /api/projects/{id}/discord/file`, which already accepts `.png`. Desktop: a Tauri command that posts a saved card (like `clip_post`, but reading from `cards/`). Browser: upload the bytes with `fetch`. **Builder's call** how to share code with `clip_post`.
- **Where:** a "Share" button on Stats (period picker + format picker + preview), and on the last Wrapped card.

### 5. Steam wishlists

- **Who:** project owners with a game on Steam. Valve only gives wishlist data to the game's developer.
- **Setup (project owner, new Settings → Steam page):**
  - **Steam app ID** (number) and **Financial API key**. The page explains, in README style, how to make the key: Steamworks partner site → Users & Permissions → Manage Groups → create a "Financial API Group" → the key is on the group's page. It recommends limiting the key to the host's IP there.
  - The key is stored on the host like `discord_bot_token`: write-only from the app, never returned (only `steam_set: true`), validated loosely (hex/length, no spaces).
  - New `projects` columns via `add_column`: `steam_appid`, `steam_key`, `steam_status` (`ok|<ms>` or `err|<message>`, like `discord_bug_status`), `steam_discord` (include in daily summary, default on).
- **Fetching (host, new `server/src/steam.rs`, started next to the Discord loop in `serve_with`):**
  - API: `GET https://partner.steam-api.com/IPartnerFinancialsService/GetAppWishlistReporting/v001/?key=…&appid=…&date=YYYY-MM-DD`. Returns one GMT day: `wishlist_summary` with `wishlist_adds`, `wishlist_deletes`, `wishlist_purchases`, `wishlist_gifts` (and per-OS adds), country and language breakdowns, and `app_min_date` (the first day with data). **These field names come from Valve's docs, read through a summary; the builder confirms them against the live page before coding, and the code tolerates missing fields.**
  - Data is daily, for the previous GMT day. The first fetch learns `app_min_date`, then backfills day by day up to yesterday, at most 60 requests per round and about one per second. Afterwards, each round re-fetches yesterday and today (today stays partial until it closes), every 30 minutes.
  - Stored in a new table `wishlist_days(project_id, date, adds, deletes, purchases, gifts, fetched, PRIMARY KEY(project_id, date))`. Country/language breakdowns are not stored (non-goal for now).
  - Base URL overridable with an env var (`DEVTIME_STEAM_API`) so tests can use a fake server, like `DEVTIME_DISCORD_API`.
  - `bump()` when new days arrive. Errors go to `steam_status`, shown on the Steam settings page (wrong key, no permission, unknown app).
- **Totals:** outstanding wishlists = running sum of `adds − deletes − purchases − gifts` from `app_min_date` (purchases and gifts take an item off someone's wishlist). Shown as "Wishlists (approx.)". **Builder's call:** confirm against how Steamworks shows "outstanding wishlists" in its docs and adjust the formula.
- **Endpoint:** `GET /api/projects/{id}/wishlists` (member-only) returns the days and current total. Members can see the numbers; only the owner/admin sees the settings.
- **App:** a Stats panel "Steam wishlists": the total, yesterday's adds, a line chart of the total over time and bars of daily adds (last 90 days by default, with "all time"). Hidden if not set up or on an older host.
- **Discord:** with the daily summary on and `steam_discord` on, one more line in the daily summary: "💜 Wishlists: 1,234 (+15 yesterday)".

### 6. Vertical timelapse

- `timelapse::make_video` gains a `style`: `"normal"` (as today), `"vertical-crop"` (the center 9:16 slice scaled to 1080×1920, the same filter as vertical clips) or `"vertical-blur"` (the whole screen scaled to 1080 wide in the middle, over a blurred, zoomed copy of itself filling 1080×1920).
- **My call: `vertical-blur` is the default vertical style.** Timelapse frames are saved at half size, so a center crop is only about 300 pixels wide and looks blurry, and it hides most of the screen. The blur style keeps the whole screen readable. The crop style is still offered.
- Output: `<day>-vertical.mp4` next to `<day>.mp4`. The timelapse day list shows both and lets you open or delete either. The day's frames are kept until the day is deleted, as today.
- UI: the timelapse panel's "Make video" becomes "Make video" plus "Make vertical video" (with the style choice).

## Settings added (all per device unless noted)

- Tracking → Burnout warnings (master + per-rule switches and limits).
- Team / Stats → Show leaderboard.
- Stats → Wrapped banner dismissed (remembered per year).
- Settings → Steam (per project, stored on the host; owner/admin only).
- Goals live on the host (per account).

## README

New or changed sections: Goals and streaks; Leaderboard (how ranking works); Wrapped; Burnout warnings (what triggers them, how to change or turn off); Sharing a stats card; Steam wishlists (making the key, step by step); Vertical timelapse; Troubleshooting entries for the Steam errors.

## Testing

- **Server (Rust integration tests):** goals CRUD and "only your own goals"; Wrapped totals for a fixture year (category, month, hour with a tz offset, streak, clipping at year boundaries, team block only with 2+ members, non-member gets 403); Steam polling against a fake server (backfill from `app_min_date`, per-round request cap, re-fetching yesterday, total formula, wrong-key error into `steam_status`, key never in any GET response).
- **App (vitest, if added):** `insights.ts` (days, weeks, streaks, bests, goal progress across midnight and running sessions); burnout rules (each trigger and non-trigger case); card layout (text fits; long project names are shortened).
- **Timelapse:** a Rust test making a vertical video from a few generated frames when ffmpeg is installed (as `clips::tests` does).
- **Manual:** each feature once in the desktop app on Linux/Hyprland; the browser version for Wrapped, card download and Stats panels.

## Left to the builder

The calls marked **Builder's call** above, plus layout and copywriting within the README's style, chart drawing (the app draws its own SVG charts today; keep doing that), the order the features are built in, and splitting the work into commits.
