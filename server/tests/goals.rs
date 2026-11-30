// Personal goals: per project, private to their owner, validated.
use reqwest::Method;
use serde_json::{json, Value};
use std::time::Duration;

struct Srv {
    base: String,
    http: reqwest::Client,
}

impl Srv {
    async fn start(name: &str) -> Srv {
        let dir = std::env::temp_dir().join(format!("devtime-goals-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
        tokio::spawn(devtime_server::serve_until(l, dir.join("devtime.db"), true, std::future::pending()));
        tokio::time::sleep(Duration::from_millis(200)).await;
        Srv { base, http: reqwest::Client::new() }
    }
    async fn send(&self, method: Method, path: &str, tok: &str, body: Option<Value>) -> (u16, Value) {
        let mut r = self.http.request(method, format!("{}{path}", self.base)).bearer_auth(tok);
        if let Some(b) = body {
            r = r.header("Content-Type", "application/json").body(b.to_string());
        }
        let res = r.send().await.unwrap();
        let st = res.status().as_u16();
        (st, serde_json::from_str(&res.text().await.unwrap()).unwrap_or(Value::Null))
    }
    async fn register(&self, user: &str) -> String {
        let res = self
            .http
            .post(format!("{}/api/register", self.base))
            .header("Content-Type", "application/json")
            .body(json!({"username": user, "password": "password1"}).to_string())
            .send()
            .await
            .unwrap();
        let v: Value = serde_json::from_str(&res.text().await.unwrap()).unwrap();
        v["token"].as_str().unwrap().to_string()
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn goals_are_private_and_validated() {
    let s = Srv::start("private").await;
    let bob = s.register("bob").await;
    let jacob = s.register("jacob").await;
    let sam = s.register("sam").await;
    let (_, projects) = s.send(Method::GET, "/api/projects", &bob, None).await;
    let pid = projects[0]["id"].as_str().unwrap().to_string();
    s.send(Method::POST, &format!("/api/projects/{pid}/members"), &bob, Some(json!({"username": "jacob"}))).await;
    let goals = format!("/api/projects/{pid}/goals");

    let (st, g) = s.send(Method::POST, &goals, &bob, Some(json!({"period": "week", "category": "art", "target_min": 240}))).await;
    assert_eq!(st, 200, "{g}");
    assert_eq!(g["period"], "week");
    assert_eq!(g["category"], "art");
    assert_eq!(g["target_min"], 240);
    assert_eq!(g["project_id"], pid.as_str());
    let gid = g["id"].as_str().unwrap().to_string();

    let (st, all) = s.send(Method::POST, &goals, &bob, Some(json!({"period": "day", "target_min": 120}))).await;
    assert_eq!(st, 200);
    assert_eq!(all["category"], Value::Null, "no category = all categories");
    let (_, list) = s.send(Method::GET, &goals, &bob, None).await;
    assert_eq!(list.as_array().unwrap().len(), 2);

    // Jacob is a member but sees only his own goals and can't touch Bob's.
    let (st, list) = s.send(Method::GET, &goals, &jacob, None).await;
    assert_eq!(st, 200);
    assert_eq!(list, json!([]));
    let (st, _) = s.send(Method::PATCH, &format!("/api/goals/{gid}"), &jacob, Some(json!({"target_min": 1}))).await;
    assert_eq!(st, 403);
    let (st, _) = s.send(Method::DELETE, &format!("/api/goals/{gid}"), &jacob, None).await;
    assert_eq!(st, 403);
    // Sam isn't a member.
    let (st, _) = s.send(Method::GET, &goals, &sam, None).await;
    assert_eq!(st, 403);

    // Validation.
    let (st, _) = s.send(Method::POST, &goals, &bob, Some(json!({"period": "year", "target_min": 60}))).await;
    assert_eq!(st, 400);
    let (st, _) = s.send(Method::POST, &goals, &bob, Some(json!({"period": "day", "target_min": 2000}))).await;
    assert_eq!(st, 400, "a day only has 1440 minutes");
    let (st, _) = s.send(Method::POST, &goals, &bob, Some(json!({"period": "week", "target_min": 0}))).await;
    assert_eq!(st, 400);
    let (st, _) = s.send(Method::POST, &goals, &bob, Some(json!({"period": "week", "category": "juggling", "target_min": 60}))).await;
    assert_eq!(st, 400);

    // Edit and delete.
    let (st, g) = s.send(Method::PATCH, &format!("/api/goals/{gid}"), &bob, Some(json!({"target_min": 2000, "category": ""}))).await;
    assert_eq!(st, 200, "{g}");
    assert_eq!(g["target_min"], 2000);
    assert_eq!(g["category"], Value::Null);
    let (st, _) = s.send(Method::PATCH, &format!("/api/goals/{gid}"), &bob, Some(json!({"period": "day"}))).await;
    assert_eq!(st, 400, "2000 min is fine for a week, but the limit is checked against the new period too");
    let (st, _) = s.send(Method::DELETE, &format!("/api/goals/{gid}"), &bob, None).await;
    assert_eq!(st, 200);
    let (_, list) = s.send(Method::GET, &goals, &bob, None).await;
    assert_eq!(list.as_array().unwrap().len(), 1);
}
