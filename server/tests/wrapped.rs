// Wrapped: one year's summary for you and your team.
use reqwest::Method;
use serde_json::{json, Value};
use std::time::Duration;

const H: i64 = 3_600_000;
const M: i64 = 60_000;

/// Days since 1970-01-01 for a calendar date (Howard Hinnant's algorithm).
fn days(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}
/// UTC ms for a date and time.
fn utc(y: i64, mo: i64, d: i64, h: i64, mi: i64) -> i64 {
    days(y, mo, d) * 86_400_000 + h * H + mi * M
}
/// 0 = Monday.
fn weekday(y: i64, mo: i64, d: i64) -> usize {
    (days(y, mo, d) + 3).rem_euclid(7) as usize
}
fn this_year() -> i64 {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64;
    let mut y = 1970;
    while utc(y + 1, 1, 1, 0, 0) <= now {
        y += 1;
    }
    y
}

struct Srv {
    base: String,
    http: reqwest::Client,
}
impl Srv {
    async fn start(name: &str) -> Srv {
        let dir = std::env::temp_dir().join(format!("devtime-wrapped-{name}-{}", std::process::id()));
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
    async fn register(&self, user: &str) -> (String, String) {
        let (_, v) = self.send(Method::POST, "/api/register", None, Some(json!({"username": user, "password": "password1"}))).await;
        let tok = v["token"].as_str().unwrap().to_string();
        let (_, p) = self.send(Method::GET, "/api/projects", Some(&tok), None).await;
        (tok, p[0]["id"].as_str().unwrap().to_string())
    }
    async fn session(&self, tok: &str, pid: &str, id: &str, cat: &str, task: Option<&str>, start: i64, end: i64) {
        let (st, v) = self
            .send(Method::POST, "/api/sessions", Some(tok), Some(json!({"id": id, "project_id": pid, "task_id": task, "category": cat, "start": start, "end": end})))
            .await;
        assert_eq!(st, 200, "{v}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn wrapped_totals() {
    let s = Srv::start("totals").await;
    let y = this_year();
    let (bob, pid) = s.register("bob").await;
    let (jacob, jacob_pid) = s.register("jacob").await;
    let (sam, _) = s.register("sam").await;
    s.send(Method::POST, &format!("/api/projects/{pid}/members"), Some(&bob), Some(json!({"username": "jacob"}))).await;
    let (_, t1) = s.send(Method::POST, &format!("/api/projects/{pid}/tasks"), Some(&bob), Some(json!({"title": "Mining laser"}))).await;
    let (_, t2) = s.send(Method::POST, &format!("/api/projects/{pid}/tasks"), Some(&bob), Some(json!({"title": "Menu music"}))).await;
    let t1 = t1["id"].as_str().unwrap().to_string();
    for t in [&t1, t2["id"].as_str().unwrap()] {
        s.send(Method::PATCH, &format!("/api/tasks/{t}"), Some(&bob), Some(json!({"status": "done"}))).await;
    }
    s.session(&bob, &pid, "sessionA0", "code", Some(&t1), utc(y, 3, 2, 9, 0), utc(y, 3, 2, 12, 0)).await;
    s.session(&bob, &pid, "sessionB0", "art", None, utc(y, 3, 3, 10, 0), utc(y, 3, 3, 11, 0)).await;
    s.session(&bob, &pid, "sessionC0", "code", None, utc(y, 3, 4, 10, 0), utc(y, 3, 4, 10, 10)).await;
    s.session(&bob, &pid, "sessionD0", "code", Some(&t1), utc(y, 7, 10, 8, 0), utc(y, 7, 10, 14, 0)).await;
    s.session(&bob, &pid, "sessionL0", "code", None, utc(y - 1, 6, 1, 8, 0), utc(y - 1, 6, 1, 9, 0)).await; // last year
    s.session(&jacob, &pid, "sessionE0", "audio", None, utc(y, 3, 2, 13, 0), utc(y, 3, 2, 15, 0)).await;
    let ev = |id: &str, kind: &str, ms: i64| json!({"id": id, "kind": kind, "at": utc(y, 3, 2, 12, 0), "ms": ms, "data": {}});
    s.send(Method::POST, &format!("/api/projects/{pid}/events"), Some(&bob), Some(json!({"events": [ev("event-b1", "build", 1000), ev("event-b2", "build", 1000), ev("event-p1", "play", 9000), ev("event-w1", "wait", 5000)]}))).await;
    s.send(Method::POST, &format!("/api/projects/{pid}/events"), Some(&jacob), Some(json!({"events": [ev("event-b3", "build", 1000)]}))).await;

    let (st, w) = s.send(Method::GET, &format!("/api/projects/{pid}/wrapped?year={y}&tz=0"), Some(&bob), None).await;
    assert_eq!(st, 200, "{w}");
    assert_eq!(w["year"], y);
    let me = &w["me"];
    assert_eq!(me["total_ms"], 10 * H + 10 * M);
    assert_eq!(me["categories"], json!([{"category": "code", "ms": 9 * H + 10 * M}, {"category": "art", "ms": H}]));
    assert_eq!(me["months"][2], 4 * H + 10 * M);
    assert_eq!(me["months"][6], 6 * H);
    assert_eq!(me["weekdays"][weekday(y, 7, 10)], 6 * H);
    assert_eq!(me["hours"][9], 2 * H, "Mar 2 9-10 and Jul 10 9-10");
    assert_eq!(me["hours"][10], 3 * H + 10 * M);
    assert_eq!(me["days_tracked"], 4);
    assert_eq!(me["longest_streak"], 2, "Mar 4 had only 10 minutes");
    assert_eq!(me["longest_day"], json!({"date": format!("{y}-07-10"), "ms": 6 * H}));
    assert_eq!(me["top_tasks"], json!([{"num": 1, "title": "Mining laser", "ms": 9 * H}]));
    assert_eq!(me["tasks_done"], 1, "only the finished task Bob worked on");
    assert_eq!(me["unity"], json!({"builds": 2, "plays": 1, "wait_ms": 5000}));

    let team = &w["team"];
    assert_eq!(team["total_ms"], 12 * H + 10 * M);
    assert_eq!(team["tasks_done"], 2);
    assert_eq!(team["unity"]["builds"], 3);
    assert_eq!(team["members"][0]["name"], "bob");
    assert_eq!(team["members"][0]["ms"], 10 * H + 10 * M);
    assert_eq!(team["members"][1]["ms"], 2 * H);

    // Jacob's own one-person project has no team block; Sam isn't a member here.
    let (_, solo) = s.send(Method::GET, &format!("/api/projects/{jacob_pid}/wrapped?year={y}&tz=0"), Some(&jacob), None).await;
    assert!(solo.get("team").is_none() || solo["team"].is_null(), "{solo}");
    let (st, _) = s.send(Method::GET, &format!("/api/projects/{pid}/wrapped?year={y}&tz=0"), Some(&sam), None).await;
    assert_eq!(st, 403);
    // An empty year is fine.
    let (st, empty) = s.send(Method::GET, &format!("/api/projects/{pid}/wrapped?year=2001&tz=0"), Some(&bob), None).await;
    assert_eq!(st, 200);
    assert_eq!(empty["me"]["total_ms"], 0);
    assert_eq!(empty["me"]["longest_day"], Value::Null);
}

#[tokio::test(flavor = "multi_thread")]
async fn wrapped_clips_to_local_year() {
    let s = Srv::start("tz").await;
    let (bob, pid) = s.register("bob").await;
    // 23:30 to 00:30 on New Year's Eve, at UTC-5 (tz = -300): 04:30 to 05:30 UTC on Jan 1.
    s.session(&bob, &pid, "sessionNY", "code", None, utc(2026, 1, 1, 4, 30), utc(2026, 1, 1, 5, 30)).await;
    let (_, w25) = s.send(Method::GET, &format!("/api/projects/{pid}/wrapped?year=2025&tz=-300"), Some(&bob), None).await;
    let (_, w26) = s.send(Method::GET, &format!("/api/projects/{pid}/wrapped?year=2026&tz=-300"), Some(&bob), None).await;
    assert_eq!(w25["me"]["total_ms"], 30 * M, "{w25}");
    assert_eq!(w25["me"]["hours"][23], 30 * M);
    assert_eq!(w25["me"]["months"][11], 30 * M);
    assert_eq!(w26["me"]["total_ms"], 30 * M);
    assert_eq!(w26["me"]["hours"][0], 30 * M);
    assert_eq!(w26["me"]["longest_day"]["date"], "2026-01-01");
}
