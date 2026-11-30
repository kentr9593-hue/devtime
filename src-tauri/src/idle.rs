//! "How long since the last keyboard/mouse input?" for each OS.

/// Human-readable name of the method used on this machine (shown in Settings).
pub fn method() -> Option<String> {
    imp::method()
}

/// Seconds since the last input, or None if this system can't tell us.
pub fn seconds() -> Option<f64> {
    imp::seconds()
}

#[cfg(target_os = "macos")]
mod imp {
    use std::process::Command;

    pub fn method() -> Option<String> {
        Some("macOS input idle timer (IOHIDSystem)".into())
    }

    /// `ioreg` reports HIDIdleTime in nanoseconds. No permissions needed.
    pub fn seconds() -> Option<f64> {
        let out = Command::new("/usr/sbin/ioreg").args(["-c", "IOHIDSystem"]).output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        let line = text.lines().find(|l| l.contains("\"HIDIdleTime\""))?;
        let n: f64 = line.split('=').nth(1)?.trim().parse().ok()?;
        Some(n / 1_000_000_000.0)
    }
}

#[cfg(target_os = "linux")]
mod imp {
    use std::process::Command;
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};

    /// Wayland reports "idle" once this much time has passed with no input.
    const NOTIFY_AFTER: Duration = Duration::from_secs(10);

    #[derive(Default)]
    struct WlState {
        supported: Option<bool>,
        idle_since: Option<Instant>,
    }
    fn wl() -> &'static Mutex<WlState> {
        static S: OnceLock<Mutex<WlState>> = OnceLock::new();
        S.get_or_init(|| {
            std::thread::spawn(|| {
                if let Err(e) = wayland::run() {
                    eprintln!("wayland idle detection unavailable: {e}");
                    if let Ok(mut s) = wl().lock() {
                        s.supported = Some(false);
                    }
                }
            });
            Mutex::new(WlState::default())
        })
    }

    fn is_wayland() -> bool {
        std::env::var_os("WAYLAND_DISPLAY").is_some()
    }

    pub fn method() -> Option<String> {
        if is_wayland() {
            match wl().lock().ok()?.supported {
                Some(false) => Some("Wayland idle protocol not offered by this compositor".into()),
                _ => Some("Wayland ext-idle-notify (Hyprland, Sway, KDE, GNOME 47+)".into()),
            }
        } else {
            Some("X11 via xprintidle".into())
        }
    }

    pub fn seconds() -> Option<f64> {
        if is_wayland() {
            let s = wl().lock().ok()?;
            if s.supported != Some(true) {
                return None;
            }
            return Some(match s.idle_since {
                Some(t) => t.elapsed().as_secs_f64(),
                None => 0.0,
            });
        }
        let out = Command::new("xprintidle").output().ok()?;
        let ms: f64 = String::from_utf8_lossy(&out.stdout).trim().parse().ok()?;
        Some(ms / 1000.0)
    }

    mod wayland {
        use super::{wl, NOTIFY_AFTER};
        use std::time::Instant;
        use wayland_client::globals::{registry_queue_init, GlobalListContents};
        use wayland_client::protocol::{wl_registry, wl_seat};
        use wayland_client::{Connection, Dispatch, QueueHandle};
        use wayland_protocols::ext::idle_notify::v1::client::ext_idle_notification_v1::{self, ExtIdleNotificationV1};
        use wayland_protocols::ext::idle_notify::v1::client::ext_idle_notifier_v1::ExtIdleNotifierV1;

        struct App;

        impl Dispatch<wl_registry::WlRegistry, GlobalListContents> for App {
            fn event(_: &mut Self, _: &wl_registry::WlRegistry, _: wl_registry::Event, _: &GlobalListContents, _: &Connection, _: &QueueHandle<Self>) {}
        }
        impl Dispatch<wl_seat::WlSeat, ()> for App {
            fn event(_: &mut Self, _: &wl_seat::WlSeat, _: wl_seat::Event, _: &(), _: &Connection, _: &QueueHandle<Self>) {}
        }
        impl Dispatch<ExtIdleNotifierV1, ()> for App {
            fn event(_: &mut Self, _: &ExtIdleNotifierV1, _: <ExtIdleNotifierV1 as wayland_client::Proxy>::Event, _: &(), _: &Connection, _: &QueueHandle<Self>) {}
        }
        impl Dispatch<ExtIdleNotificationV1, ()> for App {
            fn event(_: &mut Self, _: &ExtIdleNotificationV1, event: ext_idle_notification_v1::Event, _: &(), _: &Connection, _: &QueueHandle<Self>) {
                let mut s = wl().lock().unwrap();
                match event {
                    ext_idle_notification_v1::Event::Idled => s.idle_since = Some(Instant::now() - NOTIFY_AFTER),
                    ext_idle_notification_v1::Event::Resumed => s.idle_since = None,
                    _ => {}
                }
            }
        }

        pub fn run() -> Result<(), String> {
            let conn = Connection::connect_to_env().map_err(|e| e.to_string())?;
            let (globals, mut queue) = registry_queue_init::<App>(&conn).map_err(|e| e.to_string())?;
            let qh = queue.handle();
            let seat: wl_seat::WlSeat = globals.bind(&qh, 1..=7, ()).map_err(|e| format!("no seat: {e}"))?;
            let notifier: ExtIdleNotifierV1 = globals.bind(&qh, 1..=1, ()).map_err(|e| format!("ext_idle_notifier_v1 missing: {e}"))?;
            let _notification = notifier.get_idle_notification(NOTIFY_AFTER.as_millis() as u32, &seat, &qh, ());
            wl().lock().unwrap().supported = Some(true);
            let mut app = App;
            loop {
                queue.blocking_dispatch(&mut app).map_err(|e| e.to_string())?;
            }
        }
    }
}

#[cfg(target_os = "windows")]
mod imp {
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

    pub fn method() -> Option<String> {
        Some("Windows last input time (no permissions needed)".into())
    }

    pub fn seconds() -> Option<f64> {
        let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        // SAFETY: plain Win32 calls with a correctly sized struct.
        if unsafe { GetLastInputInfo(&mut info) } == 0 {
            return None;
        }
        let now = unsafe { GetTickCount() };
        Some(now.wrapping_sub(info.dwTime) as f64 / 1000.0)
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
mod imp {
    pub fn method() -> Option<String> {
        None
    }
    pub fn seconds() -> Option<f64> {
        None
    }
}
