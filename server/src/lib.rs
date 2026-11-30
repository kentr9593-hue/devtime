//! Logbook sync server: accounts, projects, tasks and time sessions in one SQLite file.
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

mod accounts;
pub mod backup;
mod bugs;
mod db;
mod discord;
mod events;
mod goals;
mod projects;
mod sessions;
mod steam;
mod tasks;
mod web;
mod wrapped;

use accounts::*;
use bugs::*;
pub use db::open_db;
use db::*;
use events::*;
use goals::*;
use projects::*;
use sessions::*;
use steam::list_wishlists;
use tasks::*;
use web::*;
use wrapped::*;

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
    /// Wakes the Steam poller (when a project's Steam settings change).
    pub(crate) steam_wake: tokio::sync::Notify,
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

fn new_state(conn: Connection, open_registration: bool) -> AppState {
    // Start the change counter at the current time, so clients always notice a restarted (or restored) server.
    Arc::new(Inner {
        db: Mutex::new(conn),
        rev: AtomicU64::new(now_ms() as u64),
        open_registration,
        live: Mutex::new(Default::default()),
        login_fails: Mutex::new(Default::default()),
        steam_wake: tokio::sync::Notify::new(),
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
        .route("/api/projects/{id}/goals", get(list_goals).post(create_goal))
        .route("/api/goals/{id}", axum::routing::patch(patch_goal).delete(delete_goal))
        .route("/api/projects/{id}/wrapped", get(wrapped))
        .route("/api/projects/{id}/wishlists", get(list_wishlists))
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
    let steam = tokio::spawn(steam::run(state.clone()));
    let mut app = router(state);
    if !opts.any_network {
        app = app.layer(axum::middleware::from_fn(tailnet_only));
    }
    let r = axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).with_graceful_shutdown(shutdown).await;
    backups.abort();
    discord.abort();
    steam.abort();
    let _ = backups.await;
    let _ = discord.await;
    let _ = steam.await;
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

fn clean_category(c: &str) -> Result<String, ApiErr> {
    if CATEGORIES.contains(&c) { Ok(c.to_string()) } else { Err(bad("unknown category")) }
}

/// The change counter clients poll to know when to download again.
async fn get_rev(State(s): State<AppState>) -> Json<Value> {
    Json(json!({"rev": s.rev.load(Ordering::SeqCst)}))
}

/// A user's display name for messages ("Someone" if they're gone).
fn display_name(db: &Connection, user: &str) -> String {
    db.query_row("SELECT display_name FROM users WHERE id=?1", [user], |r| r.get(0)).unwrap_or_else(|_| "Someone".into())
}
