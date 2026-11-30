//! Talking to the computer: HTTP for the window, what this system supports, opening links and
//! folders, idle time and the app in front, notifications and starting at login.

use super::*;

// ---------- HTTP bridge (avoids CORS / mixed-content limits of the webview) ----------
pub(crate) static HTTP: LazyLock<reqwest::Client> =
    LazyLock::new(|| reqwest::Client::builder().timeout(Duration::from_secs(45)).user_agent(concat!("Logbook/", env!("CARGO_PKG_VERSION"))).build().unwrap());

#[derive(Serialize)]
pub(crate) struct HttpResult {
    status: u16,
    body: String,
}

#[tauri::command]
pub async fn http_request(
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
pub(crate) struct PlatformInfo {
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

/// Is `name` an installed program (on the PATH)?
pub(crate) fn on_path(name: &str) -> bool {
    std::env::var_os("PATH").is_some_and(|p| std::env::split_paths(&p).any(|d| d.join(name).is_file() || d.join(format!("{name}.exe")).is_file()))
}

pub(crate) fn linux_distro() -> String {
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

pub(crate) fn missing_helpers() -> Vec<String> {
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

pub(crate) fn tailscale_installed() -> bool {
    on_path("tailscale")
        || (cfg!(target_os = "macos") && std::path::Path::new("/Applications/Tailscale.app").exists())
        || (cfg!(target_os = "windows") && std::path::Path::new(r"C:\Program Files\Tailscale\tailscale.exe").exists())
}

#[tauri::command]
pub fn platform_info(app: AppHandle) -> PlatformInfo {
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
pub fn open_url(url: String) -> Result<(), String> {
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
pub async fn idle_seconds() -> Option<f64> {
    tauri::async_runtime::spawn_blocking(idle::seconds).await.ok().flatten()
}

#[tauri::command]
pub async fn active_app() -> Option<String> {
    tauri::async_runtime::spawn_blocking(focus::active_app).await.ok().flatten()
}


#[tauri::command]
pub fn autostart_get(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
pub fn autostart_set(app: AppHandle, on: bool) -> Result<bool, String> {
    let al = app.autolaunch();
    if on { al.enable() } else { al.disable() }.map_err(|e| e.to_string())?;
    Ok(al.is_enabled().unwrap_or(on))
}


#[tauri::command]
pub fn notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification().builder().title(title).body(body).show().map_err(|e| e.to_string())
}

/// Open a file or folder with the system's default app (Finder / Explorer / the Linux file manager).
pub(crate) fn open_path(target: &std::path::Path) -> Result<(), String> {
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(windows) {
        "explorer"
    } else {
        "xdg-open"
    };
    std::process::Command::new(opener).arg(target).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Don't flash a console window when starting a helper program on Windows.
pub(crate) fn hide_console(_c: &mut std::process::Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        _c.creation_flags(0x0800_0000);
    }
}
