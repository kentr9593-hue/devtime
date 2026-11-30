//! Devtime sync server: accounts, projects, tasks and time sessions in one SQLite file.
//! Runs standalone (`devtime-server`) or embedded inside the desktop app ("host mode").

use rand_core::OsRng;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use axum::extract::{ConnectInfo, Path, Query, Request, State};
use axum::http::{header, HeaderMap, StatusCode, Uri};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

pub const CATEGORIES: &[&str] = &["code", "art", "audio", "design", "testing", "planning", "other"];
/// A running session with no heartbeat for this long is closed at its last heartbeat.
const STALE_MS: i64 = 10 * 60 * 1000;

pub mod backup;
mod discord;

#[derive(rust_embed::Embed)]
#[folder = "../web/dist"]
#[allow_missing = true]
struct WebAssets;

pub struct Config {
    pub db_path: PathBuf,
    pub addr: SocketAddr,
    pub open_registration: bool,
    /// Accept connections from any network. Off: only this computer and Tailscale (100.64.0.0/10).
    pub any_network: bool,
}

/// How a server accepts people.
#[derive(Clone, Copy)]
pub struct Options {
    /// `false` (`--closed`): only the first account can sign up, whatever the admin setting says.
    pub open_registration: bool,
    /// Accept connections from any network instead of only this computer and Tailscale.
    pub any_network: bool,
}
impl Default for Options {
    fn default() -> Self {
        Options { open_registration: true, any_network: false }
    }
}

/// Wrong passwords allowed for one username before logins for it are slowed down.
const FREE_TRIES: u32 = 5;

pub(crate) struct Inner {
    pub(crate) db: Mutex<Connection>,
    rev: AtomicU64,
    open_registration: bool,
    /// (user, project) → when their current working stretch began (for Discord start/stop posts).
    pub(crate) live: Mutex<std::collections::HashMap<(String, String), i64>>,
    /// Lowercase username → (wrong passwords in a row, last wrong one in ms, no more tries before this time in ms).
    login_fails: Mutex<std::collections::HashMap<String, (u32, i64, i64)>>,
}
type AppState = Arc<Inner>;

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64
}
pub(crate) fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

// ---------- errors ----------
pub struct ApiErr(StatusCode, String);
impl IntoResponse for ApiErr {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}
impl From<rusqlite::Error> for ApiErr {
    fn from(e: rusqlite::Error) -> Self {
        ApiErr(StatusCode::INTERNAL_SERVER_ERROR, format!("database error: {e}"))
    }
}
fn bad(msg: &str) -> ApiErr {
    ApiErr(StatusCode::BAD_REQUEST, msg.into())
}
fn forbidden() -> ApiErr {
    ApiErr(StatusCode::FORBIDDEN, "not allowed".into())
}
fn not_found() -> ApiErr {
    ApiErr(StatusCode::NOT_FOUND, "not found".into())
}
type R = Result<Json<Value>, ApiErr>;

// ---------- schema ----------
const SCHEMA: &str = r#"
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, display_name TEXT NOT NULL,
  pass_hash TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, weekly_goal_min INTEGER NOT NULL DEFAULT 600,
  created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tokens(token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#19c233',
  owner_id TEXT NOT NULL REFERENCES users(id), created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS members(project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(project_id, user_id));
CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'code', status TEXT NOT NULL DEFAULT 'todo',
  created_by TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id), task_id TEXT, category TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER,
  last_seen INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', idle_trimmed INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'manual', updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_proj_start ON sessions(project_id, start);
