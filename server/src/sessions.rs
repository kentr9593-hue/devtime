//! Tracked time. Sessions are saved by client-made ids, so offline clients can safely send them again.

use super::*;

// ---------- sessions ----------
pub(crate) const SESSION_COLS: &str = "s.id, s.project_id, s.user_id, u.display_name, s.task_id, s.category, s.start, s.end, s.last_seen, s.note, s.idle_trimmed, s.source, s.auto_note, s.worked_on, s.branch";
pub(crate) fn session_row(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(json!({"id": r.get::<_, String>(0)?, "project_id": r.get::<_, String>(1)?, "user_id": r.get::<_, String>(2)?,
        "user_name": r.get::<_, String>(3)?, "task_id": r.get::<_, Option<String>>(4)?, "category": r.get::<_, String>(5)?,
        "start": r.get::<_, i64>(6)?, "end": r.get::<_, Option<i64>>(7)?, "last_seen": r.get::<_, i64>(8)?,
        "note": r.get::<_, String>(9)?, "idle_trimmed": r.get::<_, i64>(10)?, "source": r.get::<_, String>(11)?,
        "auto_note": r.get::<_, String>(12)?, "worked_on": r.get::<_, String>(13)?,
        "branch": r.get::<_, String>(14)?}))
}

#[derive(Deserialize)]
pub(crate) struct RangeQ {
    from: Option<i64>,
    to: Option<i64>,
}
pub(crate) async fn list_sessions(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Query(q): Query<RangeQ>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    require_member(&db, &id, &u.id)?;
    close_stale(&db)?;
    let from = q.from.unwrap_or(0);
    let to = q.to.unwrap_or(i64::MAX);
    let sql = format!(
        "SELECT {SESSION_COLS} FROM sessions s JOIN users u ON u.id=s.user_id
         WHERE s.project_id=?1 AND s.start < ?3 AND COALESCE(s.end, ?4) > ?2 ORDER BY s.start"
    );
    let mut st = db.prepare(&sql)?;
    let rows = st.query_map(params![id, from, to, now_ms()], session_row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!(rows)))
}

pub(crate) async fn live(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    require_member(&db, &id, &u.id)?;
    close_stale(&db)?;
    let sql = format!(
        "SELECT {SESSION_COLS} FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.project_id=?1 AND s.end IS NULL ORDER BY s.start"
    );
    let mut st = db.prepare(&sql)?;
    let rows = st.query_map([&id], session_row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!(rows)))
}

#[derive(Deserialize)]
pub(crate) struct SessionBody {
    id: String,
    project_id: String,
    task_id: Option<String>,
    category: String,
    start: i64,
    end: Option<i64>,
    note: Option<String>,
    idle_trimmed: Option<i64>,
    source: Option<String>,
    /// Generated from commits / AI. Omitted = keep what's stored.
    auto_note: Option<String>,
    /// Scenes and files seen in work-app window titles, one per line. Omitted = keep what's stored.
    worked_on: Option<String>,
    /// Git branch checked out while tracking. Omitted = keep what's stored.
    branch: Option<String>,
}

/// Create-or-update by client-generated id. Idempotent, so offline clients can safely replay.
pub(crate) async fn upsert_session(State(s): State<AppState>, headers: HeaderMap, Json(b): Json<SessionBody>) -> R {
    let u = auth(&s, &headers)?;
    if b.id.len() < 8 || b.id.len() > 64 {
        return Err(bad("bad session id"));
    }
    let cat = clean_category(&b.category)?;
    if let Some(e) = b.end {
        if e < b.start {
            return Err(bad("session ends before it starts"));
        }
    }
    let db = s.db.lock().unwrap();
    require_member(&db, &b.project_id, &u.id)?;
    let existing: Option<String> = db.query_row("SELECT user_id FROM sessions WHERE id=?1", [&b.id], |r| r.get(0)).optional()?;
    if let Some(owner) = &existing {
        if owner != &u.id {
            return Err(forbidden());
        }
    }
    let task_id = match b.task_id.filter(|t| !t.is_empty()) {
        Some(t) => db
            .query_row("SELECT id FROM tasks WHERE id=?1 AND project_id=?2", params![t, b.project_id], |r| r.get::<_, String>(0))
            .optional()?,
        None => None,
    };
    let now = now_ms();
    let last_seen = b.end.unwrap_or(now);
    let note: String = b.note.unwrap_or_default().chars().take(4000).collect();
    let auto_note: Option<String> = b.auto_note.map(|a| a.chars().take(8000).collect());
    let worked_on: Option<String> = b.worked_on.map(|a| a.chars().take(4000).collect());
    let branch: Option<String> = b.branch.map(|a| a.chars().take(200).collect());
    let source = b.source.unwrap_or_else(|| "manual".into());
    db.execute(
        "INSERT INTO sessions(id, project_id, user_id, task_id, category, start, end, last_seen, note, idle_trimmed, source, updated, auto_note, worked_on, branch)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,COALESCE(?13,''),COALESCE(?14,''),COALESCE(?15,''))
         ON CONFLICT(id) DO UPDATE SET project_id=excluded.project_id, task_id=excluded.task_id, category=excluded.category,
           start=excluded.start, end=excluded.end, last_seen=excluded.last_seen, note=excluded.note,
           idle_trimmed=excluded.idle_trimmed, source=excluded.source, updated=excluded.updated,
           auto_note=COALESCE(?13, sessions.auto_note), worked_on=COALESCE(?14, sessions.worked_on), branch=COALESCE(?15, sessions.branch)",
        params![b.id, b.project_id, u.id, task_id, cat, b.start, b.end, last_seen, note, b.idle_trimmed.unwrap_or(0), source, now, auto_note, worked_on, branch],
    )?;
    if b.end.is_none() {
        discord::on_running(&s, &db, &b.project_id, &u.id, &b.id, b.start, &cat, task_id.as_deref());
    }
    bump(&s);
    let sql = format!("SELECT {SESSION_COLS} FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=?1");
    Ok(Json(db.query_row(&sql, [&b.id], session_row)?))
}

pub(crate) async fn delete_session(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    let owner: Option<String> = db.query_row("SELECT user_id FROM sessions WHERE id=?1", [&id], |r| r.get(0)).optional()?;
    match owner {
        None => Ok(Json(json!({"ok": true}))), // already gone: fine for replays
        Some(o) if o == u.id => {
            db.execute("DELETE FROM sessions WHERE id=?1", [&id])?;
            bump(&s);
            Ok(Json(json!({"ok": true})))
        }
        Some(_) => Err(forbidden()),
    }
}


pub(crate) fn close_stale(db: &Connection) -> Result<usize, ApiErr> {
    let cutoff = now_ms() - STALE_MS;
    Ok(db.execute("UPDATE sessions SET end=last_seen, updated=?2 WHERE end IS NULL AND last_seen < ?1", params![cutoff, now_ms()])?)
}
