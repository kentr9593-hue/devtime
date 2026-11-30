//! Wrapped: a year's summary for you (and your team) in one small answer, so the app doesn't have
//! to download a whole year of sessions. Read-only.
//!
//! Local time uses one fixed offset (`tz`, minutes added to UTC) for the whole year, so around
//! daylight-saving changes an hour can land in the neighbouring hour bucket. Good enough for a recap.

use super::*;
use std::collections::HashMap;

const DAY_MS: i64 = 86_400_000;
const HOUR_MS: i64 = 3_600_000;
/// A day counts toward a streak with at least this much.
const STREAK_MS: i64 = 15 * 60_000;

/// Days since 1970-01-01 for a calendar date (inverse of `backup::civil`).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

#[derive(Default)]
struct Block {
    total: i64,
    cats: HashMap<String, i64>,
    months: [i64; 12],
    weekdays: [i64; 7],
    hours: [i64; 24],
    /// local day number → ms
    days: HashMap<i64, i64>,
    tasks: HashMap<String, i64>,
}

impl Block {
    /// Add [start, end) (UTC ms, already clipped to the year), split at local hour boundaries.
    fn add(&mut self, start: i64, end: i64, tz_ms: i64, category: &str, task: Option<&str>) {
        let mut cur = start;
        while cur < end {
            let local = cur + tz_ms;
            let piece_end = end.min((local.div_euclid(HOUR_MS) + 1) * HOUR_MS - tz_ms);
            let ms = piece_end - cur;
            let day = local.div_euclid(DAY_MS);
            let (_, month, _) = crate::backup::civil(day);
            self.total += ms;
            *self.cats.entry(category.to_string()).or_default() += ms;
            self.months[(month - 1) as usize] += ms;
            self.weekdays[(day + 3).rem_euclid(7) as usize] += ms;
            self.hours[(local.rem_euclid(DAY_MS) / HOUR_MS) as usize] += ms;
            *self.days.entry(day).or_default() += ms;
            if let Some(t) = task {
                *self.tasks.entry(t.to_string()).or_default() += ms;
            }
            cur = piece_end;
        }
    }

    fn json(&self, db: &Connection, tasks_done: i64, unity: Value) -> Result<Value, ApiErr> {
        let mut cats: Vec<(&String, &i64)> = self.cats.iter().collect();
        cats.sort_by(|a, b| b.1.cmp(a.1).then(a.0.cmp(b.0)));
        let mut days: Vec<(i64, i64)> = self.days.iter().map(|(d, ms)| (*d, *ms)).collect();
        days.sort();
        let (mut longest_streak, mut run, mut prev) = (0, 0, i64::MIN);
        for &(d, ms) in &days {
            if ms < STREAK_MS {
                run = 0;
                continue;
            }
            run = if d == prev + 1 { run + 1 } else { 1 };
            prev = d;
            longest_streak = longest_streak.max(run);
        }
        let longest_day = days.iter().max_by(|a, b| a.1.cmp(&b.1).then(b.0.cmp(&a.0))).map(|&(d, ms)| json!({"date": crate::backup::civil_date(d), "ms": ms}));
        let mut tasks: Vec<(&String, &i64)> = self.tasks.iter().collect();
        tasks.sort_by(|a, b| b.1.cmp(a.1));
        let mut top = Vec::new();
        for (id, ms) in tasks.into_iter().take(5) {
            if let Some((num, title)) = db.query_row("SELECT num, title FROM tasks WHERE id=?1", [id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))).optional()? {
                top.push(json!({"num": num, "title": title, "ms": ms}));
            }
        }
        Ok(json!({
            "total_ms": self.total,
            "categories": cats.iter().map(|(c, ms)| json!({"category": c, "ms": ms})).collect::<Vec<_>>(),
            "months": self.months, "weekdays": self.weekdays, "hours": self.hours,
            "days_tracked": days.iter().filter(|d| d.1 > 0).count(),
            "longest_streak": longest_streak,
            "longest_day": longest_day,
            "top_tasks": top,
            "tasks_done": tasks_done,
            "unity": unity,
        }))
    }
}

