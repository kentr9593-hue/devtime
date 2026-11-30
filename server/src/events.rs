//! Unity editor events (play mode, waits, builds, errors), with build posts to Discord.

use super::*;

// ---------- Unity editor events (play mode, waits, builds, errors) ----------

pub(crate) const EVENT_KINDS: &[&str] = &["wait", "build", "errors", "play"];

#[derive(Deserialize)]
pub(crate) struct EventIn {
    id: String,
    kind: String,
    at: i64,
    #[serde(default)]
    ms: i64,
    #[serde(default)]
    data: Value,
}
#[derive(Deserialize)]
pub(crate) struct EventsBody {
    events: Vec<EventIn>,
}

pub(crate) fn size_text(bytes: i64) -> String {
    let b = bytes.max(0) as f64;
    if b >= 1024.0 * 1024.0 * 1024.0 {
        format!("{:.2} GB", b / 1024.0 / 1024.0 / 1024.0)
    } else if b >= 1024.0 * 1024.0 {
        format!("{:.1} MB", b / 1024.0 / 1024.0)
    } else {
        format!("{:.0} KB", b / 1024.0)
    }
}

pub(crate) async fn add_events(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<EventsBody>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    require_member(&db, &id, &u.id)?;
    let mut added = 0;
    for e in b.events.into_iter().take(500) {
        if e.id.len() < 8 || e.id.len() > 64 || !EVENT_KINDS.contains(&e.kind.as_str()) {
            continue;
        }
        let data = if e.data.is_object() { e.data.to_string() } else { "{}".into() };
        if data.len() > 4000 {
            continue;
        }
        let n = db.execute(
            "INSERT OR IGNORE INTO editor_events(id, project_id, user_id, kind, at, ms, data) VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![e.id, id, u.id, e.kind, e.at, e.ms.max(0), data],
        )?;
        added += n;
        if n == 1 && e.kind == "build" && e.data.get("result").and_then(|r| r.as_str()) == Some("Succeeded") {
            let builds: i64 = db.query_row("SELECT discord_builds FROM projects WHERE id=?1", [&id], |r| r.get(0)).unwrap_or(0);
            if let Some(h) = discord::hook(&db, &id).filter(|_| builds != 0) {
                let platform = e.data.get("platform").and_then(|p| p.as_str()).unwrap_or("?");
                let bytes = e.data.get("bytes").and_then(|p| p.as_i64()).unwrap_or(0);
                let size = if bytes > 0 { format!(": {}", size_text(bytes)) } else { String::new() };
                discord::post(h.url, format!("📦 **{}** built {} for {platform}{size} in {}", display_name(&db, &u.id), h.name, discord::dur(e.ms)));
            }
        }
    }
    if added > 0 {
        bump(&s);
    }
    Ok(Json(json!({"added": added})))
}

#[derive(Deserialize)]
pub(crate) struct SinceQuery {
    #[serde(default)]
    since: i64,
}

pub(crate) async fn list_events(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Query(q): Query<SinceQuery>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    require_member(&db, &id, &u.id)?;
    let mut st = db.prepare(
        "SELECT e.id, e.user_id, u.display_name, e.kind, e.at, e.ms, e.data FROM editor_events e JOIN users u ON u.id=e.user_id
         WHERE e.project_id=?1 AND e.at>=?2 ORDER BY e.at DESC LIMIT 20000",
    )?;
    let rows = st
        .query_map(params![id, q.since], |r| {
            let data: String = r.get(6)?;
            Ok(json!({"id": r.get::<_, String>(0)?, "user_id": r.get::<_, String>(1)?, "user": r.get::<_, String>(2)?, "kind": r.get::<_, String>(3)?,
                "at": r.get::<_, i64>(4)?, "ms": r.get::<_, i64>(5)?, "data": serde_json::from_str::<Value>(&data).unwrap_or(json!({}))}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!(rows)))
}
