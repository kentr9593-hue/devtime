//! Host mode: the sync server running inside the app, and backups of its database.

use super::*;

// ---------- host mode: run the sync server inside the app ----------
pub(crate) struct Host {
    port: u16,
    task: tauri::async_runtime::JoinHandle<()>,
    /// Asks the server to close its connections and release the database.
    stop: Option<tokio::sync::oneshot::Sender<()>>,
}
pub(crate) static HOST: Mutex<Option<Host>> = Mutex::new(None);
pub(crate) static HOST_ERR: Mutex<Option<String>> = Mutex::new(None);

#[derive(Serialize)]
pub(crate) struct HostStatus {
    running: bool,
    port: Option<u16>,
    addresses: Vec<String>,
    data_dir: Option<String>,
    error: Option<String>,
}

pub(crate) fn addresses() -> Vec<String> {
    let mut v: Vec<String> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter(|i| !i.is_loopback())
        .filter_map(|i| match i.ip() {
            std::net::IpAddr::V4(ip) => Some(ip.to_string()),
            _ => None,
        })
        .collect();
    v.sort_by_key(|a| !a.starts_with("100.")); // Tailscale first
    v
}

pub(crate) fn status(app: &AppHandle) -> HostStatus {
    let h = HOST.lock().unwrap();
    let running = h.as_ref().map(|h| !h.task.inner().is_finished()).unwrap_or(false);
    HostStatus {
        running,
        port: h.as_ref().map(|h| h.port),
        addresses: addresses(),
        data_dir: data_dir(app).map(|d| d.display().to_string()),
        error: HOST_ERR.lock().unwrap().clone(),
    }
}

#[tauri::command]
pub fn host_status(app: AppHandle) -> HostStatus {
    status(&app)
}

#[tauri::command]
pub async fn host_start(app: AppHandle, port: u16) -> Result<HostStatus, String> {
    {
        let h = HOST.lock().unwrap();
        if let Some(cur) = h.as_ref() {
            if cur.port == port && !cur.task.inner().is_finished() {
                drop(h);
                return Ok(status(&app));
            }
        }
    }
    stop_host().await;
    let dir = data_dir(&app).ok_or("no app data folder")?;
    let db = dir.join("devtime.db");
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    // Give an aborted previous server a moment to release the port.
    let mut listener = None;
    for _ in 0..10 {
        match tokio::net::TcpListener::bind(addr).await {
            Ok(l) => {
                listener = Some(l);
                break;
            }
            Err(e) => {
                *HOST_ERR.lock().unwrap() = Some(format!("Port {port} is busy ({e}). Pick another port in Settings → Server."));
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        }
    }
    let Some(listener) = listener else { return Ok(status(&app)) };
    *HOST_ERR.lock().unwrap() = None;
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let task = tauri::async_runtime::spawn(async move {
        let shutdown = async move {
            let _ = stopped.await;
        };
        if let Err(e) = devtime_server::serve_until(listener, db, true, shutdown).await {
            *HOST_ERR.lock().unwrap() = Some(format!("Server stopped: {e}"));
        }
    });
    *HOST.lock().unwrap() = Some(Host { port, task, stop: Some(stop) });
    Ok(status(&app))
}

/// Stop the running server cleanly (waits up to 5 s for it to release the database). Returns its port.
pub(crate) async fn stop_host() -> Option<u16> {
    let old = HOST.lock().unwrap().take()?;
    let Host { port, task, stop } = old;
    if let Some(stop) = stop {
        let _ = stop.send(());
    }
    for _ in 0..50 {
        if task.inner().is_finished() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    if !task.inner().is_finished() {
        task.abort();
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    Some(port)
}


// ---------- host backups ----------
pub(crate) fn db_file(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    data_dir(app).map(|d| d.join("devtime.db")).ok_or_else(|| "no app data folder".into())
}

#[tauri::command]
pub fn backups_list(app: AppHandle) -> Result<Vec<devtime_server::backup::BackupInfo>, String> {
    Ok(devtime_server::backup::list(&db_file(&app)?))
}

#[tauri::command]
pub async fn backup_now(app: AppHandle) -> Result<devtime_server::backup::BackupInfo, String> {
    let db = db_file(&app)?;
    tauri::async_runtime::spawn_blocking(move || devtime_server::backup::make(&db, devtime_server::backup::Kind::Manual))
        .await
        .map_err(|e| e.to_string())?
}

/// Stop the server, put the backup in place (after saving a copy of the current data), start it again.
#[tauri::command]
pub async fn backup_restore(app: AppHandle, name: String) -> Result<HostStatus, String> {
    let db = db_file(&app)?;
    devtime_server::backup::path_of(&db, &name)?; // check before stopping anything
    let port = stop_host().await;
    let result = tauri::async_runtime::spawn_blocking(move || devtime_server::backup::restore(&db, &name)).await.map_err(|e| e.to_string())?;
    if let Some(port) = port {
        host_start(app.clone(), port).await?;
    }
    result.map(|_| status(&app))
}

#[tauri::command]
pub fn backups_open_folder(app: AppHandle) -> Result<(), String> {
    let dir = devtime_server::backup::dir(&db_file(&app)?);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    system::open_path(&dir)
}
