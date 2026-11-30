//! Discord updates for a project (posted by the server through a webhook the project owner sets):
//!   🟢 Bob started working on Asteroid Miner: Code · #6 Mining laser
//!   ⚪ Bob stopped after 2h 15m (Code 1h 30m · Art 45m)
//!   📊 daily summary at a chosen hour (the host's local time)
//! Short breaks and category/project splits don't count as stopping: someone has "stopped" after 10
//! minutes without a running session.

use crate::{now_ms, Inner};
use rusqlite::{params, Connection, OptionalExtension};
use std::sync::Arc;
use std::time::Duration;

const GAP: i64 = 10 * 60 * 1000;
const DAY: i64 = 86_400_000;
const HOUR: i64 = 3_600_000;

pub(crate) struct Hook {
    pub url: String,
    pub live: bool,
    pub hour: i64,
    pub tz: i64,
    pub last_daily: String,
    pub name: String,
}

pub(crate) fn hook(db: &Connection, project: &str) -> Option<Hook> {
    db.query_row(
        "SELECT discord_webhook, discord_live, discord_hour, tz_offset, discord_last_daily, name FROM projects WHERE id=?1",
        [project],
        |r| {
            Ok(Hook {
                url: r.get(0)?,
                live: r.get::<_, i64>(1)? != 0,
                hour: r.get(2)?,
                tz: r.get(3)?,
                last_daily: r.get(4)?,
                name: r.get(5)?,
            })
        },
    )
    .optional()
    .ok()
    .flatten()
    .filter(|h| !h.url.is_empty())
}

pub fn valid_webhook(url: &str) -> bool {
    url.is_empty() || ["https://discord.com/api/webhooks/", "https://discordapp.com/api/webhooks/", "https://canary.discord.com/api/webhooks/", "https://ptb.discord.com/api/webhooks/"].iter().any(|p| url.starts_with(p))
}

/// Send a message in the background. Never fails the request that caused it.
pub(crate) fn post(url: String, content: String) {
    if url.is_empty() {
        return;
    }
    tokio::spawn(async move {
        let _ = send(&url, &content).await;
    });
}

pub(crate) async fn send(url: &str, content: &str) -> Result<(), String> {
    let body = serde_json::json!({ "content": content, "username": "Devtime", "allowed_mentions": { "parse": [] } }).to_string();
    let res = reqwest::Client::new()
        .post(url)
        .header("Content-Type", "application/json")
        .body(body)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("couldn't reach Discord: {e}"))?;
    if res.status().is_success() {
        Ok(())
    } else {
        Err(format!("Discord answered {}", res.status()))
    }
}

/// Post a message with one attached file (a clip, GIF or screenshot).
pub(crate) async fn send_file(url: &str, content: &str, name: &str, mime: &str, bytes: Vec<u8>) -> Result<(), String> {
    let payload = serde_json::json!({ "content": content, "username": "Devtime", "allowed_mentions": { "parse": [] } }).to_string();
    let part = reqwest::multipart::Part::bytes(bytes).file_name(name.to_string()).mime_str(mime).map_err(|e| e.to_string())?;
    let form = reqwest::multipart::Form::new().text("payload_json", payload).part("files[0]", part);
    let res = reqwest::Client::new()
        .post(url)
        .multipart(form)
        .timeout(Duration::from_secs(180))
        .send()
        .await
        .map_err(|e| format!("couldn't reach Discord: {e}"))?;
    if res.status().is_success() {
        Ok(())
    } else if res.status().as_u16() == 413 {
        Err("Discord says the file is too big".into())
    } else {
        Err(format!("Discord answered {}", res.status()))
    }
}

pub(crate) fn dur(ms: i64) -> String {
    let m = (ms.max(0) + 30_000) / 60_000;
    if m < 60 {
        format!("{m}m")
    } else if m % 60 == 0 {
        format!("{}h", m / 60)
    } else {
        format!("{}h {}m", m / 60, m % 60)
    }
}

fn cat_label(c: &str) -> String {
    let mut s = c.to_string();
    if let Some(f) = s.get_mut(0..1) {
        f.make_ascii_uppercase();
    }
    s
}

