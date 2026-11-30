//! Name of the app that currently has focus, used by "Focus app" mode and "Switch category by app".

use std::process::Command;

#[allow(dead_code)]
fn run(cmd: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(cmd).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!s.is_empty()).then_some(s)
}

pub fn method() -> Option<String> {
    if cfg!(target_os = "macos") {
        Some("macOS frontmost app (lsappinfo, no permissions needed)".into())
    } else if cfg!(target_os = "linux") {
        if std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some() {
            Some("Hyprland active window class (hyprctl)".into())
        } else if std::env::var_os("WAYLAND_DISPLAY").is_some() {
            Some("Not supported on this Wayland compositor yet (only Hyprland)".into())
        } else {
            Some("X11 active window class (xdotool)".into())
        }
    } else if cfg!(target_os = "windows") {
        Some("Windows foreground window (no permissions needed)".into())
    } else {
        None
    }
}

pub fn active_app() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        // `lsappinfo front` -> ASN:0x0-0x1d01d:   then   `lsappinfo info -only name <asn>` -> "LSDisplayName"="Unity"
        let asn = run("/usr/bin/lsappinfo", &["front"])?;
        let info = run("/usr/bin/lsappinfo", &["info", "-only", "name", asn.trim()])?;
        let name = info.rsplit('=').next()?.trim().trim_matches('"').to_string();
        return (!name.is_empty()).then_some(name);
    }
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some() {
            let json = run("hyprctl", &["activewindow", "-j"])?;
            let v: serde_json::Value = serde_json::from_str(&json).ok()?;
            let class = v.get("class").and_then(|c| c.as_str()).unwrap_or("");
            let title = v.get("title").and_then(|c| c.as_str()).unwrap_or("");
            // class is the reliable part; title helps match things like "Unity" editor windows
            let s = format!("{class} {title}").trim().to_string();
            return (!s.is_empty()).then_some(s);
        }
        if std::env::var_os("WAYLAND_DISPLAY").is_none() {
            return run("xdotool", &["getactivewindow", "getwindowclassname"]);
        }
        return None;
    }
    #[cfg(target_os = "windows")]
    {
        return windows_app();
    }
    #[allow(unreachable_code)]
    None
}

/// "<exe name> <window title>", e.g. "Unity My Game - SampleScene" or "Code main.cs - Visual Studio Code".
#[cfg(target_os = "windows")]
fn windows_app() -> Option<String> {
    let (exe, title) = windows_front()?;
    let s = format!("{exe} {title}").trim().to_string();
    (!s.is_empty()).then_some(s)
}

#[cfg(target_os = "windows")]
fn windows_exe() -> Option<String> {
    windows_front().map(|(exe, _)| exe).filter(|e| !e.is_empty())
}

/// (program name, window title) of the window in front.
#[cfg(target_os = "windows")]
fn windows_front() -> Option<(String, String)> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId};
    // SAFETY: plain Win32 calls; every buffer is passed with its real length and the handle is closed.
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return None;
        }
        let mut title = [0u16; 512];
        let n = GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32).max(0) as usize;
        let title = String::from_utf16_lossy(&title[..n]);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        let mut exe = String::new();
        if pid != 0 {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if !h.is_null() {
                let mut buf = [0u16; 1024];
                let mut len = buf.len() as u32;
                if QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len) != 0 {
                    let path = String::from_utf16_lossy(&buf[..len as usize]);
                    exe = std::path::Path::new(&path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
                }
                CloseHandle(h);
            }
        }
        Some((exe, title))
    }
}

/// Just the name of the app in front (never the window title), for screen time.
pub fn active_app_name() -> Option<String> {
    #[cfg(target_os = "linux")]
    if std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some() {
        return hyprland_class(&run("hyprctl", &["activewindow", "-j"])?);
    }
    #[cfg(windows)]
    {
        // "<exe> <title>": keep the program name only.
        return windows_exe();
    }
    // Mac and X11 already give just the app's name.
    #[allow(unreachable_code)]
    active_app()
}

fn hyprland_class(json: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    v["class"].as_str().map(str::trim).filter(|c| !c.is_empty()).map(String::from)
}

/// Is a full-screen window in front? Only Hyprland can say; elsewhere false.
pub fn fullscreen_in_front() -> bool {
    std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some() && Command::new("hyprctl").args(["activewindow", "-j"]).output().is_ok_and(|o| is_fullscreen(&String::from_utf8_lossy(&o.stdout)))
}

fn is_fullscreen(json: &str) -> bool {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else { return false };
    v["fullscreen"].as_bool().unwrap_or_else(|| v["fullscreen"].as_i64().unwrap_or(0) != 0)
}

#[cfg(test)]
mod tests {
    #[test]
    fn app_name_never_includes_the_title() {
        let json = r#"{"class":"firefox","title":"My bank - secret page"}"#;
        assert_eq!(super::hyprland_class(json).as_deref(), Some("firefox"));
        assert_eq!(super::hyprland_class(r#"{"class":"","title":"x"}"#), None);
        assert_eq!(super::hyprland_class("{}"), None);
    }

    #[test]
    fn hyprland_fullscreen() {
        assert!(super::is_fullscreen(r#"{"class":"x","fullscreen":2}"#));
        assert!(super::is_fullscreen(r#"{"fullscreen":true}"#));
        assert!(!super::is_fullscreen(r#"{"fullscreen":0}"#));
        assert!(!super::is_fullscreen(r#"{"fullscreen":false}"#));
        assert!(!super::is_fullscreen("not json"));
    }
}
