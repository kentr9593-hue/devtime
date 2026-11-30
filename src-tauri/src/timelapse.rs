//! Timelapse: a screenshot every so often while you track (the app decides when), saved per day,
//! and turned into a video with ffmpeg. Frames live in <app data>/timelapse/<YYYY-MM-DD>/<HHMMSS>.jpg.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::system::{hide_console, on_path};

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
            hide_console(&mut c);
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

/// A screenshot of the window in front, where the system can tell which that is (Hyprland, Windows);
/// elsewhere the screen (Mac asks for Screen Recording permission first).
pub fn capture_window(out: &Path) -> Result<(), String> {
    let o = out.display().to_string();
    let hyprland = cfg!(target_os = "linux") && std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some();
    let mut cmd = if hyprland && on_path("grim") {
        let json = Command::new("hyprctl").args(["activewindow", "-j"]).output().map_err(|e| e.to_string())?;
        let region = window_region(&String::from_utf8_lossy(&json.stdout)).ok_or("no window in front")?;
        let mut c = Command::new("grim");
        c.args(["-g", &region, "-t", "jpeg", "-q", "80", &o]);
        c
    } else {
        // The same tools as the timelapse, into a temporary day folder.
        let tmp = std::env::temp_dir().join(format!("logbook-shot-{}", std::process::id()));
        let shot = capture(&tmp, "0", "0")?;
        let moved = std::fs::copy(&shot, out).map(|_| ()).map_err(|e| e.to_string());
        let _ = std::fs::remove_dir_all(&tmp);
        return moved;
    };
    let ok = cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().map_err(|e| e.to_string())?.success();
    if ok && out.is_file() { Ok(()) } else { Err("the screenshot didn't work".into()) }
}

/// grim's "x,y wxh" for the window `hyprctl activewindow -j` describes.
fn window_region(json: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    let n = |key: &str, i: usize| v[key][i].as_i64();
    Some(format!("{},{} {}x{}", n("at", 0)?, n("at", 1)?, n("size", 0)?, n("size", 1)?))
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
    /// The 9:16 video, if one was made.
    pub vertical: Option<String>,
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
            let file = |name: String| {
                let p = root.join(name);
                p.is_file().then(|| p.display().to_string())
            };
            let video = file(format!("{day}.mp4"));
            let vertical = file(format!("{day}-vertical.mp4"));
            (!f.is_empty() || video.is_some() || vertical.is_some()).then_some(Day { day, frames: f.len(), bytes, video, vertical })
        })
        .collect();
    v.sort_by(|a, b| b.day.cmp(&a.day));
    v
}

/// Turn a day's frames into a video (10 frames per second). Needs ffmpeg.
///   "normal":        <root>/<day>.mp4, 1280 wide
///   "vertical-blur": <root>/<day>-vertical.mp4, 1080x1920: the whole screen in the middle over a blurred copy of itself
///   "vertical-crop": <root>/<day>-vertical.mp4, 1080x1920: the centre 9:16 slice of the screen
pub fn make_video(root: &Path, day: &str, style: &str) -> Result<String, String> {
    if !safe(day) {
        return Err("bad day".into());
    }
    let (vf, name) = match style {
        "normal" => ("scale=1280:-2:flags=lanczos,format=yuv420p", format!("{day}.mp4")),
        "vertical-crop" => ("crop=trunc(ih*9/32)*2:ih,scale=1080:1920:flags=lanczos,setsar=1,format=yuv420p", format!("{day}-vertical.mp4")),
        "vertical-blur" => (
            "split[a][b];[a]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:2[bg];[b]scale=1080:-2:flags=lanczos[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p",
            format!("{day}-vertical.mp4"),
        ),
        _ => return Err(format!("unknown video style {style}")),
    };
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
    let out = root.join(name);
    let mut cmd = Command::new("ffmpeg");
    cmd.args(["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i"])
        .arg(&list)
        .args(["-vf", vf, "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23"])
        .arg(&out);
    hide_console(&mut cmd);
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
    let _ = std::fs::remove_file(root.join(format!("{day}-vertical.mp4")));
    std::fs::remove_dir_all(root.join(day)).or_else(|e| if e.kind() == std::io::ErrorKind::NotFound { Ok(()) } else { Err(e.to_string()) })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn size(p: &Path) -> String {
        let out = Command::new("ffprobe").args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0"]).arg(p).output().unwrap();
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    #[test]
    fn hyprland_window_region() {
        assert_eq!(window_region(r#"{"at":[10,20],"size":[800,600]}"#).as_deref(), Some("10,20 800x600"));
        assert_eq!(window_region("{}"), None);
    }

    /// Vertical videos from a few half-size frames, in both styles.
    #[test]
    fn vertical_videos() {
        if !on_path("ffmpeg") || !on_path("ffprobe") {
            eprintln!("skipped: no ffmpeg");
            return;
        }
        let root = std::env::temp_dir().join(format!("devtime-timelapse-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let day = "2026-11-30";
        std::fs::create_dir_all(root.join(day)).unwrap();
        for (i, color) in ["red", "green", "blue"].iter().enumerate() {
            let st = Command::new("ffmpeg")
                .args(["-loglevel", "error", "-y", "-f", "lavfi", "-i", &format!("color=c={color}:s=960x540"), "-frames:v", "1"])
                .arg(root.join(day).join(format!("12000{i}.jpg")))
                .status()
                .unwrap();
            assert!(st.success());
        }
        let blur = make_video(&root, day, "vertical-blur").unwrap();
        assert!(blur.ends_with(&format!("{day}-vertical.mp4")), "{blur}");
        assert_eq!(size(Path::new(&blur)), "1080,1920");
        let normal = make_video(&root, day, "normal").unwrap();
        assert!(normal.ends_with(&format!("{day}.mp4")));
        let d = days(&root).into_iter().find(|d| d.day == day).unwrap();
        assert!(d.video.is_some() && d.vertical.is_some());

        let crop = make_video(&root, day, "vertical-crop").unwrap();
        assert_eq!(crop, blur, "same file name; the newest style wins");
        assert_eq!(size(Path::new(&crop)), "1080,1920");

        assert!(make_video(&root, day, "sideways").is_err());
        delete_day(&root, day).unwrap();
        assert!(!Path::new(&blur).exists() && !Path::new(&normal).exists(), "deleting the day removes both videos");
        let _ = std::fs::remove_dir_all(&root);
    }
}