CREATE INDEX IF NOT EXISTS sessions_running ON sessions(end) WHERE end IS NULL;
CREATE TABLE IF NOT EXISTS bug_reports(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT, title TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', info TEXT NOT NULL DEFAULT '', logs TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open', created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS milestones(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL, due INTEGER, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS editor_events(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, at INTEGER NOT NULL, ms INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL DEFAULT '{}');
CREATE INDEX IF NOT EXISTS editor_events_proj_at ON editor_events(project_id, at);
CREATE INDEX IF NOT EXISTS sessions_task ON sessions(task_id);
CREATE INDEX IF NOT EXISTS sessions_user_proj ON sessions(user_id, project_id, start);
CREATE INDEX IF NOT EXISTS tasks_proj ON tasks(project_id);
CREATE INDEX IF NOT EXISTS tokens_user ON tokens(user_id);
CREATE TABLE IF NOT EXISTS server_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS bug_links(message_id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL, channel_id TEXT NOT NULL, created INTEGER NOT NULL, replied INTEGER NOT NULL DEFAULT 0);
"#;

pub fn open_db(path: &std::path::Path) -> rusqlite::Result<Connection> {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let c = Connection::open(path)?;
    c.execute_batch(SCHEMA)?;
    add_column(&c, "projects", "github_repo", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "ai_instructions", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "sessions", "auto_note", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "tasks", "estimate_min", "INTEGER NOT NULL DEFAULT 0")?;
    add_column(&c, "sessions", "worked_on", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "tasks", "num", "INTEGER NOT NULL DEFAULT 0")?;
    add_column(&c, "tasks", "milestone_id", "TEXT")?;
    add_column(&c, "tasks", "ref", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "sessions", "branch", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "discord_webhook", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "discord_live", "INTEGER NOT NULL DEFAULT 1")?;
    add_column(&c, "projects", "discord_daily", "INTEGER NOT NULL DEFAULT 1")?;
    add_column(&c, "projects", "discord_hour", "INTEGER NOT NULL DEFAULT 21")?;
    add_column(&c, "projects", "tz_offset", "INTEGER NOT NULL DEFAULT 0")?;
    add_column(&c, "projects", "discord_last_daily", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "discord_builds", "INTEGER NOT NULL DEFAULT 1")?;
    add_column(&c, "projects", "discord_bot_token", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "discord_bug_channel", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "discord_bug_last", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "discord_bug_status", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "tasks", "votes", "INTEGER NOT NULL DEFAULT 0")?;
    number_tasks(&c)?;
    Ok(c)
}

/// Give every task without a number (#1, #2… per project) one, in the order they were created.
fn number_tasks(c: &Connection) -> rusqlite::Result<()> {
    let projects: Vec<String> = c.prepare("SELECT DISTINCT project_id FROM tasks WHERE num=0")?.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
    for pid in projects {
        let mut next: i64 = c.query_row("SELECT COALESCE(MAX(num),0) FROM tasks WHERE project_id=?1", [&pid], |r| r.get(0))?;
        let ids: Vec<String> =
            c.prepare("SELECT id FROM tasks WHERE project_id=?1 AND num=0 ORDER BY created, id")?.query_map([&pid], |r| r.get(0))?.collect::<Result<_, _>>()?;
        for id in ids {
            next += 1;
            c.execute("UPDATE tasks SET num=?1 WHERE id=?2", params![next, id])?;
        }
    }
    Ok(())
}

pub(crate) fn next_task_num(c: &Connection, project: &str) -> rusqlite::Result<i64> {
    c.query_row("SELECT COALESCE(MAX(num),0)+1 FROM tasks WHERE project_id=?1", [project], |r| r.get(0))
}

/// Add a column to an existing table if it isn't there yet (simple forward-only migrations).
fn add_column(c: &Connection, table: &str, col: &str, def: &str) -> rusqlite::Result<()> {
    let exists = c
        .prepare(&format!("PRAGMA table_info({table})"))?
        .query_map([], |r| r.get::<_, String>(1))?
        .filter_map(Result::ok)
        .any(|name| name == col);
    if !exists {
        c.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {col} {def}"))?;
    }
    Ok(())
}

fn new_state(conn: Connection, open_registration: bool) -> AppState {
    // Start the change counter at the current time, so clients always notice a restarted (or restored) server.
    Arc::new(Inner {
        db: Mutex::new(conn),
        rev: AtomicU64::new(now_ms() as u64),
        open_registration,
        live: Mutex::new(Default::default()),
        login_fails: Mutex::new(Default::default()),
    })
}

pub fn router_with_db(conn: Connection, open_registration: bool) -> Router {
    router(new_state(conn, open_registration))
}

fn router(state: AppState) -> Router {
    Router::new()
        .route("/api/health", get(|| async { Json(json!({"ok": true, "app": "devtime", "version": env!("CARGO_PKG_VERSION")})) }))
        .route("/api/rev", get(get_rev))
        .route("/api/register", post(register))
        .route("/api/login", post(login))
        .route("/api/logout", post(logout))
        .route("/api/me", get(get_me).patch(patch_me))
        .route("/api/server", get(get_server).patch(patch_server))
        .route("/api/projects", get(list_projects).post(create_project))
        .route("/api/projects/{id}", axum::routing::patch(patch_project).delete(delete_project))
        .route("/api/projects/{id}/members", get(list_members).post(add_member))
        .route("/api/projects/{id}/discord/test", post(discord_test))
        .route("/api/projects/{id}/discord/file", post(discord_file).layer(axum::extract::DefaultBodyLimit::max(11 * 1024 * 1024)))
        .route("/api/projects/{id}/events", get(list_events).post(add_events))
        .route("/api/projects/{id}/milestones", get(list_milestones).post(create_milestone))
        .route("/api/milestones/{id}", axum::routing::patch(patch_milestone).delete(delete_milestone))
        .route("/api/bugs", get(list_bugs).post(create_bug))
        .route("/api/bugs/{id}", axum::routing::patch(patch_bug).delete(delete_bug))
        .route("/api/projects/{id}/members/{uid}", delete(remove_member))
        .route("/api/projects/{id}/tasks", get(list_tasks).post(create_task))
        .route("/api/projects/{id}/tasks/import", post(import_tasks))
        .route("/api/tasks/{id}", axum::routing::patch(patch_task).delete(delete_task))
        .route("/api/projects/{id}/sessions", get(list_sessions))
        .route("/api/projects/{id}/live", get(live))
        .route("/api/sessions", post(upsert_session))
        .route("/api/sessions/{id}", delete(delete_session))
        .fallback(static_files)
        // No CORS headers on purpose: the app and the bundled web page never need them, and without
        // them other websites open in someone's browser can't send requests to this server.
        .with_state(state)
}

/// This computer, or a Tailscale address (100.64.0.0/10 or fd7a:115c:a1e0::/48).
pub fn tailnet_or_local(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => v4.is_loopback() || (v4.octets()[0] == 100 && v4.octets()[1] & 0xC0 == 64),
        IpAddr::V6(v6) => v6.is_loopback() || v6.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0],
    }
}

