mod clips;
mod focus;
mod idle;
mod scan;
mod timelapse;
mod uninstall;
mod unity;

use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, WindowEvent, Wry};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;

// ---------- HTTP bridge (avoids CORS / mixed-content limits of the webview) ----------
static HTTP: LazyLock<reqwest::Client> =
    LazyLock::new(|| reqwest::Client::builder().timeout(Duration::from_secs(45)).user_agent(concat!("Devtime/", env!("CARGO_PKG_VERSION"))).build().unwrap());

#[derive(Serialize)]
struct HttpResult {
    status: u16,
    body: String,
}

#[tauri::command]
async fn http_request(
    method: String,
    url: String,
    token: Option<String>,
    body: Option<String>,
    headers: Option<std::collections::HashMap<String, String>>,
) -> Result<HttpResult, String> {
    let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    let mut req = HTTP.request(m, &url);
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    for (k, v) in headers.unwrap_or_default() {
        req = req.header(k, v);
    }
    if let Some(b) = body {
        req = req.header("Content-Type", "application/json").body(b);
    }
    let res = req.send().await.map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    let body = res.text().await.map_err(|e| e.to_string())?;
    Ok(HttpResult { status, body })
}

// ---------- platform ----------
#[derive(Serialize)]
struct PlatformInfo {
    os: &'static str,
    idle_method: Option<String>,
    focus_method: Option<String>,
    version: String,
    /// Linux desktop session type, used to explain hotkey limits.
    wayland: bool,
    hyprland: bool,
    /// Linux family for picking install commands: "arch", "debian", "fedora" or "" (unknown / not Linux).
    distro: String,
    /// Helper programs this computer needs but doesn't have ("xprintidle", "xdotool", "notifications").
    missing: Vec<String>,
    /// Whether the Tailscale command-line tool / app is installed.
    tailscale: bool,
}

fn on_path(name: &str) -> bool {
    std::env::var_os("PATH").is_some_and(|p| std::env::split_paths(&p).any(|d| d.join(name).is_file() || d.join(format!("{name}.exe")).is_file()))
}

fn linux_distro() -> String {
    let text = std::fs::read_to_string("/etc/os-release").unwrap_or_default();
    let field = |k: &str| text.lines().find_map(|l| l.strip_prefix(k)).map(|v| v.trim_matches('"').to_lowercase()).unwrap_or_default();
    let ids = format!(" {} {} ", field("ID="), field("ID_LIKE="));
    for (family, names) in [("arch", &["arch"][..]), ("debian", &["debian", "ubuntu"][..]), ("fedora", &["fedora", "rhel"][..])] {
        if names.iter().any(|n| ids.contains(&format!(" {n} "))) {
            return family.into();
        }
    }
    String::new()
}

fn missing_helpers() -> Vec<String> {
    let mut missing = Vec::new();
    if cfg!(target_os = "linux") {
        let x11 = std::env::var_os("WAYLAND_DISPLAY").is_none() && std::env::var_os("DISPLAY").is_some();
        if x11 && !on_path("xprintidle") {
            missing.push("xprintidle".into());
        }
        if x11 && !on_path("xdotool") {
            missing.push("xdotool".into());
        }
        // Pop-up notifications need a notification service (GNOME/KDE have one; Hyprland doesn't by default).
        if on_path("busctl") {
            let ok = std::process::Command::new("busctl")
                .args(["--user", "status", "org.freedesktop.Notifications"])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .is_ok_and(|s| s.success());
            if !ok {
                missing.push("notifications".into());
            }
        }
    }
    missing
}

fn tailscale_installed() -> bool {
    on_path("tailscale")
        || (cfg!(target_os = "macos") && std::path::Path::new("/Applications/Tailscale.app").exists())
        || (cfg!(target_os = "windows") && std::path::Path::new(r"C:\Program Files\Tailscale\tailscale.exe").exists())
}

#[tauri::command]
fn platform_info(app: AppHandle) -> PlatformInfo {
    PlatformInfo {
        os: if cfg!(target_os = "macos") { "macos" } else if cfg!(target_os = "windows") { "windows" } else { "linux" },
        idle_method: idle::method(),
        focus_method: focus::method(),
        version: app.package_info().version.to_string(),
        wayland: cfg!(target_os = "linux") && std::env::var_os("WAYLAND_DISPLAY").is_some(),
        hyprland: cfg!(target_os = "linux") && std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some(),
        distro: if cfg!(target_os = "linux") { linux_distro() } else { String::new() },
        missing: missing_helpers(),
        tailscale: tailscale_installed(),
    }
}

