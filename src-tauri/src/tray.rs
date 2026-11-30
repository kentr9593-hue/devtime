//! The tray icon and its menu, the window, quitting, and the global hotkeys.

use super::*;

#[tauri::command]
pub fn set_tray_title(app: AppHandle, title: String) {
    if let Some(item) = STATUS_ITEM.lock().unwrap().as_ref() {
        let text = if title.is_empty() { "Not tracking".to_string() } else { format!("● {title}") };
        let _ = item.set_text(text);
    }
    if let Some(tray) = app.tray_by_id("main") {
        // Shows next to the menu bar icon on macOS (and as the indicator label on some Linux bars).
        let _ = tray.set_title(if title.is_empty() { None } else { Some(title.as_str()) });
        let _ = tray.set_tooltip(Some(if title.is_empty() { "Logbook — not tracking".to_string() } else { format!("Logbook — {title}") }));
    }
}

pub(crate) fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[tauri::command]
pub fn show_window(app: AppHandle) {
    show(&app);
}


// ---------- tray menu ----------
// The web UI owns the tracker, so it sends us a snapshot whenever something in the menu
// should change, and we send clicks back as "tray-action" events.
#[derive(Deserialize, Clone, PartialEq)]
pub(crate) struct Opt {
    id: String,
    label: String,
}
#[derive(Deserialize, Clone, PartialEq)]
pub(crate) struct TrayState {
    /// The menu's words from the app (pirate wording changes them).
    #[serde(default)]
    labels: std::collections::HashMap<String, String>,
    logged_in: bool,
    running: bool,
    category: String,
    categories: Vec<Opt>,
    task_id: Option<String>,
    tasks: Vec<Opt>,
    mode: String,
    idle_minutes: u32,
    #[serde(default)]
    auto_category: bool,
    /// Seconds kept by the instant-replay buffer while it's running (0 = off).
    #[serde(default)]
    clip_seconds: u32,
    /// Recording markers are shown: adds "Add marker".
    #[serde(default)]
    markers: bool,
    /// A marker recording is running.
    #[serde(default)]
    recording: bool,
}

pub(crate) static STATUS_ITEM: Mutex<Option<MenuItem<Wry>>> = Mutex::new(None);
pub(crate) static LAST_TRAY: Mutex<Option<TrayState>> = Mutex::new(None);
pub(crate) static STARTUP_TOGGLE: AtomicBool = AtomicBool::new(false);

pub(crate) const IDLE_CHOICES: &[u32] = &[2, 5, 10, 15, 30];

pub(crate) fn build_menu(app: &AppHandle, st: Option<&TrayState>) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::new(app)?;
    // The app's word for a menu entry, or the plain English one.
    let word = |key: &str, plain: &str| st.and_then(|s| s.labels.get(key).cloned()).unwrap_or_else(|| plain.to_string());
    let status = MenuItem::with_id(app, "status", word("notTracking", "Not tracking"), false, None::<&str>)?;
    menu.append(&status)?;
    *STATUS_ITEM.lock().unwrap() = Some(status);

    if let Some(st) = st.filter(|s| s.logged_in) {
        let label = if st.running { word("stopTracking", "Stop tracking") } else { word("startTracking", "Start tracking") };
        menu.append(&MenuItem::with_id(app, "toggle", label, true, None::<&str>)?)?;
        menu.append(&PredefinedMenuItem::separator(app)?)?;

        let cats = Submenu::with_id(app, "cats", word("workingOn", "Working on"), true)?;
        for c in &st.categories {
            cats.append(&CheckMenuItem::with_id(app, format!("cat:{}", c.id), &c.label, true, c.id == st.category, None::<&str>)?)?;
        }
        menu.append(&cats)?;

        let tasks = Submenu::with_id(app, "tasks", word("task", "Task"), true)?;
        tasks.append(&CheckMenuItem::with_id(app, "task:", word("noTask", "No task"), true, st.task_id.is_none(), None::<&str>)?)?;
        for t in &st.tasks {
            let on = st.task_id.as_deref() == Some(t.id.as_str());
            tasks.append(&CheckMenuItem::with_id(app, format!("task:{}", t.id), &t.label, true, on, None::<&str>)?)?;
        }
        menu.append(&tasks)?;

        let auto = Submenu::with_id(app, "auto", word("autoTracking", "Auto tracking"), true)?;
        for (id, label) in [("manual", "Off"), ("idle", "Idle"), ("focus", "Focus app")] {
            auto.append(&CheckMenuItem::with_id(app, format!("mode:{id}"), label, true, st.mode == id, None::<&str>)?)?;
        }
        auto.append(&PredefinedMenuItem::separator(app)?)?;
        // Focus app mode always switches category by app, so the option is shown ticked and locked there.
        let focus = st.mode == "focus";
        auto.append(&CheckMenuItem::with_id(app, "autocat", "Switch category by app", !focus, focus || st.auto_category, None::<&str>)?)?;
        auto.append(&PredefinedMenuItem::separator(app)?)?;
        for m in IDLE_CHOICES {
            auto.append(&CheckMenuItem::with_id(app, format!("idle:{m}"), format!("Pause after {m} min idle"), true, st.idle_minutes == *m, None::<&str>)?)?;
        }
        if !IDLE_CHOICES.contains(&st.idle_minutes) {
            auto.append(&CheckMenuItem::with_id(app, "idle:custom", format!("Pause after {} min idle (custom)", st.idle_minutes), false, true, None::<&str>)?)?;
        }
        menu.append(&auto)?;
        if st.markers {
            menu.append(&MenuItem::with_id(app, "marker", word("addMarker", "Add marker"), true, None::<&str>)?)?;
            menu.append(&MenuItem::with_id(app, "rec", if st.recording { "Stop recording" } else { "Start recording" }, true, None::<&str>)?)?;
        }
        if st.clip_seconds > 0 {
            menu.append(&MenuItem::with_id(app, "clip", format!("Clip that (last {}s)", st.clip_seconds), true, None::<&str>)?)?;
        }
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(app, "show", word("openApp", "Open Logbook"), true, None::<&str>)?)?;
    menu.append(&MenuItem::with_id(app, "quit", word("quitApp", "Quit Logbook"), true, None::<&str>)?)?;
    Ok(menu)
}

