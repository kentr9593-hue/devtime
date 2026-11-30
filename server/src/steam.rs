//! Steam wishlists for a project, from the Steamworks financial API (GetAppWishlistReporting).
//!
//! The project owner saves the game's app ID and a "Financial API Group" key (only the game's own
//! developers can make one). The host asks Steam for one GMT day at a time: it learns the first day
//! with data (`app_min_date`), fills in every day since, then re-fetches yesterday and today every
//! 30 minutes (today stays partial until it's over). The key never leaves the host.

use super::*;
use std::time::Duration;

const API: &str = "https://partner.steam-api.com";
/// Requests per round, across all projects (backfilling a long history takes a few rounds).
pub(crate) const MAX_REQUESTS: usize = 60;
const EVERY: Duration = Duration::from_secs(30 * 60);
const DAY: i64 = 86_400_000;

/// Where Steam's API lives (tests point this at a fake server).
fn api_base() -> String {
    std::env::var("DEVTIME_STEAM_API").unwrap_or_else(|_| API.to_string())
}
/// Pause between requests, to be gentle with Steam.
fn pause() -> Duration {
    Duration::from_millis(std::env::var("DEVTIME_STEAM_DELAY_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(1000))
}

/// One day's answer: the first day with data (if Steam said), and the day's numbers (adds, deletes, purchases, gifts).
struct DayAnswer {
    min_date: Option<String>,
    numbers: [i64; 4],
}

/// "2025/05/03" or "20250503" → "2025-05-03"
fn clean_date(d: &str) -> Option<String> {
    let digits: String = d.chars().filter(|c| c.is_ascii_digit()).collect();
    (digits.len() == 8).then(|| format!("{}-{}-{}", &digits[..4], &digits[4..6], &digits[6..]))
}

fn date_days(d: &str) -> Option<i64> {
    let d = clean_date(d)?;
    let n = |a: usize, b: usize| d[a..b].parse::<i64>().ok();
    Some(crate::backup::days_from_civil(n(0, 4)?, n(5, 7)?, n(8, 10)?))
}

async fn fetch_day(key: &str, appid: &str, date: &str) -> Result<DayAnswer, String> {
    let res = reqwest::Client::new()
        .get(format!("{}/IPartnerFinancialsService/GetAppWishlistReporting/v001/", api_base()))
        .query(&[("key", key), ("appid", appid), ("date", date)])
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("couldn't reach Steam: {}", e.without_url()))?;
    match res.status().as_u16() {
        200 => {}
        401 | 403 => return Err("Steam refused the key (it needs Financial permission, and the host's IP must be allowed if you limited it)".into()),
        400 | 404 => return Err("Steam doesn't know that app ID, or the key can't see it".into()),
        429 => return Err("Steam asked us to slow down; trying again later".into()),
        s => return Err(format!("Steam answered {s}")),
    }
    let text = res.text().await.map_err(|e| format!("couldn't read Steam's answer: {}", e.without_url()))?;
    let v: Value = serde_json::from_str(&text).map_err(|_| "Steam's answer couldn't be read".to_string())?;
    // The documented answer is wrapped in "response"; accept it without the wrapper too.
    let v = v.get("response").filter(|r| r.is_object()).unwrap_or(&v);
    let num = |k: &str| {
        let x = &v["wishlist_summary"][k];
        x.as_i64().or_else(|| x.as_str().and_then(|s| s.parse().ok())).unwrap_or(0)
    };
    Ok(DayAnswer {
        min_date: v["app_min_date"].as_str().and_then(clean_date),
        numbers: [num("wishlist_adds"), num("wishlist_deletes"), num("wishlist_purchases"), num("wishlist_gifts")],
    })
}

struct SteamProject {
    id: String,
    appid: String,
    key: String,
    min_date: String,
}

/// Fetch what this project needs, using at most `budget` requests. Returns (requests made, rows changed or the error).
async fn poll_project(s: &Arc<Inner>, p: &SteamProject, budget: usize) -> (usize, Result<bool, String>) {
    let mut used = 0;
    let mut changed = false;
    let mut min = date_days(&p.min_date);
    if min.is_none() {
        // A day long before any data: Steam answers with just the first day that has data.
        used += 1;
        match fetch_day(&p.key, &p.appid, "2000-01-01").await {
            Ok(a) => min = a.min_date.as_deref().and_then(date_days),
            Err(e) => return (used, Err(e)),
        }
        let Some(m) = min else { return (used, Err("Steam didn't say when this game's wishlist data starts".into())) };
        let _ = s.db.lock().unwrap().execute("UPDATE projects SET steam_min_date=?1 WHERE id=?2", params![crate::backup::civil_date(m), p.id]);
    }
    let min = min.unwrap();
    let today = now_ms().div_euclid(DAY);
    let have: std::collections::HashSet<String> = {
        let db = s.db.lock().unwrap();
        let mut st = match db.prepare("SELECT date FROM wishlist_days WHERE project_id=?1") {
            Ok(st) => st,
            Err(e) => return (used, Err(e.to_string())),
        };
        let rows = st.query_map([&p.id], |r| r.get::<_, String>(0)).map(|r| r.filter_map(Result::ok).collect());
        rows.unwrap_or_default()
    };
    // Yesterday and today every time (their numbers can still change), then missing days, oldest first.
    let mut dates: Vec<i64> = [today - 1, today].into_iter().filter(|d| *d >= min).collect();
    dates.extend((min..today - 1).filter(|d| !have.contains(&crate::backup::civil_date(*d))));
    for d in dates {
        if used >= budget {
            break;
        }
        if used > 0 {
            tokio::time::sleep(pause()).await;
        }
        let date = crate::backup::civil_date(d);
        used += 1;
        let a = match fetch_day(&p.key, &p.appid, &date).await {
            Ok(a) => a,
            Err(e) => return (used, Err(e)),
        };
        let [adds, deletes, purchases, gifts] = a.numbers;
        let n = s
            .db
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO wishlist_days(project_id, date, adds, deletes, purchases, gifts, fetched) VALUES(?1,?2,?3,?4,?5,?6,?7)
                 ON CONFLICT(project_id, date) DO UPDATE SET adds=excluded.adds, deletes=excluded.deletes, purchases=excluded.purchases,
                   gifts=excluded.gifts, fetched=excluded.fetched
                 WHERE adds<>excluded.adds OR deletes<>excluded.deletes OR purchases<>excluded.purchases OR gifts<>excluded.gifts",
                params![p.id, date, adds, deletes, purchases, gifts, now_ms()],
            )
            .unwrap_or(0);
        changed |= n > 0;
    }
    (used, Ok(changed))
}

