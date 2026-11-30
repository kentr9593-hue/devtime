// Unity editor events (saved once per id, build posts to Discord) and posting a clip file to Discord.
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Fake Discord: records each request body (JSON or multipart) as text.
fn fake_discord() -> (String, Arc<Mutex<Vec<String>>>) {
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://127.0.0.1:{}/api/webhooks/1/x", l.local_addr().unwrap().port());
    let got = Arc::new(Mutex::new(Vec::new()));
    let g = got.clone();
    std::thread::spawn(move || {
        for mut c in l.incoming().flatten() {
            let mut buf = Vec::new();
            let mut chunk = [0u8; 65536];
            loop {
                let k = c.read(&mut chunk).unwrap_or(0);
                buf.extend_from_slice(&chunk[..k]);
                let text = String::from_utf8_lossy(&buf).to_string();
                if let Some(i) = text.find("\r\n\r\n") {
                    let len: usize = text.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap_or(0))).unwrap_or(0);
                    if buf.len() >= i + 4 + len || k == 0 {
                        g.lock().unwrap().push(String::from_utf8_lossy(&buf[i + 4..]).to_string());
                        let _ = c.write_all(b"HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n");
                        break;
                    }
                }
                if k == 0 {
                    break;
                }
            }
        }
    });
    (url, got)
}

#[tokio::test(flavor = "multi_thread")]
async fn editor_events_and_clip_upload() {
    let dir = std::env::temp_dir().join(format!("devtime-events-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let db = dir.join("devtime.db");
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
    tokio::spawn(devtime_server::serve_until(l, db.clone(), true, std::future::pending()));
    tokio::time::sleep(Duration::from_millis(200)).await;
    let http = reqwest::Client::new();
    let post = |path: String, tok: Option<String>, body: Value| {
        let mut r = http.post(format!("{base}{path}")).header("Content-Type", "application/json").body(body.to_string());
        if let Some(t) = tok {
            r = r.bearer_auth(t);
        }
        async move { serde_json::from_str::<Value>(&r.send().await.unwrap().text().await.unwrap()).unwrap() }
    };
    let get = |path: String, tok: String| {
        let r = http.get(format!("{base}{path}")).bearer_auth(tok);
        async move { serde_json::from_str::<Value>(&r.send().await.unwrap().text().await.unwrap()).unwrap() }
    };

    let reg = post("/api/register".into(), None, json!({"username": "bob", "password": "hunter22", "display_name": "Bob"})).await;
    let token = reg["token"].as_str().unwrap().to_string();
    let projects = get("/api/projects".into(), token.clone()).await;
    let pid = projects[0]["id"].as_str().unwrap().to_string();
    assert_eq!(projects[0]["discord_builds"], true, "build posts are on by default");

    // Point the project at the fake Discord (the API only accepts real discord.com links).
    let (url, got) = fake_discord();
    rusqlite::Connection::open(&db).unwrap().execute("UPDATE projects SET discord_webhook=?1", [&url]).unwrap();

    let now = 1_764_400_000_000i64;
    let events = json!({"events": [
        {"id": "0123456789abcdef0123456789abcdef", "kind": "wait", "at": now, "ms": 4200, "data": {"what": "compile"}},
        {"id": "11111111111111111111111111111111", "kind": "build", "at": now + 1, "ms": 185_000, "data": {"platform": "Windows", "result": "Succeeded", "bytes": 148_897_792}},
        {"id": "22222222222222222222222222222222", "kind": "build", "at": now + 2, "ms": 9_000, "data": {"platform": "Android", "result": "Failed", "bytes": 0}},
        {"id": "33333333333333333333333333333333", "kind": "nonsense", "at": now, "ms": 1},
        {"id": "short", "kind": "wait", "at": now, "ms": 1}
    ]});
    let r = post(format!("/api/projects/{pid}/events"), Some(token.clone()), events.clone()).await;
    assert_eq!(r["added"], 3);
    // Sent again (the editor resends after a domain reload): nothing new, no second Discord post.
    let r = post(format!("/api/projects/{pid}/events"), Some(token.clone()), events.clone()).await;
    assert_eq!(r["added"], 0);

    let list = get(format!("/api/projects/{pid}/events?since={}", now - 1000), token.clone()).await;
    let list = list.as_array().unwrap();
    assert_eq!(list.len(), 3);
    assert_eq!(list[0]["kind"], "build", "newest first");
    assert_eq!(list[0]["user"], "Bob");
    assert_eq!(list.iter().find(|e| e["kind"] == "wait").unwrap()["data"]["what"], "compile");

    // A clip goes to Discord as a file, through the server.
    let res = http
        .post(format!("{base}/api/projects/{pid}/discord/file"))
        .bearer_auth(&token)
        .query(&[("name", "clip-2026-11-29_2342-15.mp4"), ("message", "laser goes brrr @everyone")])
        .body(vec![0u8; 2048])
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 200, "{}", res.text().await.unwrap());
    let res = http.post(format!("{base}/api/projects/{pid}/discord/file")).bearer_auth(&token).query(&[("name", "virus.exe")]).body(vec![1u8; 10]).send().await.unwrap();
    assert_eq!(res.status(), 400);
    let res = http.post(format!("{base}/api/projects/{pid}/discord/file")).query(&[("name", "a.mp4")]).body(vec![1u8; 10]).send().await.unwrap();
    assert_eq!(res.status(), 401);

    tokio::time::sleep(Duration::from_millis(800)).await;
    let msgs = got.lock().unwrap().clone();
    let builds: Vec<&String> = msgs.iter().filter(|m| m.contains("📦")).collect();
    assert_eq!(builds.len(), 1, "only the successful build, once: {msgs:#?}");
    assert!(builds[0].contains("📦 **Bob** built My Game for Windows: 142.0 MB in 3m"), "{}", builds[0]);
    let clip = msgs.iter().find(|m| m.contains("clip-2026-11-29_2342-15.mp4")).expect("clip upload reached Discord");
    assert!(clip.contains("🎬 **Bob** · My Game: laser goes brrr @everyone"));
    assert!(clip.contains(r#""allowed_mentions":{"parse":[]}"#), "no @everyone pings");
    assert!(clip.contains("video/mp4"));
    let _ = std::fs::remove_dir_all(&dir);
}
