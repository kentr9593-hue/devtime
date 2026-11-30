// Prevents an extra console window on Windows in release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().any(|a| a == "--check-idle") {
        return devtime_lib::check_idle();
    }
    if std::env::args().any(|a| a == "--uninstall") {
        return devtime_lib::uninstall_cli();
    }
    devtime_lib::run()
}