/// One round for every project with Steam set up. Returns the number of requests made.
pub(crate) async fn poll_steam(s: &Arc<Inner>) -> usize {
    let projects: Vec<SteamProject> = {
        let db = s.db.lock().unwrap();
        db.prepare("SELECT id, steam_appid, steam_key, steam_min_date FROM projects WHERE steam_appid<>'' AND steam_key<>''")
            .and_then(|mut st| st.query_map([], |r| Ok(SteamProject { id: r.get(0)?, appid: r.get(1)?, key: r.get(2)?, min_date: r.get(3)? })).map(|rows| rows.filter_map(Result::ok).collect()))
            .unwrap_or_default()
    };
    let mut total = 0;
    for p in projects {
        if total >= MAX_REQUESTS {
            break;
        }
        let (used, result) = poll_project(s, &p, MAX_REQUESTS - total).await;
        total += used;
        let (status, changed) = match result {
            Ok(changed) => (format!("ok|{}", now_ms()), changed),
            Err(e) => (format!("err|{e}"), false),
        };
        let old: String = {
            let db = s.db.lock().unwrap();
            let old = db.query_row("SELECT steam_status FROM projects WHERE id=?1", [&p.id], |r| r.get(0)).unwrap_or_default();
            let _ = db.execute("UPDATE projects SET steam_status=?1 WHERE id=?2", params![status, p.id]);
            old
        };
        // Apps refresh when the numbers change, or the status does (working ↔ a problem, or a different problem).
        let kind_or_error = |st: &str| if st.starts_with("ok|") { "ok".to_string() } else { st.to_string() };
        if changed || kind_or_error(&old) != kind_or_error(&status) {
            bump(s);
        }
    }
    total
}

