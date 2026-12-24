//! Shows the desktop notifications `notifications.rs` decides on. Clicking
//! one focuses the window and asks the frontend to open the thread, or
//! Settings (`notification://open`).
//!
//! They go through `notify-rust` directly, not `tauri-plugin-notification`:
//! the plugin drops click actions on desktop, and `notify-rust` (which the
//! plugin wraps) reports them on all three platforms.

use crate::ipc_guard::MAIN;
use ai_leash_core::notifications::{Notification, Notifier, Target};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, UserAttentionType};

pub struct OsNotifier(pub AppHandle);

impl Notifier for OsNotifier {
    fn show(&self, notification: Notification) {
        let app = self.0.clone();
        if notification.attention {
            if let Some(window) = main_window(&app) {
                let _ = window.request_user_attention(Some(UserAttentionType::Informational));
            }
        }
        // On a thread of its own: it waits for a click.
        std::thread::spawn(move || show_and_wait(&app, notification));
    }
}

/// Ends any taskbar attention request, once the window has focus.
pub fn clear_attention(app: &AppHandle) {
    if let Some(window) = main_window(app) {
        let _ = window.request_user_attention(None);
    }
}

fn show_and_wait(app: &AppHandle, notification: Notification) {
    let mut shown = notify_rust::Notification::new();
    shown.summary(&notification.title).body(&notification.body);
    configure(app, &mut shown, notification.sound);
    let handle = match shown.show() {
        Ok(handle) => handle,
        Err(e) => {
            eprintln!("[notifications] couldn't show a notification: {e}");
            return;
        }
    };
    handle.wait_for_action(|action| {
        if action == "default" {
            open(app, &notification.opens);
        }
    });
}

/// The app's window. Not from `webview_windows()`, which leaves out a window
/// with a second webview in it: ours, while a Browser tab is open.
#[cfg(target_os = "linux")]
fn main_window(app: &AppHandle) -> Option<tauri::Window> {
    app.get_window(MAIN)
}

#[cfg(not(target_os = "linux"))]
fn main_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    app.get_webview_window(MAIN)
}

/// Brings the window up and asks the frontend to open `target`.
fn open(app: &AppHandle, target: &Target) {
    if let Some(window) = main_window(app) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    let payload = match target {
        Target::Thread(id) => json!({ "threadId": id }),
        Target::Connectivity => json!({ "settingsPanel": "connectivity" }),
    };
    let _ = app.emit("notification://open", payload);
}

#[cfg(all(unix, not(target_os = "macos")))]
fn configure(_app: &AppHandle, n: &mut notify_rust::Notification, sound: bool) {
    // XDG servers only report a click on the body as the "default" action
    // when the notification offers one; most don't draw it as a button.
    // The bundles install the app icon under the binary's name.
    n.appname("AI Leash")
        .icon("ai-leash")
        .action("default", "Open");
    if sound {
        n.sound_name("message-new-instant");
    } else {
        n.hint(notify_rust::Hint::SuppressSound(true));
    }
}

#[cfg(target_os = "macos")]
fn configure(app: &AppHandle, n: &mut notify_rust::Notification, sound: bool) {
    use std::sync::Once;
    static APP: Once = Once::new();
    APP.call_once(|| {
        // Unbundled dev builds have no bundle of their own to post as.
        let id = if tauri::is_dev() {
            "com.apple.Terminal".to_string()
        } else {
            app.config().identifier.clone()
        };
        let _ = notify_rust::set_application(&id);
    });
    if sound {
        n.sound_name("default");
    }
}

#[cfg(target_os = "windows")]
fn configure(app: &AppHandle, n: &mut notify_rust::Notification, sound: bool) {
    // The installer registers the app under its identifier; a dev build
    // isn't registered, so its toasts show as PowerShell's.
    if !tauri::is_dev() {
        n.app_id(&app.config().identifier);
    }
    n.sound_name(if sound { "Default" } else { "None" });
}
