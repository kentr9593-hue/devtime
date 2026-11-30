//! Tasks on a project's board.

use super::*;

// ---------- tasks ----------
pub(crate) async fn list_tasks(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    require_member(&db, &id, &u.id)?;
    let now = now_ms();
    let mut st = db.prepare(
        "SELECT t.id, t.title, t.category, t.status, t.created, t.updated,
            COALESCE((SELECT SUM(COALESCE(x.end, ?2) - x.start) FROM sessions x WHERE x.task_id=t.id), 0), t.estimate_min, t.num, t.milestone_id, t.ref, t.votes
         FROM tasks t WHERE t.project_id=?1 ORDER BY t.created",
    )?;
    let rows = st
        .query_map(params![id, now], |r| {
            Ok(json!({"id": r.get::<_, String>(0)?, "title": r.get::<_, String>(1)?, "category": r.get::<_, String>(2)?,
                "status": r.get::<_, String>(3)?, "created": r.get::<_, i64>(4)?, "updated": r.get::<_, i64>(5)?,
                "total_ms": r.get::<_, i64>(6)?, "estimate_min": r.get::<_, i64>(7)?, "num": r.get::<_, i64>(8)?,
                "milestone_id": r.get::<_, Option<String>>(9)?, "ref": r.get::<_, String>(10)?, "votes": r.get::<_, i64>(11)?}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!(rows)))
}

#[derive(Deserialize)]
pub(crate) struct TaskBody {
    title: Option<String>,
    category: Option<String>,
    status: Option<String>,
    /// Time estimate in minutes; 0 = none.
    estimate_min: Option<i64>,
    /// Milestone id ("" = none).
    milestone_id: Option<String>,
    /// Import only: milestone by name (created if needed).
    milestone: Option<String>,
    /// Where the task came from, e.g. "Assets/Scripts/MiningLaser.cs:42" for a TODO comment.
    #[serde(rename = "ref")]
    ref_: Option<String>,
}
pub(crate) fn clean_status(st: &str) -> Result<String, ApiErr> {
    if ["todo", "doing", "done"].contains(&st) { Ok(st.into()) } else { Err(bad("status must be todo, doing or done")) }
}
pub(crate) async fn create_task(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<TaskBody>) -> R {
    let u = auth(&s, &headers)?;
    let title = b.title.unwrap_or_default().trim().to_string();
    if title.is_empty() {
        return Err(bad("task needs a title"));
    }
    let cat = clean_category(b.category.as_deref().unwrap_or("code"))?;
    let status = clean_status(b.status.as_deref().unwrap_or("todo"))?;
    let db = s.db.lock().unwrap();
    require_member(&db, &id, &u.id)?;
    let tid = new_id();
    let now = now_ms();
    let est = b.estimate_min.unwrap_or(0).clamp(0, 100_000);
    let num = next_task_num(&db, &id)?;
    let ms = match b.milestone_id.filter(|m| !m.is_empty()) {
        Some(m) => db.query_row("SELECT id FROM milestones WHERE id=?1 AND project_id=?2", params![m, id], |r| r.get::<_, String>(0)).optional()?,
        None => None,
    };
    db.execute(
        "INSERT INTO tasks(id, project_id, title, category, status, created_by, created, updated, estimate_min, num, milestone_id, ref) VALUES(?1,?2,?3,?4,?5,?6,?7,?7,?8,?9,?10,?11)",
        params![tid, id, title, cat, status, u.id, now, est, num, ms, b.ref_.unwrap_or_default().chars().take(300).collect::<String>()],
    )?;
    bump(&s);
    Ok(Json(json!({"id": tid, "num": num})))
}

/// Add many tasks at once. Titles already on the board (any status, ignoring case) are skipped.
pub(crate) async fn import_tasks(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(list): Json<Vec<TaskBody>>) -> R {
    let u = auth(&s, &headers)?;
    if list.len() > 1000 {
        return Err(bad("that's more than 1000 tasks at once"));
    }
    let mut db = s.db.lock().unwrap();
    require_member(&db, &id, &u.id)?;
    let mut existing: std::collections::HashSet<String> = db
        .prepare("SELECT title FROM tasks WHERE project_id=?1")?
        .query_map([&id], |r| r.get::<_, String>(0))?
        .filter_map(Result::ok)
        .map(|t| t.trim().to_lowercase())
        .collect();
    let mut num = next_task_num(&db, &id)?;
    let tx = db.transaction()?;
    let (mut added, mut skipped) = (0, 0);
    let mut now = now_ms();
    for b in list {
        let title: String = b.title.unwrap_or_default().trim().chars().take(300).collect();
        if title.is_empty() {
            continue;
        }
        if !existing.insert(title.to_lowercase()) {
            skipped += 1;
            continue;
        }
        let cat = clean_category(b.category.as_deref().unwrap_or("code")).unwrap_or_else(|_| "code".into());
        let status = clean_status(b.status.as_deref().unwrap_or("todo")).unwrap_or_else(|_| "todo".into());
        let est = b.estimate_min.unwrap_or(0).clamp(0, 100_000);
        // +1ms each so the board keeps the list's order.
        now += 1;
        let ms = match b.milestone.as_deref().filter(|m| !m.trim().is_empty()) {
            Some(m) => Some(milestone_by_name(&tx, &id, m)?),
            None => None,
        };
        tx.execute(
            "INSERT INTO tasks(id, project_id, title, category, status, created_by, created, updated, estimate_min, num, milestone_id, ref) VALUES(?1,?2,?3,?4,?5,?6,?7,?7,?8,?9,?10,?11)",
            params![new_id(), id, title, cat, status, u.id, now, est, num, ms, b.ref_.clone().unwrap_or_default().chars().take(300).collect::<String>()],
        )?;
        num += 1;
        added += 1;
    }
    tx.commit()?;
    bump(&s);
    Ok(Json(json!({"added": added, "skipped": skipped})))
}

pub(crate) async fn patch_task(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<TaskBody>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    let pid: String = db.query_row("SELECT project_id FROM tasks WHERE id=?1", [&id], |r| r.get(0)).optional()?.ok_or_else(not_found)?;
    require_member(&db, &pid, &u.id)?;
    let now = now_ms();
    if let Some(t) = b.title.filter(|t| !t.trim().is_empty()) {
        db.execute("UPDATE tasks SET title=?1, updated=?3 WHERE id=?2", params![t.trim(), id, now])?;
    }
    if let Some(c) = b.category {
        db.execute("UPDATE tasks SET category=?1, updated=?3 WHERE id=?2", params![clean_category(&c)?, id, now])?;
    }
    if let Some(st) = b.status {
        db.execute("UPDATE tasks SET status=?1, updated=?3 WHERE id=?2", params![clean_status(&st)?, id, now])?;
    }
    if let Some(e) = b.estimate_min {
        db.execute("UPDATE tasks SET estimate_min=?1, updated=?3 WHERE id=?2", params![e.clamp(0, 100_000), id, now])?;
    }
    if let Some(r) = b.ref_ {
        db.execute("UPDATE tasks SET ref=?1 WHERE id=?2", params![r.chars().take(300).collect::<String>(), id])?;
    }
    if let Some(m) = b.milestone_id {
        let m = if m.is_empty() {
            None
        } else {
            Some(db.query_row("SELECT id FROM milestones WHERE id=?1 AND project_id=?2", params![m, pid], |r| r.get::<_, String>(0)).optional()?.ok_or_else(not_found)?)
        };
        db.execute("UPDATE tasks SET milestone_id=?1 WHERE id=?2", params![m, id])?;
    }
    bump(&s);
    Ok(Json(json!({"ok": true})))
}

pub(crate) async fn delete_task(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    let pid: String = db.query_row("SELECT project_id FROM tasks WHERE id=?1", [&id], |r| r.get(0)).optional()?.ok_or_else(not_found)?;
    require_member(&db, &pid, &u.id)?;
    db.execute("UPDATE sessions SET task_id=NULL WHERE task_id=?1", [&id])?;
    db.execute("DELETE FROM tasks WHERE id=?1", [&id])?;
    bump(&s);
    Ok(Json(json!({"ok": true})))
}