fn user_name(db: &Connection, user: &str) -> String {
    db.query_row("SELECT display_name FROM users WHERE id=?1", [user], |r| r.get(0)).unwrap_or_else(|_| "Someone".into())
}

/// Called after a session is saved while it's running. Posts "started" for a fresh start.
pub(crate) fn on_running(s: &Inner, db: &Connection, project: &str, user: &str, session: &str, start: i64, category: &str, task: Option<&str>) {
    let key = (user.to_string(), project.to_string());
    let mut live = s.live.lock().unwrap();
    if live.contains_key(&key) {
        return;
    }
    // Picked up again within 10 minutes (category switch, app restart, short break): same stretch.
    let recent: Option<i64> = db
        .query_row(
            "SELECT MAX(COALESCE(end, last_seen)) FROM sessions WHERE user_id=?1 AND project_id=?2 AND id<>?3 AND COALESCE(end, last_seen) > ?4",
            params![user, project, session, start - GAP],
            |r| r.get(0),
        )
        .unwrap_or(None);
    let stretch_start: i64 = match recent {
        Some(_) => db
            .query_row("SELECT MIN(start) FROM sessions WHERE user_id=?1 AND project_id=?2 AND COALESCE(end, last_seen) > ?3", params![user, project, start - GAP], |r| r.get(0))
            .unwrap_or(start),
        None => start,
    };
    live.insert(key, stretch_start);
    drop(live);
    // Only brand-new starts (not a long session the server just hasn't seen since restarting).
    if recent.is_some() || now_ms() - start > 3 * 60 * 1000 {
        return;
    }
    let Some(h) = hook(db, project).filter(|h| h.live) else { return };
    let task = task
        .and_then(|t| db.query_row("SELECT num, title FROM tasks WHERE id=?1", [t], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))).ok())
        .map(|(n, t)| if n > 0 { format!(" · #{n} {t}") } else { format!(" · {t}") })
        .unwrap_or_default();
    post(h.url, format!("🟢 **{}** started working on **{}**: {}{task}", user_name(db, user), h.name, cat_label(category)));
}

/// Time per category for a user in a project since `from` (running sessions count up to their last heartbeat).
fn per_category(db: &Connection, project: &str, user: Option<&str>, from: i64, to: i64) -> Vec<(String, i64)> {
    let sql = "SELECT category, SUM(MIN(COALESCE(end, last_seen), ?3) - MAX(start, ?2)) AS t FROM sessions
               WHERE project_id=?1 AND (?4 IS NULL OR user_id=?4) AND start < ?3 AND COALESCE(end, last_seen) > ?2
               GROUP BY category ORDER BY t DESC";
    let Ok(mut st) = db.prepare(sql) else { return vec![] };
    st.query_map(params![project, from, to, user], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))).map(|rows| rows.filter_map(Result::ok).collect()).unwrap_or_default()
}

/// Every minute: post "stopped" for people who've been away 10 minutes, and daily summaries.
pub(crate) fn tick(s: &Inner) {
    let now = now_ms();
    let db = s.db.lock().unwrap();
    let stretches: Vec<((String, String), i64)> = s.live.lock().unwrap().iter().map(|(k, v)| (k.clone(), *v)).collect();
    for ((user, project), start) in stretches {
        let running: i64 = db
            .query_row("SELECT COUNT(*) FROM sessions WHERE user_id=?1 AND project_id=?2 AND end IS NULL AND last_seen > ?3", params![user, project, now - 5 * 60 * 1000], |r| r.get(0))
            .unwrap_or(0);
        if running > 0 {
            continue;
        }
        let last: i64 = db
            .query_row("SELECT COALESCE(MAX(COALESCE(end, last_seen)), 0) FROM sessions WHERE user_id=?1 AND project_id=?2 AND start >= ?3", params![user, project, start], |r| r.get(0))
            .unwrap_or(0);
        if now - last < GAP {
            continue;
        }
        s.live.lock().unwrap().remove(&(user.clone(), project.clone()));
        let cats = per_category(&db, &project, Some(&user), start, last.max(start));
        let total: i64 = cats.iter().map(|c| c.1).sum();
        if total < 60_000 {
            continue;
        }
        if let Some(h) = hook(&db, &project).filter(|h| h.live) {
            let parts: Vec<String> = cats.iter().map(|(c, t)| format!("{} {}", cat_label(c), dur(*t))).collect();
            post(h.url, format!("⚪ **{}** stopped after **{}** ({})", user_name(&db, &user), dur(total), parts.join(" · ")));
        }
    }
    daily(&db, now);
}

