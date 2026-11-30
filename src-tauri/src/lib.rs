mod capture;
mod clips;
mod focus;
mod folders;
mod host;
mod idle;
mod migrate;
mod obs;
mod recordings;
mod scan;
mod screentime;
mod system;
mod timelapse;
mod tray;
mod uninstall;
mod unity;
mod update;

use tray::{show, STARTUP_TOGGLE};

use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, WindowEvent, Wry};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;


/// The app's own data folder (database, clips, timelapse, Unity bridge file).
pub(crate) fn data_dir(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_data_dir().ok()
}

// ---------- uninstall ----------
#[derive(Serialize)]
struct UninstallPreview {
    /// Every Logbook file/folder that would be deleted.
    paths: Vec<String>,
    /// The source-code folder, if Logbook was built from source (only deleted when asked).
    code_folder: Option<String>,
    hyprland_lines: bool,
}

#[tauri::command]
fn uninstall_preview() -> UninstallPreview {
    UninstallPreview {
        paths: uninstall::targets(false).iter().map(|p| p.display().to_string()).collect(),
        code_folder: uninstall::code_folder().map(|p| p.display().to_string()),
        hyprland_lines: uninstall::has_hyprland_lines(),
    }
}

/// Remove Logbook completely, then quit. The UI saves and uploads the running session first.
#[tauri::command]
fn uninstall_app(app: AppHandle, include_code: bool) -> Result<(), String> {
    let _ = app.autolaunch().disable();
    uninstall::run(include_code)?;
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        app.exit(0);
    });
    Ok(())
}


// ---------- unity ----------
#[tauri::command]
fn unity_status() -> unity::Status {
    unity::status()
}


/// `devtime --uninstall`: remove Logbook and everything it saved (asks first).
pub fn uninstall_cli() {
    uninstall::cli();
}

/// `devtime --check-idle`: prints what idle/focus detection sees for 30 seconds (for troubleshooting).
pub fn check_idle() {
    println!("idle method:  {}", idle::method().unwrap_or_else(|| "none".into()));
    println!("focus method: {}", focus::method().unwrap_or_else(|| "none".into()));
    for _ in 0..30 {
        let i = idle::seconds();
        println!("idle: {:>8}   focused app: {}", i.map(|s| format!("{s:.1}s")).unwrap_or_else(|| "n/a".into()), focus::active_app().unwrap_or_else(|| "n/a".into()));
        std::thread::sleep(Duration::from_secs(1));
    }
}

// ---------- app ----------
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let start_hidden = args.iter().any(|a| a == "--hidden" || a == "--toggle" || a == "--clip" || a == "--marker" || a == "--marker-note");
    if args.iter().any(|a| a == "--toggle") {
        STARTUP_TOGGLE.store(true, Ordering::SeqCst);
    }

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _| {
            // A second `devtime` launch: `--toggle` starts/stops the timer, anything else shows the window.
            if argv.iter().any(|a| a == "--toggle") {
                if let Err(e) = app.emit("tray-action", "toggle".to_string()) {
                    eprintln!("devtime: couldn't pass --toggle to the window: {e}");
                }
            } else if let Some(flag) = ["--clip", "--marker", "--marker-note"].into_iter().find(|f| argv.iter().any(|a| a == f)) {
                let _ = app.emit("tray-action", flag.trim_start_matches('-').to_string());
            } else if !argv.iter().any(|a| a == "--hidden") {
                show(app);
            }
        }))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        let action = tray::KEYS.lock().unwrap().iter().find(|(k, _)| k == shortcut).map(|(_, a)| *a);
                        if let Some(action) = action {
                            let _ = app.emit("tray-action", action.to_string());
                        }
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            system::http_request,
            system::platform_info,
            system::open_url,
            system::idle_seconds,
            system::active_app,
            tray::set_tray_title,
            tray::set_tray_state,
            tray::show_window,
            host::host_status,
            host::host_start,
            update::check_update,
            folders::folder_info,
            folders::scan_todos,
            folders::design_pages,
            folders::stale_exports,
            capture::timelapse_status,
            capture::timelapse_capture,
            capture::timelapse_days,
            capture::timelapse_make_video,
            capture::timelapse_delete,
            capture::timelapse_open,
            folders::board_find,
            folders::board_read,
            folders::board_write,
            folders::git_branch,
            update::run_update,
            host::backups_list,
            host::backup_now,
            host::backup_restore,
            host::backups_open_folder,
            tray::quit_app,
            tray::take_startup_toggle,
            tray::set_hotkeys,
            capture::clip_status,
            capture::clip_start,
            capture::clip_stop,
            capture::clip_save,
            capture::clip_list,
            capture::clip_export,
            capture::clip_delete,
            capture::clip_duration,
            capture::clip_open,
            capture::clip_post,
            capture::card_save,
            capture::card_open,
            capture::card_post,
            obs::obs_status,
            obs::obs_connect,
            screentime::screentime_set,
            screentime::screentime_days,
            screentime::screentime_clear,
            recordings::marker_drop,
            recordings::marker_pending,
            recordings::recording_list,
            recordings::recording_start,
            recordings::recording_stop,
            recordings::recording_toggle,
            recordings::marker_update,
            recordings::marker_delete,
            recordings::recording_delete,
            recordings::recording_open_folder,
            recordings::marker_image,
            unity_status,
            system::autostart_get,
            system::autostart_set,
            uninstall_preview,
            uninstall_app,
            system::notify
        ])
        .setup(move |app| {
            let menu = tray::build_menu(app.handle(), None)?;
            TrayIconBuilder::with_id("main")
                .icon(tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?)
                .icon_as_template(cfg!(target_os = "macos"))
                .tooltip("Logbook")
                .menu(&menu)
                // Clicking the icon/timer opens the menu (start/stop, category, task, auto tracking).
                .show_menu_on_left_click(true)
                .on_menu_event(|app, e| tray::on_menu(app, e.id.as_ref()))
                .build(app)?;
            if let Some(dir) = data_dir(app.handle()) {
                tauri::async_runtime::spawn(unity::run(app.handle().clone(), dir));
            }
            let handle = app.handle().clone();
            std::thread::spawn(move || migrate::run_once(&handle));
            if !start_hidden {
                show(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window hides it so tracking keeps running; quit from the tray.
            // (The marker label box really closes.)
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Logbook");

    app.run(|app, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            show(app);
        }
        if let tauri::RunEvent::Exit = event {
            screentime::flush_pending(app);
            clips::stop();
            unity::cleanup();
        }
        let _ = (app, event);
    });
}
