//! Timelapse: a screenshot every so often while you track (the app decides when), saved per day,
//! and turned into a video with ffmpeg. Frames live in <app data>/timelapse/<YYYY-MM-DD>/<HHMMSS>.jpg.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

fn on_path(name: &str) -> bool {
    std::env::var_os("PATH").is_some_and(|p| std::env::split_paths(&p).any(|d| d.join(name).is_file() || d.join(format!("{name}.exe")).is_file()))
}

/// How screenshots are taken on this computer: Ok(tool) or Err(missing program / reason).
fn capture_tool() -> Result<&'static str, String> {
    if cfg!(target_os = "macos") {
        return Ok("screencapture");
    }
    if cfg!(windows) {
        return Ok("powershell");
    }
    let wayland = std::env::var_os("WAYLAND_DISPLAY").is_some();
    let wlroots = std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some() || std::env::var_os("SWAYSOCK").is_some();
    if wayland {
        if !wlroots {
            return Err("unsupported".into());
        }
        return if on_path("grim") { Ok("grim") } else { Err("grim".into()) };
    }
    for t in ["scrot", "maim", "import"] {
        if on_path(t) {
            return Ok(t);
        }
    }
    Err("scrot".into())
}

#[derive(Serialize)]
pub struct Status {
    /// Program used for screenshots, if available.
    pub tool: Option<String>,
    /// "grim" / "scrot" if that needs installing, "unsupported" if this desktop can't do it.
    pub missing: Option<String>,
    pub ffmpeg: bool,
    pub dir: String,
}

pub fn status(root: &Path) -> Status {
    let t = capture_tool();
    Status { tool: t.as_ref().ok().map(|s| s.to_string()), missing: t.err(), ffmpeg: on_path("ffmpeg"), dir: root.display().to_string() }
}

fn safe(s: &str) -> bool {
    !s.is_empty() && s.len() <= 16 && s.chars().all(|c| c.is_ascii_digit() || c == '-')
}

/// Take one screenshot into `<root>/<day>/<name>.jpg` (day/name come from the app's local clock).
pub fn capture(root: &Path, day: &str, name: &str) -> Result<String, String> {
    if !safe(day) || !safe(name) {
        return Err("bad file name".into());
    }
    let dir = root.join(day);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let out = dir.join(format!("{name}.jpg"));
    let o = out.display().to_string();
    let mut cmd = match capture_tool()? {
        "screencapture" => {
            let mut c = Command::new("screencapture");
            c.args(["-x", "-t", "jpg", &o]);
            c
        }
        "grim" => {
            let mut c = Command::new("grim");
            // Only the monitor you're working on, at half size (plenty for a timelapse).
            if let Some(m) = focused_monitor() {
                c.args(["-o", &m]);
            }
            c.args(["-t", "jpeg", "-q", "75", "-s", "0.5", &o]);
            c
        }
        "scrot" => {
            let mut c = Command::new("scrot");
            c.args(["-o", "-q", "75", &o]);
            c
        }
        "maim" => {
            let mut c = Command::new("maim");
            c.args(["-f", "jpg", "-m", "7", &o]);
            c
        }
        "import" => {
            let mut c = Command::new("import");
            c.args(["-window", "root", "-quality", "75", &o]);
            c
        }
        _ => {
            // Windows: primary screen through .NET, no extra programs needed.
            let script = format!(
                "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; \
                 $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); \
                 $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $bmp.Save('{}',[System.Drawing.Imaging.ImageFormat]::Jpeg)",
                o.replace('\'', "''")
            );
            let mut c = Command::new("powershell");
            c.args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &script]);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                c.creation_flags(0x0800_0000);
            }
            c
        }
    };
    let st = cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().map_err(|e| e.to_string())?;
    if !st.success() || !out.is_file() {
        let _ = std::fs::remove_dir(&dir); // only removes it if it's still empty
        return Err("the screenshot didn't work".into());
    }
    Ok(o)
}

fn focused_monitor() -> Option<String> {
    let out = Command::new("hyprctl").args(["monitors", "-j"]).output().ok()?;
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    v.as_array()?.iter().find(|m| m["focused"].as_bool() == Some(true))?["name"].as_str().map(|s| s.to_string())
}

#[derive(Serialize)]
pub struct Day {
    pub day: String,
    pub frames: usize,
    pub bytes: u64,
    /// The video, if one was made.
    pub video: Option<String>,
}

fn frames(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().and_then(|e| e.to_str()) == Some("jpg")).collect();
    v.sort();
    v
}

pub fn days(root: &Path) -> Vec<Day> {
    let mut v: Vec<Day> = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| {
            let day = e.file_name().to_string_lossy().into_owned();
            if !safe(&day) {
                return None;
            }
            let f = frames(&e.path());
            let bytes = f.iter().filter_map(|p| p.metadata().ok()).map(|m| m.len()).sum();
            let video = root.join(format!("{day}.mp4"));
            let video = video.is_file().then(|| video.display().to_string());
            (!f.is_empty() || video.is_some()).then_some(Day { day, frames: f.len(), bytes, video })
        })
        .collect();
    v.sort_by(|a, b| b.day.cmp(&a.day));
    v
}

/// Turn a day's frames into <root>/<day>.mp4 (10 frames per second). Needs ffmpeg.
pub fn make_video(root: &Path, day: &str) -> Result<String, String> {
    if !safe(day) {
        return Err("bad day".into());
    }
    if !on_path("ffmpeg") {
        return Err("ffmpeg isn't installed".into());
    }
    let dir = root.join(day);
    let f = frames(&dir);
    if f.len() < 2 {
        return Err("need at least 2 screenshots".into());
    }
    // A list file works the same on every OS (no shell wildcards).
    let list = dir.join("frames.txt");
    let text: String = f.iter().map(|p| format!("file '{}'\nduration 0.1\n", p.display().to_string().replace('\'', "'\\''"))).collect();
    std::fs::write(&list, format!("{text}file '{}'\n", f.last().unwrap().display())).map_err(|e| e.to_string())?;
    let out = root.join(format!("{day}.mp4"));
    let mut cmd = Command::new("ffmpeg");
    cmd.args(["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i"])
        .arg(&list)
        .args(["-vf", "scale=1280:-2:flags=lanczos,format=yuv420p", "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23"])
        .arg(&out);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let res = cmd.stdin(Stdio::null()).output().map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&list);
    if !res.status.success() {
        return Err(format!("ffmpeg failed: {}", String::from_utf8_lossy(&res.stderr).lines().last().unwrap_or("")));
    }
    Ok(out.display().to_string())
}

pub fn delete_day(root: &Path, day: &str) -> Result<(), String> {
    if !safe(day) {
        return Err("bad day".into());
    }
    let _ = std::fs::remove_file(root.join(format!("{day}.mp4")));
    std::fs::remove_dir_all(root.join(day)).or_else(|e| if e.kind() == std::io::ErrorKind::NotFound { Ok(()) } else { Err(e.to_string()) })
}
