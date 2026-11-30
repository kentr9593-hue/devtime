//! Discord updates for a project (posted by the server through a webhook the project owner sets):
//!   🟢 Bob started working on Asteroid Miner: Code · #6 Mining laser
//!   ⚪ Bob stopped after 2h 15m (Code 1h 30m · Art 45m)
//!   📊 daily summary at a chosen hour (the host's local time)
//! Short breaks and category/project splits don't count as stopping: someone has "stopped" after 10
//! minutes without a running session.

use crate::{category_label, now_ms, Inner};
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
    let body = serde_json::json!({ "content": content, "username": "Logbook", "allowed_mentions": { "parse": [] } }).to_string();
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
    let payload = serde_json::json!({ "content": content, "username": "Logbook", "allowed_mentions": { "parse": [] } }).to_string();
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

/// 1234567 → "1,234,567"
fn thousands(n: i64) -> String {
    let digits = n.unsigned_abs().to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    if n < 0 { format!("-{out}") } else { out }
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
    post(h.url, format!("🟢 **{}** started working on **{}**: {}{task}", user_name(db, user), h.name, category_label(db, project, category)));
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
            let parts: Vec<String> = cats.iter().map(|(c, t)| format!("{} {}", category_label(&db, &project, c), dur(*t))).collect();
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
            cats.iter().map(|(c, t)| format!("{} {}", category_label(db, &pid, c), dur(*t))).collect::<Vec<_>>().join(" · ")
        );
        if !done.is_empty() {
            msg += &format!("\n✅ Finished: {}", done.join(", "));
        }
        let wishlists: bool = db
            .query_row("SELECT steam_discord<>0 AND steam_appid<>'' AND EXISTS(SELECT 1 FROM wishlist_days WHERE project_id=?1) FROM projects WHERE id=?1", [&pid], |r| r.get(0))
            .unwrap_or(false);
        if wishlists {
            msg += &format!("\n💜 Wishlists: {} (+{} yesterday)", thousands(crate::steam::wishlist_total(db, &pid)), thousands(crate::steam::yesterday_adds(db, &pid)));
        }
        post(h.url, msg);
    }
}

/// Runs alongside the server (stopped with it).
pub(crate) async fn run(s: Arc<Inner>) {
    let mut round = 0u64;
    loop {
        tokio::time::sleep(Duration::from_secs(60)).await;
        let s2 = s.clone();
        let _ = tokio::task::spawn_blocking(move || tick(&s2)).await;
        poll_bugs(&s, round).await;
        round += 1;
    }
}

// ---------- bug reports channel → tasks ----------
// The project owner adds a Discord bot (with the Message Content intent) to the server and picks a
// channel. Every minute the host reads new messages there: each report (from a person, or from the
// in-game Logbook Bug Reporter) becomes a Testing task, 👍 reactions count as votes, and when the task
// is finished the bot replies "✅ Fixed" to the report.

const API: &str = "https://discord.com/api/v10";

/// Where Discord's API lives (tests point this at a fake server).
fn api_base() -> String {
    std::env::var("DEVTIME_DISCORD_API").unwrap_or_else(|_| API.to_string())
}

struct BugChannel {
    project: String,
    token: String,
    channel: String,
    last: String,
}

/// A task title from a report: the reporter's own words, first line, without Discord formatting.
pub(crate) fn report_title(content: &str) -> String {
    let lines: Vec<&str> = content.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    // Logbook Bug Reporter: "🐞 **Bug report** from Sam · Game 1.0" then "> what happened"
    let pick = lines.iter().find(|l| l.starts_with('>')).copied().or_else(|| lines.iter().find(|l| !l.starts_with("🐞")).copied()).or(lines.first().copied()).unwrap_or("");
    let clean: String = pick.trim_start_matches('>').replace(['*', '`', '_'], "").replace('\u{200b}', "").trim().to_string();
    let mut t: String = clean.chars().take(90).collect();
    if clean.chars().count() > 90 {
        t.push('…');
    }
    if t.is_empty() {
        "Bug report (see Discord)".into()
    } else {
        format!("Bug: {t}")
    }
}

