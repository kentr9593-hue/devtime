// Steam settings over the API: the key is write-only and checked; the wishlists endpoint answers members.
use reqwest::Method;
use serde_json::{json, Value};
use std::time::Duration;

const KEY: &str = "0123456789ABCDEF0123456789ABCDEF";

#[tokio::test(flavor = "multi_thread")]
async fn steam_key_never_returned() {
    let dir = std::env::temp_dir().join(format!("devtime-steamapi-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
    // No Steam to talk to: the poller just records an error.
    std::env::set_var("DEVTIME_STEAM_API", "http://127.0.0.1:9");
    tokio::spawn(devtime_server::serve_until(l, dir.join("devtime.db"), true, std::future::pending()));
    tokio::time::sleep(Duration::from_millis(200)).await;
    let http = reqwest::Client::new();
    let send = |m: Method, path: String, tok: Option<String>, body: Option<Value>| {
        let mut r = http.request(m, format!("{base}{path}"));
        if let Some(t) = tok {
            r = r.bearer_auth(t);
        }
        if let Some(b) = body {
            r = r.header("Content-Type", "application/json").body(b.to_string());
        }
        async move {
            let res = r.send().await.unwrap();
            (res.status().as_u16(), res.text().await.unwrap())
        }
    };
    let reg = |u: &str| send(Method::POST, "/api/register".into(), None, Some(json!({"username": u, "password": "password1"})));
    let bob: Value = serde_json::from_str(&reg("bob").await.1).unwrap();
    let bob = bob["token"].as_str().unwrap().to_string();
    let jacob: Value = serde_json::from_str(&reg("jacob").await.1).unwrap();
    let jacob = jacob["token"].as_str().unwrap().to_string();
    let projects: Value = serde_json::from_str(&send(Method::GET, "/api/projects".into(), Some(bob.clone()), None).await.1).unwrap();
    let pid = projects[0]["id"].as_str().unwrap().to_string();
    assert_eq!(projects[0]["steam_set"], false);

    let (st, _) = send(Method::PATCH, format!("/api/projects/{pid}"), Some(bob.clone()), Some(json!({"steam_key": "abc"}))).await;
    assert_eq!(st, 400, "not a Steam key");
    let (st, _) = send(Method::PATCH, format!("/api/projects/{pid}"), Some(bob.clone()), Some(json!({"steam_appid": "12ab"}))).await;
    assert_eq!(st, 400, "app ids are numbers");
    let (st, body) = send(Method::PATCH, format!("/api/projects/{pid}"), Some(bob.clone()), Some(json!({"steam_key": KEY, "steam_appid": "480", "steam_discord": false}))).await;
    assert_eq!(st, 200, "{body}");

    let (_, body) = send(Method::GET, "/api/projects".into(), Some(bob.clone()), None).await;
    assert!(!body.contains(KEY) && !body.to_lowercase().contains(&KEY.to_lowercase()), "the key is never sent back: {body}");
    let p: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(p[0]["steam_set"], true);
    assert_eq!(p[0]["steam_appid"], "480");
    assert_eq!(p[0]["steam_discord"], false);

    // Members can read the numbers (none yet); others can't; only the owner changes settings.
    send(Method::POST, format!("/api/projects/{pid}/members"), Some(bob.clone()), Some(json!({"username": "jacob"}))).await;
    let (st, w) = send(Method::GET, format!("/api/projects/{pid}/wishlists"), Some(jacob.clone()), None).await;
    assert_eq!(st, 200);
    let w: Value = serde_json::from_str(&w).unwrap();
    assert_eq!(w, json!({"days": [], "total": 0, "yesterday_adds": 0}));
    // Another game's app ID: the old game's days are dropped (not mixed into the new total).
    rusqlite::Connection::open(dir.join("devtime.db"))
        .unwrap()
        .execute("INSERT INTO wishlist_days(project_id,date,adds,fetched) VALUES(?1,'2026-01-01',500,0)", [&pid])
        .unwrap();
    let w: Value = serde_json::from_str(&send(Method::GET, format!("/api/projects/{pid}/wishlists"), Some(bob.clone()), None).await.1).unwrap();
    assert_eq!(w["total"], 500);
    send(Method::PATCH, format!("/api/projects/{pid}"), Some(bob.clone()), Some(json!({"steam_appid": "480"}))).await;
    let w: Value = serde_json::from_str(&send(Method::GET, format!("/api/projects/{pid}/wishlists"), Some(bob.clone()), None).await.1).unwrap();
    assert_eq!(w["total"], 500, "saving the same app ID keeps the numbers");
    send(Method::PATCH, format!("/api/projects/{pid}"), Some(bob.clone()), Some(json!({"steam_appid": "481"}))).await;
    let w: Value = serde_json::from_str(&send(Method::GET, format!("/api/projects/{pid}/wishlists"), Some(bob.clone()), None).await.1).unwrap();
    assert_eq!(w["days"], json!([]), "a different game starts from scratch");

    let (st, _) = send(Method::PATCH, format!("/api/projects/{pid}"), Some(jacob.clone()), Some(json!({"steam_key": ""}))).await;
    assert_eq!(st, 403);
    let (st, _) = send(Method::PATCH, format!("/api/projects/{pid}"), Some(bob.clone()), Some(json!({"steam_key": ""}))).await;
    assert_eq!(st, 200, "an empty key removes it");
    let p: Value = serde_json::from_str(&send(Method::GET, "/api/projects".into(), Some(bob.clone()), None).await.1).unwrap();
    assert_eq!(p[0]["steam_set"], false);
}

#[tokio::test(flavor = "multi_thread")]
async fn saving_steam_settings_checks_right_away() {
    let dir = std::env::temp_dir().join(format!("devtime-steamwake-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
    std::env::set_var("DEVTIME_STEAM_API", "http://127.0.0.1:9"); // nothing there: the check fails fast
    tokio::spawn(devtime_server::serve_until(l, dir.join("devtime.db"), true, std::future::pending()));
    tokio::time::sleep(Duration::from_millis(200)).await;
    let http = reqwest::Client::new();
    let reg: Value = http
        .post(format!("{base}/api/register"))
        .header("Content-Type", "application/json")
        .body(json!({"username": "bob", "password": "password1"}).to_string())
        .send()
        .await
        .unwrap()
        .text()
        .await
        .map(|t| serde_json::from_str(&t).unwrap())
        .unwrap();
    let tok = reg["token"].as_str().unwrap().to_string();
    let get = |path: &str| {
        let r = http.get(format!("{base}{path}")).bearer_auth(&tok);
        async move { serde_json::from_str::<Value>(&r.send().await.unwrap().text().await.unwrap()).unwrap() }
    };
    let pid = get("/api/projects").await[0]["id"].as_str().unwrap().to_string();
    http.patch(format!("{base}/api/projects/{pid}"))
        .bearer_auth(&tok)
        .header("Content-Type", "application/json")
        .body(json!({"steam_appid": "480", "steam_key": KEY}).to_string())
        .send()
        .await
        .unwrap();
    let rev_after_save = get("/api/rev").await["rev"].as_u64().unwrap();
    let mut status = String::new();
    for _ in 0..40 {
        status = get("/api/projects").await[0]["steam_status"].as_str().unwrap_or("").to_string();
        if !status.is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(status.starts_with("err|"), "the host tried Steam within seconds of saving: {status:?}");
    assert!(get("/api/rev").await["rev"].as_u64().unwrap() > rev_after_save, "a new status counts as a change, so apps refresh it");
}
