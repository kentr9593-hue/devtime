//! Checking GitHub for a new version and installing it.

use super::*;

// ---------- updates ----------
/// The repo is being renamed from devtime to logbook: ask under the new name first, then the old.
pub(crate) const REPOS: [&str; 2] = ["kentr9593-hue/logbook", "kentr9593-hue/devtime"];

/// Download addresses for a file of the newest release, in the order to try them.
fn release_urls(file: &str) -> Vec<String> {
    REPOS.iter().map(|r| format!("https://github.com/{r}/releases/latest/download/{file}")).collect()
}

#[derive(Serialize)]
pub(crate) struct UpdateInfo {
    current: String,
    latest: String,
    available: bool,
    /// Release page ("what's new").
    url: String,
}

pub(crate) fn version_parts(v: &str) -> Vec<u64> {
    v.trim().trim_start_matches('v').split(['.', '-']).take(3).map(|p| p.parse().unwrap_or(0)).collect()
}

pub(crate) fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().user_agent("logbook-app").timeout(Duration::from_secs(120)).build().map_err(|e| e.to_string())
}

/// Ask GitHub for the newest release.
#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    let mut problem = String::from("no release found");
    for repo in REPOS {
        let res = http()?
            .get(format!("https://api.github.com/repos/{repo}/releases/latest"))
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| format!("couldn't reach GitHub: {e}"))?;
        if res.status().as_u16() == 404 {
            continue;
        }
        if !res.status().is_success() {
            problem = format!("GitHub answered {}", res.status());
            break;
        }
        let v: serde_json::Value = serde_json::from_str(&res.text().await.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let latest = v["tag_name"].as_str().unwrap_or("").trim_start_matches('v').to_string();
        let url = v["html_url"].as_str().unwrap_or("").to_string();
        let available = !latest.is_empty() && version_parts(&latest) > version_parts(&current);
        return Ok(UpdateInfo { current, latest, available, url });
    }
    Err(problem)
}

/// The Windows installer of the newest release: its bytes, address and file name.
async fn windows_installer() -> Result<(Vec<u8>, String, &'static str), String> {
    // Releases from before the rename only have the old file name.
    for file in ["Logbook-setup.exe", "Devtime-setup.exe"] {
        for url in release_urls(file) {
            let res = http()?.get(&url).send().await.map_err(|e| format!("download failed: {e}"))?;
            if res.status().as_u16() == 404 {
                continue;
            }
            if !res.status().is_success() {
                return Err(format!("download failed: GitHub answered {}", res.status()));
            }
            let bytes = res.bytes().await.map_err(|e| format!("download failed: {e}"))?;
            return Ok((bytes.to_vec(), url, file));
        }
    }
    Err("download failed: the newest release has no Windows installer".into())
}

/// Same as running `logbook-update`: the installer downloads the new app, closes this one, installs it
/// and opens it again. It's the installer attached to the newest release (releases made before it was
/// attached don't have one, so then the main branch's copy is used).
fn unix_update_script(log: &std::path::Path) -> String {
    let mut sources: Vec<String> = release_urls("install.sh");
    sources.push("https://raw.githubusercontent.com/kentr9593-hue/devtime/main/scripts/install.sh".into());
    let fetch = sources.iter().map(|u| format!("curl -fsSL {u}")).collect::<Vec<_>>().join(" || ");
    format!("{{ {fetch}; }} | DEVTIME_FROM_APP=1 bash > '{}' 2>&1", log.display())
}

/// Install the newest version. Logbook closes and reopens on its own when it's done.
#[tauri::command]
pub async fn run_update(app: AppHandle) -> Result<String, String> {
    if cfg!(windows) {
        // Download the installer and open it; then quit so it can replace the app.
        let (bytes, url, file) = windows_installer().await?;
        check_download(&bytes, &url, file).await?;
        let exe = std::env::temp_dir().join("Logbook-setup.exe");
        std::fs::write(&exe, &bytes).map_err(|e| format!("couldn't save the installer: {e}"))?;
        std::process::Command::new(&exe).spawn().map_err(|e| format!("couldn't open the installer: {e}"))?;
        let app2 = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(800));
            app2.exit(0);
        });
        Ok(exe.display().to_string())
    } else {
        let log = std::env::temp_dir().join("logbook-update.log");
        std::process::Command::new("/bin/sh")
            .args(["-c", &unix_update_script(&log)])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("couldn't start the update: {e}"))?;
        Ok(log.display().to_string())
    }
}

/// Compare a download with its release's SHA256SUMS.txt. Releases made before the list
/// existed have none; then there's nothing to compare with and the download is used as it is.
pub(crate) async fn check_download(bytes: &[u8], from: &str, name: &str) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    // The list that belongs to the same release as the download.
    let url = format!("{}SHA256SUMS.txt", &from[..from.len() - name.len()]);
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
pub(crate) fn sums_entry<'a>(sums: &'a str, name: &str) -> Option<&'a str> {
    sums.lines().find_map(|l| {
        let (hash, file) = l.trim().split_once(char::is_whitespace)?;
        (file.trim().trim_start_matches('*') == name).then_some(hash)
    })
}


#[cfg(test)]
mod tests {
    /// The renamed repo is asked first, the old one second.
    #[test]
    fn repo_fallback_order() {
        assert_eq!(
            super::release_urls("install.sh"),
            vec![
                "https://github.com/kentr9593-hue/logbook/releases/latest/download/install.sh",
                "https://github.com/kentr9593-hue/devtime/releases/latest/download/install.sh",
            ]
        );
        let script = super::unix_update_script(std::path::Path::new("/tmp/x.log"));
        let at = |s: &str| script.find(s).unwrap_or_else(|| panic!("{s} missing in {script}"));
        assert!(at("kentr9593-hue/logbook/releases") < at("kentr9593-hue/devtime/releases"));
        assert!(at("kentr9593-hue/devtime/releases") < at("raw.githubusercontent.com/kentr9593-hue/devtime"));
    }

    #[test]
    fn checksum_list() {
        let sums = "aa11  devtime-linux-x86_64.tar.gz\nBB22 *Devtime-setup.exe\ncc33  install.sh\n";
        assert_eq!(super::sums_entry(sums, "Devtime-setup.exe"), Some("BB22"));
        assert_eq!(super::sums_entry(sums, "install.sh"), Some("cc33"));
        assert_eq!(super::sums_entry(sums, "setup.exe"), None);
    }
}
