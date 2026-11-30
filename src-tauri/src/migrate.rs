//! First run of Logbook on a computer that had Devtime: make sure only one copy starts at login,
//! and (on Windows) remove the old program. The data folder is shared (same app ID), so nothing moves.

use std::path::{Path, PathBuf};
use tauri::AppHandle;
use tauri_plugin_autostart::ManagerExt as _;

/// The old app's start-at-login files (Linux and Mac; Windows uses the registry).
fn old_autostart_paths(home: &Path) -> Vec<PathBuf> {
    if cfg!(target_os = "macos") {
        ["Devtime.plist", "devtime.plist"].iter().map(|f| home.join("Library/LaunchAgents").join(f)).collect()
    } else if cfg!(target_os = "linux") {
        ["Devtime.desktop", "devtime.desktop"].iter().map(|f| home.join(".config/autostart").join(f)).collect()
    } else {
        Vec::new()
    }
}

/// Turn off the old "Devtime" start-at-login entry. True if there was one.
pub fn cleanup_old_autostart(home: &Path) -> bool {
    // Check every file (don't stop at the first one removed).
    let mut had = old_autostart_paths(home).iter().map(|p| std::fs::remove_file(p).is_ok()).fold(false, |a, b| a | b);
    if cfg!(windows) {
        let mut c = std::process::Command::new("reg");
        c.args(["delete", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "Devtime", "/f"]);
        crate::system::hide_console(&mut c);
        had |= c.output().is_ok_and(|o| o.status.success()); // fails when there is no such entry
    }
    had
}

/// True the first time only (leaves a marker file in the data folder).
fn first_time(data: &Path) -> bool {
    let marker = data.join("migrated-logbook");
    if marker.exists() {
        return false;
    }
    std::fs::create_dir_all(data).and_then(|_| std::fs::write(marker, "done")).is_ok()
}

/// Windows: run the old Devtime uninstaller quietly (it keeps the data folder, which Logbook shares).
fn remove_old_windows_app() {
    if !cfg!(windows) {
        return;
    }
    let Some(local) = std::env::var_os("LOCALAPPDATA") else { return };
    let old = PathBuf::from(local).join("Devtime");
    let uninstaller = old.join("uninstall.exe");
    // Never uninstall the folder this program is running from.
    let here = std::env::current_exe().ok().is_some_and(|e| e.starts_with(&old));
    if uninstaller.is_file() && !here {
        let _ = std::process::Command::new(uninstaller).arg("/S").spawn();
    }
}

pub fn run_once(app: &AppHandle) {
    // A development build must not change what starts at login on the developer's computer.
    if cfg!(debug_assertions) {
        return;
    }
    let Some(data) = crate::data_dir(app) else { return };
    if !first_time(&data) {
        return;
    }
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    if home.is_some_and(|h| cleanup_old_autostart(&h)) {
        if let Err(e) = app.autolaunch().enable() {
            eprintln!("logbook: couldn't turn on start at login: {e}");
        }
    }
    remove_old_windows_app();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleanup_old_autostart_linux() {
        if !cfg!(target_os = "linux") {
            return;
        }
        let home = std::env::temp_dir().join(format!("logbook-migrate-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let dir = home.join(".config/autostart");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("Devtime.desktop"), "x").unwrap();
        std::fs::write(dir.join("Other.desktop"), "x").unwrap();
        std::fs::write(dir.join("Logbook.desktop"), "x").unwrap();

        assert!(cleanup_old_autostart(&home), "Devtime started at login");
        assert!(!dir.join("Devtime.desktop").exists());
        assert!(dir.join("Other.desktop").exists() && dir.join("Logbook.desktop").exists());
        assert!(!cleanup_old_autostart(&home), "nothing left the second time");
        let _ = std::fs::remove_dir_all(&home);
    }

    /// The clean-up runs once: the marker file stops it from running again.
    #[test]
    fn runs_only_once() {
        let data = std::env::temp_dir().join(format!("logbook-migrate-once-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        assert!(first_time(&data));
        assert!(!first_time(&data));
        let _ = std::fs::remove_dir_all(&data);
    }
}
