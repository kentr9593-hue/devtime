//! Commands for timelapse screenshots and instant replay clips (the work happens in timelapse.rs and clips.rs).

use super::*;

// ---------- timelapse ----------
pub(crate) fn timelapse_root(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    data_dir(app).map(|d| d.join("timelapse")).ok_or_else(|| "no app data folder".into())
}

#[tauri::command]
pub fn timelapse_status(app: AppHandle) -> Result<timelapse::Status, String> {
    Ok(timelapse::status(&timelapse_root(&app)?))
}

#[tauri::command]
pub async fn timelapse_capture(app: AppHandle, day: String, name: String) -> Result<String, String> {
    let root = timelapse_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || timelapse::capture(&root, &day, &name)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn timelapse_days(app: AppHandle) -> Result<Vec<timelapse::Day>, String> {
    Ok(timelapse::days(&timelapse_root(&app)?))
}

#[tauri::command]
pub async fn timelapse_make_video(app: AppHandle, day: String) -> Result<String, String> {
    let root = timelapse_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || timelapse::make_video(&root, &day)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn timelapse_delete(app: AppHandle, day: String) -> Result<(), String> {
    timelapse::delete_day(&timelapse_root(&app)?, &day)
}

/// Open the timelapse folder (or a video in it) with the system's default app.
#[tauri::command]
pub fn timelapse_open(app: AppHandle, file: Option<String>) -> Result<(), String> {
    let root = timelapse_root(&app)?;
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let target = match file {
        Some(f) if !f.contains(['/', '\\']) && f.ends_with(".mp4") => root.join(f),
        _ => root,
    };
    system::open_path(&target)
}

// ---------- instant replay clips ----------
pub(crate) fn clips_root(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    data_dir(app).map(|d| d.join("clips")).ok_or_else(|| "no app data folder".into())
}

#[tauri::command]
pub fn clip_status(app: AppHandle) -> Result<clips::Status, String> {
    Ok(clips::status(&clips_root(&app)?))
}

#[tauri::command]
pub async fn clip_start(app: AppHandle, seconds: u64, portal: bool, audio: bool) -> Result<(), String> {
    let root = clips_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || clips::start(&root, seconds, portal, audio)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn clip_stop() {
    let _ = tauri::async_runtime::spawn_blocking(clips::stop).await;
}

#[tauri::command]
pub async fn clip_save(app: AppHandle, name: String) -> Result<String, String> {
    let root = clips_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || clips::save(&root, &name)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn clip_list(app: AppHandle) -> Result<Vec<clips::Clip>, String> {
    Ok(clips::list(&clips_root(&app)?))
}

#[tauri::command]
pub async fn clip_export(app: AppHandle, file: String, start: f64, end: f64, vertical: bool, gif: bool) -> Result<String, String> {
    let root = clips_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || clips::export(&root, &file, start, end, vertical, gif)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn clip_delete(app: AppHandle, file: String) -> Result<(), String> {
    clips::delete(&clips_root(&app)?, &file)
}

#[tauri::command]
pub async fn clip_duration(app: AppHandle, file: String) -> Result<Option<f64>, String> {
    let root = clips_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || clips::duration(&root, &file)).await.map_err(|e| e.to_string())
}

/// Open the clips folder, or one clip, with the system's default app.
#[tauri::command]
pub fn clip_open(app: AppHandle, file: Option<String>) -> Result<(), String> {
    let root = clips_root(&app)?;
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let target = match file {
        Some(f) if !f.contains(['/', '\\']) && !f.starts_with('.') && (f.ends_with(".mp4") || f.ends_with(".gif")) => root.join(f),
        _ => root,
    };
    system::open_path(&target)
}

/// Post a clip to the project's Discord channel. It goes through the Devtime server, which holds the
/// webhook link, so teammates can post clips without seeing it.
#[tauri::command]
pub async fn clip_post(app: AppHandle, server: String, token: String, project: String, file: String, message: String) -> Result<(), String> {
    let root = clips_root(&app)?;
    let bytes = clips::read(&root, &file)?;
    if bytes.len() > 10 * 1024 * 1024 {
        return Err("the clip is over Discord's 10 MB limit; trim it or export a GIF first".into());
    }
    let url = format!("{}/api/projects/{}/discord/file", server.trim_end_matches('/'), project);
    let res = system::HTTP
        .post(url)
        .bearer_auth(token)
        .query(&[("name", file.as_str()), ("message", message.as_str())])
        .header("Content-Type", "application/octet-stream")
        .body(bytes)
        .timeout(Duration::from_secs(180))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if res.status().is_success() {
        return Ok(());
    }
    let status = res.status();
    let body = res.text().await.unwrap_or_default();
    let msg = serde_json::from_str::<serde_json::Value>(&body).ok().and_then(|v| v.get("error").and_then(|e| e.as_str()).map(String::from));
    Err(msg.unwrap_or_else(|| format!("the server answered {status}")))
}
