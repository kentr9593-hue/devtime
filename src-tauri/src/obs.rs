//! Talks to OBS's built-in WebSocket server (obs-websocket protocol 5, OBS 28+), so recording markers
//! know when a recording or stream starts and stops and what time it is on OBS's clock.

use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::Message;

const RETRY: Duration = Duration::from_secs(5);

#[derive(Serialize, Clone, Default, Debug)]
pub struct ObsStatus {
    pub connected: bool,
    /// Why it isn't connected, in plain words.
    pub error: Option<String>,
    pub recording: bool,
    pub streaming: bool,
    /// The file OBS is recording to (or recorded last).
    pub record_path: Option<String>,
    /// This OBS can put chapters into the recording (30.2+ with hybrid MP4).
    pub can_chapter: bool,
}

/// A request waiting to be sent: type, data, and where the answer goes.
type Request = (String, Value, oneshot::Sender<Option<Value>>);

#[derive(Default)]
pub struct Obs {
    status: Mutex<ObsStatus>,
    requests: Mutex<Option<mpsc::UnboundedSender<Request>>>,
}

/// The protocol's login answer: base64(sha256(base64(sha256(password + salt)) + challenge)).
pub fn auth_string(password: &str, salt: &str, challenge: &str) -> String {
    let b64 = |s: String| base64::engine::general_purpose::STANDARD.encode(Sha256::digest(s.as_bytes()));
    b64(b64(format!("{password}{salt}")) + challenge)
}

/// "HH:MM:SS.mmm" → milliseconds.
fn parse_timecode(s: &str) -> Option<i64> {
    let (clock, ms) = s.split_once('.')?;
    let mut parts = clock.split(':').map(|p| p.parse::<i64>().ok());
    let (h, m, sec) = (parts.next()??, parts.next()??, parts.next()??);
    Some(((h * 60 + m) * 60 + sec) * 1000 + ms.parse::<i64>().ok()?)
}

impl Obs {
    pub fn status(&self) -> ObsStatus {
        self.status.lock().unwrap().clone()
    }

    /// Forget the connection (used when the settings change or OBS is switched off).
    pub fn reset(&self) {
        *self.requests.lock().unwrap() = None;
        *self.status.lock().unwrap() = ObsStatus::default();
    }

    /// Ask OBS something. None when not connected or OBS says no.
    async fn request(&self, kind: &str, data: Value) -> Option<Value> {
        let (tx, rx) = oneshot::channel();
        self.requests.lock().unwrap().as_ref()?.send((kind.to_string(), data, tx)).ok()?;
        tokio::time::timeout(Duration::from_secs(3), rx).await.ok()?.ok()?
    }

    /// How far into the recording (else the stream) OBS is.
    pub async fn output_time(&self) -> Option<(&'static str, i64)> {
        let s = self.status();
        let (clock, kind) = if s.recording { ("record", "GetRecordStatus") } else if s.streaming { ("stream", "GetStreamStatus") } else { return None };
        Some((clock, parse_timecode(self.request(kind, json!({})).await?["outputTimecode"].as_str()?)?))
    }

    /// Put a chapter into the file being recorded. False if this OBS can't.
    pub async fn add_chapter(&self, name: &str) -> bool {
        let s = self.status();
        s.recording && s.can_chapter && self.request("CreateRecordChapter", json!({"chapterName": name})).await.is_some()
    }

    /// Note whether recording or streaming is on. A real start or stop (`fresh`) is passed on when
    /// it changes; what OBS says on connecting is always passed on, with its time `ms`.
    fn set_output(&self, kind: &str, active: bool, path: Option<String>, fresh: Option<()>, ms: Option<i64>, emit: &(impl Fn(Value) + Send + Sync)) {
        {
            let mut s = self.status.lock().unwrap();
            if let Some(p) = &path {
                s.record_path = Some(p.clone());
            }
            let flag = if kind == "record" { &mut s.recording } else { &mut s.streaming };
            if fresh.is_some() && *flag == active {
                return;
            }
            *flag = active;
        }
        emit(json!({"kind": kind, "active": active, "path": path, "fresh": fresh.is_some(), "ms": ms}));
    }

    /// Stay connected to OBS at `url`, reconnecting whenever it goes away. Never returns.
    pub async fn run(&self, url: String, password: String, emit: impl Fn(Value) + Send + Sync) {
        loop {
            let error = self.session(&url, &password, &emit).await;
            *self.requests.lock().unwrap() = None;
            {
                let mut s = self.status.lock().unwrap();
                s.connected = false;
                s.error = Some(error);
            }
            tokio::time::sleep(RETRY).await;
        }
    }

