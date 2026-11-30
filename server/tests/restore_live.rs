// A live server with an idle keep-alive client must release the database on shutdown,
// so a backup can be restored and the server restarted with the restored data.
use std::io::{Read, Write};
use std::time::{Duration, Instant};

#[tokio::test(flavor = "multi_thread")]
async fn restore_while_clients_connected() {
    let dir = std::env::temp_dir().join(format!("devtime-live-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let db = dir.join("devtime.db");

    let start = |db: std::path::PathBuf| async move {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        let (tx, rx) = tokio::sync::oneshot::channel::<()>();
        let h = tokio::spawn(devtime_server::serve_until(l, db, true, async move { let _ = rx.await; }));
        (port, tx, h)
    };
    let (port, stop, task) = start(db.clone()).await;

    // Register a user through the API, keeping the connection open afterwards (keep-alive).
    let body = r#"{"username":"bob","password":"hunter22","display_name":"Bob"}"#;
    let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
    write!(s, "POST /api/register HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: keep-alive\r\n\r\n{body}", body.len()).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let mut buf = [0u8; 4096];
    let n = s.read(&mut buf).unwrap();
    let resp = String::from_utf8_lossy(&buf[..n]).to_string();
    assert!(resp.starts_with("HTTP/1.1 200"), "{resp}");

    // Back up (with Bob), then wipe users, then restore while the client is still connected.
    tokio::time::sleep(Duration::from_millis(100)).await;
    let b = devtime_server::backup::make(&db, devtime_server::backup::Kind::Manual).unwrap();
    {
        let c = rusqlite::Connection::open(&db).unwrap();
        c.execute_batch("PRAGMA foreign_keys=OFF; DELETE FROM tokens; DELETE FROM users;").unwrap();
    }
    let t0 = Instant::now();
    stop.send(()).unwrap();
    task.await.unwrap().unwrap();
    assert!(t0.elapsed() < Duration::from_secs(3), "server took {:?} to release the db", t0.elapsed());

    devtime_server::backup::restore(&db, &b.name).unwrap();
    let (port2, stop2, task2) = start(db.clone()).await;
    let mut s2 = std::net::TcpStream::connect(("127.0.0.1", port2)).unwrap();
    let body = r#"{"username":"bob","password":"hunter22"}"#;
    write!(s2, "POST /api/login HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
    let mut out = String::new();
    s2.read_to_string(&mut out).unwrap();
    assert!(out.starts_with("HTTP/1.1 200"), "login after restore failed: {out}");
    stop2.send(()).unwrap();
    task2.await.unwrap().unwrap();
    let _ = std::fs::remove_dir_all(&dir);
}
