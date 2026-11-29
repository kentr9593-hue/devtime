// Prevents an extra console window on Windows in release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().any(|a| a == "--check-idle") {
        return devtime_lib::check_idle();
    }
    devtime_lib::run()
}
