//! Bug reports about the app itself. Admins see every report; everyone else sees their own.

use super::*;

// ---------- bug reports (about Devtime itself) ----------
#[derive(Deserialize)]
pub(crate) struct BugBody {
    title: Option<String>,
    details: Option<String>,
    /// App version, OS, settings summary… (JSON text from the app)
    info: Option<String>,
    /// Recent errors and log lines from the app.
    logs: Option<String>,
    project_id: Option<String>,
    status: Option<String>,
}

pub(crate) async fn create_bug(State(s): State<AppState>, headers: HeaderMap, Json(b): Json<BugBody>) -> R {
    let u = auth(&s, &headers)?;
    let title: String = b.title.unwrap_or_default().trim().chars().take(200).collect();
    if title.is_empty() {
        return Err(bad("say in a few words what went wrong"));
    }
    let id = new_id();
    let db = s.db.lock().unwrap();
    db.execute(
        "INSERT INTO bug_reports(id, user_id, project_id, title, details, info, logs, created) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
        params![
            id,
            u.id,
            b.project_id,
            title,
            b.details.unwrap_or_default().chars().take(10_000).collect::<String>(),
            b.info.unwrap_or_default().chars().take(20_000).collect::<String>(),
            b.logs.unwrap_or_default().chars().take(60_000).collect::<String>(),
            now_ms()
        ],
    )?;
    // Let the team know in Discord, if the project has it set up.
    if let Some(h) = b.project_id.as_deref().filter(|p| is_member(&db, p, &u.id).unwrap_or(false)).and_then(|p| discord::hook(&db, p)) {
        let who: String = db.query_row("SELECT display_name FROM users WHERE id=?1", [&u.id], |r| r.get(0)).unwrap_or_default();
        discord::post(h.url, format!("🐞 **{who}** reported a Devtime bug: {title}"));
    }
    bump(&s);
    Ok(Json(json!({"id": id})))
}

/// Admins (the host's first account) see every report; everyone else sees their own.
pub(crate) async fn list_bugs(State(s): State<AppState>, headers: HeaderMap) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    let mut st = db.prepare(
        "SELECT b.id, b.user_id, u.display_name, b.title, b.details, b.info, b.logs, b.status, b.created FROM bug_reports b JOIN users u ON u.id=b.user_id
         WHERE ?1 OR b.user_id=?2 ORDER BY b.created DESC LIMIT 200",
    )?;
    let rows = st
        .query_map(params![u.is_admin, u.id], |r| {
            Ok(json!({"id": r.get::<_, String>(0)?, "user_id": r.get::<_, String>(1)?, "user_name": r.get::<_, String>(2)?, "title": r.get::<_, String>(3)?,
                "details": r.get::<_, String>(4)?, "info": r.get::<_, String>(5)?, "logs": r.get::<_, String>(6)?, "status": r.get::<_, String>(7)?,
                "created": r.get::<_, i64>(8)?}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!(rows)))
}

pub(crate) async fn patch_bug(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<BugBody>) -> R {
    let u = auth(&s, &headers)?;
    if !u.is_admin {
        return Err(forbidden());
    }
    let db = s.db.lock().unwrap();
    if let Some(st) = b.status {
        if !["open", "fixed", "wontfix"].contains(&st.as_str()) {
            return Err(bad("status must be open, fixed or wontfix"));
        }
        db.execute("UPDATE bug_reports SET status=?1 WHERE id=?2", params![st, id])?;
    }
    bump(&s);
    Ok(Json(json!({"ok": true})))
}

pub(crate) async fn delete_bug(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    db.execute("DELETE FROM bug_reports WHERE id=?1 AND (?2 OR user_id=?3)", params![id, u.is_admin, u.id])?;
    bump(&s);
    Ok(Json(json!({"ok": true})))
}