/// Open an https link (official download pages etc.) in the normal web browser.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") || url.chars().any(|c| c.is_whitespace() || c == '"') {
        return Err("only plain https links can be opened".into());
    }
    let mut cmd = if cfg!(target_os = "macos") {
        std::process::Command::new("open")
    } else if cfg!(target_os = "windows") {
        let mut c = std::process::Command::new("rundll32");
        c.arg("url.dll,FileProtocolHandler");
        c
    } else {
        std::process::Command::new("xdg-open")
    };
    cmd.arg(&url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
async fn idle_seconds() -> Option<f64> {
    tauri::async_runtime::spawn_blocking(idle::seconds).await.ok().flatten()
}

#[tauri::command]
async fn active_app() -> Option<String> {
    tauri::async_runtime::spawn_blocking(focus::active_app).await.ok().flatten()
}

#[tauri::command]
fn set_tray_title(app: AppHandle, title: String) {
    if let Some(item) = STATUS_ITEM.lock().unwrap().as_ref() {
        let text = if title.is_empty() { "Not tracking".to_string() } else { format!("● {title}") };
        let _ = item.set_text(text);
    }
    if let Some(tray) = app.tray_by_id("main") {
        // Shows next to the menu bar icon on macOS (and as the indicator label on some Linux bars).
        let _ = tray.set_title(if title.is_empty() { None } else { Some(title.as_str()) });
        let _ = tray.set_tooltip(Some(if title.is_empty() { "Devtime — not tracking".to_string() } else { format!("Devtime — {title}") }));
    }
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[tauri::command]
fn show_window(app: AppHandle) {
    show(&app);
}


// ---------- tray menu ----------
// The web UI owns the tracker, so it sends us a snapshot whenever something in the menu
// should change, and we send clicks back as "tray-action" events.
#[derive(Deserialize, Clone, PartialEq)]
struct Opt {
    id: String,
    label: String,
}
#[derive(Deserialize, Clone, PartialEq)]
struct TrayState {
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
}

static STATUS_ITEM: Mutex<Option<MenuItem<Wry>>> = Mutex::new(None);
static LAST_TRAY: Mutex<Option<TrayState>> = Mutex::new(None);
static STARTUP_TOGGLE: AtomicBool = AtomicBool::new(false);

const IDLE_CHOICES: &[u32] = &[2, 5, 10, 15, 30];

fn build_menu(app: &AppHandle, st: Option<&TrayState>) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::new(app)?;
    let status = MenuItem::with_id(app, "status", "Not tracking", false, None::<&str>)?;
    menu.append(&status)?;
    *STATUS_ITEM.lock().unwrap() = Some(status);

    if let Some(st) = st.filter(|s| s.logged_in) {
        let label = if st.running { "Stop tracking" } else { "Start tracking" };
        menu.append(&MenuItem::with_id(app, "toggle", label, true, None::<&str>)?)?;
        menu.append(&PredefinedMenuItem::separator(app)?)?;

        let cats = Submenu::with_id(app, "cats", "Working on", true)?;
        for c in &st.categories {
            cats.append(&CheckMenuItem::with_id(app, format!("cat:{}", c.id), &c.label, true, c.id == st.category, None::<&str>)?)?;
        }
        menu.append(&cats)?;

        let tasks = Submenu::with_id(app, "tasks", "Task", true)?;
        tasks.append(&CheckMenuItem::with_id(app, "task:", "No task", true, st.task_id.is_none(), None::<&str>)?)?;
        for t in &st.tasks {
            let on = st.task_id.as_deref() == Some(t.id.as_str());
            tasks.append(&CheckMenuItem::with_id(app, format!("task:{}", t.id), &t.label, true, on, None::<&str>)?)?;
        }
        menu.append(&tasks)?;

        let auto = Submenu::with_id(app, "auto", "Auto tracking", true)?;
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
        if st.clip_seconds > 0 {
            menu.append(&MenuItem::with_id(app, "clip", format!("Clip that (last {}s)", st.clip_seconds), true, None::<&str>)?)?;
        }
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(app, "show", "Open Devtime", true, None::<&str>)?)?;
    menu.append(&MenuItem::with_id(app, "quit", "Quit Devtime", true, None::<&str>)?)?;
    Ok(menu)
}

#[tauri::command]
fn set_tray_state(app: AppHandle, state: TrayState) -> Result<(), String> {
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

fn on_menu(app: &AppHandle, id: &str) {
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
fn request_quit(app: &AppHandle) {
    let _ = app.emit("tray-action", "quit".to_string());
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(3));
        app.exit(0);
    });
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// True once if the app was started with `--toggle` (e.g. from a Hyprland keybind while it wasn't running).
#[tauri::command]
fn take_startup_toggle() -> bool {
    STARTUP_TOGGLE.swap(false, Ordering::SeqCst)
}

// ---------- hotkey, autostart, notifications ----------
static CLIP_KEY: Mutex<Option<Shortcut>> = Mutex::new(None);

/// Registers the start/stop hotkey and the "Clip that" hotkey (either may be empty = off).
/// Errors name which one the system refused.
#[tauri::command]
fn set_hotkeys(app: AppHandle, toggle: String, clip: String) -> Result<(), String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    *CLIP_KEY.lock().unwrap() = None;
    let mut errs = Vec::new();
    let toggle = toggle.trim();
    if !toggle.is_empty() {
        if let Err(e) = gs.register(toggle) {
            errs.push(format!("start/stop key: {e}"));
        }
    }
    let clip = clip.trim();
    if !clip.is_empty() {
        match clip.parse::<Shortcut>() {
            Ok(sc) => match gs.register(sc) {
                Ok(()) => *CLIP_KEY.lock().unwrap() = Some(sc),
                Err(e) => errs.push(format!("clip key: {e}")),
            },
            Err(e) => errs.push(format!("clip key: {e}")),
        }
    }
    if errs.is_empty() {
        Ok(())
    } else {
        Err(errs.join("; "))
    }
}

