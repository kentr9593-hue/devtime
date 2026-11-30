//! Accounts: sign-up, login (with slow-down after wrong passwords), logout, profile, and the admin's server settings.

use super::*;

#[derive(Deserialize)]
pub(crate) struct RegisterBody {
    username: String,
    password: String,
    display_name: Option<String>,
}

/// Hash a password on a blocking thread (Argon2 takes tens of milliseconds on purpose).
pub(crate) async fn hash_password(password: String) -> Result<String, ApiErr> {
    tokio::task::spawn_blocking(move || {
        Argon2::default().hash_password(password.as_bytes(), &SaltString::generate(&mut OsRng)).map(|h| h.to_string())
    })
    .await
    .ok()
    .and_then(Result::ok)
    .ok_or_else(|| bad("could not hash password"))
}

/// Check a password on a blocking thread. Unknown users are checked against a dummy hash, so
/// the answer takes as long either way and doesn't reveal which usernames exist.
pub(crate) async fn password_ok(password: String, hash: Option<String>) -> bool {
    static DUMMY: std::sync::LazyLock<String> = std::sync::LazyLock::new(|| {
        Argon2::default().hash_password(b"not a real password", &SaltString::generate(&mut OsRng)).map(|h| h.to_string()).unwrap_or_default()
    });
    tokio::task::spawn_blocking(move || {
        let known = hash.is_some();
        let hash = hash.unwrap_or_else(|| DUMMY.clone());
        let ok = PasswordHash::new(&hash).is_ok_and(|p| Argon2::default().verify_password(password.as_bytes(), &p).is_ok());
        ok && known
    })
    .await
    .unwrap_or(false)
}

/// Is sign-up allowed right now? The first account always can; after that the admin decides
/// (Settings → Server), unless the server was started with `--closed`.
pub(crate) fn signups_open(s: &AppState, db: &Connection) -> Result<bool, ApiErr> {
    let users: i64 = db.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))?;
    Ok(users == 0 || (s.open_registration && server_setting(db, "signups_open")?.as_deref() != Some("0")))
}

pub(crate) fn server_setting(db: &Connection, key: &str) -> Result<Option<String>, ApiErr> {
    Ok(db.query_row("SELECT value FROM server_settings WHERE key=?1", [key], |r| r.get(0)).optional()?)
}

pub(crate) async fn register(State(s): State<AppState>, Json(b): Json<RegisterBody>) -> R {
    let username = b.username.trim().to_string();
    if username.len() < 2 || username.len() > 32 || !username.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-' || c == '.') {
        return Err(bad("username must be 2-32 letters, numbers, _ - or ."));
    }
    if b.password.chars().count() < 8 {
        return Err(bad("password must be at least 8 characters"));
    }
    if !signups_open(&s, &s.db.lock().unwrap())? {
        return Err(ApiErr(StatusCode::FORBIDDEN, "sign-ups are closed on this server (the host can open them in Settings → Server)".into()));
    }
    let hash = hash_password(b.password).await?;
    let db = s.db.lock().unwrap();
    // Checked again: another sign-up may have happened while the password was being hashed.
    let first = db.query_row("SELECT COUNT(*) FROM users", [], |r| r.get::<_, i64>(0))? == 0;
    if !signups_open(&s, &db)? {
        return Err(ApiErr(StatusCode::FORBIDDEN, "sign-ups are closed on this server".into()));
    }
    let exists = db.query_row("SELECT 1 FROM users WHERE username=?1", [&username], |_| Ok(())).optional()?;
    if exists.is_some() {
        return Err(ApiErr(StatusCode::CONFLICT, "that username is taken".into()));
    }
    let id = new_id();
    let display = b.display_name.filter(|d| !d.trim().is_empty()).unwrap_or_else(|| username.clone());
    db.execute(
        "INSERT INTO users(id, username, display_name, pass_hash, is_admin, created) VALUES(?1,?2,?3,?4,?5,?6)",
        params![id, username, display.trim(), hash, first as i64, now_ms()],
    )?;
    let token = format!("{}{}", new_id(), new_id());
    db.execute("INSERT INTO tokens(token, user_id, created) VALUES(?1,?2,?3)", params![token, id, now_ms()])?;
    // Everyone gets a starter project so the app is usable right away.
    let pid = new_id();
    db.execute("INSERT INTO projects(id, name, owner_id, created) VALUES(?1,?2,?3,?4)", params![pid, "My Game", id, now_ms()])?;
    db.execute("INSERT INTO members(project_id, user_id) VALUES(?1,?2)", params![pid, id])?;
    bump(&s);
    Ok(Json(json!({"token": token, "user": user_json(&db, &id)?})))
}

#[derive(Deserialize)]
pub(crate) struct LoginBody {
    username: String,
    password: String,
}

