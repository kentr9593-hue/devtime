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
pub async fn timelapse_make_video(app: AppHandle, day: String, style: Option<String>) -> Result<String, String> {
    let root = timelapse_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || timelapse::make_video(&root, &day, style.as_deref().unwrap_or("normal"))).await.map_err(|e| e.to_string())?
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
    post_file(bytes, &file, &server, &token, &project, &message).await
}

/// Send a file to the project's Discord channel through the Devtime server (which holds the webhook link).
async fn post_file(bytes: Vec<u8>, name: &str, server: &str, token: &str, project: &str, message: &str) -> Result<(), String> {
    let url = format!("{}/api/projects/{}/discord/file", server.trim_end_matches('/'), project);
    let res = system::HTTP
        .post(url)
        .bearer_auth(token)
        .query(&[("name", name), ("message", message)])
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

// ---------- stats cards ----------
pub(crate) fn cards_root(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    data_dir(app).map(|d| d.join("cards")).ok_or_else(|| "no app data folder".into())
}

/// A card file name we made: "card-<name>.png" with a plain name.
fn card_file(name: &str) -> Result<String, String> {
    let name = name.strip_prefix("card-").unwrap_or(name).strip_suffix(".png").unwrap_or(name);
    if name.is_empty() || name.len() > 60 || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("bad card name".into());
    }
    Ok(format!("card-{name}.png"))
}

/// Save a stats card (PNG, base64) to <app data>/cards. Returns the file name.
#[tauri::command]
pub fn card_save(app: AppHandle, name: String, png_base64: String) -> Result<String, String> {
    use base64::Engine;
    let file = card_file(&name)?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(png_base64.trim()).map_err(|e| format!("bad picture: {e}"))?;
    if !bytes.starts_with(b"\x89PNG") {
        return Err("that isn't a PNG".into());
    }
    let root = cards_root(&app)?;
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    std::fs::write(root.join(&file), bytes).map_err(|e| e.to_string())?;
    Ok(file)
}

/// Open the cards folder, or one card, with the system's default app.
#[tauri::command]
pub fn card_open(app: AppHandle, file: Option<String>) -> Result<(), String> {
    let root = cards_root(&app)?;
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    match file {
        Some(f) => system::open_path(&root.join(card_file(&f)?)),
        None => system::open_path(&root),
    }
}

/// Post a saved card to the project's Discord channel.
#[tauri::command]
pub async fn card_post(app: AppHandle, server: String, token: String, project: String, file: String, message: String) -> Result<(), String> {
    let file = card_file(&file)?;
    let bytes = std::fs::read(cards_root(&app)?.join(&file)).map_err(|_| "that card doesn't exist anymore".to_string())?;
    post_file(bytes, &file, &server, &token, &project, &message).await
}

#[cfg(test)]
mod tests {
    #[test]
    fn card_names_stay_in_the_cards_folder() {
        assert_eq!(super::card_file("week-square-2026-11-30").unwrap(), "card-week-square-2026-11-30.png");
        assert_eq!(super::card_file("card-week-square-2026-11-30.png").unwrap(), "card-week-square-2026-11-30.png");
        assert!(super::card_file("../../etc/passwd").is_err());
        assert!(super::card_file("a/b").is_err());
        assert!(super::card_file("").is_err());
        assert!(super::card_file(&"x".repeat(61)).is_err());
    }
}