async fn tailnet_only(req: Request, next: Next) -> Response {
    if let Some(ConnectInfo(addr)) = req.extensions().get::<ConnectInfo<SocketAddr>>() {
        if !tailnet_or_local(addr.ip()) {
            return ApiErr(StatusCode::FORBIDDEN, "this server only accepts connections over Tailscale".into()).into_response();
        }
    }
    next.run(req).await
}

/// Serve on an already-bound listener until `shutdown` resolves (used by the desktop app's host mode).
/// On shutdown, open connections are closed and the database is released before this returns,
/// so the file can be safely replaced (restoring a backup). Daily backups run alongside.
pub async fn serve_until(
    listener: tokio::net::TcpListener,
    db_path: PathBuf,
    open_registration: bool,
    shutdown: impl std::future::Future<Output = ()> + Send + 'static,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    serve_with(listener, db_path, Options { open_registration, ..Options::default() }, shutdown).await
}

/// Like `serve_until`, with every option spelled out.
pub async fn serve_with(
    listener: tokio::net::TcpListener,
    db_path: PathBuf,
    opts: Options,
    shutdown: impl std::future::Future<Output = ()> + Send + 'static,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let conn = open_db(&db_path)?;
    let state = new_state(conn, opts.open_registration);
    let backups = tokio::spawn(backup::daily_loop(db_path.clone()));
    let discord = tokio::spawn(discord::run(state.clone()));
    let mut app = router(state);
    if !opts.any_network {
        app = app.layer(axum::middleware::from_fn(tailnet_only));
    }
    let r = axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).with_graceful_shutdown(shutdown).await;
    backups.abort();
    discord.abort();
    let _ = backups.await;
    let _ = discord.await;
    r?;
    Ok(())
}

