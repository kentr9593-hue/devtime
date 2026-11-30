//! Projects, their members and milestones, and posting to the project's Discord.

use super::*;

// ---------- projects ----------
pub(crate) async fn list_projects(State(s): State<AppState>, headers: HeaderMap) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    let mut st = db.prepare(
        "SELECT p.id, p.name, p.color, p.owner_id, (SELECT COUNT(*) FROM members m2 WHERE m2.project_id=p.id), p.github_repo, p.ai_instructions,
            p.discord_webhook, p.discord_live, p.discord_daily, p.discord_hour, p.discord_builds,
            p.discord_bot_token<>'', p.discord_bug_channel, p.discord_bug_status,
            p.steam_appid, p.steam_key<>'', p.steam_status, p.steam_discord, p.preset, p.category_labels
         FROM projects p JOIN members m ON m.project_id=p.id WHERE m.user_id=?1 ORDER BY p.created",
    )?;
    let rows = st
        .query_map([&u.id], |r| {
            let owner: String = r.get(3)?;
            let hook: String = r.get(7)?;
            Ok(json!({"id": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "color": r.get::<_, String>(2)?,
                "owner_id": owner, "member_count": r.get::<_, i64>(4)?,
                "github_repo": r.get::<_, String>(5)?, "ai_instructions": r.get::<_, String>(6)?,
                // The webhook link is only shown to the owner; everyone else just sees whether it's set.
                "discord_webhook": if owner == u.id || u.is_admin { hook.clone() } else { String::new() },
                "discord_set": !hook.is_empty(), "discord_live": r.get::<_, i64>(8)? != 0,
                "discord_daily": r.get::<_, i64>(9)? != 0, "discord_hour": r.get::<_, i64>(10)?,
                "discord_builds": r.get::<_, i64>(11)? != 0,
                // The bot token is never sent back, only whether one is set.
                "discord_bot_set": r.get::<_, bool>(12)?, "discord_bug_channel": r.get::<_, String>(13)?,
                "discord_bug_status": r.get::<_, String>(14)?,
                // The Steam key is never sent back, only whether one is set.
                "steam_appid": r.get::<_, String>(15)?, "steam_set": r.get::<_, bool>(16)?,
                "steam_status": r.get::<_, String>(17)?, "steam_discord": r.get::<_, i64>(18)? != 0,
                "preset": r.get::<_, String>(19)?, "category_labels": labels_json(&r.get::<_, String>(20)?)}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!(rows)))
}

#[derive(Deserialize)]
pub(crate) struct ProjectBody {
    name: Option<String>,
    color: Option<String>,
    github_repo: Option<String>,
    ai_instructions: Option<String>,
    discord_webhook: Option<String>,
    discord_live: Option<bool>,
    discord_daily: Option<bool>,
    discord_hour: Option<i64>,
    discord_builds: Option<bool>,
    /// Steam app id ("" = none).
    steam_appid: Option<String>,
    /// Steamworks Financial API key ("" = remove). Never sent back.
    steam_key: Option<String>,
    /// Add the wishlist line to the daily Discord summary.
    steam_discord: Option<bool>,
    /// "gamedev", "video", "school", "gaming" or "custom": which category names the project shows.
    preset: Option<String>,
    /// Own names for categories, e.g. {"code": "Scripting"}. An empty object clears them.
    category_labels: Option<std::collections::HashMap<String, String>>,
    /// Discord bot token for reading the bug reports channel ("" = remove).
    discord_bot_token: Option<String>,
    /// Channel id of the bug reports channel.
    discord_bug_channel: Option<String>,
    /// Minutes to add to UTC to get the owner's local time (for the daily summary hour).
    tz_offset: Option<i64>,
}
pub(crate) async fn create_project(State(s): State<AppState>, headers: HeaderMap, Json(b): Json<ProjectBody>) -> R {
    let u = auth(&s, &headers)?;
    let name = b.name.unwrap_or_default().trim().to_string();
    if name.is_empty() {
        return Err(bad("project needs a name"));
    }
    let db = s.db.lock().unwrap();
    let id = new_id();
    db.execute(
        "INSERT INTO projects(id, name, color, owner_id, created) VALUES(?1,?2,?3,?4,?5)",
        params![id, name, b.color.unwrap_or_else(|| "#19c233".into()), u.id, now_ms()],
    )?;
    db.execute("INSERT INTO members(project_id, user_id) VALUES(?1,?2)", params![id, u.id])?;
    bump(&s);
    Ok(Json(json!({"id": id, "name": name})))
}

pub(crate) async fn patch_project(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<ProjectBody>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    if project_owner(&db, &id)? != u.id && !u.is_admin {
        return Err(forbidden());
    }
    if let Some(n) = b.name.filter(|n| !n.trim().is_empty()) {
        db.execute("UPDATE projects SET name=?1 WHERE id=?2", params![n.trim(), id])?;
    }
    if let Some(c) = b.color {
        db.execute("UPDATE projects SET color=?1 WHERE id=?2", params![c, id])?;
    }
    if let Some(r) = b.github_repo {
        let r = r.trim().trim_start_matches("https://github.com/").trim_end_matches(".git").trim_matches('/').to_string();
        db.execute("UPDATE projects SET github_repo=?1 WHERE id=?2", params![r, id])?;
    }
    if let Some(i) = b.ai_instructions {
        let i: String = i.chars().take(4000).collect();
        db.execute("UPDATE projects SET ai_instructions=?1 WHERE id=?2", params![i, id])?;
    }
    if let Some(w) = b.discord_webhook {
        let w = w.trim().to_string();
        if !discord::valid_webhook(&w) {
            return Err(bad("that isn't a Discord webhook link (it starts with https://discord.com/api/webhooks/)"));
        }
        db.execute("UPDATE projects SET discord_webhook=?1 WHERE id=?2", params![w, id])?;
    }
    if let Some(v) = b.discord_live {
        db.execute("UPDATE projects SET discord_live=?1 WHERE id=?2", params![v as i64, id])?;
    }
    if let Some(v) = b.discord_daily {
        db.execute("UPDATE projects SET discord_daily=?1 WHERE id=?2", params![v as i64, id])?;
    }
    if let Some(t) = b.discord_bot_token {
        let t = t.trim().trim_start_matches("Bot ").to_string();
        if t.len() > 200 || t.contains(char::is_whitespace) {
            return Err(bad("that doesn't look like a bot token"));
        }
        db.execute("UPDATE projects SET discord_bot_token=?1, discord_bug_status='' WHERE id=?2", params![t, id])?;
    }
    if let Some(c) = b.discord_bug_channel {
        let c = c.trim().to_string();
        if !c.is_empty() && (!c.chars().all(|x| x.is_ascii_digit()) || c.len() > 25) {
            return Err(bad("the channel ID is a long number (right-click the channel → Copy Channel ID)"));
        }
        // Start from new messages in the newly picked channel.
        db.execute("UPDATE projects SET discord_bug_channel=?1, discord_bug_last='', discord_bug_status='' WHERE id=?2", params![c, id])?;
    }
    if let Some(p) = b.preset {
        if !PRESETS.contains(&p.as_str()) {
            return Err(bad("unknown preset"));
        }
        db.execute("UPDATE projects SET preset=?1 WHERE id=?2", params![p, id])?;
    }
    if let Some(labels) = b.category_labels {
        let mut clean = serde_json::Map::new();
        for (cat, label) in labels {
            let label = label.trim();
            if !CATEGORIES.contains(&cat.as_str()) || label.is_empty() || label.chars().count() > 24 {
                return Err(bad("a category name is 1 to 24 characters"));
            }
            clean.insert(cat, json!(label));
        }
        let stored = if clean.is_empty() { String::new() } else { Value::Object(clean).to_string() };
        db.execute("UPDATE projects SET category_labels=?1 WHERE id=?2", params![stored, id])?;
    }
    let steam_changed = b.steam_appid.is_some() || b.steam_key.is_some();
    if let Some(a) = b.steam_appid {
        let a = a.trim().to_string();
        if !a.is_empty() && (a.len() > 10 || !a.chars().all(|c| c.is_ascii_digit())) {
            return Err(bad("the Steam app ID is a number (it's in your game's store page address)"));
        }
        let old: String = db.query_row("SELECT steam_appid FROM projects WHERE id=?1", [&id], |r| r.get(0))?;
        if old != a {
            // A different game: its numbers start from scratch instead of mixing with the old one's.
            db.execute("UPDATE projects SET steam_appid=?1, steam_status='', steam_min_date='' WHERE id=?2", params![a, id])?;
            db.execute("DELETE FROM wishlist_days WHERE project_id=?1", [&id])?;
        }
    }
    if let Some(k) = b.steam_key {
        let k = k.trim().to_string();
        if !k.is_empty() && (k.len() != 32 || !k.chars().all(|c| c.is_ascii_hexdigit())) {
            return Err(bad("that doesn't look like a Steam Web API key (32 letters and numbers)"));
        }
        db.execute("UPDATE projects SET steam_key=?1, steam_status='' WHERE id=?2", params![k, id])?;
    }
    if let Some(v) = b.steam_discord {
        db.execute("UPDATE projects SET steam_discord=?1 WHERE id=?2", params![v as i64, id])?;
    }
    if steam_changed {
        // Check the new settings now instead of at the next half-hour round.
        s.steam_wake.notify_one();
    }
    if let Some(v) = b.discord_builds {
        db.execute("UPDATE projects SET discord_builds=?1 WHERE id=?2", params![v as i64, id])?;
    }
    if let Some(h) = b.discord_hour {
        db.execute("UPDATE projects SET discord_hour=?1 WHERE id=?2", params![h.clamp(0, 23), id])?;
    }
    if let Some(t) = b.tz_offset {
        db.execute("UPDATE projects SET tz_offset=?1 WHERE id=?2", params![t.clamp(-14 * 60, 14 * 60), id])?;
    }
    bump(&s);
    Ok(Json(json!({"ok": true})))
}

/// Send a test message to the project's Discord channel.
pub(crate) async fn discord_test(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let (url, name) = {
        let db = s.db.lock().unwrap();
        if project_owner(&db, &id)? != u.id && !u.is_admin {
            return Err(forbidden());
        }
        db.query_row("SELECT discord_webhook, name FROM projects WHERE id=?1", [&id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
    };
    if url.is_empty() {
        return Err(bad("set a Discord webhook link first"));
    }
    discord::send(&url, &format!("✅ Logbook is connected. Updates for **{name}** will show up here.")).await.map_err(|e| bad(&e))?;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
pub(crate) struct FileQuery {
    name: String,
    #[serde(default)]
    message: String,
}

/// Post a file (an instant-replay clip or GIF) to the project's Discord channel. Any member can, but
/// only the server knows the webhook link.
pub(crate) async fn discord_file(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Query(q): Query<FileQuery>, body: axum::body::Bytes) -> R {
    let u = auth(&s, &headers)?;
    let name: String = q.name.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')).take(80).collect();
    let mime = if name.ends_with(".gif") {
        "image/gif"
    } else if name.ends_with(".mp4") {
        "video/mp4"
    } else if name.ends_with(".png") {
        "image/png"
    } else {
        return Err(bad("only .mp4, .gif and .png files can be posted"));
    };
    if body.is_empty() || body.len() > 10 * 1024 * 1024 {
        return Err(bad("the file has to be under Discord's 10 MB limit"));
    }
    let (url, project, who) = {
        let db = s.db.lock().unwrap();
        require_member(&db, &id, &u.id)?;
        let h = discord::hook(&db, &id).ok_or_else(|| bad("this project has no Discord channel set (Settings → Discord)"))?;
        (h.url, h.name, display_name(&db, &u.id))
    };
    let msg: String = q.message.trim().chars().take(1500).collect();
    let content = if msg.is_empty() { format!("🎬 **{who}** · {project}") } else { format!("🎬 **{who}** · {project}: {msg}") };
    discord::send_file(&url, &content, &name, mime, body.to_vec()).await.map_err(|e| bad(&e))?;
    Ok(Json(json!({"ok": true})))
}

// ---------- milestones ----------
pub(crate) async fn list_milestones(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    require_member(&db, &id, &u.id)?;
    let mut st = db.prepare("SELECT id, name, due, created FROM milestones WHERE project_id=?1 ORDER BY COALESCE(due, 9e15), created")?;
    let rows = st
        .query_map([&id], |r| Ok(json!({"id": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "due": r.get::<_, Option<i64>>(2)?, "created": r.get::<_, i64>(3)?})))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!(rows)))
}

#[derive(Deserialize)]
pub(crate) struct MilestoneBody {
    name: Option<String>,
    /// ms since 1970; 0 = no due date
    due: Option<i64>,
}

/// The milestone called `name` in a project, created if it doesn't exist yet.
pub(crate) fn milestone_by_name(db: &Connection, project: &str, name: &str) -> Result<String, ApiErr> {
    let name: String = name.trim().chars().take(100).collect();
    if let Some(id) = db.query_row("SELECT id FROM milestones WHERE project_id=?1 AND name=?2 COLLATE NOCASE", params![project, name], |r| r.get(0)).optional()? {
        return Ok(id);
    }
    let id = new_id();
    db.execute("INSERT INTO milestones(id, project_id, name, due, created) VALUES(?1,?2,?3,NULL,?4)", params![id, project, name, now_ms()])?;
    Ok(id)
}

pub(crate) async fn create_milestone(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<MilestoneBody>) -> R {
    let u = auth(&s, &headers)?;
    let name = b.name.unwrap_or_default();
    if name.trim().is_empty() {
        return Err(bad("milestone needs a name"));
    }
    let db = s.db.lock().unwrap();
    require_member(&db, &id, &u.id)?;
    let mid = milestone_by_name(&db, &id, &name)?;
    if let Some(d) = b.due {
        db.execute("UPDATE milestones SET due=?1 WHERE id=?2", params![if d > 0 { Some(d) } else { None }, mid])?;
    }
    bump(&s);
    Ok(Json(json!({"id": mid})))
}

pub(crate) async fn patch_milestone(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<MilestoneBody>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    let pid: String = db.query_row("SELECT project_id FROM milestones WHERE id=?1", [&id], |r| r.get(0)).optional()?.ok_or_else(not_found)?;
    require_member(&db, &pid, &u.id)?;
    if let Some(n) = b.name.filter(|n| !n.trim().is_empty()) {
        db.execute("UPDATE milestones SET name=?1 WHERE id=?2", params![n.trim(), id])?;
    }
    if let Some(d) = b.due {
        db.execute("UPDATE milestones SET due=?1 WHERE id=?2", params![if d > 0 { Some(d) } else { None }, id])?;
    }
    bump(&s);
    Ok(Json(json!({"ok": true})))
}

pub(crate) async fn delete_milestone(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    let pid: String = db.query_row("SELECT project_id FROM milestones WHERE id=?1", [&id], |r| r.get(0)).optional()?.ok_or_else(not_found)?;
    require_member(&db, &pid, &u.id)?;
    db.execute("UPDATE tasks SET milestone_id=NULL WHERE milestone_id=?1", [&id])?;
    db.execute("DELETE FROM milestones WHERE id=?1", [&id])?;
    bump(&s);
    Ok(Json(json!({"ok": true})))
}

pub(crate) async fn delete_project(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    if project_owner(&db, &id)? != u.id && !u.is_admin {
        return Err(forbidden());
    }
    db.execute("DELETE FROM projects WHERE id=?1", [&id])?;
    bump(&s);
    Ok(Json(json!({"ok": true})))
}

pub(crate) async fn list_members(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    require_member(&db, &id, &u.id)?;
    let mut st = db.prepare(
        "SELECT u.id, u.username, u.display_name, u.weekly_goal_min FROM members m JOIN users u ON u.id=m.user_id
         WHERE m.project_id=?1 ORDER BY u.display_name",
    )?;
    let rows = st
        .query_map([&id], |r| {
            Ok(json!({"id": r.get::<_, String>(0)?, "username": r.get::<_, String>(1)?, "display_name": r.get::<_, String>(2)?,
                "weekly_goal_min": r.get::<_, i64>(3)?}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!(rows)))
}

#[derive(Deserialize)]
pub(crate) struct AddMember {
    username: String,
}
pub(crate) async fn add_member(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<AddMember>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    if project_owner(&db, &id)? != u.id && !u.is_admin {
        return Err(ApiErr(StatusCode::FORBIDDEN, "only the project owner can add people".into()));
    }
    let uid: String = db
        .query_row("SELECT id FROM users WHERE username=?1", [b.username.trim()], |r| r.get(0))
        .optional()?
        .ok_or(ApiErr(StatusCode::NOT_FOUND, "no account with that username yet — have them sign up first".into()))?;
    db.execute("INSERT OR IGNORE INTO members(project_id, user_id) VALUES(?1,?2)", params![id, uid])?;
    bump(&s);
    Ok(Json(json!({"ok": true})))
}

pub(crate) async fn remove_member(State(s): State<AppState>, headers: HeaderMap, Path((id, uid)): Path<(String, String)>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    let owner = project_owner(&db, &id)?;
    if owner != u.id && uid != u.id && !u.is_admin {
        return Err(forbidden());
    }
    if uid == owner {
        return Err(bad("the owner can't leave their own project"));
    }
    db.execute("DELETE FROM members WHERE project_id=?1 AND user_id=?2", params![id, uid])?;
    bump(&s);
    Ok(Json(json!({"ok": true})))
}

// ---------- presets ----------
pub(crate) const PRESETS: &[&str] = &["gamedev", "video", "school", "gaming", "custom"];

/// A preset's names for the categories, in `CATEGORIES` order. (The app has the same table in presets.ts.)
fn preset_labels(preset: &str) -> [&'static str; 7] {
    match preset {
        "video" => ["Scripting", "Recording", "Editing", "Thumbnails", "Setup", "Publishing", "Other"],
        "school" => ["Class", "Homework", "Studying", "Reading", "Writing", "Projects", "Other"],
        "gaming" => ["Playing", "Practice", "Streaming", "Clips & editing", "Setup", "Social", "Other"],
        _ => ["Code", "Art", "Audio", "Design", "Testing", "Planning", "Other"],
    }
}

fn labels_json(stored: &str) -> Value {
    serde_json::from_str::<Value>(stored).ok().filter(Value::is_object).unwrap_or_else(|| json!({}))
}

/// What this project calls a category: its own name for it, else the preset's.
pub(crate) fn category_label(db: &Connection, project: &str, category: &str) -> String {
    let (preset, own): (String, String) = db
        .query_row("SELECT preset, category_labels FROM projects WHERE id=?1", [project], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap_or_default();
    if let Some(name) = labels_json(&own)[category].as_str() {
        return name.to_string();
    }
    let i = CATEGORIES.iter().position(|c| *c == category).unwrap_or(CATEGORIES.len() - 1);
    preset_labels(&preset)[i].to_string()
}
