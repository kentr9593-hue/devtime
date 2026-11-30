// Presets: per project, checked, owner-only; past sessions keep their slot.
use reqwest::Method;
use serde_json::{json, Value};
use std::time::Duration;

struct Srv {
    base: String,
    http: reqwest::Client,
}
impl Srv {
    async fn start(name: &str) -> Srv {
        let dir = std::env::temp_dir().join(format!("devtime-presets-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
        tokio::spawn(devtime_server::serve_until(l, dir.join("devtime.db"), true, std::future::pending()));
        tokio::time::sleep(Duration::from_millis(200)).await;
        Srv { base, http: reqwest::Client::new() }
    }
    async fn send(&self, method: Method, path: &str, tok: Option<&str>, body: Option<Value>) -> (u16, Value) {
        let mut r = self.http.request(method, format!("{}{path}", self.base));
        if let Some(t) = tok {
            r = r.bearer_auth(t);
        }
        if let Some(b) = body {
            r = r.header("Content-Type", "application/json").body(b.to_string());
        }
        let res = r.send().await.unwrap();
        let st = res.status().as_u16();
        (st, serde_json::from_str(&res.text().await.unwrap()).unwrap_or(Value::Null))
    }
    /// (token, id of the starter project)
    async fn register(&self, user: &str) -> (String, String) {
        let (_, v) = self.send(Method::POST, "/api/register", None, Some(json!({"username": user, "password": "password1"}))).await;
        let tok = v["token"].as_str().unwrap().to_string();
        let (_, p) = self.send(Method::GET, "/api/projects", Some(&tok), None).await;
        (tok, p[0]["id"].as_str().unwrap().to_string())
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn presets_validate_and_return() {
    let s = Srv::start("validate").await;
    let (bob, pid) = s.register("bob").await;
    let (jacob, _) = s.register("jacob").await;
    s.send(Method::POST, &format!("/api/projects/{pid}/members"), Some(&bob), Some(json!({"username": "jacob"}))).await;
    let url = format!("/api/projects/{pid}");
    let mine = || async {
        let (_, p) = s.send(Method::GET, "/api/projects", Some(&bob), None).await;
        p.as_array().unwrap().iter().find(|x| x["id"] == pid.as_str()).unwrap().clone()
    };

    let p = mine().await;
    assert_eq!(p["preset"], "gamedev");
    assert_eq!(p["category_labels"], json!({}));

    let (st, _) = s.send(Method::PATCH, &url, Some(&bob), Some(json!({"preset": "video"}))).await;
    assert_eq!(st, 200);
    assert_eq!(mine().await["preset"], "video");
    let (st, _) = s.send(Method::PATCH, &url, Some(&bob), Some(json!({"preset": "pirate"}))).await;
    assert_eq!(st, 400);

    let (st, _) = s.send(Method::PATCH, &url, Some(&bob), Some(json!({"category_labels": {"code": " Scripting ", "art": "Filming"}}))).await;
    assert_eq!(st, 200);
    assert_eq!(mine().await["category_labels"], json!({"code": "Scripting", "art": "Filming"}));
    for bad in [json!({"code": ""}), json!({"code": "x".repeat(30)}), json!({"juggling": "Balls"})] {
        let (st, _) = s.send(Method::PATCH, &url, Some(&bob), Some(json!({"category_labels": bad}))).await;
        assert_eq!(st, 400, "{bad}");
    }
    let (st, _) = s.send(Method::PATCH, &url, Some(&bob), Some(json!({"category_labels": {}}))).await;
    assert_eq!(st, 200, "an empty object clears the custom names");
    assert_eq!(mine().await["category_labels"], json!({}));

    let (st, _) = s.send(Method::PATCH, &url, Some(&jacob), Some(json!({"preset": "school"}))).await;
    assert_eq!(st, 403, "only the owner");
}

#[tokio::test(flavor = "multi_thread")]
async fn preset_change_keeps_sessions() {
    let s = Srv::start("keeps").await;
    let (bob, pid) = s.register("bob").await;
    let (st, _) = s
        .send(Method::POST, "/api/sessions", Some(&bob), Some(json!({"id": "session-code-1", "project_id": pid, "category": "code", "start": 1_000_000, "end": 4_600_000})))
        .await;
    assert_eq!(st, 200);
    s.send(Method::PATCH, &format!("/api/projects/{pid}"), Some(&bob), Some(json!({"preset": "school"}))).await;
    let (_, list) = s.send(Method::GET, &format!("/api/projects/{pid}/sessions?from=0&to=9999999999999"), Some(&bob), None).await;
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!(list[0]["category"], "code", "the slot stays; only the name shown changes");
}
