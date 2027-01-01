use tokio::sync::watch;

use crate::state::SharedState;

#[cfg(windows)]
pub fn spawn_tray(state: SharedState, shutdown_tx: watch::Sender<bool>) {
    use std::thread;

    use tracing::{info, warn};
    use tray_icon::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
    use tray_icon::TrayIconBuilder;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, GetMessageW, TranslateMessage, MSG,
    };

    thread::spawn(move || {
        let cfg = state.get_config();
        let xeneon_url = format!("http://127.0.0.1:{}/xeneon", cfg.web_port);
        let fleetdock_url = cfg.fleetdock_url.clone();

        let menu = Menu::new();
        let item_xeneon = MenuItem::new(
            format!("Open Xeneon Dashboard (127.0.0.1:{})", cfg.web_port),
            true,
            None,
        );
        let item_fleetdock = MenuItem::new("Open FleetDock Live Tracker", true, None);
        let item_demo = MenuItem::new("Toggle Demo Mode", true, None);
        let item_quit = MenuItem::new("Quit FleetDock Companion", true, None);

        let _ = menu.append(&item_xeneon);
        let _ = menu.append(&item_fleetdock);
        let _ = menu.append(&PredefinedMenuItem::separator());
        let _ = menu.append(&item_demo);
        let _ = menu.append(&PredefinedMenuItem::separator());
        let _ = menu.append(&item_quit);

        let icon = build_fleetdock_rgba_icon();
        let _tray = match TrayIconBuilder::new()
            .with_menu(Box::new(menu))
            .with_tooltip("FleetDock Companion — Star Citizen Telemetry Bridge")
            .with_icon(icon)
            .build()
        {
            Ok(t) => {
                info!("Windows system tray icon initialized");
                t
            }
            Err(err) => {
                warn!("Could not create Windows system tray icon: {err}");
                return;
            }
        };

        let id_xeneon = item_xeneon.id().clone();
        let id_fleetdock = item_fleetdock.id().clone();
        let id_demo = item_demo.id().clone();
        let id_quit = item_quit.id().clone();

        let menu_channel = MenuEvent::receiver();

        // Spawn a lightweight watcher thread for menu clicks so the Win32 message loop stays responsive.
        let state_menu = state.clone();
        let shutdown_menu = shutdown_tx.clone();
        thread::spawn(move || {
            while let Ok(event) = menu_channel.recv() {
                if event.id == id_xeneon {
                    let _ = open::that(&xeneon_url);
                } else if event.id == id_fleetdock {
                    let _ = open::that(&fleetdock_url);
                } else if event.id == id_demo {
                    let mut next = state_menu.get_config();
                    next.demo_mode = !next.demo_mode;
                    state_menu.update_config(next);
                } else if event.id == id_quit {
                    let _ = shutdown_menu.send(true);
                    break;
                }
            }
        });

        // Win32 message pump required for tray icon menu events on Windows
        let mut msg: MSG = unsafe { std::mem::zeroed() };
        unsafe {
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    });
}

#[cfg(windows)]
fn build_fleetdock_rgba_icon() -> tray_icon::Icon {
    // 32x32 procedural FleetDock badge: Charcoal tile (#181A19), Steel border (#2D312E), Vermilion core (#C83224), Cream inner mark (#F4EFE6)
    let size = 32usize;
    let mut rgba = vec![0u8; size * size * 4];
    for y in 0..size {
        for x in 0..size {
            let idx = (y * size + x) * 4;
            let border = x < 2 || y < 2 || x >= size - 2 || y >= size - 2;
            let accent_bar = y >= 24 && y <= 27 && x >= 5 && x <= 26;
            let chevron = (x >= 7 && x <= 11 && y >= 6 && y <= 21)
                || (y >= 6 && y <= 10 && x >= 7 && x <= 24)
                || (y >= 13 && y <= 16 && x >= 7 && x <= 20);

            let (r, g, b, a) = if accent_bar {
                (0xC8, 0x32, 0x24, 0xFF) // fd-vermilion
            } else if chevron {
                (0xF4, 0xEF, 0xE6, 0xFF) // fd-cream
            } else if border {
                (0x45, 0x4D, 0x32, 0xFF) // fd-olive
            } else {
                (0x18, 0x1A, 0x19, 0xFF) // fd-charcoal
            };

            rgba[idx] = r;
            rgba[idx + 1] = g;
            rgba[idx + 2] = b;
            rgba[idx + 3] = a;
        }
    }
    tray_icon::Icon::from_rgba(rgba, size as u32, size as u32).expect("valid RGBA icon")
}

#[cfg(not(windows))]
pub fn spawn_tray(_state: SharedState, _shutdown_tx: watch::Sender<bool>) {}