#[tauri::command]
fn autostart_get(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn autostart_set(app: AppHandle, on: bool) -> Result<bool, String> {
    let al = app.autolaunch();
    if on { al.enable() } else { al.disable() }.map_err(|e| e.to_string())?;
    Ok(al.is_enabled().unwrap_or(on))
}

// ---------- uninstall ----------
#[derive(Serialize)]
struct UninstallPreview {
    /// Every Devtime file/folder that would be deleted.
    paths: Vec<String>,
    /// The source-code folder, if Devtime was built from source (only deleted when asked).
    code_folder: Option<String>,
    hyprland_lines: bool,
}

#[tauri::command]
fn uninstall_preview() -> UninstallPreview {
    UninstallPreview {
        paths: uninstall::targets(false).iter().map(|p| p.display().to_string()).collect(),
        code_folder: uninstall::code_folder().map(|p| p.display().to_string()),
        hyprland_lines: uninstall::has_hyprland_lines(),
    }
}

/// Remove Devtime completely, then quit. The UI saves and uploads the running session first.
#[tauri::command]
fn uninstall_app(app: AppHandle, include_code: bool) -> Result<(), String> {
    let _ = app.autolaunch().disable();
    uninstall::run(include_code)?;
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        app.exit(0);
    });
    Ok(())
}

#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification().builder().title(title).body(body).show().map_err(|e| e.to_string())
}

// ---------- host mode: run the sync server inside the app ----------
struct Host {
    port: u16,
    task: tauri::async_runtime::JoinHandle<()>,
    /// Asks the server to close its connections and release the database.
    stop: Option<tokio::sync::oneshot::Sender<()>>,
}
static HOST: Mutex<Option<Host>> = Mutex::new(None);
static HOST_ERR: Mutex<Option<String>> = Mutex::new(None);

#[derive(Serialize)]
struct HostStatus {
    running: bool,
    port: Option<u16>,
    addresses: Vec<String>,
    data_dir: Option<String>,
    error: Option<String>,
}

fn addresses() -> Vec<String> {
    let mut v: Vec<String> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter(|i| !i.is_loopback())
        .filter_map(|i| match i.ip() {
            std::net::IpAddr::V4(ip) => Some(ip.to_string()),
            _ => None,
        })
        .collect();
    v.sort_by_key(|a| !a.starts_with("100.")); // Tailscale first
    v
}

