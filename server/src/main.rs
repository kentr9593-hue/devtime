use std::net::SocketAddr;
use std::path::PathBuf;

const HELP: &str = "devtime-server — sync server for the Devtime tracker

USAGE: devtime-server [--port 7420] [--data ./devtime-data] [--closed] [--any-network]

  --port N        port to listen on (default 7420)
  --data DIR      folder for the database (default ./devtime-data)
  --closed        only allow the first account to sign up; add others later by reopening
  --any-network   accept connections from every network, not just this computer and Tailscale
";

#[tokio::main]
async fn main() {
    let mut port: u16 = 7420;
    let mut data = PathBuf::from("devtime-data");
    let mut open = true;
    let mut any_network = false;
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--port" => port = args.next().and_then(|v| v.parse().ok()).expect("--port needs a number"),
            "--data" => data = PathBuf::from(args.next().expect("--data needs a folder")),
            "--closed" => open = false,
            "--any-network" => any_network = true,
            _ => {
                println!("{HELP}");
                return;
            }
        }
    }
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    println!("Devtime server on http://localhost:{port}  (data: {})", data.display());
    let cfg = devtime_server::Config { db_path: data.join("devtime.db"), addr, open_registration: open, any_network };
    if let Err(e) = devtime_server::run(cfg).await {
        eprintln!("server error: {e}");
        std::process::exit(1);
    }
}