    /// One connection, from hello until it drops. Returns why it ended.
    async fn session(&self, url: &str, password: &str, emit: &(impl Fn(Value) + Send + Sync)) -> String {
        let off = || "OBS isn't running, or its WebSocket server is off (OBS → Tools → WebSocket Server Settings).".to_string();
        let ws = match tokio::time::timeout(Duration::from_secs(5), tokio_tungstenite::connect_async(url)).await {
            Ok(Ok((ws, _))) => ws,
            _ => return off(),
        };
        let (mut out, mut input) = ws.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<Request>();
        let mut pending: HashMap<String, (String, Option<oneshot::Sender<Option<Value>>>)> = HashMap::new();
        let mut next_id = 0u64;
        // Requests made by this function itself (no one is waiting): their answers update the status.
        let own = |kind: &str| (kind.to_string(), Value::Null);
        loop {
            let mut send: Vec<(String, Value, Option<oneshot::Sender<Option<Value>>>)> = Vec::new();
            tokio::select! {
                msg = input.next() => {
                    let text = match msg {
                        Some(Ok(Message::Text(t))) => t,
                        Some(Ok(Message::Close(Some(f)))) if u16::from(f.code) == 4009 => return "OBS says the password is wrong (copy it again from OBS → WebSocket Server Settings → Show Connect Info).".into(),
                        Some(Ok(Message::Close(_))) | Some(Err(_)) | None => return "OBS closed the connection.".into(),
                        _ => continue,
                    };
                    let Ok(v) = serde_json::from_str::<Value>(&text) else { continue };
                    let d = &v["d"];
                    match v["op"].as_u64() {
                        Some(0) => {
                            let auth = &d["authentication"];
                            let mut id = json!({"rpcVersion": 1, "eventSubscriptions": 64}); // 64 = recording/streaming events
                            if let (Some(c), Some(s)) = (auth["challenge"].as_str(), auth["salt"].as_str()) {
                                id["authentication"] = json!(auth_string(password, s, c));
                            }
                            if out.send(Message::text(json!({"op": 1, "d": id}).to_string())).await.is_err() {
                                return off();
                            }
                        }
                        Some(2) => {
                            *self.requests.lock().unwrap() = Some(tx.clone());
                            {
                                let mut s = self.status.lock().unwrap();
                                s.connected = true;
                                s.error = None;
                            }
                            // What's already going on (we may have connected mid-recording, or missed a stop).
                            for kind in ["GetVersion", "GetRecordStatus", "GetStreamStatus"] {
                                let (k, data) = own(kind);
                                send.push((k, data, None));
                            }
                        }
                        Some(5) => {
                            let data = &d["eventData"];
                            let kind = match d["eventType"].as_str() { Some("RecordStateChanged") => "record", Some("StreamStateChanged") => "stream", _ => continue };
                            // Only real starts and stops (not pausing, or "starting…").
                            let active = match data["outputState"].as_str() { Some("OBS_WEBSOCKET_OUTPUT_STARTED") => true, Some("OBS_WEBSOCKET_OUTPUT_STOPPED") => false, _ => continue };
                            self.set_output(kind, active, data["outputPath"].as_str().map(String::from), Some(()), None, emit);
                        }
                        Some(7) => {
                            let Some((kind, waiting)) = d["requestId"].as_str().and_then(|id| pending.remove(id)) else { continue };
                            let ok = d["requestStatus"]["result"].as_bool() == Some(true);
                            let data = d["responseData"].clone();
                            match waiting {
                                Some(w) => { let _ = w.send(ok.then_some(data)); }
                                None if ok && kind == "GetVersion" => {
                                    self.status.lock().unwrap().can_chapter = data["availableRequests"].as_array().is_some_and(|a| a.iter().any(|r| r == "CreateRecordChapter"));
                                }
                                None if ok => {
                                    let out_kind = if kind == "GetRecordStatus" { "record" } else { "stream" };
                                    let ms = data["outputTimecode"].as_str().and_then(parse_timecode);
                                    self.set_output(out_kind, data["outputActive"].as_bool() == Some(true), None, None, ms, emit);
                                }
                                None => {}
                            }
                        }
                        _ => {}
                    }
                }
                Some((kind, data, answer)) = rx.recv() => send.push((kind, data, Some(answer))),
            }
            for (kind, data, waiting) in send {
                next_id += 1;
                let id = next_id.to_string();
                let mut d = json!({"requestType": kind, "requestId": id});
                if !data.is_null() {
                    d["requestData"] = data;
                }
                pending.insert(id, (kind, waiting));
                if out.send(Message::text(json!({"op": 6, "d": d}).to_string())).await.is_err() {
                    return "OBS closed the connection.".into();
                }
            }
        }
    }
}

