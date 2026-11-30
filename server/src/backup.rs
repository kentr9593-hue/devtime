//! Automatic backups of the host database.
//!
//! Backups are full copies of `devtime.db` made with SQLite's `VACUUM INTO`, which takes a
//! consistent snapshot even while the server is running. They live in a `backups` folder next to
//! the database:
//!   devtime-2026-11-30_0412Z-daily.db     made automatically once a day (last 7 kept)
//!   devtime-2026-11-30_0412Z-manual.db    "Back up now" (last 5 kept)
//!   devtime-2026-11-30_0412Z-before-restore.db   made right before a restore (last 3 kept)

use rusqlite::Connection;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// A daily backup is made when the newest one is older than this.
const DAILY_EVERY: Duration = Duration::from_secs(20 * 3600);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Daily,
    Manual,
    BeforeRestore,
}

impl Kind {
    fn tag(self) -> &'static str {
        match self {
            Kind::Daily => "daily",
            Kind::Manual => "manual",
            Kind::BeforeRestore => "before-restore",
        }
    }
    fn keep(self) -> usize {
        match self {
            Kind::Daily => 7,
            Kind::Manual => 5,
            Kind::BeforeRestore => 3,
        }
    }
    fn of(name: &str) -> Option<Kind> {
        let stem = name.strip_prefix("devtime-")?.strip_suffix(".db")?;
        [Kind::BeforeRestore, Kind::Manual, Kind::Daily].into_iter().find(|k| stem.ends_with(&format!("-{}", k.tag())))
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct BackupInfo {
    pub name: String,
    pub kind: String,
    /// When it was made (ms since 1970).
    pub created: i64,
    pub bytes: u64,
}

pub fn dir(db_path: &Path) -> PathBuf {
    db_path.parent().unwrap_or(Path::new(".")).join("backups")
}

/// All backups, newest first.
pub fn list(db_path: &Path) -> Vec<BackupInfo> {
    let mut v: Vec<BackupInfo> = std::fs::read_dir(dir(db_path))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let kind = Kind::of(&name)?;
            let meta = e.metadata().ok()?;
            let created = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as i64;
            Some(BackupInfo { name, kind: kind.tag().into(), created, bytes: meta.len() })
        })
        .collect();
    v.sort_by(|a, b| b.created.cmp(&a.created).then(b.name.cmp(&a.name)));
    v
}

