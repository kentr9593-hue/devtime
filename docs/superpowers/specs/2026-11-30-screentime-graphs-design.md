# Screen time graphs (approved 2026-11-30)

## Intent
The Screen time page shows too little. Make it show where the day and week went at a glance, like Apple's Screen Time.

## Goals
- A **Day / Week** switch at the top of the Screen time panel.
- **Week:** one bar per day for the last 7 days, stacked in category colours, a daily average line, and the change from the 7 days before.
- **Day:** one bar per hour (0-23) in the same colours, for the picked day.
- A small legend. Hovering a bar says how long each category got.
- **Most used** under the graph: today's app list, keeping the limit boxes and "mark distracting". In Week view it follows the picked day, as now.
- Keep the three totals (on screen, focused, distracting), the on/off switch, "Keep N days" and "Delete history".

## Not doing
Pickups, notification counts, websites, window titles, anything sent off this computer.

## Constraints
- Screen time stays local: never sent to the host or put in bug reports.
- Existing history must keep working. The daily file `<day>.json` keeps its shape.
- Categories are the fixed list; use the project's labels and the theme's colours (`catColor`).

## Approaches
- **Colour by category (picked)** from the existing auto-category rules: says where the day went. Unmatched apps are "other".
- Colour by focused/distracting: needs no rules, but the totals already say this.
- **Hours in a second file, `<day>.hours.json` (builder's call):** older days and older app versions are unaffected. Changing the daily file's shape would need conversion and break going back a version.

## How
- The sampler also adds each sample to hour (local time) → app → ms. Pruning must delete the hours files too.
- `screentime_days` returns `hours` alongside `apps`; the web side treats it as optional.
- Categories are worked out when the page is shown (same matching as `matchRule`), so changing a rule recolours old days.
- Daily average counts only days with something counted, and leaves out today (unfinished) unless it's the only one. So does the change from last week. The change from last week is hidden when there's nothing to compare with.
- A day recorded before this update says its hour-by-hour view isn't available. Hourly bars fill in from the update on.
- The "Last 7 days" list is replaced by the Week graph.

## Left to the builder
Chart markup (no new library), sizes and wording.
