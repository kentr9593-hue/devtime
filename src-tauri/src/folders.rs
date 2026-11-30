//! The project folder: its git branch, Obsidian Kanban board files, and scans (TODOs, art exports, design pages).

use super::*;

// ---------- project folders (git branch) ----------
pub(crate) fn expand_home(path: &str) -> std::path::PathBuf {
    let p = path.trim();
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(std::path::PathBuf::from);
    match (p.strip_prefix("~/").or_else(|| p.strip_prefix("~\\")), home) {
        (Some(rest), Some(h)) => h.join(rest),
        _ if p == "~" => std::env::var_os("HOME").map(std::path::PathBuf::from).unwrap_or_default(),
        _ => std::path::PathBuf::from(p),
    }
}

/// The branch checked out in `folder` (reads .git/HEAD directly), or None.
pub(crate) fn read_branch(folder: &std::path::Path) -> Option<String> {
    let dot_git = folder.join(".git");
    let git_dir = if dot_git.is_file() {
        // Worktrees/submodules: ".git" is a file containing "gitdir: <path>"
        let text = std::fs::read_to_string(&dot_git).ok()?;
        let p = std::path::PathBuf::from(text.trim().strip_prefix("gitdir:")?.trim());
        if p.is_absolute() { p } else { folder.join(p) }
    } else {
        dot_git
    };
    let head = std::fs::read_to_string(git_dir.join("HEAD")).ok()?;
    head.trim().strip_prefix("ref: refs/heads/").map(|b| b.to_string())
}

#[derive(Serialize)]
pub(crate) struct FolderInfo {
    exists: bool,
    is_git: bool,
    branch: Option<String>,
}

#[tauri::command]
pub fn folder_info(path: String) -> FolderInfo {
    let p = expand_home(&path);
    FolderInfo { exists: !path.trim().is_empty() && p.is_dir(), is_git: p.join(".git").exists(), branch: read_branch(&p) }
}

#[tauri::command]
pub fn git_branch(path: String) -> Option<String> {
    if path.trim().is_empty() {
        return None;
    }
    read_branch(&expand_home(&path))
}

// ---------- task board files (Obsidian Kanban) ----------
pub(crate) const SKIP_DIRS: &[&str] = &[".git", ".obsidian", "Library", "Temp", "Logs", "obj", "Build", "Builds", "UserSettings", "node_modules", "target", ".vs", ".idea"];

/// Markdown files under `folder` that are Obsidian Kanban boards (relative paths).
#[tauri::command]
pub fn board_find(folder: String) -> Vec<String> {
    let root = expand_home(&folder);
    let mut found = Vec::new();
    let mut stack = vec![(root.clone(), 0usize)];
    let mut visited = 0usize;
    while let Some((dir, depth)) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            visited += 1;
            if visited > 20_000 || found.len() >= 20 {
                break;
            }
            let path = e.path();
            let name = e.file_name().to_string_lossy().into_owned();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_dir() {
                if depth < 6 && !SKIP_DIRS.contains(&name.as_str()) {
                    stack.push((path, depth + 1));
                }
            } else if name.ends_with(".md") {
                let head: String = std::fs::read_to_string(&path).unwrap_or_default().chars().take(400).collect();
                if head.contains("kanban-plugin") {
                    if let Ok(rel) = path.strip_prefix(&root) {
                        found.push(rel.to_string_lossy().replace('\\', "/"));
                    }
                }
            }
        }
    }
    found.sort();
    found
}

/// Resolve a board path inside the project folder (refuses anything outside it, or not .md).
pub(crate) fn board_path(folder: &str, rel: &str) -> Result<std::path::PathBuf, String> {
    let root = expand_home(folder).canonicalize().map_err(|_| "project folder not found".to_string())?;
    let p = root.join(rel.trim().trim_start_matches(['/', '\\']));
    let p = p.canonicalize().map_err(|_| format!("{} not found", rel.trim()))?;
    if !p.starts_with(&root) || p.extension().and_then(|e| e.to_str()) != Some("md") {
        return Err("the board has to be a .md file inside the project folder".into());
    }
    Ok(p)
}

pub(crate) fn mtime_ms(p: &std::path::Path) -> i64 {
    std::fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

#[derive(Serialize)]
pub(crate) struct BoardFile {
    text: String,
    mtime: i64,
}

#[tauri::command]
pub fn board_read(folder: String, rel: String) -> Result<BoardFile, String> {
    let p = board_path(&folder, &rel)?;
    Ok(BoardFile { text: std::fs::read_to_string(&p).map_err(|e| e.to_string())?, mtime: mtime_ms(&p) })
}

/// Write the board only if nobody (e.g. Obsidian) changed it since it was read. Returns the new mtime.
#[tauri::command]
pub fn board_write(folder: String, rel: String, text: String, mtime: i64) -> Result<i64, String> {
    let p = board_path(&folder, &rel)?;
    if mtime_ms(&p) != mtime {
        return Err("changed".into());
    }
    let tmp = p.with_extension("md.devtime-tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &p).map_err(|e| e.to_string())?;
    Ok(mtime_ms(&p))
}

// ---------- project folder scans ----------
#[tauri::command]
pub async fn scan_todos(folder: String) -> Vec<scan::Todo> {
    let p = expand_home(&folder);
    if folder.trim().is_empty() || !p.is_dir() {
        return vec![];
    }
    tauri::async_runtime::spawn_blocking(move || scan::todos(&p)).await.unwrap_or_default()
}

#[tauri::command]
pub async fn stale_exports(folder: String) -> Vec<scan::StaleExport> {
    let p = expand_home(&folder);
    if folder.trim().is_empty() || !p.is_dir() {
        return vec![];
    }
    tauri::async_runtime::spawn_blocking(move || scan::stale_exports(&p)).await.unwrap_or_default()
}

#[tauri::command]
pub async fn design_pages(folder: String) -> Vec<scan::DesignPage> {
    let p = expand_home(&folder);
    if folder.trim().is_empty() || !p.is_dir() {
        return vec![];
    }
    tauri::async_runtime::spawn_blocking(move || scan::design_pages(&p)).await.unwrap_or_default()
}
