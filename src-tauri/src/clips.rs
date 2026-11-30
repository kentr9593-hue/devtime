//! Instant replay: keeps the last N seconds of the screen in the background, and "Clip that" saves them.
//!   Linux (Wayland or X11): gpu-screen-recorder in replay mode (GPU encoder, kept in RAM), saved with SIGUSR1.
//!   Windows / Mac / X11 without it: ffmpeg writes 5-second segments in a ring; saving joins the newest ones.
//! Clips go to <app data>/clips/clip-<day>-<time>.mp4. Trim, vertical and GIF exports use ffmpeg.

use serde::Serialize;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

fn on_path(name: &str) -> bool {
    std::env::var_os("PATH").is_some_and(|p| std::env::split_paths(&p).any(|d| d.join(name).is_file() || d.join(format!("{name}.exe")).is_file()))
}

const SEGMENT: u64 = 5;

enum Kind {
    /// gpu-screen-recorder; the last line it printed is the path of the last saved replay.
    Gsr { last_saved: Arc<Mutex<Option<String>>> },
    /// ffmpeg segment ring in `dir`.
    Ffmpeg { dir: PathBuf },
}

struct Recorder {
    child: Child,
    kind: Kind,
    seconds: u64,
    started: Instant,
}

static REC: Mutex<Option<Recorder>> = Mutex::new(None);
static LAST_ERR: Mutex<Option<String>> = Mutex::new(None);

#[derive(Serialize)]
pub struct Status {
    pub running: bool,
    pub seconds: u64,
    /// "gpu-screen-recorder" or "ffmpeg"
    pub tool: Option<String>,
    /// Program to install: "gpu-screen-recorder" or "ffmpeg"
    pub missing: Option<String>,
    pub error: Option<String>,
    pub dir: String,
}

fn tool() -> Result<&'static str, &'static str> {
    if cfg!(target_os = "linux") {
        if on_path("gpu-screen-recorder") {
            return Ok("gpu-screen-recorder");
        }
        // Without it, only X11 can record (through ffmpeg).
        if std::env::var_os("WAYLAND_DISPLAY").is_some() {
            return Err("gpu-screen-recorder");
        }
    }
    if on_path("ffmpeg") {
        Ok("ffmpeg")
    } else {
        Err("ffmpeg")
    }
}

pub fn status(root: &Path) -> Status {
    let mut rec = REC.lock().unwrap();
    // Did it stop on its own?
    if let Some(r) = rec.as_mut() {
        if let Ok(Some(code)) = r.child.try_wait() {
            *LAST_ERR.lock().unwrap() = Some(format!("the recorder stopped (exit {code})"));
            *rec = None;
        }
    }
    let t = tool();
    Status {
        running: rec.is_some(),
        seconds: rec.as_ref().map(|r| r.seconds).unwrap_or(0),
        tool: t.ok().map(String::from),
        missing: t.err().map(String::from),
        error: LAST_ERR.lock().unwrap().clone(),
        dir: root.display().to_string(),
    }
}

fn hide_window(_c: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        _c.creation_flags(0x0800_0000);
    }
}