fn daily(db: &Connection, now: i64) {
    let projects: Vec<String> = db
        .prepare("SELECT id FROM projects WHERE discord_webhook<>'' AND discord_daily=1")
        .and_then(|mut st| st.query_map([], |r| r.get::<_, String>(0)).map(|rows| rows.filter_map(Result::ok).collect()))
        .unwrap_or_default();
    for pid in projects {
        let Some(h) = hook(db, &pid) else { continue };
        let local = now + h.tz * 60_000;
        let days = local.div_euclid(DAY);
        let date = crate::backup::civil_date(days);
        if local.rem_euclid(DAY) / HOUR < h.hour || h.last_daily == date {
            continue;
        }
        let _ = db.execute("UPDATE projects SET discord_last_daily=?1 WHERE id=?2", params![date, pid]);
        let from = days * DAY - h.tz * 60_000;
        let to = from + DAY;
        let cats = per_category(db, &pid, None, from, to);
        let total: i64 = cats.iter().map(|c| c.1).sum();
        if total < 60_000 {
            continue; // nothing tracked today: no message
        }
        let people: Vec<(String, i64)> = db
            .prepare(
                "SELECT u.display_name, SUM(MIN(COALESCE(s.end, s.last_seen), ?3) - MAX(s.start, ?2)) AS t FROM sessions s JOIN users u ON u.id=s.user_id
                 WHERE s.project_id=?1 AND s.start < ?3 AND COALESCE(s.end, s.last_seen) > ?2 GROUP BY s.user_id ORDER BY t DESC",
            )
            .and_then(|mut st| st.query_map(params![pid, from, to], |r| Ok((r.get(0)?, r.get(1)?))).map(|rows| rows.filter_map(Result::ok).collect()))
            .unwrap_or_default();
        let done: Vec<String> = db
            .prepare("SELECT num, title FROM tasks WHERE project_id=?1 AND status='done' AND updated >= ?2 AND updated < ?3 ORDER BY updated")
            .and_then(|mut st| {
                st.query_map(params![pid, from, to], |r| Ok(format!("#{} {}", r.get::<_, i64>(0)?, r.get::<_, String>(1)?))).map(|rows| rows.filter_map(Result::ok).collect())
            })
            .unwrap_or_default();
        let mut msg = format!(
            "📊 **{}**, {}: **{}** total\n{}\n{}",
            h.name,
            crate::backup::weekday_date(days),
            dur(total),
            people.iter().map(|(n, t)| format!("{n} {}", dur(*t))).collect::<Vec<_>>().join(" · "),
            cats.iter().map(|(c, t)| format!("{} {}", cat_label(c), dur(*t))).collect::<Vec<_>>().join(" · ")
        );
        if !done.is_empty() {
            msg += &format!("\n✅ Finished: {}", done.join(", "));
        }
        post(h.url, msg);
    }
}

