//! The database file: tables, forward-only migrations and task numbers.

use super::*;

// ---------- schema ----------
pub(crate) const SCHEMA: &str = r#"
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, display_name TEXT NOT NULL,
  pass_hash TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, weekly_goal_min INTEGER NOT NULL DEFAULT 600,
  created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tokens(token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#19c233',
  owner_id TEXT NOT NULL REFERENCES users(id), created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS members(project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(project_id, user_id));
CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'code', status TEXT NOT NULL DEFAULT 'todo',
  created_by TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id), task_id TEXT, category TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER,
  last_seen INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', idle_trimmed INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'manual', updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_proj_start ON sessions(project_id, start);
CREATE INDEX IF NOT EXISTS sessions_running ON sessions(end) WHERE end IS NULL;
CREATE TABLE IF NOT EXISTS bug_reports(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT, title TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', info TEXT NOT NULL DEFAULT '', logs TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open', created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS milestones(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL, due INTEGER, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS editor_events(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, at INTEGER NOT NULL, ms INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL DEFAULT '{}');
CREATE INDEX IF NOT EXISTS editor_events_proj_at ON editor_events(project_id, at);
CREATE INDEX IF NOT EXISTS sessions_task ON sessions(task_id);
CREATE INDEX IF NOT EXISTS sessions_user_proj ON sessions(user_id, project_id, start);
CREATE INDEX IF NOT EXISTS tasks_proj ON tasks(project_id);
CREATE INDEX IF NOT EXISTS tokens_user ON tokens(user_id);
CREATE TABLE IF NOT EXISTS goals(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, period TEXT NOT NULL, category TEXT,
  target_min INTEGER NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS goals_user_proj ON goals(user_id, project_id);
CREATE TABLE IF NOT EXISTS wishlist_days(project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, date TEXT NOT NULL,
  adds INTEGER NOT NULL DEFAULT 0, deletes INTEGER NOT NULL DEFAULT 0, purchases INTEGER NOT NULL DEFAULT 0, gifts INTEGER NOT NULL DEFAULT 0,
  fetched INTEGER NOT NULL, PRIMARY KEY(project_id, date));
CREATE TABLE IF NOT EXISTS server_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS bug_links(message_id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL, channel_id TEXT NOT NULL, created INTEGER NOT NULL, replied INTEGER NOT NULL DEFAULT 0);
"#;

pub fn open_db(path: &std::path::Path) -> rusqlite::Result<Connection> {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let c = Connection::open(path)?;
    c.execute_batch(SCHEMA)?;
    add_column(&c, "projects", "github_repo", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "ai_instructions", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "sessions", "auto_note", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "tasks", "estimate_min", "INTEGER NOT NULL DEFAULT 0")?;
    add_column(&c, "sessions", "worked_on", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "tasks", "num", "INTEGER NOT NULL DEFAULT 0")?;
    add_column(&c, "tasks", "milestone_id", "TEXT")?;
    add_column(&c, "tasks", "ref", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "sessions", "branch", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "discord_webhook", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "discord_live", "INTEGER NOT NULL DEFAULT 1")?;
    add_column(&c, "projects", "discord_daily", "INTEGER NOT NULL DEFAULT 1")?;
    add_column(&c, "projects", "discord_hour", "INTEGER NOT NULL DEFAULT 21")?;
    add_column(&c, "projects", "tz_offset", "INTEGER NOT NULL DEFAULT 0")?;
    add_column(&c, "projects", "discord_last_daily", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "discord_builds", "INTEGER NOT NULL DEFAULT 1")?;
    add_column(&c, "projects", "discord_bot_token", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "discord_bug_channel", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "discord_bug_last", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "discord_bug_status", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "tasks", "votes", "INTEGER NOT NULL DEFAULT 0")?;
    add_column(&c, "projects", "steam_appid", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "steam_key", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "steam_status", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "steam_discord", "INTEGER NOT NULL DEFAULT 1")?;
    add_column(&c, "projects", "steam_min_date", "TEXT NOT NULL DEFAULT ''")?;
    add_column(&c, "projects", "preset", "TEXT NOT NULL DEFAULT 'gamedev'")?;
    add_column(&c, "projects", "category_labels", "TEXT NOT NULL DEFAULT ''")?;
    number_tasks(&c)?;
    Ok(c)
}

/// Give every task without a number (#1, #2… per project) one, in the order they were created.
pub(crate) fn number_tasks(c: &Connection) -> rusqlite::Result<()> {
    let projects: Vec<String> = c.prepare("SELECT DISTINCT project_id FROM tasks WHERE num=0")?.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
    for pid in projects {
        let mut next: i64 = c.query_row("SELECT COALESCE(MAX(num),0) FROM tasks WHERE project_id=?1", [&pid], |r| r.get(0))?;
        let ids: Vec<String> =
            c.prepare("SELECT id FROM tasks WHERE project_id=?1 AND num=0 ORDER BY created, id")?.query_map([&pid], |r| r.get(0))?.collect::<Result<_, _>>()?;
        for id in ids {
            next += 1;
            c.execute("UPDATE tasks SET num=?1 WHERE id=?2", params![next, id])?;
        }
    }
    Ok(())
}

pub(crate) fn next_task_num(c: &Connection, project: &str) -> rusqlite::Result<i64> {
    c.query_row("SELECT COALESCE(MAX(num),0)+1 FROM tasks WHERE project_id=?1", [project], |r| r.get(0))
}

/// Add a column to an existing table if it isn't there yet (simple forward-only migrations).
pub(crate) fn add_column(c: &Connection, table: &str, col: &str, def: &str) -> rusqlite::Result<()> {
    let exists = c
        .prepare(&format!("PRAGMA table_info({table})"))?
        .query_map([], |r| r.get::<_, String>(1))?
        .filter_map(Result::ok)
        .any(|name| name == col);
    if !exists {
        c.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {col} {def}"))?;
    }
    Ok(())
}
