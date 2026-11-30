// Who can reach the server and sign in: Tailscale-only addresses, the sign-up switch,
// slowing down password guessing, and no CORS headers for other websites.
use serde_json::{json, Value};
use std::net::IpAddr;
use std::time::Duration;

struct Srv {
    base: String,
    http: reqwest::Client,
}

impl Srv {
    async fn start(name: &str) -> Srv {
        let dir = std::env::temp_dir().join(format!("devtime-sec-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
        tokio::spawn(devtime_server::serve_until(l, dir.join("devtime.db"), true, std::future::pending()));
        tokio::time::sleep(Duration::from_millis(200)).await;
        Srv { base, http: reqwest::Client::new() }
    }

    async fn send(&self, method: reqwest::Method, path: &str, tok: Option<&str>, body: Option<Value>) -> (u16, Value) {
        let mut r = self.http.request(method, format!("{}{path}", self.base));
        if let Some(t) = tok {
            r = r.bearer_auth(t);
        }
        if let Some(b) = body {
            r = r.header("Content-Type", "application/json").body(b.to_string());
        }
        let res = r.send().await.unwrap();
        let status = res.status().as_u16();
        (status, serde_json::from_str(&res.text().await.unwrap()).unwrap_or(Value::Null))
    }

    async fn register(&self, user: &str, pass: &str) -> (u16, Value) {
        self.send(reqwest::Method::POST, "/api/register", None, Some(json!({"username": user, "password": pass}))).await
    }

    async fn login(&self, user: &str, pass: &str) -> (u16, Value) {
        self.send(reqwest::Method::POST, "/api/login", None, Some(json!({"username": user, "password": pass}))).await
    }
}

#[test]
fn only_this_computer_and_tailscale() {
    let ok = |s: &str| devtime_server::tailnet_or_local(s.parse::<IpAddr>().unwrap());
    assert!(ok("127.0.0.1"));
    assert!(ok("::1"));
    assert!(ok("100.64.0.1"));
    assert!(ok("100.101.102.103"));
    assert!(ok("100.127.255.254"));
    assert!(ok("fd7a:115c:a1e0::1"));
    assert!(ok("::ffff:100.100.1.2"), "IPv4 written as IPv6");
    assert!(!ok("192.168.1.20"), "home / dorm Wi-Fi");
    assert!(!ok("10.0.0.5"));
    assert!(!ok("100.63.255.255"), "just below the Tailscale range");
    assert!(!ok("100.128.0.1"), "just above it");
    assert!(!ok("8.8.8.8"));
    assert!(!ok("fe80::1"));
}

#[tokio::test(flavor = "multi_thread")]
async fn signup_switch_and_password_rules() {
    let s = Srv::start("signup").await;
    let (st, _) = s.register("bob", "short").await;
    assert_eq!(st, 400, "passwords need 8 characters");
    let (st, bob) = s.register("bob", "hunter22").await;
    assert_eq!(st, 200);
    assert_eq!(bob["user"]["is_admin"], true, "the first account is the admin");
    let bob_tok = bob["token"].as_str().unwrap().to_string();

    let (st, jacob) = s.register("jacob", "jacobpass").await;
    assert_eq!(st, 200, "sign-ups are open by default");
    let jacob_tok = jacob["token"].as_str().unwrap().to_string();
    assert_eq!(jacob["user"]["is_admin"], false);

    // Only the admin can close sign-ups.
    let (st, _) = s.send(reqwest::Method::PATCH, "/api/server", Some(&jacob_tok), Some(json!({"signups_open": false}))).await;
    assert_eq!(st, 403);
    let (st, srv) = s.send(reqwest::Method::PATCH, "/api/server", Some(&bob_tok), Some(json!({"signups_open": false}))).await;
    assert_eq!(st, 200);
    assert_eq!(srv["signups_open"], false);
    let (st, err) = s.register("sam", "sampass12").await;
    assert_eq!(st, 403, "{err}");

    // Reopened: works again.
    s.send(reqwest::Method::PATCH, "/api/server", Some(&bob_tok), Some(json!({"signups_open": true}))).await;
    let (st, _) = s.register("sam", "sampass12").await;
    assert_eq!(st, 200);
}

#[tokio::test(flavor = "multi_thread")]
async fn wrong_passwords_are_slowed_down() {
    let s = Srv::start("guess").await;
    s.register("bob", "hunter22").await;
    let (st, _) = s.login("nobody", "whatever1").await;
    assert_eq!(st, 401, "unknown user looks like a wrong password");
    for _ in 0..5 {
        let (st, _) = s.login("bob", "wrong-guess").await;
        assert_eq!(st, 401);
    }
    // Locked for a while now, even with the right password (and any capitalisation).
    let (st, err) = s.login("BOB", "hunter22").await;
    assert_eq!(st, 429, "{err}");
    assert!(err["error"].as_str().unwrap().contains("try again in"), "{err}");
    // Other accounts aren't affected.
    let (st, _) = s.login("nobody", "whatever1").await;
    assert_eq!(st, 401);
}

#[tokio::test(flavor = "multi_thread")]
async fn other_websites_get_no_cors_headers() {
    let s = Srv::start("cors").await;
    let res = s
        .http
        .request(reqwest::Method::OPTIONS, format!("{}/api/register", s.base))
        .header("Origin", "https://evil.example")
        .header("Access-Control-Request-Method", "POST")
        .header("Access-Control-Request-Headers", "content-type")
        .send()
        .await
        .unwrap();
    assert!(res.headers().get("access-control-allow-origin").is_none(), "{:?}", res.headers());
    // A plain form post (no preflight) is refused because it isn't JSON.
    let res = s.http.post(format!("{}/api/register", s.base)).header("Content-Type", "text/plain").body(r#"{"username":"x","password":"xxxxxxxx"}"#).send().await.unwrap();
    assert_eq!(res.status().as_u16(), 415);
}