// ---------- the app's one connection ----------
static CONNECTION: Mutex<Option<tauri::async_runtime::JoinHandle<()>>> = Mutex::new(None);

pub fn shared() -> std::sync::Arc<Obs> {
    static OBS: std::sync::OnceLock<std::sync::Arc<Obs>> = std::sync::OnceLock::new();
    OBS.get_or_init(Default::default).clone()
}

/// (Re)connect with these settings; an empty address means "don't connect". `emit` gets start/stop events.
pub fn connect(url: String, password: String, emit: impl Fn(Value) + Send + Sync + 'static) {
    let mut c = CONNECTION.lock().unwrap();
    if let Some(old) = c.take() {
        old.abort();
    }
    shared().reset();
    if !url.trim().is_empty() {
        *c = Some(tauri::async_runtime::spawn(async move { shared().run(url.trim().to_string(), password, emit).await }));
    }
}

#[tauri::command]
pub fn obs_status() -> ObsStatus {
    shared().status()
}

/// Connect to OBS with these settings ("" = disconnect). Starts and stops arrive as "obs" events.
#[tauri::command]
pub fn obs_connect(app: tauri::AppHandle, url: String, password: String) {
    use tauri::Emitter;
    if url.trim().is_empty() {
        crate::recordings::close_obs_recording(&app);
    }
    connect(url, password, move |e| {
        crate::recordings::on_obs_event(&app, &e);
        let _ = app.emit("obs", e);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::{SinkExt, StreamExt};
    use serde_json::{json, Value};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};
    use tokio::net::{TcpListener, TcpStream};
    use tokio_tungstenite::tungstenite::protocol::{frame::coding::CloseCode, CloseFrame};
    use tokio_tungstenite::tungstenite::Message;
    use tokio_tungstenite::WebSocketStream;

    type Server = WebSocketStream<TcpStream>;

    async fn listener() -> (TcpListener, String) {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://127.0.0.1:{}", l.local_addr().unwrap().port());
        (l, url)
    }
    async fn send(ws: &mut Server, v: Value) {
        ws.send(Message::text(v.to_string())).await.unwrap();
    }
    async fn next(ws: &mut Server) -> Value {
        loop {
            if let Message::Text(t) = ws.next().await.unwrap().unwrap() {
                return serde_json::from_str(&t).unwrap();
            }
        }
    }
    /// Hello → check Identify → Identified. Returns the socket, ready for requests.
    async fn greet(l: &TcpListener, password: &str) -> Server {
        let (tcp, _) = l.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
        send(&mut ws, json!({"op": 0, "d": {"rpcVersion": 1, "authentication": {"challenge": "chal", "salt": "salt"}}})).await;
        let id = next(&mut ws).await;
        assert_eq!(id["op"], 1);
        if id["d"]["authentication"] != json!(auth_string(password, "salt", "chal")) {
            ws.close(Some(CloseFrame { code: CloseCode::from(4009), reason: "auth".into() })).await.unwrap();
            return ws;
        }
        send(&mut ws, json!({"op": 2, "d": {"negotiatedRpcVersion": 1}})).await;
        ws
    }
    /// Answer requests until the connection drops. `recording` = what GetRecordStatus says.
    async fn serve(mut ws: Server, recording: bool, chapters: Arc<Mutex<Vec<String>>>, events: Vec<Value>) {
        let mut events = Some(events);
        while let Some(Ok(msg)) = ws.next().await {
            let Message::Text(t) = msg else { continue };
            let v: Value = serde_json::from_str(&t).unwrap();
            let kind = v["d"]["requestType"].as_str().unwrap().to_string();
            let data = match kind.as_str() {
                "GetVersion" => json!({"availableRequests": ["GetRecordStatus", "CreateRecordChapter"]}),
                "GetRecordStatus" => json!({"outputActive": recording, "outputTimecode": "00:01:02.500"}),
                "GetStreamStatus" => json!({"outputActive": false, "outputTimecode": "00:00:00.000"}),
                "CreateRecordChapter" => {
                    chapters.lock().unwrap().push(v["d"]["requestData"]["chapterName"].as_str().unwrap().to_string());
                    json!({})
                }
                _ => json!({}),
            };
            send(&mut ws, json!({"op": 7, "d": {"requestId": v["d"]["requestId"], "requestType": kind, "requestStatus": {"result": true, "code": 100}, "responseData": data}})).await;
            // After the app has asked for both statuses, send the events.
            if kind == "GetStreamStatus" {
                for e in events.take().unwrap_or_default() {
                    send(&mut ws, json!({"op": 5, "d": e})).await;
                }
            }
        }
    }
    async fn wait(what: &str, secs: u64, f: impl Fn() -> bool) {
        let t = Instant::now();
        while !f() {
            assert!(t.elapsed() < Duration::from_secs(secs), "timed out waiting for {what}");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
    fn client(url: String, password: &str) -> (Arc<Obs>, Arc<Mutex<Vec<Value>>>) {
        let obs = Arc::new(Obs::default());
        let got = Arc::new(Mutex::new(Vec::new()));
        let (g, o, p) = (got.clone(), obs.clone(), password.to_string());
        tokio::spawn(async move { o.run(url, p, move |e| g.lock().unwrap().push(e)).await });
        (obs, got)
    }

    #[test]
    fn auth_matches_the_protocol() {
        // base64(sha256(base64(sha256(password + salt)) + challenge)), computed with Python's hashlib.
        assert_eq!(auth_string("supersecret", "salt", "chal"), "ypM6UBxTEyUVWDuAHHr+DdD9TrFVS1JxfTOiz1kLg3M=");
    }

    #[test]
    fn timecodes() {
        assert_eq!(parse_timecode("01:02:03.450"), Some(3_723_450));
        assert_eq!(parse_timecode("00:00:00.000"), Some(0));
        assert_eq!(parse_timecode("nonsense"), None);
    }

    #[tokio::test]
    async fn obs_connects_and_reports_recording() {
        let (l, url) = listener().await;
        let chapters = Arc::new(Mutex::new(Vec::new()));
        let c = chapters.clone();
        tokio::spawn(async move {
            let ws = greet(&l, "pw").await;
            let started = json!({"eventType": "RecordStateChanged", "eventData": {"outputActive": true, "outputState": "OBS_WEBSOCKET_OUTPUT_STARTED", "outputPath": "/v/a.mkv"}});
            let paused = json!({"eventType": "RecordStateChanged", "eventData": {"outputActive": false, "outputState": "OBS_WEBSOCKET_OUTPUT_PAUSED"}});
            serve(ws, false, c, vec![started, paused]).await;
        });
        let (obs, got) = client(url, "pw");
        wait("recording", 5, || obs.status().recording).await;
        tokio::time::sleep(Duration::from_millis(200)).await;
        let s = obs.status();
        assert!(s.connected && s.recording && s.can_chapter, "pausing doesn't end the recording");
        assert_eq!(s.record_path.as_deref(), Some("/v/a.mkv"));
        let fresh: Vec<Value> = got.lock().unwrap().iter().filter(|e| e["fresh"] == true).cloned().collect();
        assert_eq!(fresh, vec![json!({"kind": "record", "active": true, "path": "/v/a.mkv", "fresh": true, "ms": null})]);
        assert_eq!(obs.output_time().await, Some(("record", 62_500)));
        assert!(obs.add_chapter("Boss fight").await);
        assert_eq!(*chapters.lock().unwrap(), vec!["Boss fight".to_string()]);
    }

    #[tokio::test]
    async fn obs_wrong_password_status() {
        let (l, url) = listener().await;
        tokio::spawn(async move {
            let mut ws = greet(&l, "right").await;
            while ws.next().await.is_some() {}
        });
        let (obs, _) = client(url, "wrong");
        wait("an error", 5, || obs.status().error.is_some()).await;
        let s = obs.status();
        assert!(!s.connected);
        assert!(s.error.as_ref().unwrap().contains("password"), "{:?}", s.error);
        assert_eq!(obs.output_time().await, None);
        assert!(!obs.add_chapter("x").await);
    }

    #[tokio::test]
    async fn obs_reconnects() {
        let (l, url) = listener().await;
        tokio::spawn(async move {
            // First connection: already recording, then OBS goes away.
            let ws = greet(&l, "pw").await;
            let c = Arc::new(Mutex::new(Vec::new()));
            let _ = tokio::time::timeout(Duration::from_millis(600), serve(ws, true, c.clone(), vec![])).await;
            // Back again, no longer recording.
            let ws = greet(&l, "pw").await;
            serve(ws, false, c, vec![]).await;
        });
        let (obs, got) = client(url, "pw");
        wait("first connection", 5, || obs.status().recording).await;
        wait("disconnect", 5, || !obs.status().connected).await;
        wait("reconnect", 8, || obs.status().connected).await;
        let stopped = || got.lock().unwrap().iter().any(|e| e["kind"] == "record" && e["active"] == false && e["fresh"] == false);
        wait("the stop it missed", 5, stopped).await;
        assert!(!obs.status().recording);
    }
}