async fn discord_get(token: &str, path: &str) -> Result<serde_json::Value, String> {
    let res = reqwest::Client::new()
        .get(format!("{}{path}", api_base()))
        .header("Authorization", format!("Bot {token}"))
        .header("User-Agent", "Logbook (https://github.com/kentr9593-hue/devtime, 1)")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("couldn't reach Discord: {e}"))?;
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    match status.as_u16() {
        200 => serde_json::from_str(&text).map_err(|e| e.to_string()),
        401 => Err("Discord says the bot token is wrong (reset it in the Developer Portal and paste the new one)".into()),
        403 => Err("the bot can't read that channel (give it View Channel and Read Message History there)".into()),
        404 => Err("Discord can't find that channel (check the channel ID)".into()),
        429 => Err("Discord asked us to slow down; trying again in a minute".into()),
        _ => Err(format!("Discord answered {status}")),
    }
}

async fn discord_reply(token: &str, channel: &str, message: &str, content: &str) -> Result<(), String> {
    let body = serde_json::json!({ "content": content, "message_reference": { "message_id": message, "fail_if_not_exists": false }, "allowed_mentions": { "parse": [] } });
    let res = reqwest::Client::new()
        .post(format!("{}/channels/{channel}/messages", api_base()))
        .header("Authorization", format!("Bot {token}"))
        .header("Content-Type", "application/json")
        .body(body.to_string())
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if res.status().is_success() {
        Ok(())
    } else {
        Err(format!("Discord answered {}", res.status()))
    }
}

fn thumbs(msg: &serde_json::Value) -> i64 {
    msg["reactions"].as_array().map(|rs| rs.iter().filter(|r| r["emoji"]["name"].as_str() == Some("👍")).map(|r| r["count"].as_i64().unwrap_or(0)).sum()).unwrap_or(0)
}

/// Should this message become a task? Reports from people and from the in-game reporter; not bots, not replies.
fn is_report(msg: &serde_json::Value) -> bool {
    let bot = msg["author"]["bot"].as_bool().unwrap_or(false);
    let webhook = msg["webhook_id"].is_string();
    let reply = msg["message_reference"].is_object() || msg["type"].as_i64().unwrap_or(0) == 19;
    let has_text = msg["content"].as_str().is_some_and(|c| !c.trim().is_empty());
    let from_reporter = webhook && msg["author"]["username"].as_str() == Some("Bug report");
    has_text && !reply && (!bot || from_reporter) && (!webhook || from_reporter)
}