/// Days since 1970-01-01 → (year, month, day) (Howard Hinnant's algorithm).
pub(crate) fn civil(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// Days since 1970-01-01 for a calendar date (inverse of `backup::civil`).
pub(crate) fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

/// "2026-11-29"
pub(crate) fn civil_date(days: i64) -> String {
    let (y, m, d) = civil(days);
    format!("{y:04}-{m:02}-{d:02}")
}

/// "Sun, Nov 29"
pub(crate) fn weekday_date(days: i64) -> String {
    const WD: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const MO: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let (_, m, d) = civil(days);
    format!("{}, {} {d}", WD[(days + 4).rem_euclid(7) as usize], MO[(m - 1) as usize])
}

/// "2026-11-30_0412Z" (UTC) for file names.
fn stamp(t: SystemTime) -> String {
    let secs = t.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    format!("{}_{:02}{:02}Z", civil_date(days), rem / 3600, rem % 3600 / 60)
}

/// Make a backup now. Opens its own connection, so it's safe while the server runs.
pub fn make(db_path: &Path, kind: Kind) -> Result<BackupInfo, String> {
    if !db_path.exists() {
        return Err("there's no database to back up yet".into());
    }
    let d = dir(db_path);
    std::fs::create_dir_all(&d).map_err(|e| format!("couldn't create {}: {e}", d.display()))?;
    let st = stamp(SystemTime::now());
    let mut target = d.join(format!("devtime-{st}-{}.db", kind.tag()));
    let mut n = 2;
    while target.exists() {
        // Two backups in the same minute: devtime-…Z2-manual.db, …Z3-manual.db
        target = d.join(format!("devtime-{st}{n}-{}.db", kind.tag()));
        n += 1;
    }
    let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
    conn.busy_timeout(Duration::from_secs(10)).map_err(|e| e.to_string())?;
    conn.execute("VACUUM INTO ?1", [target.to_string_lossy()]).map_err(|e| format!("backup failed: {e}"))?;
    drop(conn);
    prune(db_path, kind);
    let name = target.file_name().unwrap().to_string_lossy().into_owned();
    list(db_path).into_iter().find(|b| b.name == name).ok_or_else(|| "backup vanished".into())
}

/// Keep only the newest few of each kind.
fn prune(db_path: &Path, kind: Kind) {
    let d = dir(db_path);
    for old in list(db_path).into_iter().filter(|b| b.kind == kind.tag()).skip(kind.keep()) {
        let _ = std::fs::remove_file(d.join(old.name));
    }
}

/// True if no daily backup was made recently.
pub fn daily_due(db_path: &Path) -> bool {
    let newest = list(db_path).into_iter().find(|b| b.kind == Kind::Daily.tag());
    match newest {
        None => true,
        Some(b) => {
            let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64;
            now - b.created >= DAILY_EVERY.as_millis() as i64
        }
    }
}

/// Run forever: make a daily backup whenever one is due (checked every 30 minutes).
pub async fn daily_loop(db_path: PathBuf) {
    loop {
        if db_path.exists() && daily_due(&db_path) {
            let p = db_path.clone();
            match tokio::task::spawn_blocking(move || make(&p, Kind::Daily)).await {
                Ok(Ok(b)) => eprintln!("devtime: backup saved: {}", b.name),
                Ok(Err(e)) => eprintln!("devtime: daily backup failed: {e}"),
                Err(e) => eprintln!("devtime: daily backup failed: {e}"),
            }
        }
        tokio::time::sleep(Duration::from_secs(30 * 60)).await;
    }
}

/// Check that `name` is one of our backup files (no paths, no tricks) and return its full path.
pub fn path_of(db_path: &Path, name: &str) -> Result<PathBuf, String> {
    if name.contains(['/', '\\']) || Kind::of(name).is_none() {
        return Err("not a Devtime backup".into());
    }
    let p = dir(db_path).join(name);
    if !p.is_file() {
        return Err("that backup doesn't exist anymore".into());
    }
    // Make sure it's a real Devtime database before it replaces the live one.
    let c = Connection::open_with_flags(&p, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| e.to_string())?;
    let ok: i64 = c
        .query_row("SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('users','sessions','projects')", [], |r| r.get(0))
        .map_err(|e| format!("that backup can't be read: {e}"))?;
    if ok < 3 {
        return Err("that file isn't a Devtime database".into());
    }
    Ok(p)
}

/// Replace the live database with a backup. The server using it must be stopped first.
/// A "before-restore" backup of the current data is made first, so a restore can be undone.
pub fn restore(db_path: &Path, name: &str) -> Result<(), String> {
    let src = path_of(db_path, name)?;
    if db_path.exists() {
        make(db_path, Kind::BeforeRestore)?;
    }
    let tmp = db_path.with_extension("db.restoring");
    std::fs::copy(&src, &tmp).map_err(|e| format!("couldn't copy the backup: {e}"))?;
    for ext in ["db-wal", "db-shm"] {
        let _ = std::fs::remove_file(db_path.with_extension(ext));
    }
    std::fs::rename(&tmp, db_path).map_err(|e| format!("couldn't put the backup in place: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn task_numbers_backfill_and_continue() {
        let d = std::env::temp_dir().join(format!("devtime-num-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let db = d.join("devtime.db");
        let c = crate::open_db(&db).unwrap();
        c.execute_batch("INSERT INTO users(id,username,display_name,pass_hash,created) VALUES('u','bob','Bob','x',0);
            INSERT INTO projects(id,name,owner_id,created) VALUES('p','P','u',0),('q','Q','u',0);
            INSERT INTO tasks(id,project_id,title,created_by,created,updated) VALUES('b','p','second','u',2,2),('a','p','first','u',1,1),('c','q','other','u',5,5);").unwrap();
        drop(c);
        let c = crate::open_db(&db).unwrap(); // reopening numbers them
        let n = |id: &str| c.query_row("SELECT num FROM tasks WHERE id=?1", [id], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!((n("a"), n("b"), n("c")), (1, 2, 1));
        assert_eq!(crate::next_task_num(&c, "p").unwrap(), 3);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn stamps() {
        assert_eq!(stamp(UNIX_EPOCH), "1970-01-01_0000Z");
        assert_eq!(stamp(UNIX_EPOCH + Duration::from_secs(1_796_011_920)), "2026-11-30_0412Z");
        assert_eq!(stamp(UNIX_EPOCH + Duration::from_secs(951_782_400)), "2000-02-29_0000Z");
        assert_eq!(weekday_date(1_796_011_920 / 86_400 - 1), "Sun, Nov 29");
    }

    #[test]
    fn kinds() {
        assert_eq!(Kind::of("devtime-2026-11-30_0412Z-daily.db"), Some(Kind::Daily));
        assert_eq!(Kind::of("devtime-2026-11-30_0412Z-before-restore.db"), Some(Kind::BeforeRestore));
        assert_eq!(Kind::of("devtime-2026-11-30_0412Z2-manual.db"), Some(Kind::Manual));
        assert_eq!(Kind::of("devtime.db"), None);
        assert_eq!(Kind::of("notes.txt"), None);
    }

    #[test]
    fn backup_restore_roundtrip() {
        let d = std::env::temp_dir().join(format!("devtime-bk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let db = d.join("devtime.db");
        let c = crate::open_db(&db).unwrap();
        c.execute("INSERT INTO users (id, username, display_name, pass_hash, is_admin, created) VALUES ('u1','bob','Bob','x',1,0)", []).unwrap();
        let b = make(&db, Kind::Manual).unwrap();
        c.execute("DELETE FROM users", []).unwrap();
        drop(c);
        // Prune keeps only 5 manual backups.
        for _ in 0..7 {
            make(&db, Kind::Manual).unwrap();
        }
        assert_eq!(list(&db).iter().filter(|x| x.kind == "manual").count(), 5);
        assert!(path_of(&db, "../devtime.db").is_err());
        let first = list(&db).into_iter().filter(|x| x.kind == "manual").last().unwrap();
        assert_ne!(first.name, b.name, "oldest was pruned");
        // Restore a backup that still has the user... the oldest kept one was made after the delete,
        // so make a fresh one with data to test restore properly.
        let c = Connection::open(&db).unwrap();
        c.execute("INSERT INTO users (id, username, display_name, pass_hash, is_admin, created) VALUES ('u2','jacob','Jacob','x',0,0)", []).unwrap();
        drop(c);
        let with_jacob = make(&db, Kind::Manual).unwrap();
        let c = Connection::open(&db).unwrap();
        c.execute("DELETE FROM users", []).unwrap();
        drop(c);
        restore(&db, &with_jacob.name).unwrap();
        let c = Connection::open(&db).unwrap();
        let n: i64 = c.query_row("SELECT count(*) FROM users WHERE username='jacob'", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        assert_eq!(list(&db).iter().filter(|x| x.kind == "before-restore").count(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }
}