/// Start (or restart) the background buffer keeping the last `seconds`.
/// `portal`: record through the desktop's screen-share prompt instead of capturing the screen directly
/// (gpu-screen-recorder only). `audio`: include what's playing on the computer (gpu-screen-recorder only).
pub fn start(root: &Path, seconds: u64, portal: bool, audio: bool) -> Result<(), String> {
    stop();
    let seconds = seconds.clamp(10, 600);
    *LAST_ERR.lock().unwrap() = None;
    let tool = tool().map_err(|m| format!("{m} isn't installed"))?;
    let rec = if tool == "gpu-screen-recorder" {
        let tmp = root.join(".replay");
        std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
        let target = if portal { "portal" } else { "screen" };
        let mut c = Command::new("gpu-screen-recorder");
        c.args(["-w", target, "-f", "30", "-r", &seconds.to_string(), "-c", "mp4"]);
        if audio {
            c.args(["-a", "default_output"]);
        }
        c.arg("-o").arg(&tmp);
        c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = c.spawn().map_err(|e| format!("couldn't start gpu-screen-recorder: {e}"))?;
        let last_saved = Arc::new(Mutex::new(None));
        if let Some(out) = child.stdout.take() {
            let ls = last_saved.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(out).lines().map_while(Result::ok) {
                    let l = line.trim().to_string();
                    if l.ends_with(".mp4") || l.ends_with(".mkv") {
                        *ls.lock().unwrap() = Some(l);
                    }
                }
            });
        }
        if let Some(err) = child.stderr.take() {
            std::thread::spawn(move || {
                for line in BufReader::new(err).lines().map_while(Result::ok) {
                    if line.to_lowercase().contains("error") {
                        *LAST_ERR.lock().unwrap() = Some(line.chars().take(300).collect());
                    }
                }
            });
        }
        Recorder { child, kind: Kind::Gsr { last_saved }, seconds, started: Instant::now() }
    } else {
        let dir = root.join(".buffer");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let wrap = (seconds / SEGMENT + 2).to_string();
        let mut c = Command::new("ffmpeg");
        c.args(["-hide_banner", "-loglevel", "error", "-y"]);
        if cfg!(windows) {
            c.args(["-f", "gdigrab", "-framerate", "30", "-i", "desktop"]);
        } else if cfg!(target_os = "macos") {
            c.args(["-f", "avfoundation", "-framerate", "30", "-capture_cursor", "1", "-i", "Capture screen 0:none"]);
        } else {
            let display = std::env::var("DISPLAY").unwrap_or_else(|_| ":0".into());
            c.args(["-f", "x11grab", "-framerate", "30", "-i", &display]);
        }
        c.args(["-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-crf", "28", "-pix_fmt", "yuv420p", "-g", "30"])
            .args(["-f", "segment", "-segment_time", &SEGMENT.to_string(), "-segment_wrap", &wrap, "-reset_timestamps", "1"])
            .arg(dir.join("buf%03d.ts"));
        c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
        hide_window(&mut c);
        let mut child = c.spawn().map_err(|e| format!("couldn't start ffmpeg: {e}"))?;
        if let Some(err) = child.stderr.take() {
            std::thread::spawn(move || {
                for line in BufReader::new(err).lines().map_while(Result::ok) {
                    *LAST_ERR.lock().unwrap() = Some(line.chars().take(300).collect());
                }
            });
        }
        Recorder { child, kind: Kind::Ffmpeg { dir }, seconds, started: Instant::now() }
    };
    *REC.lock().unwrap() = Some(rec);
    Ok(())
}

pub fn stop() {
    if let Some(mut r) = REC.lock().unwrap().take() {
        #[cfg(unix)]
        {
            // Let ffmpeg / gpu-screen-recorder finish cleanly.
            let _ = Command::new("kill").args(["-INT", &r.child.id().to_string()]).status();
            for _ in 0..20 {
                if let Ok(Some(_)) = r.child.try_wait() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
        }
        let _ = r.child.kill();
        let _ = r.child.wait();
    }
}

fn stamp() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    format!("{secs}")
}