#[derive(Deserialize)]
pub(crate) struct WrappedQuery {
    year: i64,
    #[serde(default)]
    tz: i64,
}

/// Unity editor events in the range: builds, play-mode sessions, time waiting (compiles etc).
fn unity(db: &Connection, project: &str, user: Option<&str>, from: i64, to: i64) -> Result<Value, ApiErr> {
    let mut st = db.prepare(
        "SELECT kind, COUNT(*), COALESCE(SUM(ms),0) FROM editor_events WHERE project_id=?1 AND (?2 IS NULL OR user_id=?2) AND at>=?3 AND at<?4 GROUP BY kind",
    )?;
    let mut out = json!({"builds": 0, "plays": 0, "wait_ms": 0});
    for row in st.query_map(params![project, user, from, to], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?)))? {
        let (kind, n, ms) = row?;
        match kind.as_str() {
            "build" => out["builds"] = json!(n),
            "play" => out["plays"] = json!(n),
            "wait" => out["wait_ms"] = json!(ms),
            _ => {}
        }
    }
    Ok(out)
}

pub(crate) async fn wrapped(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Query(q): Query<WrappedQuery>) -> R {
    let u = auth(&s, &headers)?;
    if !(1970..=9999).contains(&q.year) {
        return Err(bad("that isn't a year"));
    }
    let tz_ms = q.tz.clamp(-14 * 60, 14 * 60) * 60_000;
    let from = days_from_civil(q.year, 1, 1) * DAY_MS - tz_ms;
    let to = days_from_civil(q.year + 1, 1, 1) * DAY_MS - tz_ms;
    let db = s.db.lock().unwrap();
    require_member(&db, &id, &u.id)?;
    close_stale(&db)?;

    let (mut me, mut team) = (Block::default(), Block::default());
    let mut per_user: HashMap<String, i64> = HashMap::new();
    let mut st = db.prepare(
        "SELECT user_id, category, task_id, MAX(start, ?2), MIN(COALESCE(end, last_seen), ?3) FROM sessions
         WHERE project_id=?1 AND start < ?3 AND COALESCE(end, last_seen) > ?2",
    )?;
    let rows = st.query_map(params![id, from, to], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, i64>(3)?, r.get::<_, i64>(4)?)))?;
    for row in rows {
        let (user, cat, task, a, b) = row?;
        if b <= a {
            continue;
        }
        if user == u.id {
            me.add(a, b, tz_ms, &cat, task.as_deref());
        }
        team.add(a, b, tz_ms, &cat, task.as_deref());
        *per_user.entry(user).or_default() += b - a;
    }
    drop(st);

    // Finished this year: for "me", only tasks I tracked time on this year.
    let done: Vec<String> = db
        .prepare("SELECT id FROM tasks WHERE project_id=?1 AND status='done' AND updated>=?2 AND updated<?3")?
        .query_map(params![id, from, to], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let my_done = done.iter().filter(|t| me.tasks.contains_key(*t)).count() as i64;
    let mut out = json!({"year": q.year, "me": me.json(&db, my_done, unity(&db, &id, Some(&u.id), from, to)?)?});

    let members: i64 = db.query_row("SELECT COUNT(*) FROM members WHERE project_id=?1", [&id], |r| r.get(0))?;
    if members >= 2 {
        let mut t = team.json(&db, done.len() as i64, unity(&db, &id, None, from, to)?)?;
        let mut people: Vec<(String, i64)> = per_user.into_iter().collect();
        people.sort_by(|a, b| b.1.cmp(&a.1));
        t["members"] = json!(people.iter().map(|(uid, ms)| json!({"user_id": uid, "name": display_name(&db, uid), "ms": ms})).collect::<Vec<_>>());
        out["team"] = t;
    }
    Ok(Json(out))
}
