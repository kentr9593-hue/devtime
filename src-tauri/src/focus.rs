//! Name of the app that currently has focus, used by "Focus app" tracking mode.

use std::process::Command;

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
    #[allow(unreachable_code)]
    None
}