/// Save the buffer as a clip. `name` (from the app's local clock, e.g. "2026-11-29_2342") names the file.
pub fn save(root: &Path, name: &str) -> Result<String, String> {
    if !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') || name.is_empty() {
        return Err("bad clip name".into());
    }
    let clips = root.to_path_buf();
    std::fs::create_dir_all(&clips).map_err(|e| e.to_string())?;
    let mut out = clips.join(format!("clip-{name}.mp4"));
    if out.exists() {
        out = clips.join(format!("clip-{name}-{}.mp4", stamp()));
    }
    let guard = REC.lock().unwrap();
    let r = guard.as_ref().ok_or("the replay buffer isn't running")?;
    match &r.kind {
        Kind::Gsr { last_saved } => {
            let before = last_saved.lock().unwrap().clone();
            let pid = r.child.id();
            let ls = last_saved.clone();
            drop(guard);
            Command::new("kill").args(["-USR1", &pid.to_string()]).status().map_err(|e| e.to_string())?;
            // Wait for it to print the new file's path.
            for _ in 0..100 {
                std::thread::sleep(Duration::from_millis(100));
                let now = ls.lock().unwrap().clone();
                if let Some(path) = now.filter(|p| Some(p) != before.as_ref()) {
                    let src = PathBuf::from(path);
                    std::fs::rename(&src, &out).or_else(|_| std::fs::copy(&src, &out).map(|_| ()).and_then(|_| std::fs::remove_file(&src))).map_err(|e| e.to_string())?;
                    return Ok(out.display().to_string());
                }
            }
            Err("gpu-screen-recorder didn't save a clip".into())
        }
        Kind::Ffmpeg { dir } => {
            if r.started.elapsed() < Duration::from_secs(SEGMENT + 1) {
                return Err("the buffer just started; try again in a few seconds".into());
            }
            let want = r.seconds;
            let dir = dir.clone();
            drop(guard);
            // Newest finished segments (the very newest is still being written).
            let mut segs: Vec<(std::time::SystemTime, PathBuf)> = std::fs::read_dir(&dir)
                .map_err(|e| e.to_string())?
                .flatten()
                .filter(|e| e.path().extension().and_then(|x| x.to_str()) == Some("ts"))
                .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
                .collect();
            segs.sort();
            if segs.len() > 1 {
                segs.pop();
            }
            let take = (want / SEGMENT + 1) as usize;
            let parts: Vec<PathBuf> = segs.into_iter().rev().take(take).rev().map(|(_, p)| p).collect();
            if parts.is_empty() {
                return Err("nothing recorded yet".into());
            }
            let list = dir.join("join.txt");
            std::fs::write(&list, parts.iter().map(|p| format!("file '{}'\n", p.display().to_string().replace('\'', "'\\''"))).collect::<String>()).map_err(|e| e.to_string())?;
            let mut c = Command::new("ffmpeg");
            c.args(["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i"]).arg(&list).args(["-c", "copy", "-movflags", "+faststart"]).arg(&out);
            hide_window(&mut c);
            let res = c.output().map_err(|e| e.to_string())?;
            if !res.status.success() {
                return Err(format!("ffmpeg couldn't join the clip: {}", String::from_utf8_lossy(&res.stderr).lines().last().unwrap_or("")));
            }
            Ok(out.display().to_string())
        }
    }
}

#[derive(Serialize)]
pub struct Clip {
    pub file: String,
    pub created: i64,
    pub bytes: u64,
}

pub fn list(root: &Path) -> Vec<Clip> {
    let mut v: Vec<Clip> = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let ext = Path::new(&name).extension().and_then(|x| x.to_str()).unwrap_or("").to_string();
            if !["mp4", "gif"].contains(&ext.as_str()) {
                return None;
            }
            let m = e.metadata().ok()?;
            let created = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as i64;
            Some(Clip { file: name, created, bytes: m.len() })
        })
        .collect();
    v.sort_by(|a, b| b.created.cmp(&a.created));
    v
}

fn safe_file(root: &Path, file: &str) -> Result<PathBuf, String> {
    if file.contains(['/', '\\']) || file.starts_with('.') {
        return Err("bad file".into());
    }
    let p = root.join(file);
    if !p.is_file() {
        return Err("that clip doesn't exist anymore".into());
    }
    Ok(p)
}

/// Export a clip: trimmed to [start, end] seconds, optionally 9:16 vertical (center crop) or a GIF.
pub fn export(root: &Path, file: &str, start: f64, end: f64, vertical: bool, gif: bool) -> Result<String, String> {
    let src = safe_file(root, file)?;
    if !on_path("ffmpeg") {
        return Err("ffmpeg isn't installed".into());
    }
    let stem = src.file_stem().unwrap().to_string_lossy().into_owned();
    let suffix = format!("{}{}", if vertical { "-vertical" } else { "" }, if gif { "" } else { "-cut" });
    let out = root.join(format!("{stem}{suffix}.{}", if gif { "gif" } else { "mp4" }));
    let len = (end - start).max(0.5);
    let mut vf: Vec<String> = Vec::new();
    if vertical {
        // Center 9:16 slice of the screen (even width for the encoder), as 1080x1920.
        vf.push("crop=trunc(ih*9/32)*2:ih".into());
        vf.push(if gif { "scale=540:960:flags=lanczos" } else { "scale=1080:1920,setsar=1" }.into());
    } else if gif {
        vf.push("scale=640:-2:flags=lanczos".into());
    }
    let mut c = Command::new("ffmpeg");
    c.args(["-hide_banner", "-loglevel", "error", "-y", "-ss", &format!("{start:.2}"), "-t", &format!("{len:.2}"), "-i"]).arg(&src);
    if gif {
        vf.insert(0, "fps=15".into());
        let chain = vf.join(",");
        c.args(["-vf", &format!("{chain},split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer")]);
    } else {
        if !vf.is_empty() {
            c.args(["-vf", &vf.join(",")]);
        }
        c.args(["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an"]);
    }
    c.arg(&out);
    hide_window(&mut c);
    let res = c.output().map_err(|e| e.to_string())?;
    if !res.status.success() {
        return Err(format!("ffmpeg failed: {}", String::from_utf8_lossy(&res.stderr).lines().last().unwrap_or("")));
    }
    Ok(out.file_name().unwrap().to_string_lossy().into_owned())
}