pub async fn serve_on(listener: tokio::net::TcpListener, db_path: PathBuf, open_registration: bool) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    serve_until(listener, db_path, open_registration, std::future::pending()).await
}

pub async fn run(cfg: Config) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let listener = tokio::net::TcpListener::bind(cfg.addr).await?;
    let opts = Options { open_registration: cfg.open_registration, any_network: cfg.any_network };
    serve_with(listener, cfg.db_path, opts, std::future::pending()).await
}

// ---------- helpers ----------
fn bump(s: &AppState) {
    s.rev.fetch_add(1, Ordering::SeqCst);
}

#[derive(Clone)]
struct User {
    id: String,
    is_admin: bool,
}

fn auth(s: &AppState, headers: &HeaderMap) -> Result<User, ApiErr> {
    let tok = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .ok_or(ApiErr(StatusCode::UNAUTHORIZED, "login required".into()))?;
    let db = s.db.lock().unwrap();
    db.query_row(
        "SELECT u.id, u.is_admin FROM tokens t JOIN users u ON u.id=t.user_id WHERE t.token=?1",
        [tok],
        |r| Ok(User { id: r.get(0)?, is_admin: r.get::<_, i64>(1)? != 0 }),
    )
    .optional()?
    .ok_or(ApiErr(StatusCode::UNAUTHORIZED, "session expired, log in again".into()))
}

fn is_member(db: &Connection, project: &str, user: &str) -> Result<bool, ApiErr> {
    Ok(db
        .query_row("SELECT 1 FROM members WHERE project_id=?1 AND user_id=?2", [project, user], |_| Ok(()))
        .optional()?
        .is_some())
}
fn require_member(db: &Connection, project: &str, user: &str) -> Result<(), ApiErr> {
    if is_member(db, project, user)? { Ok(()) } else { Err(forbidden()) }
}
fn project_owner(db: &Connection, project: &str) -> Result<String, ApiErr> {
    db.query_row("SELECT owner_id FROM projects WHERE id=?1", [project], |r| r.get(0))
        .optional()?
        .ok_or_else(not_found)
}

fn user_json(db: &Connection, id: &str) -> Result<Value, ApiErr> {
    Ok(db.query_row(
        "SELECT id, username, display_name, is_admin, weekly_goal_min FROM users WHERE id=?1",
        [id],
        |r| {
            Ok(json!({"id": r.get::<_, String>(0)?, "username": r.get::<_, String>(1)?, "display_name": r.get::<_, String>(2)?,
                "is_admin": r.get::<_, i64>(3)? != 0, "weekly_goal_min": r.get::<_, i64>(4)?}))
        },
    )?)
}

fn close_stale(db: &Connection) -> Result<usize, ApiErr> {
    let cutoff = now_ms() - STALE_MS;
    Ok(db.execute("UPDATE sessions SET end=last_seen, updated=?2 WHERE end IS NULL AND last_seen < ?1", params![cutoff, now_ms()])?)
}

fn clean_category(c: &str) -> Result<String, ApiErr> {
    if CATEGORIES.contains(&c) { Ok(c.to_string()) } else { Err(bad("unknown category")) }
}

// ---------- auth ----------
async fn get_rev(State(s): State<AppState>) -> Json<Value> {
    Json(json!({"rev": s.rev.load(Ordering::SeqCst)}))
}

#[derive(Deserialize)]
struct RegisterBody {
    username: String,
    password: String,
    display_name: Option<String>,
}

