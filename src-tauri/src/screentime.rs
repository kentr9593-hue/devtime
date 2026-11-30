//! Screen time: which app is in front, sampled all day while switched on. App names only (never
//! window titles), kept on this computer in <app data>/screentime/: <day>.json has the day's totals,
//! <day>.hours.json the same hour by hour.

use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

const SAMPLE: Duration = Duration::from_secs(5);
/// No keyboard or mouse for longer than this: you're away, nothing counts.
const IDLE_S: f64 = 120.0;

/// app name → milliseconds
pub type Apps = BTreeMap<String, i64>;
/// hour of the day (0-23, local time) → apps
pub type Hours = BTreeMap<u8, Apps>;
/// Samples not saved yet: day ("2026-11-30") → hours
pub type Days = BTreeMap<String, Hours>;

pub fn add_sample(days: &mut Days, day: &str, hour: u8, app: Option<&str>, idle_s: Option<f64>, ms: i64) {
    if idle_s.is_some_and(|i| i > IDLE_S) {
        return;
    }
    if let Some(app) = app.map(str::trim).filter(|a| !a.is_empty()) {
        *days.entry(day.to_string()).or_default().entry(hour).or_default().entry(app.chars().take(80).collect()).or_default() += ms;
    }
}

/// Days since 1970 for "YYYY-MM-DD" (None if it isn't one).
fn day_number(day: &str) -> Option<i64> {
    let b = day.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' || !day.chars().all(|c| c.is_ascii_digit() || c == '-') {
        return None;
    }
    let (y, m, d): (i64, i64, i64) = (day[..4].parse().ok()?, day[5..7].parse().ok()?, day[8..].parse().ok()?);
    let y = if m <= 2 { y - 1 } else { y };
    let (era, yoe) = (y.div_euclid(400), y.rem_euclid(400));
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    Some(era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468)
}

fn date_of(days: i64) -> String {
    let z = days + 719_468;
    let (era, doe) = (z.div_euclid(146_097), z.rem_euclid(146_097));
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    format!("{:04}-{m:02}-{d:02}", yoe + era * 400 + i64::from(m <= 2))
}