async fn poll_channel(s: &Arc<Inner>, c: &BugChannel) -> Result<usize, String> {
    let first_run = c.last.is_empty();
    let path = if first_run { format!("/channels/{}/messages?limit=1", c.channel) } else { format!("/channels/{}/messages?after={}&limit=50", c.channel, c.last) };
    let msgs = discord_get(&c.token, &path).await?;
    let mut msgs: Vec<serde_json::Value> = msgs.as_array().cloned().unwrap_or_default();
    // Oldest first (Discord ids grow over time).
    msgs.sort_by_key(|m| m["id"].as_str().and_then(|i| i.parse::<u64>().ok()).unwrap_or(0));
    let newest = msgs.last().and_then(|m| m["id"].as_str()).map(String::from);
    let mut added = 0;
    {
        let db = s.db.lock().unwrap();
        // On the first run only remember where the channel is now; old messages don't become tasks.
        if !first_run {
            for m in &msgs {
                if !is_report(m) {
                    continue;
                }
                let mid = m["id"].as_str().unwrap_or_default();
                let exists: bool = db.query_row("SELECT 1 FROM bug_links WHERE message_id=?1", [mid], |_| Ok(())).is_ok();
                if exists {
                    continue;
                }
                let owner: String = db.query_row("SELECT owner_id FROM projects WHERE id=?1", [&c.project], |r| r.get(0)).unwrap_or_default();
                let tid = crate::new_id();
                let now = now_ms();
                let num = crate::next_task_num(&db, &c.project).unwrap_or(0);
                let title = report_title(m["content"].as_str().unwrap_or(""));
                let ok = db.execute(
                    "INSERT INTO tasks(id, project_id, title, category, status, created_by, created, updated, estimate_min, num, milestone_id, ref, votes) VALUES(?1,?2,?3,'testing','todo',?4,?5,?5,0,?6,NULL,?7,?8)",
                    params![tid, c.project, title, owner, now, num, format!("discord-msg/{mid}"), thumbs(m)],
                );
                if ok.is_ok() {
                    let _ = db.execute("INSERT INTO bug_links(message_id, project_id, task_id, channel_id, created) VALUES(?1,?2,?3,?4,?5)", params![mid, c.project, tid, c.channel, now]);
                    added += 1;
                }
            }
        }
        if let Some(n) = &newest {
            let _ = db.execute("UPDATE projects SET discord_bug_last=?1 WHERE id=?2", params![n, c.project]);
        } else if first_run {
            // Empty channel: start from "now" so the next run reads everything new.
            let _ = db.execute("UPDATE projects SET discord_bug_last='0' WHERE id=?1", [&c.project]);
        }
    }
    Ok(added)
}

/// Every few minutes: refresh 👍 counts for open reports, and reply "✅ Fixed" to finished ones.
async fn sync_links(s: &Arc<Inner>, c: &BugChannel, votes: bool) {
    let links: Vec<(String, String, String, i64, i64)> = {
        let db = s.db.lock().unwrap();
        db.prepare(
            "SELECT b.message_id, b.task_id, t.status, t.num, b.replied FROM bug_links b JOIN tasks t ON t.id=b.task_id
             WHERE b.project_id=?1 AND b.channel_id=?2 AND (b.replied=0) ORDER BY b.created DESC LIMIT 40",
        )
        .and_then(|mut st| st.query_map(params![c.project, c.channel], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).map(|rows| rows.filter_map(Result::ok).collect()))
        .unwrap_or_default()
    };
    let mut changed = false;
    for (mid, tid, status, num, _) in links {
        if status == "done" {
            if discord_reply(&c.token, &c.channel, &mid, &format!("✅ Fixed (task #{num}). Thanks for reporting it!")).await.is_ok() {
                let db = s.db.lock().unwrap();
                let _ = db.execute("UPDATE bug_links SET replied=1 WHERE message_id=?1", [&mid]);
            }
        } else if votes {
            if let Ok(m) = discord_get(&c.token, &format!("/channels/{}/messages/{mid}", c.channel)).await {
                let v = thumbs(&m);
                let db = s.db.lock().unwrap();
                if db.execute("UPDATE tasks SET votes=?1 WHERE id=?2 AND votes<>?1", params![v, tid]).unwrap_or(0) > 0 {
                    changed = true;
                }
            }
        }
    }
    if changed {
        s.rev.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    }
}

