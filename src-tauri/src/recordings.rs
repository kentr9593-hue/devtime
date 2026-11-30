//! Recording markers: timestamps (with labels, notes and optional screenshots) for an OBS or manual
//! recording. Kept only on this computer, in <app data>/recordings/<id>/recording.json.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// A manual recording with nothing happening for this long was forgotten.
const FORGOTTEN_MS: i64 = 12 * 3_600_000;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Marker {
    pub id: String,
    /// Time from the start of the recording.
    pub at_ms: i64,
    pub label: String,
    /// The label was made up by Logbook (not typed).
    pub auto: bool,
    #[serde(default)]
    pub note: String,
    /// File name of a screenshot in the recording's folder.
    #[serde(default)]
    pub screenshot: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Recording {
    pub id: String,
    /// "obs" or "manual"
    pub source: String,
    /// Which OBS clock the markers count on: "record" (the video file) or "stream".
    #[serde(default)]
    pub clock: Option<String>,
    pub started: i64,
    #[serde(default)]
    pub ended: Option<i64>,
    /// The video file, when OBS said.
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub markers: Vec<Marker>,
}

/// One change at a time: keys, the tray and OBS events can arrive together.
static LOCK: Mutex<()> = Mutex::new(());
fn lock() -> std::sync::MutexGuard<'static, ()> {
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

/// A recording's folder. Ids are only digits and dashes, so they can't point anywhere else.
fn folder(root: &Path, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit() || c == '-') {
        return Err("bad recording".into());
    }
    Ok(root.join(id))
}