/// Seconds until `username` may try again after too many wrong passwords (0 = now).
pub(crate) fn login_wait(s: &AppState, username: &str) -> i64 {
    let fails = s.login_fails.lock().unwrap();
    fails.get(username).map(|&(_, _, until)| ((until - now_ms()) + 999) / 1000).unwrap_or(0).max(0)
}

/// Remember a wrong password. After FREE_TRIES the wait doubles each time: 30 s, 1 min, 2 min … 15 min.
pub(crate) fn login_failed(s: &AppState, username: &str) {
    let mut fails = s.login_fails.lock().unwrap();
    let now = now_ms();
    // Forget usernames with no wrong password for an hour (keeps the list small).
    fails.retain(|_, &mut (_, last, _)| now - last < 3_600_000);
    let e = fails.entry(username.to_string()).or_insert((0, 0, 0));
    e.0 += 1;
    e.1 = now;
    if e.0 >= FREE_TRIES {
        let wait_s = (30i64 << (e.0 - FREE_TRIES).min(5)).min(15 * 60);
        e.2 = now + wait_s * 1000;
    }
}

pub(crate) async fn login(State(s): State<AppState>, Json(b): Json<LoginBody>) -> R {
    let username = b.username.trim().to_lowercase();
    let wait = login_wait(&s, &username);
    if wait > 0 {
        return Err(ApiErr(StatusCode::TOO_MANY_REQUESTS, format!("too many wrong passwords; try again in {wait} seconds")));
    }
    let row: Option<(String, String)> = s
        .db
        .lock()
        .unwrap()
        .query_row("SELECT id, pass_hash FROM users WHERE username=?1", [&username], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    let (id, hash) = match row {
        Some((id, hash)) => (Some(id), Some(hash)),
        None => (None, None),
    };
    let ok = password_ok(b.password, hash).await;
    let Some(id) = id.filter(|_| ok) else {
        login_failed(&s, &username);
        return Err(ApiErr(StatusCode::UNAUTHORIZED, "wrong username or password".into()));
    };
    s.login_fails.lock().unwrap().remove(&username);
    let db = s.db.lock().unwrap();
    let token = format!("{}{}", new_id(), new_id());
    db.execute("INSERT INTO tokens(token, user_id, created) VALUES(?1,?2,?3)", params![token, id, now_ms()])?;
    Ok(Json(json!({"token": token, "user": user_json(&db, &id)?})))
}

pub(crate) async fn logout(State(s): State<AppState>, headers: HeaderMap) -> R {
    if let Some(tok) = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")) {
        s.db.lock().unwrap().execute("DELETE FROM tokens WHERE token=?1", [tok])?;
    }
    Ok(Json(json!({"ok": true})))
}

pub(crate) async fn get_me(State(s): State<AppState>, headers: HeaderMap) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    Ok(Json(user_json(&db, &u.id)?))
}

#[derive(Deserialize)]
pub(crate) struct PatchMe {
    display_name: Option<String>,
    weekly_goal_min: Option<i64>,
}
pub(crate) async fn patch_me(State(s): State<AppState>, headers: HeaderMap, Json(b): Json<PatchMe>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    if let Some(d) = b.display_name.filter(|d| !d.trim().is_empty()) {
        db.execute("UPDATE users SET display_name=?1 WHERE id=?2", params![d.trim(), u.id])?;
    }
    if let Some(g) = b.weekly_goal_min {
        db.execute("UPDATE users SET weekly_goal_min=?1 WHERE id=?2", params![g.clamp(0, 168 * 60), u.id])?;
    }
    bump(&s);
    Ok(Json(user_json(&db, &u.id)?))
}

// ---------- server settings (admin) ----------
pub(crate) async fn get_server(State(s): State<AppState>, headers: HeaderMap) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    let users: i64 = db.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))?;
    Ok(Json(json!({
        "signups_open": server_setting(&db, "signups_open")?.as_deref() != Some("0"),
        // `--closed` on the command line overrides the setting.
        "signups_locked": !s.open_registration,
        "users": users,
        "is_admin": u.is_admin,
    })))
}

#[derive(Deserialize)]
pub(crate) struct ServerBody {
    signups_open: Option<bool>,
}
pub(crate) async fn patch_server(State(s): State<AppState>, headers: HeaderMap, Json(b): Json<ServerBody>) -> R {
    let u = auth(&s, &headers)?;
    if !u.is_admin {
        return Err(ApiErr(StatusCode::FORBIDDEN, "only the host's admin account can change this".into()));
    }
    if let Some(open) = b.signups_open {
        s.db.lock().unwrap().execute(
            "INSERT INTO server_settings(key, value) VALUES('signups_open', ?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            [if open { "1" } else { "0" }],
        )?;
    }
    get_server(State(s), headers).await
}