pub(crate) async fn poll_bugs(s: &Arc<Inner>, round: u64) {
    let channels: Vec<BugChannel> = {
        let db = s.db.lock().unwrap();
        db.prepare("SELECT id, discord_bot_token, discord_bug_channel, discord_bug_last FROM projects WHERE discord_bot_token<>'' AND discord_bug_channel<>''")
            .and_then(|mut st| st.query_map([], |r| Ok(BugChannel { project: r.get(0)?, token: r.get(1)?, channel: r.get(2)?, last: r.get(3)? })).map(|rows| rows.filter_map(Result::ok).collect()))
            .unwrap_or_default()
    };
    for c in channels {
        let status = match poll_channel(s, &c).await {
            Ok(n) => {
                if n > 0 {
                    s.rev.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                }
                format!("ok|{}", now_ms())
            }
            Err(e) => format!("err|{e}"),
        };
        {
            let db = s.db.lock().unwrap();
            let _ = db.execute("UPDATE projects SET discord_bug_status=?1 WHERE id=?2", params![status, c.project]);
        }
        sync_links(s, &c, round % 5 == 0).await;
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

    #[tokio::test(flavor = "multi_thread")]
    async fn daily_has_wishlists() {
        let d = std::env::temp_dir().join(format!("devtime-dc-wl-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let conn = crate::open_db(&d.join("devtime.db")).unwrap();
        let (url, got) = fake_discord();
        let now = now_ms();
        let yesterday = crate::backup::civil_date(now.div_euclid(DAY) - 1);
        conn.execute_batch(&format!(
            "INSERT INTO users(id,username,display_name,pass_hash,created) VALUES('u','bob','Bob','x',0);
             INSERT INTO projects(id,name,owner_id,created,discord_webhook,discord_hour,tz_offset,steam_appid,steam_key) VALUES('p','Asteroid Miner','u',0,'{url}',0,0,'480','k');
             INSERT INTO sessions(id,project_id,user_id,category,start,end,last_seen,updated) VALUES('s','p','u','code',{a},{b},{b},{b});
             INSERT INTO wishlist_days(project_id,date,adds,deletes,purchases,gifts,fetched) VALUES('p','2020-01-01',1240,10,1,0,0),('p','{yesterday}',15,0,0,0,0);",
            a = now.div_euclid(DAY) * DAY,
            b = now.div_euclid(DAY) * DAY + 2 * HOUR,
        ))
        .unwrap();
        let s = crate::new_state(conn, true);
        tick(&s);
        tokio::time::sleep(Duration::from_millis(600)).await;
        let msgs = got.lock().unwrap().clone();
        assert!(msgs.iter().any(|m| m.contains("💜 Wishlists: 1,244 (+15 yesterday)")), "{msgs:?}");
        // Turned off: no line.
        s.db.lock().unwrap().execute_batch("UPDATE projects SET steam_discord=0, discord_last_daily=''").unwrap();
        got.lock().unwrap().clear();
        tick(&s);
        tokio::time::sleep(Duration::from_millis(600)).await;
        let msgs = got.lock().unwrap().clone();
        assert!(msgs.iter().any(|m| m.starts_with("📊")) && !msgs.iter().any(|m| m.contains("Wishlists")), "{msgs:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn posts_use_the_projects_names() {
        let d = std::env::temp_dir().join(format!("devtime-dc-preset-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let conn = crate::open_db(&d.join("devtime.db")).unwrap();
        conn.execute_batch(
            "INSERT INTO users(id,username,display_name,pass_hash,created) VALUES('u','bob','Bob','x',0);
             INSERT INTO projects(id,name,owner_id,created,preset,category_labels) VALUES('p','Channel','u',0,'video','{\"art\":\"Filming\"}');",
        )
        .unwrap();
        assert_eq!(category_label(&conn, "p", "code"), "Scripting", "from the preset");
        assert_eq!(category_label(&conn, "p", "art"), "Filming", "custom name wins");
        assert_eq!(category_label(&conn, "nope", "code"), "Code");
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

    #[tokio::test(flavor = "multi_thread")]
    async fn bug_channel_becomes_tasks() {
        use axum::{extract::Query, routing::get, Json, Router};
        use std::collections::HashMap;
        let replies: Arc<std::sync::Mutex<Vec<String>>> = Arc::default();
        let r2 = replies.clone();
        let app = Router::new()
            .route(
                "/channels/42/messages",
                get(|Query(q): Query<HashMap<String, String>>| async move {
                    if q.get("after").is_none() {
                        return Json(serde_json::json!([{ "id": "100", "content": "old message", "author": { "username": "bob", "bot": false } }]));
                    }
                    Json(serde_json::json!([
                        { "id": "104", "type": 19, "content": "same here", "author": { "username": "jacob" }, "message_reference": { "message_id": "101" } },
                        { "id": "101", "content": "Laser doesn't fire when **overheated**", "author": { "username": "jacob", "bot": false },
                          "reactions": [{ "emoji": { "name": "👍" }, "count": 3 }] },
                        { "id": "102", "webhook_id": "9", "content": "🐞 **Bug report** from Sam · Asteroid Miner 0.3\n> fell through the floor in sector 2\nScene `Sector2` · 60 FPS", "author": { "username": "Bug report", "bot": true } },
                        { "id": "103", "content": "🟢 Bob started working", "author": { "username": "Logbook", "bot": true }, "webhook_id": "8" }
                    ]))
                })
                .post(move |body: String| {
                    let r = r2.clone();
                    async move {
                        r.lock().unwrap().push(body);
                        Json(serde_json::json!({ "id": "200" }))
                    }
                }),
            )
            .route("/channels/42/messages/{id}", get(|| async { Json(serde_json::json!({ "id": "101", "reactions": [{ "emoji": { "name": "👍" }, "count": 5 }] })) }));
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        std::env::set_var("DEVTIME_DISCORD_API", format!("http://{}", l.local_addr().unwrap()));
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });

        let d = std::env::temp_dir().join(format!("devtime-bugs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let conn = crate::open_db(&d.join("devtime.db")).unwrap();
        conn.execute_batch(
            "INSERT INTO users(id,username,display_name,pass_hash,created) VALUES('u','bob','Bob','x',0);
             INSERT INTO projects(id,name,owner_id,created,discord_bot_token,discord_bug_channel) VALUES('p','Asteroid Miner','u',0,'tok','42');",
        )
        .unwrap();
        let s = crate::new_state(conn, true);
        poll_bugs(&s, 1).await; // first run: only remembers where the channel is
        assert_eq!(s.db.lock().unwrap().query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
        poll_bugs(&s, 1).await;
        let tasks: Vec<(String, String, String, i64)> = {
            let db = s.db.lock().unwrap();
            let mut st = db.prepare("SELECT title, category, ref, votes FROM tasks ORDER BY num").unwrap();
            st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).unwrap().map(Result::unwrap).collect()
        };
        assert_eq!(tasks.len(), 2, "{tasks:?}");
        assert_eq!(tasks[0], ("Bug: Laser doesn't fire when overheated".into(), "testing".into(), "discord-msg/101".into(), 3));
        assert_eq!(tasks[1].0, "Bug: fell through the floor in sector 2");
        // Polling again doesn't duplicate; 👍 count refreshes (round 0 checks votes).
        poll_bugs(&s, 0).await;
        assert_eq!(s.db.lock().unwrap().query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get::<_, i64>(0)).unwrap(), 2);
        assert_eq!(s.db.lock().unwrap().query_row("SELECT votes FROM tasks WHERE ref='discord-msg/101'", [], |r| r.get::<_, i64>(0)).unwrap(), 5);
        // Finishing the task replies once.
        s.db.lock().unwrap().execute("UPDATE tasks SET status='done' WHERE ref='discord-msg/101'", []).unwrap();
        poll_bugs(&s, 1).await;
        poll_bugs(&s, 1).await;
        let r = replies.lock().unwrap().clone();
        assert_eq!(r.len(), 1, "{r:?}");
        assert!(r[0].contains("Fixed (task #1)") && r[0].contains(r#""message_id":"101""#), "{}", r[0]);
        let status: String = s.db.lock().unwrap().query_row("SELECT discord_bug_status FROM projects", [], |r| r.get(0)).unwrap();
        assert!(status.starts_with("ok|"), "{status}");
        let _ = std::fs::remove_dir_all(&d);
    }
}