fn save(root: &Path, r: &Recording) -> Result<(), String> {
    let dir = folder(root, &r.id)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let tmp = dir.join("recording.json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(r).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join("recording.json")).map_err(|e| e.to_string())
}

fn read(root: &Path, id: &str) -> Result<Recording, String> {
    let text = std::fs::read_to_string(folder(root, id)?.join("recording.json")).map_err(|_| "that recording doesn't exist anymore".to_string())?;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

/// All recordings, newest first.
pub fn list(root: &Path) -> Vec<Recording> {
    let mut v: Vec<Recording> = std::fs::read_dir(root).into_iter().flatten().flatten().filter_map(|e| read(root, &e.file_name().to_string_lossy()).ok()).collect();
    v.sort_by(|a, b| b.started.cmp(&a.started).then(b.id.cmp(&a.id)));
    v
}

/// The recording that's still running (the newest one without an end).
pub fn current(root: &Path) -> Option<Recording> {
    list(root).into_iter().find(|r| r.ended.is_none())
}

fn new_recording(root: &Path, source: &str, started: i64, path: Option<String>) -> Result<Recording, String> {
    let mut id = started.max(0).to_string();
    let mut n = 2;
    while root.join(&id).exists() {
        id = format!("{}-{n}", started.max(0));
        n += 1;
    }
    let r = Recording { id, source: source.into(), clock: None, started, ended: None, path, markers: Vec::new() };
    save(root, &r)?;
    Ok(r)
}

fn close(root: &Path, mut r: Recording, ended: i64, path: Option<String>) -> Result<(), String> {
    r.ended = Some(ended);
    r.path = path.or(r.path);
    save(root, &r)
}

/// Start a recording (ending any that was still open).
pub fn start(root: &Path, source: &str, started: i64, path: Option<String>) -> Result<Recording, String> {
    let _l = lock();
    if let Some(old) = current(root) {
        close(root, old, started, None)?;
    }
    new_recording(root, source, started, path)
}

pub fn end(root: &Path, id: &str, ended: i64, path: Option<String>) -> Result<(), String> {
    let _l = lock();
    close(root, read(root, id)?, ended, path)
}

/// Start an OBS recording on a clock ("record" or "stream"), ending any that was open.
fn start_obs(root: &Path, clock: &str, now: i64, started: i64, path: Option<String>) -> Result<(), String> {
    let _l = lock();
    if let Some(old) = current(root) {
        close(root, old, now, None)?;
    }
    let mut r = new_recording(root, "obs", started, path)?;
    r.clock = Some(clock.into());
    save(root, &r)
}

/// Keep recordings in step with OBS. `fresh`: OBS just started or stopped `kind`. Otherwise this is
/// what OBS says right after (re)connecting, with its time `ms`: something may have been missed.
pub fn on_obs(root: &Path, now: i64, kind: &str, active: bool, fresh: bool, ms: Option<i64>, path: Option<String>) {
    let open = current(root).filter(|r| r.source == "obs");
    let same = open.as_ref().filter(|r| r.clock.as_deref() == Some(kind));
    if !active {
        if let Some(r) = same {
            let _ = end(root, &r.id, now, path);
        }
        return;
    }
    // Markers belong to the video file's clock when there is one.
    if kind == "stream" && open.as_ref().is_some_and(|r| r.clock.as_deref() == Some("record")) {
        return;
    }
    if let Some(r) = same.filter(|_| !fresh) {
        // Still the same recording? Its clock mustn't have gone back, or have started much later than we thought.
        let last = r.markers.iter().map(|m| m.at_ms).max().unwrap_or(0);
        if ms.is_none_or(|ms| ms + 5_000 >= last && now - ms <= r.started + 60_000) {
            return;
        }
    }
    let _ = start_obs(root, kind, now, now - ms.unwrap_or(0), path);
}

/// The tray's Start/Stop recording. True if one is running now.
pub fn toggle_manual(root: &Path, now: i64) -> Result<bool, String> {
    match current(root) {
        Some(r) => end(root, &r.id, now, None).map(|_| false),
        None => start(root, "manual", now, None).map(|_| true),
    }
}

/// The label for a marker nobody typed: the window in front, else the task, shortened ("" = none).
pub fn auto_label(window: Option<&str>, task: Option<&str>) -> String {
    let text = [window, task].into_iter().flatten().map(|s| s.split_whitespace().collect::<Vec<_>>().join(" ")).find(|s| !s.is_empty()).unwrap_or_default();
    text.chars().take(60).collect()
}

/// Drop a marker at `now`. `obs` is which clock OBS is using and its time. With no
/// recording running, one starts. `screenshot` is a JPEG. An empty label becomes "Marker N".
pub fn add_marker(root: &Path, now: i64, obs: Option<(&str, i64)>, label: &str, auto: bool, screenshot: Option<Vec<u8>>) -> Result<(Recording, Marker), String> {
    let _l = lock();
    let obs_ms = obs.map(|o| o.1);
    let source = if obs.is_some() { "obs" } else { "manual" };
    let mut open = current(root);
    if let Some(r) = &open {
        let last = r.started + r.markers.iter().map(|m| m.at_ms).max().unwrap_or(0);
        let forgotten = r.source == "manual" && now - last > FORGOTTEN_MS;
        // A recording only takes markers timed on its own clock.
        let other_clock = r.source != source || obs.is_some_and(|(clock, _)| r.clock.as_deref() != Some(clock));
        if forgotten || other_clock {
            close(root, r.clone(), last.max(r.started), None)?;
            open = None;
        }
    }
    let mut rec = match open {
        Some(r) => r,
        None => {
            let mut r = new_recording(root, source, now - obs_ms.unwrap_or(0), None)?;
            r.clock = obs.map(|o| o.0.to_string());
            r
        }
    };
    let at_ms = obs_ms.unwrap_or(now - rec.started).max(0);
    let n = rec.markers.len() + 1;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let shot = match screenshot {
        Some(bytes) => {
            let name = format!("{id}.jpg");
            std::fs::write(folder(root, &rec.id)?.join(&name), bytes).map_err(|e| e.to_string())?;
            Some(name)
        }
        None => None,
    };
    let label: String = label.trim().chars().take(100).collect();
    let marker = Marker { id, at_ms, label: if label.is_empty() { format!("Marker {n}") } else { label }, auto, note: String::new(), screenshot: shot };
    rec.markers.push(marker.clone());
    rec.markers.sort_by_key(|m| m.at_ms);
    save(root, &rec)?;
    Ok((rec, marker))
}

pub fn update_marker(root: &Path, recording: &str, marker: &str, label: Option<&str>, note: Option<&str>) -> Result<(), String> {
    let _l = lock();
    let mut r = read(root, recording)?;
    let m = r.markers.iter_mut().find(|m| m.id == marker).ok_or("that marker doesn't exist anymore")?;
    if let Some(l) = label.map(str::trim).filter(|l| !l.is_empty() && *l != m.label) {
        m.label = l.chars().take(100).collect();
        m.auto = false;
    }
    if let Some(n) = note {
        m.note = n.chars().take(2000).collect();
    }
    save(root, &r)
}

pub fn delete_marker(root: &Path, recording: &str, marker: &str) -> Result<(), String> {
    let _l = lock();
    let mut r = read(root, recording)?;
    if let Some(shot) = r.markers.iter().find(|m| m.id == marker).and_then(|m| m.screenshot.clone()) {
        let _ = std::fs::remove_file(folder(root, recording)?.join(shot));
    }
    r.markers.retain(|m| m.id != marker);
    save(root, &r)
}

pub fn delete_recording(root: &Path, id: &str) -> Result<(), String> {
    let _l = lock();
    std::fs::remove_dir_all(folder(root, id)?).map_err(|e| e.to_string())
}

// ---------- commands ----------
use base64::Engine;
use tauri::{AppHandle, Emitter, Manager};

fn root(app: &AppHandle) -> Result<PathBuf, String> {
    crate::data_dir(app).map(|d| d.join("recordings")).ok_or_else(|| "no app data folder".into())
}
fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}
fn changed(app: &AppHandle) {
    let _ = app.emit("recordings", ());
}

/// The marker the typing box is about: (recording, marker, label).
static PENDING: Mutex<Option<(String, String, String)>> = Mutex::new(None);

#[derive(Serialize)]
pub struct Dropped {
    recording: String,
    marker: String,
    label: String,
    /// The typing box was wanted but a full-screen window is in front.
    skipped_note: bool,
}

/// Drop a marker now. `task` is the current task's title (used when no window name is known).
#[tauri::command]
pub async fn marker_drop(app: AppHandle, task: Option<String>, screenshot: bool, chapter: bool, note: bool) -> Result<Dropped, String> {
    let dir = root(&app)?;
    let pressed = now_ms();
    let obs = crate::obs::shared();
    let obs_time = obs.output_time().await;
    let (window, shot, fullscreen) = tauri::async_runtime::spawn_blocking(move || {
        let window = crate::focus::active_app();
        let shot = screenshot.then(|| {
            let tmp = std::env::temp_dir().join(format!("logbook-marker-{pressed}.jpg"));
            let bytes = crate::timelapse::capture_window(&tmp).ok().and_then(|_| std::fs::read(&tmp).ok());
            let _ = std::fs::remove_file(&tmp);
            bytes
        });
        (window, shot.flatten(), note && crate::focus::fullscreen_in_front())
    })
    .await
    .map_err(|e| e.to_string())?;
    let label = auto_label(window.as_deref(), task.as_deref());
    let (rec, m) = add_marker(&dir, pressed, obs_time, &label, true, shot)?;
    if chapter && obs_time.is_some() {
        obs.add_chapter(&m.label).await;
    }
    changed(&app);
    if note && !fullscreen {
        *PENDING.lock().unwrap() = Some((rec.id.clone(), m.id.clone(), m.label.clone()));
        open_note_window(&app)?;
    }
    Ok(Dropped { recording: rec.id, marker: m.id, label: m.label, skipped_note: note && fullscreen })
}

/// The small always-on-top box for typing a marker's label.
fn open_note_window(app: &AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("marker-note") {
        let _ = w.close();
    }
    tauri::WebviewWindowBuilder::new(app, "marker-note", tauri::WebviewUrl::App("index.html".into()))
        .title("Marker label")
        .inner_size(380.0, 96.0)
        .min_inner_size(380.0, 96.0)
        .max_inner_size(380.0, 96.0)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .center()
        .focused(true)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn marker_pending() -> Option<(String, String, String)> {
    PENDING.lock().unwrap().clone()
}

#[tauri::command]
pub fn recording_list(app: AppHandle) -> Result<Vec<Recording>, String> {
    Ok(list(&root(&app)?))
}

#[tauri::command]
pub fn recording_start(app: AppHandle) -> Result<(), String> {
    start(&root(&app)?, "manual", now_ms(), None)?;
    changed(&app);
    Ok(())
}

#[tauri::command]
pub fn recording_stop(app: AppHandle) -> Result<(), String> {
    let dir = root(&app)?;
    if let Some(r) = current(&dir) {
        end(&dir, &r.id, now_ms(), None)?;
        changed(&app);
    }
    Ok(())
}

#[tauri::command]
pub fn marker_update(app: AppHandle, recording: String, marker: String, label: Option<String>, note: Option<String>) -> Result<(), String> {
    update_marker(&root(&app)?, &recording, &marker, label.as_deref(), note.as_deref())?;
    changed(&app);
    Ok(())
}

#[tauri::command]
pub fn marker_delete(app: AppHandle, recording: String, marker: String) -> Result<(), String> {
    delete_marker(&root(&app)?, &recording, &marker)?;
    changed(&app);
    Ok(())
}

#[tauri::command]
pub fn recording_delete(app: AppHandle, recording: String) -> Result<(), String> {
    delete_recording(&root(&app)?, &recording)?;
    changed(&app);
    Ok(())
}

#[tauri::command]
pub fn recording_open_folder(app: AppHandle, recording: Option<String>) -> Result<(), String> {
    let dir = root(&app)?;
    let target = match recording {
        Some(id) => folder(&dir, &id)?,
        None => dir,
    };
    std::fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    crate::system::open_path(&target)
}

/// A marker's screenshot as a data: address, for showing it in the window.
#[tauri::command]
pub fn marker_image(app: AppHandle, recording: String, marker: String) -> Result<String, String> {
    let dir = root(&app)?;
    let r = read(&dir, &recording)?;
    let shot = r.markers.iter().find(|m| m.id == marker).and_then(|m| m.screenshot.clone()).ok_or("no screenshot")?;
    let bytes = std::fs::read(folder(&dir, &recording)?.join(shot)).map_err(|e| e.to_string())?;
    Ok(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// What OBS said (an "obs" event from obs.rs): keep the recordings in step.
pub fn on_obs_event(app: &AppHandle, e: &serde_json::Value) {
    let Ok(dir) = root(app) else { return };
    let Some(kind) = e["kind"].as_str() else { return };
    let (active, fresh) = (e["active"].as_bool() == Some(true), e["fresh"].as_bool() == Some(true));
    on_obs(&dir, now_ms(), kind, active, fresh, e["ms"].as_i64(), e["path"].as_str().map(String::from));
    changed(app);
}

/// OBS was switched off in Settings: nothing will say when its recording ends.
pub fn close_obs_recording(app: &AppHandle) {
    let Ok(dir) = root(app) else { return };
    if let Some(r) = current(&dir).filter(|r| r.source == "obs") {
        let _ = end(&dir, &r.id, now_ms(), None);
        changed(app);
    }
}

#[tauri::command]
pub fn recording_toggle(app: AppHandle) -> Result<bool, String> {
    let running = toggle_manual(&root(&app)?, now_ms())?;
    changed(&app);
    Ok(running)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("logbook-rec-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        p
    }
    const T: i64 = 1_800_000_000_000;

    #[test]
    fn first_marker_starts_manual_recording() {
        let r = root("first");
        let (rec, m) = add_marker(&r, T, None, "Boss fight", true, None).unwrap();
        assert_eq!((rec.source.as_str(), rec.started, m.at_ms), ("manual", T, 0));
        assert_eq!(current(&r).unwrap().id, rec.id);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn markers_go_to_the_running_recording() {
        let r = root("running");
        let a = start(&r, "manual", T, None).unwrap();
        let (rec, m) = add_marker(&r, T + 65_000, None, "", true, None).unwrap();
        assert_eq!((rec.id.as_str(), m.at_ms, m.label.as_str()), (a.id.as_str(), 65_000, "Marker 1"));
        let (_, m2) = add_marker(&r, T + 70_000, None, "Shop", false, None).unwrap();
        assert_eq!(list(&r)[0].markers.len(), 2);
        assert_ne!(m.id, m2.id);
        let _ = std::fs::remove_dir_all(&r);
    }

    /// OBS gives its own clock: its markers use that, in an "obs" recording.
    #[test]
    fn obs_time_wins() {
        let r = root("obs");
        let (rec, m) = add_marker(&r, T, Some(("record", 125_000)), "x", true, None).unwrap();
        assert_eq!((rec.source.as_str(), rec.started, m.at_ms), ("obs", T - 125_000, 125_000));
        let (again, m2) = add_marker(&r, T + 5_000, Some(("record", 130_000)), "y", true, None).unwrap();
        assert_eq!((again.id, m2.at_ms), (rec.id, 130_000));
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn end_then_new_marker_starts_another() {
        let r = root("end");
        let a = start(&r, "manual", T, None).unwrap();
        end(&r, &a.id, T + 60_000, Some("/v/a.mkv".into())).unwrap();
        assert!(current(&r).is_none());
        let (b, _) = add_marker(&r, T + 90_000, None, "x", true, None).unwrap();
        assert_ne!(b.id, a.id);
        assert_eq!(list(&r).len(), 2);
        assert_eq!(list(&r)[1].path.as_deref(), Some("/v/a.mkv"), "newest first");
        let _ = std::fs::remove_dir_all(&r);
    }

    /// A manual recording nobody stopped doesn't collect tomorrow's markers.
    #[test]
    fn forgotten_manual_recording_ends() {
        let r = root("stale");
        let a = start(&r, "manual", T, None).unwrap();
        let (b, m) = add_marker(&r, T + 13 * 3_600_000, None, "x", true, None).unwrap();
        assert_ne!(a.id, b.id);
        assert_eq!(m.at_ms, 0);
        assert!(list(&r).iter().find(|x| x.id == a.id).unwrap().ended.is_some());
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn edit_and_delete() {
        let r = root("edit");
        let (rec, m) = add_marker(&r, T, None, "old", true, Some(vec![0xff, 0xd8])).unwrap();
        let shot = r.join(&rec.id).join(m.screenshot.as_ref().unwrap());
        assert!(shot.is_file());
        update_marker(&r, &rec.id, &m.id, Some("new"), Some("cut this")).unwrap();
        let got = &list(&r)[0].markers[0];
        assert_eq!((got.label.as_str(), got.note.as_str(), got.auto), ("new", "cut this", false));
        delete_marker(&r, &rec.id, &m.id).unwrap();
        assert!(list(&r)[0].markers.is_empty() && !shot.exists());
        assert!(delete_recording(&r, "../..").is_err(), "no paths");
        delete_recording(&r, &rec.id).unwrap();
        assert!(list(&r).is_empty());
        let _ = std::fs::remove_dir_all(&r);
    }

    const MIN: i64 = 60_000;
    fn open_ids(r: &Path) -> Vec<String> {
        list(r).into_iter().filter(|x| x.ended.is_none()).map(|x| x.id).collect()
    }

    /// Logbook was closed before OBS stopped: the next recording must not continue the old one.
    #[test]
    fn a_stale_obs_recording_is_not_continued() {
        let r = root("stale-obs");
        on_obs(&r, T, "record", true, true, None, Some("/v/a.mkv".into()));
        let old = current(&r).unwrap().id;
        // Next day, on connecting, OBS isn't recording.
        on_obs(&r, T + 600 * MIN, "record", false, false, Some(0), None);
        assert!(open_ids(&r).is_empty());
        // A real start always begins a new one, even if an old one was left open.
        on_obs(&r, T + 700 * MIN, "record", true, true, None, Some("/v/b.mkv".into()));
        on_obs(&r, T + 800 * MIN, "record", true, true, None, Some("/v/c.mkv".into()));
        assert_eq!(list(&r).len(), 3);
        assert_eq!(open_ids(&r).len(), 1);
        assert_eq!(list(&r).iter().find(|x| x.id == old).unwrap().path.as_deref(), Some("/v/a.mkv"));
        let _ = std::fs::remove_dir_all(&r);
    }

    /// Reconnecting mid-recording continues it; if OBS has since started another one, that's a new entry.
    #[test]
    fn reconnecting_continues_only_the_same_recording() {
        let r = root("resync");
        on_obs(&r, T, "record", true, true, None, None);
        let id = current(&r).unwrap().id;
        on_obs(&r, T + 10 * MIN, "record", true, false, Some(10 * MIN), None);
        assert_eq!(open_ids(&r), vec![id.clone()]);
        on_obs(&r, T + 60 * MIN, "record", true, false, Some(2 * MIN), None);
        assert_eq!(list(&r).len(), 2);
        assert_ne!(current(&r).unwrap().id, id);
        assert_eq!(current(&r).unwrap().started, T + 58 * MIN);
        let _ = std::fs::remove_dir_all(&r);
    }

    /// Streaming and recording have different clocks: they never share a list of markers.
    #[test]
    fn stream_then_record_keeps_clocks_apart() {
        let r = root("clocks");
        on_obs(&r, T, "stream", true, true, None, None);
        add_marker(&r, T + 30 * MIN, Some(("stream", 30 * MIN)), "on stream", true, None).unwrap();
        on_obs(&r, T + 40 * MIN, "record", true, true, None, None);
        let (rec, m) = add_marker(&r, T + 41 * MIN, Some(("record", MIN)), "in the file", true, None).unwrap();
        assert_eq!((m.at_ms, rec.markers.len()), (MIN, 1));
        // Stopping the stream leaves the file recording alone.
        on_obs(&r, T + 42 * MIN, "stream", false, true, None, None);
        assert_eq!(open_ids(&r), vec![rec.id.clone()]);
        // Recording stops while streaming again: later stream markers get their own entry.
        on_obs(&r, T + 43 * MIN, "record", false, true, None, None);
        let (after, _) = add_marker(&r, T + 50 * MIN, Some(("stream", 50 * MIN)), "x", true, None).unwrap();
        assert_ne!(after.id, rec.id);
        assert_eq!(list(&r).len(), 3);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn manual_markers_never_pile_into_an_obs_recording() {
        let r = root("manual-after-obs");
        on_obs(&r, T, "record", true, true, None, None);
        let obs = current(&r).unwrap().id;
        let (rec, m) = add_marker(&r, T + 5 * MIN, None, "x", true, None).unwrap();
        assert_ne!(rec.id, obs);
        assert_eq!((rec.source.as_str(), m.at_ms), ("manual", 0));
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn tray_start_and_stop() {
        let r = root("toggle");
        assert!(toggle_manual(&r, T).unwrap(), "now recording");
        assert!(!toggle_manual(&r, T + MIN).unwrap(), "stopped");
        assert!(current(&r).is_none());
        let _ = std::fs::remove_dir_all(&r);
    }

    /// The Windows installer closes a running Devtime, or the new app would hand over to it and quit.
    #[test]
    fn windows_installer_closes_devtime() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["bundle"]["windows"]["nsis"]["installerHooks"], "./installer-hooks.nsh");
        let hooks = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/installer-hooks.nsh")).unwrap();
        assert!(hooks.contains("NSIS_HOOK_PREINSTALL") && hooks.contains("devtime.exe"));
    }

    #[test]
    fn labels() {
        assert_eq!(auto_label(Some("Unity  Asteroid Miner"), Some("Laser")), "Unity Asteroid Miner");
        assert_eq!(auto_label(None, Some("Laser")), "Laser");
        assert_eq!(auto_label(None, None), "");
        assert_eq!(auto_label(Some(&"x".repeat(90)), None).chars().count(), 60);
    }
}
