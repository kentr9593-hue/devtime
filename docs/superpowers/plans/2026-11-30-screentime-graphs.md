# Screen Time Graphs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Day and Week graphs on the Screen time page, stacked in category colours.

**Architecture:** The Rust sampler also saves hour-by-hour totals in a second file per day. The web side works out categories and summaries with pure functions and draws plain-div bar charts.

**Tech Stack:** Rust (Tauri), React 19 + TypeScript, vitest. No new libraries.

**Spec:** `docs/superpowers/specs/2026-11-30-screentime-graphs-design.md`

## Global Constraints

- Screen time stays on this computer: never sent to the host or put in bug reports.
- `<day>.json` keeps its shape (app → ms). Hours go in `<day>.hours.json`.
- `hours` is optional on the web side.
- Colours from `catColor`, names from `CATEGORIES`. No new library.
- Only `platform.ts` calls `invoke`. User-facing text is plain and says "Logbook".

## Review Focus

- History from before the update (no hours file): Day view says hours aren't available, Week view still works.
- The update day (hours cover only part of the total): totals stay right and a note explains the gap.
- Nothing counted, or nothing the week before: no divide by zero, no "NaN%", change hidden.
- Old hours files: pruned with their day and removed by "Delete history".
- A rule with a blank match: matches nothing.

---

### Task 1: Save hours

**Files:**
- Modify: `src-tauri/src/screentime.rs` (code and tests)

**Interfaces:**
- Produces: `screentime_days` returns `{ day: String, apps: BTreeMap<String, i64>, hours: BTreeMap<u8, BTreeMap<String, i64>> }`.
- `pub type Days = BTreeMap<String, BTreeMap<u8, BTreeMap<String, i64>>>` (pending samples: day → hour → app → ms).
- `add_sample(days, day: &str, hour: u8, app, idle_s, ms)`; `load_hours(root, day)`.

- [ ] **Step 1: Write the failing tests.** Update the existing tests to pass an hour, and add:

```rust
#[test]
fn screentime_saves_hours_beside_the_day() {
    let r = root("hours");
    std::fs::create_dir_all(&r).unwrap();
    std::fs::write(r.join("2026-11-30.json"), r#"{"a":1000}"#).unwrap(); // from before the update
    assert!(load_hours(&r, "2026-11-30").is_empty());
    let mut d = Days::new();
    add_sample(&mut d, "2026-11-30", 9, Some("a"), None, 5000);
    add_sample(&mut d, "2026-11-30", 14, Some("a"), None, 2000);
    flush(&r, &mut d);
    add_sample(&mut d, "2026-11-30", 14, Some("a"), None, 1000);
    flush(&r, &mut d);
    assert_eq!(load(&r, "2026-11-30")["a"], 9000);
    assert_eq!(load_hours(&r, "2026-11-30")[&9]["a"], 5000);
    assert_eq!(load_hours(&r, "2026-11-30")[&14]["a"], 3000);
    prune(&r, 1, "2026-12-01");
    assert!(!r.join("2026-11-30.json").exists() && !r.join("2026-11-30.hours.json").exists());
    let _ = std::fs::remove_dir_all(&r);
}
```

- [ ] **Step 2:** `cargo test -p devtime screentime` — expected: compile failure (`load_hours` missing).
- [ ] **Step 3:** Implement. `flush` adds each day's hour totals into both files. `prune` strips `.hours.json` or `.json` before reading the date. The sampler takes day and hour from one clock reading (replace `today()` with `now() -> (String, u8)`, using `TZ_MIN`). "Delete history" already removes the folder.
- [ ] **Step 4:** `cargo test -p devtime` — expected: all pass.
- [ ] **Step 5:** Commit "Screen time: also save hour-by-hour totals".

### Task 2: Categories and summaries

**Files:**
- Modify: `web/src/util.ts`, `web/src/tracker.ts` (`matchRule`), `web/src/screentime.ts`, `web/src/platform.ts` (`ScreenDay`)
- Test: `web/src/screentime.test.ts`

