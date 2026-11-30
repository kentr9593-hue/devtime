//! Bridge for the Logbook Unity package: a tiny HTTP endpoint on 127.0.0.1 (random port) that the
//! Unity Editor posts events to (play mode, compiles, builds, errors, scenes). The port and a random
//! token are written to <app data>/unity-bridge.json, which only your user account can read; the
//! editor reads that file to find Logbook. Every event is passed to the window as a "unity" event.

use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{AppHandle, Emitter};

pub const FILE: &str = "unity-bridge.json";

static LAST_SEEN: Mutex<Option<(Instant, Value)>> = Mutex::new(None);
static BRIDGE: Mutex<Option<(u16, PathBuf)>> = Mutex::new(None);

type Emit = Arc<dyn Fn(Value) + Send + Sync>;

#[derive(Clone)]
struct Ctx {
    emit: Emit,
    token: String,
}

fn authorized(ctx: &Ctx, h: &HeaderMap) -> bool {
    // Browsers always send Origin; the Unity editor doesn't. Refusing it stops web pages from poking the bridge.
    if h.contains_key("origin") {
        return false;
    }
    h.get("authorization").and_then(|v| v.to_str().ok()) == Some(format!("Bearer {}", ctx.token).as_str())
}

async fn event(State(ctx): State<Ctx>, h: HeaderMap, Json(v): Json<Value>) -> (StatusCode, Json<Value>) {
    if !authorized(&ctx, &h) {
        return (StatusCode::UNAUTHORIZED, Json(json!({"error": "wrong token"})));
    }
    let events = match v {
        Value::Array(a) => a,
        one => vec![one],
    };
    for e in events.into_iter().take(200) {
        {
            let mut seen = LAST_SEEN.lock().unwrap();
            let hello = e.get("kind").and_then(|k| k.as_str()) == Some("hello");
            let info = if hello { e.clone() } else { seen.take().map(|(_, v)| v).unwrap_or(Value::Null) };
            *seen = Some((Instant::now(), info));
        }
        (ctx.emit)(e);
    }
    (StatusCode::OK, Json(json!({"ok": true})))
}

fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(path)?;
        f.write_all(text.as_bytes())
    }
    #[cfg(not(unix))]
    {
        std::fs::write(path, text)
    }
}

fn router(emit: Emit, token: String) -> Router {
    Router::new()
        .route("/ping", get(|| async { Json(json!({"ok": true, "app": "devtime"})) }))
        .route("/event", post(event))
        .with_state(Ctx { emit, token })
}

pub async fn run(app: AppHandle, dir: PathBuf) {
    if let Err(e) = std::fs::create_dir_all(&dir) {
        eprintln!("devtime: unity bridge: {e}");
        return;
    }
    let listener = match tokio::net::TcpListener::bind(("127.0.0.1", 0)).await {
        Ok(l) => l,
        Err(e) => return eprintln!("devtime: unity bridge couldn't listen: {e}"),
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
    let token = uuid::Uuid::new_v4().simple().to_string();
    let file = dir.join(FILE);
    let body = json!({"port": port, "token": token, "pid": std::process::id(), "version": env!("CARGO_PKG_VERSION")}).to_string();
    if let Err(e) = write_private(&file, &body) {
        return eprintln!("devtime: unity bridge couldn't write {}: {e}", file.display());
    }
    *BRIDGE.lock().unwrap() = Some((port, file));
    let emit: Emit = Arc::new(move |e| {
        let _ = app.emit("unity", e);
    });
    if let Err(e) = axum::serve(listener, router(emit, token)).await {
        eprintln!("devtime: unity bridge stopped: {e}");
    }
}

/// Remove the bridge file on quit so Unity doesn't keep trying an old port.
pub fn cleanup() {
    if let Some((_, f)) = BRIDGE.lock().unwrap().take() {
        let _ = std::fs::remove_file(f);
    }
}

#[derive(Serialize)]
pub struct Status {
    pub listening: bool,
    pub port: u16,
    /// Seconds since the editor last sent anything (None = never this run).
    pub last_seen: Option<u64>,
    /// The editor's last "hello": project, unity version, package version.
    pub editor: Value,
}

pub fn status() -> Status {
    let (listening, port) = BRIDGE.lock().unwrap().as_ref().map(|(p, _)| (true, *p)).unwrap_or((false, 0));
    let seen = LAST_SEEN.lock().unwrap().clone();
    Status { listening, port, last_seen: seen.as_ref().map(|(at, _)| at.elapsed().as_secs()), editor: seen.map(|(_, v)| v).unwrap_or(Value::Null) }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn post(port: u16, auth: Option<&str>, origin: bool, body: &str) -> u16 {
        let mut req = reqwest::Client::new().post(format!("http://127.0.0.1:{port}/event")).header("Content-Type", "application/json").body(body.to_string());
        if let Some(a) = auth {
            req = req.header("Authorization", a);
        }
        if origin {
            req = req.header("Origin", "https://evil.example");
        }
        req.send().await.unwrap().status().as_u16()
    }

    #[tokio::test]
    async fn bridge_checks_token_and_origin_and_passes_events_on() {
        let got: Arc<Mutex<Vec<Value>>> = Arc::default();
        let g = got.clone();
        let emit: Emit = Arc::new(move |e| g.lock().unwrap().push(e));
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move { axum::serve(listener, router(emit, "secret".into())).await.unwrap() });

        let ping = reqwest::get(format!("http://127.0.0.1:{port}/ping")).await.unwrap().text().await.unwrap();
        assert!(ping.contains("devtime"));
        assert_eq!(post(port, None, false, r#"{"kind":"ping"}"#).await, 401);
        assert_eq!(post(port, Some("Bearer nope"), false, r#"{"kind":"ping"}"#).await, 401);
        assert_eq!(post(port, Some("Bearer secret"), true, r#"{"kind":"ping"}"#).await, 401, "browsers (Origin header) are refused");
        assert!(got.lock().unwrap().is_empty());

        let batch = r#"[{"kind":"hello","project":"Asteroid-Miner","unity":"6000.0.30f1"},{"kind":"play","on":true},{"kind":"wait","what":"compile","ms":4200,"eid":"0123456789abcdef0123456789abcdef"}]"#;
        assert_eq!(post(port, Some("Bearer secret"), false, batch).await, 200);
        let got = got.lock().unwrap();
        assert_eq!(got.len(), 3);
        assert_eq!(got[1]["kind"], "play");
        let st = status();
        assert_eq!(st.editor["project"], "Asteroid-Miner", "the last hello is kept for Settings");
        assert!(st.last_seen.unwrap() < 5);
    }
}
