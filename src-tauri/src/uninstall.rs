//! "Remove everything": the app plus every file and folder Logbook or its installer created.
//! Used by Settings → About → Uninstall and by `devtime --uninstall` (Mac/Linux).
//!
//! The app can't delete itself (or its open data files) while it runs, so the deleting is done
//! by a small background script that waits for Logbook to quit first.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const ID: &str = "dev.robertkent.devtime";

fn home() -> PathBuf {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from).unwrap_or_default()
}

fn xdg(var: &str, fallback: &str) -> PathBuf {
    std::env::var_os(var).filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| home().join(fallback))
}

/// The source-code folder (only exists if Logbook was built from source).
pub fn code_folder() -> Option<PathBuf> {
    let d = home().join("devtime");
    (d.join(".git").is_dir() && d.join("src-tauri").is_dir()).then_some(d)
}

/// Every Logbook file/folder on this computer that exists right now.
pub fn targets(include_code: bool) -> Vec<PathBuf> {
    let h = home();
    let mut v: Vec<PathBuf> = Vec::new();
    if cfg!(target_os = "macos") {
        let lib = h.join("Library");
        for p in [
            lib.join("Application Support").join(ID), // tracked time, settings, host database
            lib.join("Caches").join(ID),
            lib.join("WebKit").join(ID),
            lib.join("WebKit").join("devtime"),
            lib.join("HTTPStorages").join(ID),
            lib.join("Logs").join(ID),
            lib.join("Preferences").join(format!("{ID}.plist")),
            lib.join("Saved Application State").join(format!("{ID}.savedState")),
            lib.join("WebKit").join("logbook"),
            lib.join("LaunchAgents").join("Logbook.plist"), // open at login
            lib.join("LaunchAgents").join("Devtime.plist"),
            lib.join("LaunchAgents").join("devtime.plist"),
            PathBuf::from("/Applications/Logbook.app"),
            PathBuf::from("/Applications/Devtime.app"),
        ] {
            v.push(p);
        }
    } else if cfg!(target_os = "linux") {
        let data = xdg("XDG_DATA_HOME", ".local/share");
        let cache = xdg("XDG_CACHE_HOME", ".cache");
        let config = xdg("XDG_CONFIG_HOME", ".config");
        v.push(data.join(ID)); // tracked time, settings, host database
        v.push(cache.join(ID));
        v.push(config.join(ID));
        for name in ["logbook", "devtime"] {
            v.push(data.join(name));
            v.push(cache.join(name));
        }
        v.extend(linux_files(&config, &data, &h.join(".local/bin")));
    } else if cfg!(windows) {
        for var in ["APPDATA", "LOCALAPPDATA"] {
            if let Some(d) = std::env::var_os(var) {
                v.push(PathBuf::from(d).join(ID));
            }
        }
    }
    if !cfg!(windows) {
        // Installed by scripts/install.sh
        for p in ["logbook", "devtime", "logbook-update", "devtime-update"] {
            v.push(h.join(".local/bin").join(p));
        }
        v.push(xdg("XDG_CONFIG_HOME", ".config").join("fish/conf.d/devtime.fish"));
        // Old copies the installer moved aside (~/devtime-old-…)
        if let Ok(rd) = std::fs::read_dir(&h) {
            for e in rd.flatten() {
                if e.file_name().to_string_lossy().starts_with("devtime-old") {
                    v.push(e.path());
                }
            }
        }
        if include_code {
            if let Some(c) = code_folder() {
                v.push(c);
            }
        }
    }
    v.retain(|p| p.symlink_metadata().is_ok());
    v
}

/// Start-at-login entries, launcher entries, icons and commands made by the Linux installers (old and new names).
fn linux_files(config: &Path, data: &Path, bin: &Path) -> Vec<PathBuf> {
    let mut v = Vec::new();
    for name in ["Logbook", "logbook", "Devtime", "devtime"] {
        v.push(config.join("autostart").join(format!("{name}.desktop")));
    }
    for name in ["logbook", "devtime"] {
        v.push(data.join("applications").join(format!("{name}.desktop")));
        v.push(data.join(format!("icons/hicolor/128x128/apps/{name}.png")));
        v.push(bin.join(name));
        v.push(bin.join(format!("{name}-update")));
    }
    v
}

fn hypr_conf() -> PathBuf {
    xdg("XDG_CONFIG_HOME", ".config").join("hypr/hyprland.conf")
}

/// True if the Hyprland config has Logbook's start/stop key or start-at-login lines.
pub fn has_hyprland_lines() -> bool {
    std::fs::read_to_string(hypr_conf()).is_ok_and(|t| t.lines().any(is_devtime_line))
}

fn is_devtime_line(l: &str) -> bool {
    let l = l.trim();
    ["devtime", "logbook"].iter().any(|app| ["--toggle", "--hidden", "--clip", "--marker"].iter().any(|flag| l.contains(&format!("{app} {flag}"))))
}