pub fn delete(root: &Path, file: &str) -> Result<(), String> {
    std::fs::remove_file(safe_file(root, file)?).map_err(|e| e.to_string())
}

/// Length of a clip in seconds (ffprobe), for the trim slider.
pub fn duration(root: &Path, file: &str) -> Option<f64> {
    let src = safe_file(root, file).ok()?;
    let mut c = Command::new("ffprobe");
    c.args(["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0"]).arg(&src);
    hide_window(&mut c);
    let out = c.output().ok()?;
    String::from_utf8_lossy(&out.stdout).trim().parse().ok()
}

/// Bytes of a clip, for posting it to Discord through the project's server.
pub fn read(root: &Path, file: &str) -> Result<Vec<u8>, String> {
    std::fs::read(safe_file(root, file)?).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The ffmpeg segment ring, fed by a test pattern instead of the screen: save, trim, vertical, GIF.
    #[test]
    fn ring_save_and_exports() {
        if !on_path("ffmpeg") || !on_path("ffprobe") {
            eprintln!("skipped: no ffmpeg");
            return;
        }
        let root = std::env::temp_dir().join(format!("devtime-clips-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let dir = root.join(".buffer");
        std::fs::create_dir_all(&dir).unwrap();
        let child = Command::new("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-re", "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=30"])
            .args(["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-g", "30"])
            .args(["-f", "segment", "-segment_time", "5", "-segment_wrap", "4", "-reset_timestamps", "1"])
            .arg(dir.join("buf%03d.ts"))
            .stdin(Stdio::null())
            .spawn()
            .unwrap();
        *REC.lock().unwrap() = Some(Recorder { child, kind: Kind::Ffmpeg { dir }, seconds: 10, started: Instant::now() });
        assert!(status(&root).running);
        std::thread::sleep(Duration::from_secs(12));

        let path = save(&root, "2026-11-29_2342-15").unwrap();
        assert!(path.ends_with("clip-2026-11-29_2342-15.mp4"), "{path}");
        let len = duration(&root, "clip-2026-11-29_2342-15.mp4").unwrap();
        assert!((4.5..=11.0).contains(&len), "clip length {len}");
        // Same name again doesn't overwrite.
        let second = save(&root, "2026-11-29_2342-15").unwrap();
        assert_ne!(second, path);
        assert!(save(&root, "../evil").is_err());
        stop();
        assert!(!status(&root).running);

        let v = export(&root, "clip-2026-11-29_2342-15.mp4", 1.0, 3.0, true, false).unwrap();
        assert_eq!(v, "clip-2026-11-29_2342-15-vertical-cut.mp4");
        let probe = Command::new("ffprobe").args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0"]).arg(root.join(&v)).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&probe.stdout).trim(), "1080,1920", "9:16 vertical");
        assert!((1.8..=2.3).contains(&duration(&root, &v).unwrap()));
        let g = export(&root, "clip-2026-11-29_2342-15.mp4", 0.0, 1.5, false, true).unwrap();
        assert!(g.ends_with(".gif"));
        let files: Vec<String> = list(&root).into_iter().map(|c| c.file).collect();
        assert_eq!(files.len(), 4, "{files:?}");
        assert!(export(&root, "../../etc/passwd", 0.0, 1.0, false, false).is_err());
        delete(&root, &g).unwrap();
        assert_eq!(list(&root).len(), 3);
        let _ = std::fs::remove_dir_all(&root);
    }
}
