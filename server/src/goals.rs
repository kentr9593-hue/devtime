//! Personal goals ("2h a day", "4h of art a week"). Each belongs to one person in one project and
//! only that person can see or change it. Progress is worked out in the app from sessions.

use super::*;

const PERIODS: &[(&str, i64)] = &[("day", 24 * 60), ("week", 7 * 24 * 60), ("month", 31 * 24 * 60)];

fn goal_row(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(json!({"id": r.get::<_, String>(0)?, "project_id": r.get::<_, String>(1)?, "period": r.get::<_, String>(2)?,
        "category": r.get::<_, Option<String>>(3)?, "target_min": r.get::<_, i64>(4)?, "created": r.get::<_, i64>(5)?}))
}
const GOAL_COLS: &str = "id, project_id, period, category, target_min, created";

#[derive(Deserialize)]
pub(crate) struct GoalBody {
    period: Option<String>,
    /// "" or null = all categories
    category: Option<String>,
    target_min: Option<i64>,
}

/// Checked goal fields: (period, category, target_min).
fn clean_goal(period: &str, category: Option<&str>, target_min: i64) -> Result<(String, Option<String>, i64), ApiErr> {
    let max = PERIODS.iter().find(|p| p.0 == period).map(|p| p.1).ok_or_else(|| bad("a goal is per day, week or month"))?;
    if target_min < 1 || target_min > max {
        return Err(bad(&format!("a {period} goal is between 1 minute and {} hours", max / 60)));
    }
    let category = match category.map(str::trim).filter(|c| !c.is_empty()) {
        Some(c) => Some(clean_category(c)?),
        None => None,
    };
    Ok((period.to_string(), category, target_min))
}

pub(crate) async fn list_goals(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    require_member(&db, &id, &u.id)?;
    let mut st = db.prepare(&format!("SELECT {GOAL_COLS} FROM goals WHERE project_id=?1 AND user_id=?2 ORDER BY created"))?;
    let rows = st.query_map(params![id, u.id], goal_row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!(rows)))
}

pub(crate) async fn create_goal(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<GoalBody>) -> R {
    let u = auth(&s, &headers)?;
    let (period, category, target) = clean_goal(b.period.as_deref().unwrap_or(""), b.category.as_deref(), b.target_min.unwrap_or(0))?;
    let db = s.db.lock().unwrap();
    require_member(&db, &id, &u.id)?;
    let gid = new_id();
    db.execute(
        "INSERT INTO goals(id, user_id, project_id, period, category, target_min, created) VALUES(?1,?2,?3,?4,?5,?6,?7)",
        params![gid, u.id, id, period, category, target, now_ms()],
    )?;
    bump(&s);
    Ok(Json(db.query_row(&format!("SELECT {GOAL_COLS} FROM goals WHERE id=?1"), [&gid], goal_row)?))
}

/// The goal's (period, category, target) if it's this user's; 403 for someone else's, 404 if it doesn't exist.
fn own_goal(db: &Connection, id: &str, user: &str) -> Result<(String, Option<String>, i64), ApiErr> {
    let (owner, period, category, target): (String, String, Option<String>, i64) = db
        .query_row("SELECT user_id, period, category, target_min FROM goals WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .optional()?
        .ok_or_else(not_found)?;
    if owner != user {
        return Err(forbidden());
    }
    Ok((period, category, target))
}

pub(crate) async fn patch_goal(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<GoalBody>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    let (period, category, target) = own_goal(&db, &id, &u.id)?;
    let category = match b.category {
        Some(c) => Some(c),
        None => category,
    };
    let (period, category, target) = clean_goal(b.period.as_deref().unwrap_or(&period), category.as_deref(), b.target_min.unwrap_or(target))?;
    db.execute("UPDATE goals SET period=?1, category=?2, target_min=?3 WHERE id=?4", params![period, category, target, id])?;
    bump(&s);
    Ok(Json(db.query_row(&format!("SELECT {GOAL_COLS} FROM goals WHERE id=?1"), [&id], goal_row)?))
}

pub(crate) async fn delete_goal(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    own_goal(&db, &id, &u.id)?;
    db.execute("DELETE FROM goals WHERE id=?1", [&id])?;
    bump(&s);
    Ok(Json(json!({"ok": true})))
}