/// Remove Logbook's lines from the Hyprland config (leaves everything else as it was).
fn remove_hyprland_lines() {
    let path = hypr_conf();
    let Ok(text) = std::fs::read_to_string(&path) else { return };
    if !text.lines().any(is_devtime_line) {
        return;
    }
    let mut out: String = text.lines().filter(|l| !is_devtime_line(l)).collect::<Vec<_>>().join("\n");
    if text.ends_with('\n') {
        out.push('\n');
    }
    if std::fs::write(&path, out).is_ok() {
        let _ = Command::new("hyprctl").arg("reload").stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
}

/// Start the background cleanup for `paths`, which waits until process `pid` has exited.
fn spawn_cleanup(paths: &[PathBuf], pid: u32) -> std::io::Result<()> {
    if cfg!(windows) {
        // Delete the data folders, then run the normal Windows uninstaller quietly (it removes the
        // program, Start menu shortcut and the Apps list entry).
        let q = |p: &Path| format!("'{}'", p.display().to_string().replace('\'', "''"));
        let list = paths.iter().map(|p| q(p)).collect::<Vec<_>>().join(",");
        let uninstaller = std::env::current_exe().ok().and_then(|e| e.parent().map(|d| d.join("uninstall.exe"))).filter(|u| u.is_file());
        let mut script = format!(
            "Wait-Process -Id {pid} -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 500; \
             Remove-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'Devtime' -ErrorAction SilentlyContinue; \
             Remove-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'Logbook' -ErrorAction SilentlyContinue; "
        );
        if !list.is_empty() {
            script += &format!("Remove-Item -LiteralPath {list} -Recurse -Force -ErrorAction SilentlyContinue; ");
        }
        if let Some(u) = uninstaller {
            script += &format!("Start-Process -FilePath {} -ArgumentList '/S' -Wait", q(&u));
        }
        let mut cmd = Command::new("powershell");
        cmd.args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &script]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?;
    } else {
        let script = "pid=$1; shift; while kill -0 \"$pid\" 2>/dev/null; do sleep 0.3; done; rm -rf -- \"$@\"; \
                      command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database \"$HOME/.local/share/applications\" >/dev/null 2>&1; true";
        Command::new("/bin/sh")
            .arg("-c")
            .arg(script)
            .arg("sh")
            .arg(pid.to_string())
            .args(paths)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
    }
    Ok(())
}

/// Do everything except "open at login" (the app turns that off through its plugin first).
pub fn run(include_code: bool) -> Result<(), String> {
    remove_hyprland_lines();
    let paths = targets(include_code);
    spawn_cleanup(&paths, std::process::id()).map_err(|e| format!("couldn't start the cleanup: {e}"))
}

/// `devtime --uninstall` in a terminal (Mac/Linux).
pub fn cli() {
    if cfg!(windows) {
        println!("On Windows, uninstall Logbook from Settings → Apps, or in Logbook: Settings → About → Uninstall.");
        return;
    }
    let include_code = std::env::args().any(|a| a == "--include-code");
    let paths = targets(include_code);
    println!("This removes Logbook and everything it saved on this computer:");
    for p in &paths {
        println!("  {}", p.display());
    }
    if has_hyprland_lines() {
        println!("  + Logbook's two lines in {}", hypr_conf().display());
    }
    if let (Some(c), false) = (code_folder(), include_code) {
        println!("Kept: the code folder {} (add --include-code to delete it too).", c.display());
    }
    println!("\nIf this computer is the host, this deletes everyone's tracked time.");
    print!("Type yes and press Enter to delete everything: ");
    use std::io::Write;
    let _ = std::io::stdout().flush();
    let mut answer = String::new();
    let _ = std::io::stdin().read_line(&mut answer);
    if answer.trim().to_lowercase() != "yes" {
        println!("Cancelled. Nothing was deleted.");
        return;
    }
    // Close a running Logbook (or Devtime) first, but not this process.
    let me = std::process::id().to_string();
    if let Ok(out) = Command::new("pgrep").args(["-x", "logbook|devtime"]).output() {
        for pid in String::from_utf8_lossy(&out.stdout).split_whitespace().filter(|p| *p != me) {
            let _ = Command::new("kill").arg(pid).status();
        }
        std::thread::sleep(std::time::Duration::from_millis(1500));
    }
    remove_hyprland_lines();
    for p in &paths {
        let r = if p.is_dir() && !p.is_symlink() { std::fs::remove_dir_all(p) } else { std::fs::remove_file(p) };
        if let Err(e) = r {
            println!("Couldn't delete {}: {e}", p.display());
        }
    }
    println!("Done. Logbook is completely removed.");
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Uninstall removes what both the Logbook and the old Devtime installers created.
    #[test]
    fn removes_both_names() {
        for line in ["bind = SUPER ALT, T, exec, logbook --toggle", "exec-once = logbook --hidden", "bind = SUPER, C, exec, logbook --clip", "bind = CTRL ALT, M, exec, logbook --marker", "bind = X, exec, logbook --marker-note", "bind = SUPER ALT, T, exec, devtime --toggle"] {
            assert!(is_devtime_line(line), "{line}");
        }
        assert!(!is_devtime_line("bind = SUPER, Q, killactive"));
        let names: Vec<String> = linux_files(Path::new("/h/.config"), Path::new("/h/.local/share"), Path::new("/h/.local/bin")).iter().map(|p| p.display().to_string()).collect();
        for want in [
            "/h/.local/bin/logbook", "/h/.local/bin/devtime", "/h/.local/bin/logbook-update", "/h/.local/bin/devtime-update",
            "/h/.config/autostart/Logbook.desktop", "/h/.config/autostart/Devtime.desktop",
            "/h/.local/share/applications/logbook.desktop", "/h/.local/share/applications/devtime.desktop",
            "/h/.local/share/icons/hicolor/128x128/apps/logbook.png",
        ] {
            assert!(names.iter().any(|n| n == want), "{want} not removed: {names:?}");
        }
    }
}