#[tauri::command]
pub fn set_tray_state(app: AppHandle, state: TrayState) -> Result<(), String> {
    {
        let mut last = LAST_TRAY.lock().unwrap();
        if last.as_ref() == Some(&state) {
            return Ok(());
        }
        *last = Some(state.clone());
    }
    let result = build_menu(&app, Some(&state)).and_then(|menu| match app.tray_by_id("main") {
        Some(tray) => tray.set_menu(Some(menu)),
        None => Ok(()),
    });
    if std::env::var_os("DEVTIME_DEBUG").is_some() {
        eprintln!("tray menu: logged_in={} running={} category={} tasks={} mode={} idle={} -> {:?}", state.logged_in, state.running, state.category, state.tasks.len(), state.mode, state.idle_minutes, result.as_ref().err());
    }
    if let Err(e) = &result {
        eprintln!("devtime: couldn't update the tray menu: {e}");
        *LAST_TRAY.lock().unwrap() = None;
    }
    result.map_err(|e| e.to_string())
}

pub(crate) fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "show" => show(app),
        "quit" => request_quit(app),
        "status" => {}
        other => {
            let _ = app.emit("tray-action", other.to_string());
        }
    }
}

/// Let the UI close the running session cleanly, then exit. Exits anyway after 3 seconds.
pub(crate) fn request_quit(app: &AppHandle) {
    let _ = app.emit("tray-action", "quit".to_string());
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(3));
        app.exit(0);
    });
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// True once if the app was started with `--toggle` (e.g. from a Hyprland keybind while it wasn't running).
#[tauri::command]
pub fn take_startup_toggle() -> bool {
    STARTUP_TOGGLE.swap(false, Ordering::SeqCst)
}

// ---------- hotkey, autostart, notifications ----------
/// The registered keys and the "tray-action" each one sends.
pub(crate) static KEYS: Mutex<Vec<(Shortcut, &'static str)>> = Mutex::new(Vec::new());

/// Registers the global keys (any may be empty = off). Errors name which one the system refused.
#[tauri::command]
pub fn set_hotkeys(app: AppHandle, toggle: String, clip: String, marker: Option<String>, marker_note: Option<String>) -> Result<(), String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let mut keys = KEYS.lock().unwrap();
    keys.clear();
    let mut errs = Vec::new();
    let wanted = [(toggle, "toggle", "start/stop key"), (clip, "clip", "clip key"), (marker.unwrap_or_default(), "marker", "marker key"), (marker_note.unwrap_or_default(), "marker-note", "marker label key")];
    for (key, action, name) in wanted {
        let key = key.trim();
        if key.is_empty() {
            continue;
        }
        match key.parse::<Shortcut>() {
            Ok(sc) => match gs.register(sc) {
                Ok(()) => keys.push((sc, action)),
                Err(e) => errs.push(format!("{name}: {e}")),
            },
            Err(e) => errs.push(format!("{name}: {e}")),
        }
    }
    if errs.is_empty() {
        Ok(())
    } else {
        Err(errs.join("; "))
    }
}
