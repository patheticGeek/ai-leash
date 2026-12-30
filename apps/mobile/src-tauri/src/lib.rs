//! AI Leash on the phone: a thin Tauri shell around the frontend. It runs no
//! agents and holds no data. The connection to the desktop, notifications and
//! the takeover are the `host-link` plugin's (Kotlin, `plugins/host-link`).
//!
//! What's here is the windows. Android decides which activity starts: the
//! launcher opens `MainActivity`, a waiting prompt opens `TakeoverActivity`,
//! either one first or while the other is up. Each gets its own webview, all
//! with the same page, which asks `screen_role` what to show.

use std::sync::atomic::{AtomicU32, Ordering};
use tauri::{AppHandle, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

static NEXT_SCREEN: AtomicU32 = AtomicU32::new(1);

/// "takeover" in `TakeoverActivity`, else "main".
#[tauri::command]
fn screen_role(window: WebviewWindow) -> &'static str {
    #[cfg(target_os = "android")]
    if window
        .activity_name()
        .is_ok_and(|name| name.ends_with("TakeoverActivity"))
    {
        return "takeover";
    }
    let _ = window;
    "main"
}

/// A build from source (`tauri android dev`, or `build --debug`) rather than a
/// release: it shows a Dev badge and never asks to be updated.
#[tauri::command]
fn is_dev_build() -> bool {
    cfg!(debug_assertions)
}

/// A webview for an activity Android started. Labels aren't reused: the old
/// window may still be closing when its activity is started again.
fn open_screen(app: &AppHandle, _activity_id: Option<i32>) -> tauri::Result<()> {
    let label = format!("screen-{}", NEXT_SCREEN.fetch_add(1, Ordering::Relaxed));
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::default());
    #[cfg(target_os = "android")]
    let builder = match _activity_id {
        Some(id) => builder.activity_id(id),
        None => builder,
    };
    builder.build()?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_host_link::init())
        .invoke_handler(tauri::generate_handler![screen_role, is_dev_build])
        .setup(|app| {
            open_screen(app.handle(), None)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to start AI Leash")
        .run(|_app, _event| {
            #[cfg(target_os = "android")]
            match _event {
                // The last activity closed. The service still holds the
                // connection in this process, so the process stays.
                tauri::RunEvent::ExitRequested {
                    api, code: None, ..
                } => api.prevent_exit(),
                tauri::RunEvent::ActivityRequested { activity_id, .. } => {
                    if let Err(e) = open_screen(_app, Some(activity_id)) {
                        eprintln!("no window for the activity: {e}");
                    }
                }
                _ => {}
            }
        });
}