/// Runs alongside the server (stopped with it).
pub(crate) async fn run(s: Arc<Inner>) {
    let mut wait = Duration::from_secs(20);
    loop {
        // Every 30 minutes, or right away when someone saves Steam settings.
        tokio::select! {
            _ = tokio::time::sleep(wait) => {}
            _ = s.steam_wake.notified() => {}
        }
        poll_steam(&s).await;
        wait = EVERY;
    }
}

/// Wishlists still waiting (approx.): every add, minus deletes, purchases and gifts.
pub(crate) fn wishlist_total(db: &Connection, project: &str) -> i64 {
    db.query_row("SELECT COALESCE(SUM(adds - deletes - purchases - gifts), 0) FROM wishlist_days WHERE project_id=?1", [project], |r| r.get(0)).unwrap_or(0)
}

/// Adds on the last full GMT day.
pub(crate) fn yesterday_adds(db: &Connection, project: &str) -> i64 {
    let yesterday = crate::backup::civil_date(now_ms().div_euclid(DAY) - 1);
    db.query_row("SELECT adds FROM wishlist_days WHERE project_id=?1 AND date=?2", params![project, yesterday], |r| r.get(0)).unwrap_or(0)
}

pub(crate) async fn list_wishlists(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> R {
    let u = auth(&s, &headers)?;
    let db = s.db.lock().unwrap();
    require_member(&db, &id, &u.id)?;
    let mut st = db.prepare("SELECT date, adds, deletes, purchases, gifts FROM wishlist_days WHERE project_id=?1 ORDER BY date")?;
    let days = st
        .query_map([&id], |r| Ok(json!({"date": r.get::<_, String>(0)?, "adds": r.get::<_, i64>(1)?, "deletes": r.get::<_, i64>(2)?, "purchases": r.get::<_, i64>(3)?, "gifts": r.get::<_, i64>(4)?})))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!({"days": days, "total": wishlist_total(&db, &id), "yesterday_adds": yesterday_adds(&db, &id)})))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::extract::Query;
    use std::collections::HashMap;
    use std::sync::OnceLock;

    const KEY: &str = "0123456789ABCDEF0123456789ABCDEF";

    /// Requests per app id seen by the fake Steam.
    fn calls() -> &'static Mutex<HashMap<String, usize>> {
        static C: OnceLock<Mutex<HashMap<String, usize>>> = OnceLock::new();
        C.get_or_init(Default::default)
    }

    fn today() -> i64 {
        now_ms().div_euclid(86_400_000)
    }

    /// One fake Steam for all tests (the API address is a process-wide setting).
    /// app 1: data from 10 days ago (+5 -1 -1 a day); app 2: from 200 days ago; app 3: odd answers; key "bad…": 403.
    async fn fake_steam() {
        static STARTED: tokio::sync::OnceCell<()> = tokio::sync::OnceCell::const_new();
        STARTED
            .get_or_init(|| async {
                let app = Router::new().route(
                    "/IPartnerFinancialsService/GetAppWishlistReporting/v001/",
                    get(|Query(q): Query<HashMap<String, String>>| async move {
                        let appid = q.get("appid").cloned().unwrap_or_default();
                        *calls().lock().unwrap().entry(appid.clone()).or_default() += 1;
                        if q.get("key").is_some_and(|k| k.starts_with("bad")) {
                            return (StatusCode::FORBIDDEN, Json(json!({})));
                        }
                        let date = q.get("date").cloned().unwrap_or_default();
                        let min = crate::backup::civil_date(today() - if appid == "2" { 200 } else { 10 });
                        if appid == "3" {
                            // Before the first day: only app_min_date. Some days: no summary at all, unwrapped.
                            if date < min {
                                return (StatusCode::OK, Json(json!({"response": {"app_min_date": min}})));
                            }
                            if date.ends_with('5') {
                                return (StatusCode::OK, Json(json!({})));
                            }
                            return (StatusCode::OK, Json(json!({"appid": 3, "date": date, "app_min_date": min, "wishlist_summary": {"wishlist_adds": 2}})));
                        }
                        if date < min {
                            return (StatusCode::OK, Json(json!({"response": {"app_min_date": min}})));
                        }
                        (
                            StatusCode::OK,
                            Json(json!({"response": {"appid": appid, "date": date, "app_min_date": min,
                                "wishlist_summary": {"wishlist_adds": 5, "wishlist_deletes": 1, "wishlist_purchases": 1, "wishlist_gifts": 0}}})),
                        )
                    }),
                );
                // Its own thread and runtime: each test's runtime ends with the test, and the fake must outlive them all.
                let std_l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
                std_l.set_nonblocking(true).unwrap();
                std::env::set_var("DEVTIME_STEAM_API", format!("http://{}", std_l.local_addr().unwrap()));
                std::env::set_var("DEVTIME_STEAM_DELAY_MS", "0");
                std::thread::spawn(move || {
                    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
                    rt.block_on(async move { axum::serve(tokio::net::TcpListener::from_std(std_l).unwrap(), app).await.unwrap() });
                });
            })
            .await;
    }

    fn state_with(appid: &str, key: &str, name: &str) -> AppState {
        let d = std::env::temp_dir().join(format!("devtime-steam-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let conn = crate::open_db(&d.join("devtime.db")).unwrap();
        conn.execute_batch(&format!(
            "INSERT INTO users(id,username,display_name,pass_hash,created) VALUES('u','bob','Bob','x',0);
             INSERT INTO projects(id,name,owner_id,created,steam_appid,steam_key) VALUES('p','Asteroid Miner','u',0,'{appid}','{key}');"
        ))
        .unwrap();
        crate::new_state(conn, true)
    }

    fn rows(s: &AppState) -> i64 {
        s.db.lock().unwrap().query_row("SELECT COUNT(*) FROM wishlist_days WHERE project_id='p'", [], |r| r.get(0)).unwrap()
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn steam_backfills_and_totals() {
        fake_steam().await;
        let s = state_with("1", KEY, "backfill");
        let n = poll_steam(&s).await;
        assert!(n >= 11 && n <= 13, "first round: learn the start, then every day to today ({n} requests)");
        assert_eq!(rows(&s), 11, "10 days ago up to today");
        assert_eq!(wishlist_total(&s.db.lock().unwrap(), "p"), 11 * 3);
        let status: String = s.db.lock().unwrap().query_row("SELECT steam_status FROM projects", [], |r| r.get(0)).unwrap();
        assert!(status.starts_with("ok|"), "{status}");
        let before = calls().lock().unwrap()["1"];
        let n = poll_steam(&s).await;
        assert_eq!(n, 2, "later rounds only fetch yesterday and today again");
        // Read first, then check: a failed check while holding the lock would break the fake for every test.
        let after = calls().lock().unwrap()["1"];
        assert_eq!(after - before, 2);
        assert_eq!(wishlist_total(&s.db.lock().unwrap(), "p"), 11 * 3, "re-fetching doesn't double count");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn steam_round_cap() {
        fake_steam().await;
        let s = state_with("2", KEY, "cap");
        let n = poll_steam(&s).await;
        assert!(n <= MAX_REQUESTS, "{n}");
        let first = rows(&s);
        assert!(first > 0 && first < 201, "{first}");
        poll_steam(&s).await;
        let status: String = s.db.lock().unwrap().query_row("SELECT steam_status FROM projects", [], |r| r.get(0)).unwrap();
        assert!(rows(&s) > first, "the next round continues where it stopped ({first} rows, status {status})");
        for _ in 0..5 {
            poll_steam(&s).await;
        }
        assert_eq!(rows(&s), 201);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn steam_tolerates_empty_and_partial_days() {
        fake_steam().await;
        let s = state_with("3", KEY, "odd");
        poll_steam(&s).await;
        assert_eq!(rows(&s), 11);
        let total = wishlist_total(&s.db.lock().unwrap(), "p");
        let fives = (0..=10).filter(|i| crate::backup::civil_date(today() - i).ends_with('5')).count() as i64;
        assert_eq!(total, (11 - fives) * 2, "empty days count as zero, missing fields as zero");

        // Its own app id: the fake counts requests per app, and sharing one with another test skews its count.
        let bad = state_with("4", "bad0456789ABCDEF0123456789ABCDEF", "badkey");
        poll_steam(&bad).await;
        assert_eq!(rows(&bad), 0);
        let status: String = bad.db.lock().unwrap().query_row("SELECT steam_status FROM projects", [], |r| r.get(0)).unwrap();
        assert!(status.starts_with("err|"), "{status}");
    }
}