/// Hash a password on a blocking thread (Argon2 takes tens of milliseconds on purpose).
async fn hash_password(password: String) -> Result<String, ApiErr> {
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
async fn password_ok(password: String, hash: Option<String>) -> bool {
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
fn signups_open(s: &AppState, db: &Connection) -> Result<bool, ApiErr> {
    let users: i64 = db.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))?;
    Ok(users == 0 || (s.open_registration && server_setting(db, "signups_open")?.as_deref() != Some("0")))
}

fn server_setting(db: &Connection, key: &str) -> Result<Option<String>, ApiErr> {
    Ok(db.query_row("SELECT value FROM server_settings WHERE key=?1", [key], |r| r.get(0)).optional()?)
}

async fn register(State(s): State<AppState>, Json(b): Json<RegisterBody>) -> R {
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
struct LoginBody {
    username: String,
    password: String,
}

/// Seconds until `username` may try again after too many wrong passwords (0 = now).
fn login_wait(s: &AppState, username: &str) -> i64 {
    let fails = s.login_fails.lock().unwrap();
    fails.get(username).map(|&(_, _, until)| ((until - now_ms()) + 999) / 1000).unwrap_or(0).max(0)
}

/// Remember a wrong password. After FREE_TRIES the wait doubles each time: 30 s, 1 min, 2 min … 15 min.
fn login_failed(s: &AppState, username: &str) {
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

async fn login(State(s): State<AppState>, Json(b): Json<LoginBody>) -> R {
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

async fn logout(State(s): State<AppState>, headers: HeaderMap) -> R {
    if let Some(tok) = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")) {
        s.db.lock().unwrap().execute("DELETE FROM tokens WHERE token=?1", [tok])?;
    }
    Ok(Json(json!({"ok": true})))
}

async fn get_me(State(s): State<AppState>, headers: HeaderMap) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    Ok(Json(user_json(&db, &u.id)?))
}

#[derive(Deserialize)]
struct PatchMe {
    display_name: Option<String>,
    weekly_goal_min: Option<i64>,
}
async fn patch_me(State(s): State<AppState>, headers: HeaderMap, Json(b): Json<PatchMe>) -> R {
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
async fn get_server(State(s): State<AppState>, headers: HeaderMap) -> R {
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
struct ServerBody {
    signups_open: Option<bool>,
}
async fn patch_server(State(s): State<AppState>, headers: HeaderMap, Json(b): Json<ServerBody>) -> R {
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

// ---------- projects ----------
async fn list_projects(State(s): State<AppState>, headers: HeaderMap) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    let mut st = db.prepare(
        "SELECT p.id, p.name, p.color, p.owner_id, (SELECT COUNT(*) FROM members m2 WHERE m2.project_id=p.id), p.github_repo, p.ai_instructions,
            p.discord_webhook, p.discord_live, p.discord_daily, p.discord_hour, p.discord_builds,
            p.discord_bot_token<>'', p.discord_bug_channel, p.discord_bug_status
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
                "discord_bug_status": r.get::<_, String>(14)?}))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!(rows)))
}