fn read<T: Default + serde::de::DeserializeOwned>(root: &Path, day: &str, ext: &str) -> T {
    if day_number(day).is_none() {
        return T::default();
    }
    std::fs::read_to_string(root.join(format!("{day}{ext}"))).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub fn load(root: &Path, day: &str) -> Apps {
    read(root, day, ".json")
}

/// Empty for days counted before hours were saved.
pub fn load_hours(root: &Path, day: &str) -> Hours {
    read(root, day, ".hours.json")
}

fn write<T: Serialize>(root: &Path, name: &str, value: &T) {
    let done = std::fs::create_dir_all(root).and_then(|_| std::fs::write(root.join(name), serde_json::to_string(value).unwrap_or_default()));
    if let Err(e) = done {
        eprintln!("logbook: couldn't save screen time: {e}");
    }
}

/// Add what's been sampled to the files, and empty `days`.
pub fn flush(root: &Path, days: &mut Days) {
    for (day, hours) in std::mem::take(days) {
        let mut total = load(root, &day);
        let mut by_hour = load_hours(root, &day);
        for (hour, apps) in hours {
            for (app, ms) in apps {
                *total.entry(app.clone()).or_default() += ms;
                *by_hour.entry(hour).or_default().entry(app).or_default() += ms;
            }
        }
        write(root, &format!("{day}.json"), &total);
        write(root, &format!("{day}.hours.json"), &by_hour);
    }
}

/// Delete days older than the newest `keep` (counting today).
pub fn prune(root: &Path, keep: i64, today: &str) {
    let Some(today) = day_number(today) else { return };
    for e in std::fs::read_dir(root).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let Some(day) = name.strip_suffix(".hours.json").or_else(|| name.strip_suffix(".json")).and_then(day_number) else { continue };
        if day <= today - keep.max(1) {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

// ---------- the sampler ----------
static ON: AtomicBool = AtomicBool::new(false);
static STARTED: AtomicBool = AtomicBool::new(false);
/// Minutes to add to UTC for local time (the window tells us; it also handles daylight saving).
static TZ_MIN: AtomicI64 = AtomicI64::new(0);
static KEEP_DAYS: AtomicI64 = AtomicI64::new(90);
static PENDING: Mutex<Days> = Mutex::new(BTreeMap::new());

/// Today and the hour right now, in local time.
fn now() -> (String, u8) {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let local = secs + TZ_MIN.load(Ordering::SeqCst) * 60;
    (date_of(local.div_euclid(86_400)), (local.rem_euclid(86_400) / 3600) as u8)
}

fn root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    crate::data_dir(app).map(|d| d.join("screentime")).ok_or_else(|| "no app data folder".into())
}

/// Save what hasn't been written yet (also called on quit).
pub fn flush_pending(app: &tauri::AppHandle) {
    if let Ok(dir) = root(app) {
        flush(&dir, &mut PENDING.lock().unwrap());
    }
}

fn run(app: tauri::AppHandle) {
    let mut ticks = 0u32;
    loop {
        std::thread::sleep(SAMPLE);
        if !ON.load(Ordering::SeqCst) {
            continue;
        }
        let name = crate::focus::active_app_name();
        let (day, hour) = now();
        add_sample(&mut PENDING.lock().unwrap(), &day, hour, name.as_deref(), crate::idle::seconds(), SAMPLE.as_millis() as i64);
        ticks += 1;
        if ticks % 12 == 0 {
            flush_pending(&app); // once a minute
            if let Ok(dir) = root(&app) {
                prune(&dir, KEEP_DAYS.load(Ordering::SeqCst), &day);
            }
        }
    }
}

#[derive(Serialize)]
pub struct Day {
    day: String,
    apps: Apps,
    hours: Hours,
}

#[tauri::command]
pub fn screentime_set(app: tauri::AppHandle, on: bool, tz_offset_min: i64, keep_days: i64) {
    TZ_MIN.store(tz_offset_min.clamp(-14 * 60, 14 * 60), Ordering::SeqCst);
    KEEP_DAYS.store(keep_days.clamp(1, 3660), Ordering::SeqCst);
    let was = ON.swap(on, Ordering::SeqCst);
    if was && !on {
        flush_pending(&app);
    }
    if on && !STARTED.swap(true, Ordering::SeqCst) {
        std::thread::spawn(move || run(app));
    }
}

/// The days from `from` to `to` (both "YYYY-MM-DD", at most a year), including empty ones.
#[tauri::command]
pub fn screentime_days(app: tauri::AppHandle, from: String, to: String) -> Result<Vec<Day>, String> {
    flush_pending(&app);
    let dir = root(&app)?;
    let (a, b) = (day_number(&from).ok_or("bad date")?, day_number(&to).ok_or("bad date")?);
    Ok((a..=b.min(a + 366)).map(date_of).map(|day| Day { apps: load(&dir, &day), hours: load_hours(&dir, &day), day }).collect())
}

#[tauri::command]
pub fn screentime_clear(app: tauri::AppHandle) -> Result<(), String> {
    PENDING.lock().unwrap().clear();
    let dir = root(&app)?;
    if dir.exists() {
        std::fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("logbook-st-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        p
    }

    #[test]
    fn screentime_adds_by_app() {
        let mut d = Days::new();
        add_sample(&mut d, "2026-11-30", 9, Some("Unity"), Some(0.0), 5000);
        add_sample(&mut d, "2026-11-30", 9, Some("Unity"), None, 5000);
        add_sample(&mut d, "2026-11-30", 9, Some("firefox"), Some(3.0), 5000);
        add_sample(&mut d, "2026-11-30", 9, None, Some(0.0), 5000);
        assert_eq!(d["2026-11-30"][&9]["Unity"], 10_000);
        assert_eq!(d["2026-11-30"][&9]["firefox"], 5000);
    }

    #[test]
    fn screentime_ignores_idle() {
        let mut d = Days::new();
        add_sample(&mut d, "2026-11-30", 9, Some("Unity"), Some(130.0), 5000);
        assert!(d.is_empty());
    }

    #[test]
    fn screentime_day_rollover() {
        let r = root("roll");
        let mut d = Days::new();
        add_sample(&mut d, "2026-11-30", 9, Some("a"), None, 5000);
        add_sample(&mut d, "2026-12-01", 9, Some("a"), None, 7000);
        flush(&r, &mut d);
        assert!(d.is_empty());
        assert_eq!(load(&r, "2026-11-30")["a"], 5000);
        assert_eq!(load(&r, "2026-12-01")["a"], 7000);
        // Flushing again adds to what's saved.
        add_sample(&mut d, "2026-12-01", 9, Some("a"), None, 1000);
        flush(&r, &mut d);
        assert_eq!(load(&r, "2026-12-01")["a"], 8000);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn prune_keeps_the_newest_days() {
        let r = root("prune");
        let mut d = Days::new();
        for day in ["2026-08-01", "2026-09-02", "2026-11-30"] {
            add_sample(&mut d, day, 9, Some("a"), None, 1000);
        }
        flush(&r, &mut d);
        std::fs::write(r.join("notes.txt"), "keep").unwrap();
        prune(&r, 90, "2026-11-30");
        assert!(load(&r, "2026-08-01").is_empty());
        assert!(!load(&r, "2026-09-02").is_empty() && !load(&r, "2026-11-30").is_empty());
        assert!(r.join("notes.txt").exists());
        assert!(day_number("2026-11-30").unwrap() - day_number("2026-09-02").unwrap() == 89);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn screentime_saves_hours_beside_the_day() {
        let r = root("hours");
        std::fs::create_dir_all(&r).unwrap();
        std::fs::write(r.join("2026-11-30.json"), r#"{"a":1000}"#).unwrap(); // from before the update
        assert!(load_hours(&r, "2026-11-30").is_empty());
        let mut d = Days::new();
        add_sample(&mut d, "2026-11-30", 9, Some("a"), None, 5000);
        add_sample(&mut d, "2026-11-30", 14, Some("a"), None, 2000);
        flush(&r, &mut d);
        add_sample(&mut d, "2026-11-30", 14, Some("a"), None, 1000);
        flush(&r, &mut d);
        assert_eq!(load(&r, "2026-11-30")["a"], 9000);
        assert_eq!(load_hours(&r, "2026-11-30")[&9]["a"], 5000);
        assert_eq!(load_hours(&r, "2026-11-30")[&14]["a"], 3000);
        prune(&r, 1, "2026-12-01");
        assert!(!r.join("2026-11-30.json").exists() && !r.join("2026-11-30.hours.json").exists());
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn days_must_be_dates() {
        assert!(day_number("../x").is_none());
        assert!(load(Path::new("/nowhere"), "../x").is_empty());
    }
}