fn data_dir(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_data_dir().ok()
}

fn status(app: &AppHandle) -> HostStatus {
    let h = HOST.lock().unwrap();
    let running = h.as_ref().map(|h| !h.task.inner().is_finished()).unwrap_or(false);
    HostStatus {
        running,
        port: h.as_ref().map(|h| h.port),
        addresses: addresses(),
        data_dir: data_dir(app).map(|d| d.display().to_string()),
        error: HOST_ERR.lock().unwrap().clone(),
    }
}

#[tauri::command]
fn host_status(app: AppHandle) -> HostStatus {
    status(&app)
}

#[tauri::command]
async fn host_start(app: AppHandle, port: u16) -> Result<HostStatus, String> {
    {
        let h = HOST.lock().unwrap();
        if let Some(cur) = h.as_ref() {
            if cur.port == port && !cur.task.inner().is_finished() {
                drop(h);
                return Ok(status(&app));
            }
        }
    }
    stop_host().await;
    let dir = data_dir(&app).ok_or("no app data folder")?;
    let db = dir.join("devtime.db");
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    // Give an aborted previous server a moment to release the port.
    let mut listener = None;
    for _ in 0..10 {
        match tokio::net::TcpListener::bind(addr).await {
            Ok(l) => {
                listener = Some(l);
                break;
            }
            Err(e) => {
                *HOST_ERR.lock().unwrap() = Some(format!("Port {port} is busy ({e}). Pick another port in Settings → Server."));
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        }
    }
    let Some(listener) = listener else { return Ok(status(&app)) };
    *HOST_ERR.lock().unwrap() = None;
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let task = tauri::async_runtime::spawn(async move {
        let shutdown = async move {
            let _ = stopped.await;
        };
        if let Err(e) = devtime_server::serve_until(listener, db, true, shutdown).await {
            *HOST_ERR.lock().unwrap() = Some(format!("Server stopped: {e}"));
        }
    });
    *HOST.lock().unwrap() = Some(Host { port, task, stop: Some(stop) });
    Ok(status(&app))
}

/// Stop the running server cleanly (waits up to 5 s for it to release the database). Returns its port.
async fn stop_host() -> Option<u16> {
    let old = HOST.lock().unwrap().take()?;
    let Host { port, task, stop } = old;
    if let Some(stop) = stop {
        let _ = stop.send(());
    }
    for _ in 0..50 {
        if task.inner().is_finished() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    if !task.inner().is_finished() {
        task.abort();
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    Some(port)
}

// ---------- project folders (git branch) ----------
fn expand_home(path: &str) -> std::path::PathBuf {
    let p = path.trim();
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(std::path::PathBuf::from);
    match (p.strip_prefix("~/").or_else(|| p.strip_prefix("~\\")), home) {
        (Some(rest), Some(h)) => h.join(rest),
        _ if p == "~" => std::env::var_os("HOME").map(std::path::PathBuf::from).unwrap_or_default(),
        _ => std::path::PathBuf::from(p),
    }
}

/// The branch checked out in `folder` (reads .git/HEAD directly), or None.
fn read_branch(folder: &std::path::Path) -> Option<String> {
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
struct FolderInfo {
    exists: bool,
    is_git: bool,
    branch: Option<String>,
}

#[tauri::command]
fn folder_info(path: String) -> FolderInfo {
    let p = expand_home(&path);
    FolderInfo { exists: !path.trim().is_empty() && p.is_dir(), is_git: p.join(".git").exists(), branch: read_branch(&p) }
}

#[tauri::command]
fn git_branch(path: String) -> Option<String> {
    if path.trim().is_empty() {
        return None;
    }
    read_branch(&expand_home(&path))
}

// ---------- task board files (Obsidian Kanban) ----------
const SKIP_DIRS: &[&str] = &[".git", ".obsidian", "Library", "Temp", "Logs", "obj", "Build", "Builds", "UserSettings", "node_modules", "target", ".vs", ".idea"];

/// Markdown files under `folder` that are Obsidian Kanban boards (relative paths).
#[tauri::command]
fn board_find(folder: String) -> Vec<String> {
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
fn board_path(folder: &str, rel: &str) -> Result<std::path::PathBuf, String> {
    let root = expand_home(folder).canonicalize().map_err(|_| "project folder not found".to_string())?;
    let p = root.join(rel.trim().trim_start_matches(['/', '\\']));
    let p = p.canonicalize().map_err(|_| format!("{} not found", rel.trim()))?;
    if !p.starts_with(&root) || p.extension().and_then(|e| e.to_str()) != Some("md") {
        return Err("the board has to be a .md file inside the project folder".into());
    }
    Ok(p)
}

fn mtime_ms(p: &std::path::Path) -> i64 {
    std::fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

#[derive(Serialize)]
struct BoardFile {
    text: String,
    mtime: i64,
}

#[tauri::command]
fn board_read(folder: String, rel: String) -> Result<BoardFile, String> {
    let p = board_path(&folder, &rel)?;
    Ok(BoardFile { text: std::fs::read_to_string(&p).map_err(|e| e.to_string())?, mtime: mtime_ms(&p) })
}

/// Write the board only if nobody (e.g. Obsidian) changed it since it was read. Returns the new mtime.
#[tauri::command]
fn board_write(folder: String, rel: String, text: String, mtime: i64) -> Result<i64, String> {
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
async fn scan_todos(folder: String) -> Vec<scan::Todo> {
    let p = expand_home(&folder);
    if folder.trim().is_empty() || !p.is_dir() {
        return vec![];
    }
    tauri::async_runtime::spawn_blocking(move || scan::todos(&p)).await.unwrap_or_default()
}

#[tauri::command]
async fn stale_exports(folder: String) -> Vec<scan::StaleExport> {
    let p = expand_home(&folder);
    if folder.trim().is_empty() || !p.is_dir() {
        return vec![];
    }
    tauri::async_runtime::spawn_blocking(move || scan::stale_exports(&p)).await.unwrap_or_default()
}

#[tauri::command]
async fn design_pages(folder: String) -> Vec<scan::DesignPage> {
    let p = expand_home(&folder);
    if folder.trim().is_empty() || !p.is_dir() {
        return vec![];
    }
    tauri::async_runtime::spawn_blocking(move || scan::design_pages(&p)).await.unwrap_or_default()
}

// ---------- timelapse ----------
fn timelapse_root(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    data_dir(app).map(|d| d.join("timelapse")).ok_or_else(|| "no app data folder".into())
}

#[tauri::command]
fn timelapse_status(app: AppHandle) -> Result<timelapse::Status, String> {
    Ok(timelapse::status(&timelapse_root(&app)?))
}

#[tauri::command]
async fn timelapse_capture(app: AppHandle, day: String, name: String) -> Result<String, String> {
    let root = timelapse_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || timelapse::capture(&root, &day, &name)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn timelapse_days(app: AppHandle) -> Result<Vec<timelapse::Day>, String> {
    Ok(timelapse::days(&timelapse_root(&app)?))
}

#[tauri::command]
async fn timelapse_make_video(app: AppHandle, day: String) -> Result<String, String> {
    let root = timelapse_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || timelapse::make_video(&root, &day)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn timelapse_delete(app: AppHandle, day: String) -> Result<(), String> {
    timelapse::delete_day(&timelapse_root(&app)?, &day)
}

/// Open the timelapse folder (or a video in it) with the system's default app.
#[tauri::command]
fn timelapse_open(app: AppHandle, file: Option<String>) -> Result<(), String> {
    let root = timelapse_root(&app)?;
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let target = match file {
        Some(f) if !f.contains(['/', '\\']) && f.ends_with(".mp4") => root.join(f),
        _ => root,
    };
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(windows) {
        "explorer"
    } else {
        "xdg-open"
    };
    std::process::Command::new(opener).arg(&target).spawn().map(|_| ()).map_err(|e| e.to_string())
}

// ---------- instant replay clips ----------
fn clips_root(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    data_dir(app).map(|d| d.join("clips")).ok_or_else(|| "no app data folder".into())
}

#[tauri::command]
fn clip_status(app: AppHandle) -> Result<clips::Status, String> {
    Ok(clips::status(&clips_root(&app)?))
}

#[tauri::command]
async fn clip_start(app: AppHandle, seconds: u64, portal: bool, audio: bool) -> Result<(), String> {
    let root = clips_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || clips::start(&root, seconds, portal, audio)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn clip_stop() {
    let _ = tauri::async_runtime::spawn_blocking(clips::stop).await;
}

#[tauri::command]
async fn clip_save(app: AppHandle, name: String) -> Result<String, String> {
    let root = clips_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || clips::save(&root, &name)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn clip_list(app: AppHandle) -> Result<Vec<clips::Clip>, String> {
    Ok(clips::list(&clips_root(&app)?))
}

#[tauri::command]
async fn clip_export(app: AppHandle, file: String, start: f64, end: f64, vertical: bool, gif: bool) -> Result<String, String> {
    let root = clips_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || clips::export(&root, &file, start, end, vertical, gif)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn clip_delete(app: AppHandle, file: String) -> Result<(), String> {
    clips::delete(&clips_root(&app)?, &file)
}

#[tauri::command]
async fn clip_duration(app: AppHandle, file: String) -> Result<Option<f64>, String> {
    let root = clips_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || clips::duration(&root, &file)).await.map_err(|e| e.to_string())
}

/// Open the clips folder, or one clip, with the system's default app.
#[tauri::command]
fn clip_open(app: AppHandle, file: Option<String>) -> Result<(), String> {
    let root = clips_root(&app)?;
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let target = match file {
        Some(f) if !f.contains(['/', '\\']) && !f.starts_with('.') && (f.ends_with(".mp4") || f.ends_with(".gif")) => root.join(f),
        _ => root,
    };
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(windows) {
        "explorer"
    } else {
        "xdg-open"
    };
    std::process::Command::new(opener).arg(&target).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Post a clip to the project's Discord channel. It goes through the Devtime server, which holds the
/// webhook link, so teammates can post clips without seeing it.
#[tauri::command]
async fn clip_post(app: AppHandle, server: String, token: String, project: String, file: String, message: String) -> Result<(), String> {
    let root = clips_root(&app)?;
    let bytes = clips::read(&root, &file)?;
    if bytes.len() > 10 * 1024 * 1024 {
        return Err("the clip is over Discord's 10 MB limit; trim it or export a GIF first".into());
    }
    let url = format!("{}/api/projects/{}/discord/file", server.trim_end_matches('/'), project);
    let res = HTTP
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

// ---------- unity ----------
#[tauri::command]
fn unity_status() -> unity::Status {
    unity::status()
}

// ---------- updates ----------
const GITHUB_REPO: &str = "kentr9593-hue/devtime";

#[derive(Serialize)]
struct UpdateInfo {
    current: String,
    latest: String,
    available: bool,
    /// Release page ("what's new").
    url: String,
}

fn version_parts(v: &str) -> Vec<u64> {
    v.trim().trim_start_matches('v').split(['.', '-']).take(3).map(|p| p.parse().unwrap_or(0)).collect()
}

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().user_agent("devtime-app").timeout(Duration::from_secs(120)).build().map_err(|e| e.to_string())
}

/// Ask GitHub for the newest release.
#[tauri::command]
async fn check_update(app: AppHandle) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    let res = http()?
        .get(format!("https://api.github.com/repos/{GITHUB_REPO}/releases/latest"))
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("couldn't reach GitHub: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("GitHub answered {}", res.status()));
    }
    let v: serde_json::Value = serde_json::from_str(&res.text().await.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let latest = v["tag_name"].as_str().unwrap_or("").trim_start_matches('v').to_string();
    let url = v["html_url"].as_str().unwrap_or("").to_string();
    let available = !latest.is_empty() && version_parts(&latest) > version_parts(&current);
    Ok(UpdateInfo { current, latest, available, url })
}

/// Install the newest version. Devtime closes and reopens on its own when it's done.
#[tauri::command]
async fn run_update(app: AppHandle) -> Result<String, String> {
    if cfg!(windows) {
        // Download the installer and open it; then quit so it can replace the app.
        let url = format!("https://github.com/{GITHUB_REPO}/releases/latest/download/Devtime-setup.exe");
        let res = http()?.get(&url).send().await.map_err(|e| format!("download failed: {e}"))?;
        if !res.status().is_success() {
            return Err(format!("download failed: GitHub answered {}", res.status()));
        }
        let bytes = res.bytes().await.map_err(|e| format!("download failed: {e}"))?;
        check_download(&bytes, "Devtime-setup.exe").await?;
        let exe = std::env::temp_dir().join("Devtime-setup.exe");
        std::fs::write(&exe, &bytes).map_err(|e| format!("couldn't save the installer: {e}"))?;
        std::process::Command::new(&exe).spawn().map_err(|e| format!("couldn't open the installer: {e}"))?;
        let app2 = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(800));
            app2.exit(0);
        });
        Ok(exe.display().to_string())
    } else {
        // Same as running `devtime-update`: the installer downloads the new app, closes this one,
        // installs it and opens it again. It keeps running after Devtime closes.
        // It's the installer attached to the newest release (releases made before it was attached
        // don't have one, so then the main branch's copy is used).
        let log = std::env::temp_dir().join("devtime-update.log");
        let script = format!(
            "{{ curl -fsSL https://github.com/{GITHUB_REPO}/releases/latest/download/install.sh || \
               curl -fsSL https://raw.githubusercontent.com/{GITHUB_REPO}/main/scripts/install.sh; }} | DEVTIME_FROM_APP=1 bash > '{}' 2>&1",
            log.display()
        );
        std::process::Command::new("/bin/sh")
            .args(["-c", &script])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("couldn't start the update: {e}"))?;
        Ok(log.display().to_string())
    }
}

/// Compare a download with the newest release's SHA256SUMS.txt. Releases made before the list
/// existed have none; then there's nothing to compare with and the download is used as it is.
async fn check_download(bytes: &[u8], name: &str) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    let url = format!("https://github.com/{GITHUB_REPO}/releases/latest/download/SHA256SUMS.txt");
    let res = http()?.get(&url).send().await.map_err(|e| format!("couldn't get the checksum list: {e}"))?;
    if res.status().as_u16() == 404 {
        return Ok(());
    }
    if !res.status().is_success() {
        return Err(format!("couldn't get the checksum list: GitHub answered {}", res.status()));
    }
    let sums = res.text().await.map_err(|e| e.to_string())?;
    let want = sums_entry(&sums, name).ok_or_else(|| format!("the release's checksum list doesn't include {name}"))?;
    let got: String = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
    if got != want.to_ascii_lowercase() {
        return Err("the download doesn't match its checksum (it's damaged or was changed), so it wasn't opened. Try again later.".into());
    }
    Ok(())
}

/// The checksum for `name` in `sha256sum` output ("<hex>  <name>" or "<hex> *<name>").
fn sums_entry<'a>(sums: &'a str, name: &str) -> Option<&'a str> {
    sums.lines().find_map(|l| {
        let (hash, file) = l.trim().split_once(char::is_whitespace)?;
        (file.trim().trim_start_matches('*') == name).then_some(hash)
    })
}

// ---------- host backups ----------
fn db_file(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    data_dir(app).map(|d| d.join("devtime.db")).ok_or_else(|| "no app data folder".into())
}

#[tauri::command]
fn backups_list(app: AppHandle) -> Result<Vec<devtime_server::backup::BackupInfo>, String> {
    Ok(devtime_server::backup::list(&db_file(&app)?))
}

#[tauri::command]
async fn backup_now(app: AppHandle) -> Result<devtime_server::backup::BackupInfo, String> {
    let db = db_file(&app)?;
    tauri::async_runtime::spawn_blocking(move || devtime_server::backup::make(&db, devtime_server::backup::Kind::Manual))
        .await
        .map_err(|e| e.to_string())?
}

/// Stop the server, put the backup in place (after saving a copy of the current data), start it again.
#[tauri::command]
async fn backup_restore(app: AppHandle, name: String) -> Result<HostStatus, String> {
    let db = db_file(&app)?;
    devtime_server::backup::path_of(&db, &name)?; // check before stopping anything
    let port = stop_host().await;
    let result = tauri::async_runtime::spawn_blocking(move || devtime_server::backup::restore(&db, &name)).await.map_err(|e| e.to_string())?;
    if let Some(port) = port {
        host_start(app.clone(), port).await?;
    }
    result.map(|_| status(&app))
}

#[tauri::command]
fn backups_open_folder(app: AppHandle) -> Result<(), String> {
    let dir = devtime_server::backup::dir(&db_file(&app)?);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(windows) {
        "explorer"
    } else {
        "xdg-open"
    };
    std::process::Command::new(opener).arg(&dir).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// `devtime --uninstall`: remove Devtime and everything it saved (asks first).
pub fn uninstall_cli() {
    uninstall::cli();
}

/// `devtime --check-idle`: prints what idle/focus detection sees for 30 seconds (for troubleshooting).
pub fn check_idle() {
    println!("idle method:  {}", idle::method().unwrap_or_else(|| "none".into()));
    println!("focus method: {}", focus::method().unwrap_or_else(|| "none".into()));
    for _ in 0..30 {
        let i = idle::seconds();
        println!("idle: {:>8}   focused app: {}", i.map(|s| format!("{s:.1}s")).unwrap_or_else(|| "n/a".into()), focus::active_app().unwrap_or_else(|| "n/a".into()));
        std::thread::sleep(Duration::from_secs(1));
    }
}

// ---------- app ----------
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let start_hidden = args.iter().any(|a| a == "--hidden" || a == "--toggle" || a == "--clip");
    if args.iter().any(|a| a == "--toggle") {
        STARTUP_TOGGLE.store(true, Ordering::SeqCst);
    }

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _| {
            // A second `devtime` launch: `--toggle` starts/stops the timer, anything else shows the window.
            if argv.iter().any(|a| a == "--toggle") {
                if let Err(e) = app.emit("tray-action", "toggle".to_string()) {
                    eprintln!("devtime: couldn't pass --toggle to the window: {e}");
                }
            } else if argv.iter().any(|a| a == "--clip") {
                let _ = app.emit("tray-action", "clip".to_string());
            } else if !argv.iter().any(|a| a == "--hidden") {
                show(app);
            }
        }))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        let is_clip = CLIP_KEY.lock().unwrap().as_ref() == Some(shortcut);
                        let _ = app.emit("tray-action", if is_clip { "clip" } else { "toggle" }.to_string());
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            http_request,
            platform_info,
            open_url,
            idle_seconds,
            active_app,
            set_tray_title,
            set_tray_state,
            show_window,
            host_status,
            host_start,
            check_update,
            folder_info,
            scan_todos,
            design_pages,
            stale_exports,
            timelapse_status,
            timelapse_capture,
            timelapse_days,
            timelapse_make_video,
            timelapse_delete,
            timelapse_open,
            board_find,
            board_read,
            board_write,
            git_branch,
            run_update,
            backups_list,
            backup_now,
            backup_restore,
            backups_open_folder,
            quit_app,
            take_startup_toggle,
            set_hotkeys,
            clip_status,
            clip_start,
            clip_stop,
            clip_save,
            clip_list,
            clip_export,
            clip_delete,
            clip_duration,
            clip_open,
            clip_post,
            unity_status,
            autostart_get,
            autostart_set,
            uninstall_preview,
            uninstall_app,
            notify
        ])
        .setup(move |app| {
            let menu = build_menu(app.handle(), None)?;
            TrayIconBuilder::with_id("main")
                .icon(tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?)
                .icon_as_template(cfg!(target_os = "macos"))
                .tooltip("Devtime")
                .menu(&menu)
                // Clicking the icon/timer opens the menu (start/stop, category, task, auto tracking).
                .show_menu_on_left_click(true)
                .on_menu_event(|app, e| on_menu(app, e.id.as_ref()))
                .build(app)?;
            if let Some(dir) = data_dir(app.handle()) {
                tauri::async_runtime::spawn(unity::run(app.handle().clone(), dir));
            }
            if !start_hidden {
                show(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window hides it so tracking keeps running; quit from the tray.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Devtime");

    app.run(|app, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            show(app);
        }
        if let tauri::RunEvent::Exit = event {
            clips::stop();
            unity::cleanup();
        }
        let _ = (app, event);
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn checksum_list() {
        let sums = "aa11  devtime-linux-x86_64.tar.gz\nBB22 *Devtime-setup.exe\ncc33  install.sh\n";
        assert_eq!(super::sums_entry(sums, "Devtime-setup.exe"), Some("BB22"));
        assert_eq!(super::sums_entry(sums, "install.sh"), Some("cc33"));
        assert_eq!(super::sums_entry(sums, "setup.exe"), None);
    }
}