**Interfaces:**
- `util.ts`: `categoryFor(app: string, rules: { match: string; category: Category }[]): Category | null` — first rule whose trimmed, non-empty match is contained in the app, ignoring capitals. `matchRule` uses it.
- `platform.ts`: `ScreenDay.hours?: Record<string, Record<string, number>>`
- `screentime.ts`:
  - `byCategory(apps: Record<string, number>, rules): Partial<Record<Category, number>>` — unmatched → `other`
  - `weekSummary(days: { apps: Record<string, number> }[]): { average: number; change: number | null }` — `days` is 14 days, oldest first
  - `hourBars(day: { hours?: ScreenDay['hours'] }, rules): Partial<Record<Category, number>>[] | null` — 24 entries; `null` without hours

- [ ] **Step 1: Write the failing tests** (add the three names to the import):

```ts
const rules = [{ match: 'unity', category: 'code' as const }, { match: '  ', category: 'art' as const }];
const day = (ms: number) => ({ apps: ms ? { a: ms } as Record<string, number> : {} });

it('adds apps up by category; unmatched and blank rules give other', () => {
  expect(byCategory({ UnityHub: H, Unity: H, firefox: H }, rules)).toEqual({ code: 2 * H, other: H });
});
it('averages counted days and compares with the week before', () => {
  const days = [...Array(7).fill(day(4 * H)), ...Array(5).fill(day(0)), day(2 * H), day(4 * H)];
  expect(weekSummary(days)).toEqual({ average: 3 * H, change: -25 });
});
it('has no change with nothing to compare', () => {
  expect(weekSummary([...Array(7).fill(day(0)), ...Array(7).fill(day(H))])).toEqual({ average: H, change: null });
  expect(weekSummary(Array(14).fill(day(0)))).toEqual({ average: 0, change: null });
});
it('makes 24 hour bars, or none for old days', () => {
  expect(hourBars({}, rules)).toBeNull();
  expect(hourBars({ hours: {} }, rules)).toBeNull();
  const bars = hourBars({ hours: { '9': { Unity: 1000 } } }, rules)!;
  expect(bars).toHaveLength(24);
  expect(bars[9]).toEqual({ code: 1000 });
  expect(bars[0]).toEqual({});
});
```

- [ ] **Step 2:** `npm --prefix web test` — expected: the new tests fail.
- [ ] **Step 3:** Implement to the interfaces above.
- [ ] **Step 4:** `npm --prefix web test && npm run web` — expected: pass.
- [ ] **Step 5:** Commit "Screen time: categories and week summary".

### Task 3: The graphs

**Files:**
- Create: `web/src/views/ScreenChart.tsx`
- Modify: `web/src/views/ScreenTime.tsx`, `web/src/index.css` (or the stylesheet holding `.hbar`), `README.md` (screen time section)

**Interfaces:**
- Consumes: Task 2's functions.
- `StackedBars({ bars, max, average, picked, onPick }: { bars: { key: string; label: string; parts: Partial<Record<Category, number>> }[]; max: number; average?: number; picked?: string; onPick?: (key: string) => void })`

- [ ] **Step 1:** Build `StackedBars` from divs, segments in `CATEGORIES` order. Each bar's `title` lists the label, then each category and `dur(ms)`. `average` is a dashed line.
- [ ] **Step 2:** In `ScreenTime.tsx`:
  - Fetch 14 days; the day picker and bars show the last 7.
  - `Seg` Day / Week (starts on Week), above the graph.
  - Week: "Daily average X", plus "↓ N% from last week" / "↑ N% from last week" (hidden when `null`, "same as last week" at 0). Clicking a bar picks that day.
  - Day: 24 bars labelled every 6 hours, scale `max(1h, tallest)`. No hours but time counted: "Hour by hour wasn't recorded for this day." Hours adding to over a minute less than the total: "Hours are only recorded since you updated Logbook."
  - Legend of categories present in the graph.
  - Then the three totals and the "Most used" list for the picked day, as now.
  - Remove the "Last 7 days" bars; keep "Keep N days" and "Delete history" in a "History" panel.
- [ ] **Step 3:** Add to the README's screen time text: the graphs, and that colours follow the focus app rules in Settings.
- [ ] **Step 4:** `npm run web && npm --prefix web test && cargo test` — expected: all pass.
- [ ] **Step 5:** Check the page in the running app (`npm run dev`): Week, Day, an empty day, light and dark themes. If that can't be done, say so in the report.
- [ ] **Step 6:** Commit "Screen time: day and week graphs", then push `main`.