#[derive(Deserialize)]
struct ProjectBody {
    name: Option<String>,
    color: Option<String>,
    github_repo: Option<String>,
    ai_instructions: Option<String>,
    discord_webhook: Option<String>,
    discord_live: Option<bool>,
    discord_daily: Option<bool>,
    discord_hour: Option<i64>,
    discord_builds: Option<bool>,
    /// Discord bot token for reading the bug reports channel ("" = remove).
    discord_bot_token: Option<String>,
    /// Channel id of the bug reports channel.
    discord_bug_channel: Option<String>,
    /// Minutes to add to UTC to get the owner's local time (for the daily summary hour).
    tz_offset: Option<i64>,
}
async fn create_project(State(s): State<AppState>, headers: HeaderMap, Json(b): Json<ProjectBody>) -> R {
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

async fn patch_project(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<ProjectBody>) -> R {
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
async fn discord_test(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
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
    discord::send(&url, &format!("✅ Devtime is connected. Updates for **{name}** will show up here.")).await.map_err(|e| bad(&e))?;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct FileQuery {
    name: String,
    #[serde(default)]
    message: String,
}

/// Post a file (an instant-replay clip or GIF) to the project's Discord channel. Any member can, but
/// only the server knows the webhook link.
async fn discord_file(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Query(q): Query<FileQuery>, body: axum::body::Bytes) -> R {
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

// ---------- Unity editor events (play mode, waits, builds, errors) ----------
fn display_name(db: &Connection, user: &str) -> String {
    db.query_row("SELECT display_name FROM users WHERE id=?1", [user], |r| r.get(0)).unwrap_or_else(|_| "Someone".into())
}

const EVENT_KINDS: &[&str] = &["wait", "build", "errors", "play"];

#[derive(Deserialize)]
struct EventIn {
    id: String,
    kind: String,
    at: i64,
    #[serde(default)]
    ms: i64,
    #[serde(default)]
    data: Value,
}
#[derive(Deserialize)]
struct EventsBody {
    events: Vec<EventIn>,
}

fn size_text(bytes: i64) -> String {
    let b = bytes.max(0) as f64;
    if b >= 1024.0 * 1024.0 * 1024.0 {
        format!("{:.2} GB", b / 1024.0 / 1024.0 / 1024.0)
    } else if b >= 1024.0 * 1024.0 {
        format!("{:.1} MB", b / 1024.0 / 1024.0)
    } else {
        format!("{:.0} KB", b / 1024.0)
    }
}

async fn add_events(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<EventsBody>) -> R {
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
struct SinceQuery {
    #[serde(default)]
    since: i64,
}

async fn list_events(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Query(q): Query<SinceQuery>) -> R {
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

// ---------- bug reports (about Devtime itself) ----------
#[derive(Deserialize)]
struct BugBody {
    title: Option<String>,
    details: Option<String>,
    /// App version, OS, settings summary… (JSON text from the app)
    info: Option<String>,
    /// Recent errors and log lines from the app.
    logs: Option<String>,
    project_id: Option<String>,
    status: Option<String>,
}

async fn create_bug(State(s): State<AppState>, headers: HeaderMap, Json(b): Json<BugBody>) -> R {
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
async fn list_bugs(State(s): State<AppState>, headers: HeaderMap) -> R {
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

async fn patch_bug(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<BugBody>) -> R {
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

async fn delete_bug(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    db.execute("DELETE FROM bug_reports WHERE id=?1 AND (?2 OR user_id=?3)", params![id, u.is_admin, u.id])?;
    bump(&s);
    Ok(Json(json!({"ok": true})))
}

// ---------- milestones ----------
async fn list_milestones(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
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
struct MilestoneBody {
    name: Option<String>,
    /// ms since 1970; 0 = no due date
    due: Option<i64>,
}

/// The milestone called `name` in a project, created if it doesn't exist yet.
fn milestone_by_name(db: &Connection, project: &str, name: &str) -> Result<String, ApiErr> {
    let name: String = name.trim().chars().take(100).collect();
    if let Some(id) = db.query_row("SELECT id FROM milestones WHERE project_id=?1 AND name=?2 COLLATE NOCASE", params![project, name], |r| r.get(0)).optional()? {
        return Ok(id);
    }
    let id = new_id();
    db.execute("INSERT INTO milestones(id, project_id, name, due, created) VALUES(?1,?2,?3,NULL,?4)", params![id, project, name, now_ms()])?;
    Ok(id)
}

async fn create_milestone(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<MilestoneBody>) -> R {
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

async fn patch_milestone(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<MilestoneBody>) -> R {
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

async fn delete_milestone(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    let pid: String = db.query_row("SELECT project_id FROM milestones WHERE id=?1", [&id], |r| r.get(0)).optional()?.ok_or_else(not_found)?;
    require_member(&db, &pid, &u.id)?;
    db.execute("UPDATE tasks SET milestone_id=NULL WHERE milestone_id=?1", [&id])?;
    db.execute("DELETE FROM milestones WHERE id=?1", [&id])?;
    bump(&s);
    Ok(Json(json!({"ok": true})))
}

async fn delete_project(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    if project_owner(&db, &id)? != u.id && !u.is_admin {
        return Err(forbidden());
    }
    db.execute("DELETE FROM projects WHERE id=?1", [&id])?;
    bump(&s);
    Ok(Json(json!({"ok": true})))
}

async fn list_members(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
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
struct AddMember {
    username: String,
}
async fn add_member(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<AddMember>) -> R {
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

async fn remove_member(State(s): State<AppState>, headers: HeaderMap, Path((id, uid)): Path<(String, String)>) -> R {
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

// ---------- tasks ----------
async fn list_tasks(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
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
struct TaskBody {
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
fn clean_status(st: &str) -> Result<String, ApiErr> {
    if ["todo", "doing", "done"].contains(&st) { Ok(st.into()) } else { Err(bad("status must be todo, doing or done")) }
}
async fn create_task(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<TaskBody>) -> R {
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
async fn import_tasks(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(list): Json<Vec<TaskBody>>) -> R {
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

async fn patch_task(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<TaskBody>) -> R {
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

async fn delete_task(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    let pid: String = db.query_row("SELECT project_id FROM tasks WHERE id=?1", [&id], |r| r.get(0)).optional()?.ok_or_else(not_found)?;
    require_member(&db, &pid, &u.id)?;
    db.execute("UPDATE sessions SET task_id=NULL WHERE task_id=?1", [&id])?;
    db.execute("DELETE FROM tasks WHERE id=?1", [&id])?;
    bump(&s);
    Ok(Json(json!({"ok": true})))
}

// ---------- sessions ----------
const SESSION_COLS: &str = "s.id, s.project_id, s.user_id, u.display_name, s.task_id, s.category, s.start, s.end, s.last_seen, s.note, s.idle_trimmed, s.source, s.auto_note, s.worked_on, s.branch";
fn session_row(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(json!({"id": r.get::<_, String>(0)?, "project_id": r.get::<_, String>(1)?, "user_id": r.get::<_, String>(2)?,
        "user_name": r.get::<_, String>(3)?, "task_id": r.get::<_, Option<String>>(4)?, "category": r.get::<_, String>(5)?,
        "start": r.get::<_, i64>(6)?, "end": r.get::<_, Option<i64>>(7)?, "last_seen": r.get::<_, i64>(8)?,
        "note": r.get::<_, String>(9)?, "idle_trimmed": r.get::<_, i64>(10)?, "source": r.get::<_, String>(11)?,
        "auto_note": r.get::<_, String>(12)?, "worked_on": r.get::<_, String>(13)?,
        "branch": r.get::<_, String>(14)?}))
}

#[derive(Deserialize)]
struct RangeQ {
    from: Option<i64>,
    to: Option<i64>,
}
async fn list_sessions(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Query(q): Query<RangeQ>) -> R {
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

async fn live(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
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
struct SessionBody {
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
async fn upsert_session(State(s): State<AppState>, headers: HeaderMap, Json(b): Json<SessionBody>) -> R {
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

async fn delete_session(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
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

// ---------- web UI ----------
async fn static_files(uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    if path.starts_with("api/") {
        return not_found().into_response();
    }
    let file = if path.is_empty() { "index.html" } else { path };
    let (asset, name) = match WebAssets::get(file) {
        Some(a) => (a, file),
        None => match WebAssets::get("index.html") {
            Some(a) => (a, "index.html"),
            None => return (StatusCode::OK, "Devtime server is running. (Web UI not bundled in this build.)").into_response(),
        },
    };
    let mime = mime_guess::from_path(name).first_or_octet_stream();
    ([(header::CONTENT_TYPE, mime.as_ref().to_string())], asset.data.into_owned()).into_response()
}