/// Runs alongside the server (stopped with it).
pub(crate) async fn run(s: Arc<Inner>) {
    loop {
        tokio::time::sleep(Duration::from_secs(60)).await;
        let s2 = s.clone();
        let _ = tokio::task::spawn_blocking(move || tick(&s2)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    /// Fake Discord: records every message body it receives.
    fn fake_discord() -> (String, std::sync::Arc<std::sync::Mutex<Vec<String>>>) {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://127.0.0.1:{}/api/webhooks/1/x", l.local_addr().unwrap().port());
        let got = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let g = got.clone();
        std::thread::spawn(move || {
            for mut c in l.incoming().flatten() {
                let mut buf = vec![0u8; 65536];
                let mut n = 0;
                loop {
                    let k = c.read(&mut buf[n..]).unwrap_or(0);
                    n += k;
                    let text = String::from_utf8_lossy(&buf[..n]).to_string();
                    if let Some(i) = text.find("\r\n\r\n") {
                        let len: usize = text.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap_or(0))).unwrap_or(0);
                        if n >= i + 4 + len || k == 0 {
                            let v: serde_json::Value = serde_json::from_str(&text[i + 4..]).unwrap_or_default();
                            g.lock().unwrap().push(v["content"].as_str().unwrap_or("").to_string());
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
    async fn start_stop_and_daily() {
        let d = std::env::temp_dir().join(format!("devtime-dc-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let conn = crate::open_db(&d.join("devtime.db")).unwrap();
        let (url, got) = fake_discord();
        let now = now_ms();
        conn.execute_batch(&format!(
            "INSERT INTO users(id,username,display_name,pass_hash,created) VALUES('u','bob','Bob','x',0);
             INSERT INTO projects(id,name,owner_id,created,discord_webhook,discord_hour,tz_offset) VALUES('p','Asteroid Miner','u',0,'{url}',0,0);
             INSERT INTO tasks(id,project_id,title,created_by,created,updated,num) VALUES('t','p','Mining laser','u',0,0,6);"
        ))
        .unwrap();
        let s = crate::new_state(conn, true);
        let start = now - 60_000;
        {
            let db = s.db.lock().unwrap();
            db.execute("INSERT INTO sessions(id,project_id,user_id,task_id,category,start,end,last_seen,updated) VALUES('s1','p','u','t','code',?1,NULL,?2,?2)", params![start, now]).unwrap();
            on_running(&s, &db, "p", "u", "s1", start, "code", Some("t"));
            // A category switch a minute later is the same stretch: no second "started".
            on_running(&s, &db, "p", "u", "s1", start, "code", Some("t"));
        }
        tokio::time::sleep(Duration::from_millis(600)).await;
        // Worked 2h15m in total (backdated), stopped 11 minutes ago.
        {
            let db = s.db.lock().unwrap();
            let a = now - (2 * 60 + 26) * 60_000;
            db.execute("UPDATE sessions SET start=?1, end=?2, last_seen=?2 WHERE id='s1'", params![a, a + 90 * 60_000]).unwrap();
            db.execute("INSERT INTO sessions(id,project_id,user_id,category,start,end,last_seen,updated) VALUES('s2','p','u','art',?1,?2,?2,?2)", params![a + 90 * 60_000, now - 11 * 60_000]).unwrap();
            s.live.lock().unwrap().insert(("u".into(), "p".into()), a);
        }
        tick(&s);
        tokio::time::sleep(Duration::from_millis(800)).await;
        let msgs = got.lock().unwrap().clone();
        println!("{msgs:#?}");
        assert!(msgs.iter().any(|m| m.contains("🟢 **Bob** started working on **Asteroid Miner**: Code · #6 Mining laser")));
        assert_eq!(msgs.iter().filter(|m| m.contains("started")).count(), 1);
        assert!(msgs.iter().any(|m| m.contains("⚪ **Bob** stopped after **2h 15m** (Code 1h 30m · Art 45m)")), "{msgs:?}");
        assert!(msgs.iter().any(|m| m.starts_with("📊 **Asteroid Miner**")), "daily summary (hour 0 → due now)");
        // Daily summary only once per day.
        tick(&s);
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert_eq!(got.lock().unwrap().iter().filter(|m| m.starts_with("📊")).count(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn durations() {
        assert_eq!(super::dur(45 * 60_000), "45m");
        assert_eq!(super::dur(2 * 3_600_000 + 15 * 60_000), "2h 15m");
        assert_eq!(super::dur(3 * 3_600_000), "3h");
        assert!(super::valid_webhook("https://discord.com/api/webhooks/123/abc"));
        assert!(!super::valid_webhook("https://evil.example/api/webhooks/1"));
    }
}
