//! Desktop notifications when a chat needs the user or finishes (Task 134).
//! See `docs/features/notifications.md`.
//!
//! Driven from the backend, where every trigger already passes through one
//! place, so it works for every chat, on screen or not, native or ACP:
//!
//! - **Turn ended**: `on_turn_end`, from `chat::agent_loop`'s and
//!   `acp::process`'s turn ends, after `board::messaging::on_turn_end`.
//! - **Permission**: `on_permission`, from `tools::permissions`, the one
//!   path every native and ACP permission request takes.
//! - **Ask**: `on_ask`, from `acp::elicitation`'s form requests.
//!
//! Nothing is sent for a chat the user is looking at: the window is focused
//! and the frontend reported the chat as on screen (`set_visible_chats`).
//! Clicking a notification focuses the window and asks the frontend to open
//! the chat (`notification://open`).
//!
//! Notifications go through `notify-rust` directly, not
//! `tauri-plugin-notification`: the plugin drops click actions on desktop,
//! and `notify-rust` (which the plugin wraps) reports them on all three
//! platforms.

use crate::db;
use crate::preferences::Preferences;
use crate::state::AppState;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State, UserAttentionType};

/// What a notification is for. Each has its own toggle in Settings.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Trigger {
    Complete,
    Ask,
    Permission,
    Error,
}

impl Trigger {
    fn enabled(self, prefs: &Preferences) -> bool {
        prefs.notifications_enabled
            && match self {
                Trigger::Complete => prefs.notify_on_complete,
                Trigger::Ask => prefs.notify_on_ask,
                Trigger::Permission => prefs.notify_on_permission,
                Trigger::Error => prefs.notify_on_error,
            }
    }

    /// Asks and permissions block the agent until answered.
    fn blocks(self) -> bool {
        matches!(self, Trigger::Ask | Trigger::Permission)
    }
}

/// How a turn ended, for `on_turn_end`.
#[derive(Debug)]
pub enum TurnOutcome {
    Completed,
    /// The user stopped it; they know.
    Cancelled,
    Failed(String),
    /// A failure `acp::rate_limit` recognised as a usage limit.
    RateLimited(String),
}

/// A burst of the same event on one chat (several permission requests in a
/// row, a retry failing straight away) makes one notification, not several.
const COALESCE: Duration = Duration::from_secs(5);
const SNIPPET_CHARS: usize = 140;

/// In-memory, in `AppState::notifications`.
pub struct NotificationState {
    /// Whether the app's window has focus (`RunEvent::WindowEvent`).
    focused: AtomicBool,
    /// Conversations the frontend shows right now: the centre tab's chat and
    /// the side panel's, when they're chats.
    visible: Mutex<HashSet<String>>,
    /// Last notification per (conversation, trigger), for `COALESCE`.
    last: Mutex<HashMap<(String, Trigger), Instant>>,
}

impl Default for NotificationState {
    fn default() -> Self {
        Self {
            focused: AtomicBool::new(true),
            visible: Mutex::default(),
            last: Mutex::default(),
        }
    }
}

impl NotificationState {
    fn on_screen(&self, conversation_id: &str) -> bool {
        self.focused.load(Ordering::Relaxed)
            && self.visible.lock().unwrap().contains(conversation_id)
    }

    /// Records a notification for `key` at `now`, or `false` if one went
    /// within `COALESCE`.
    fn claim(&self, key: (String, Trigger), now: Instant) -> bool {
        let mut last = self.last.lock().unwrap();
        last.retain(|_, at| now.duration_since(*at) < COALESCE);
        if last.contains_key(&key) {
            return false;
        }
        last.insert(key, now);
        true
    }
}

/// The frontend reports which conversations are on screen whenever that
/// changes (`useVisibleChatsReporter`).
#[tauri::command]
pub fn set_visible_chats(state: State<AppState>, ids: Vec<String>) {
    *state.notifications.visible.lock().unwrap() = ids.into_iter().collect();
}

/// The window gained or lost focus. Gaining it ends any taskbar attention
/// request.
pub fn set_focused(app: &AppHandle, focused: bool) {
    let state = app.state::<AppState>();
    state
        .notifications
        .focused
        .store(focused, Ordering::Relaxed);
    if focused {
        if let Some(window) = main_window(app) {
            let _ = window.request_user_attention(None);
        }
    }
}

/// A turn on `session_id` ended. `continues` is whether another turn
/// started straight away on it (a queued message, a board message), in
/// which case only a failure is worth saying.
pub fn on_turn_end(app: &AppHandle, session_id: &str, outcome: TurnOutcome, continues: bool) {
    let state = app.state::<AppState>();
    let Some(conversation) = db::get_conversation(&state.db, session_id) else {
        return;
    };
    // A sub-agent's result goes to its parent, whose own turn end is what
    // matters.
    if conversation.role.as_deref() == Some("sub-agent") {
        return;
    }
    let task = db::task_for_conversation(&state.db, session_id);
    let (trigger, reason) = match outcome {
        TurnOutcome::Cancelled => return,
        TurnOutcome::Failed(message) => (Trigger::Error, with_snippet("Turn failed", &message)),
        TurnOutcome::RateLimited(message) => {
            (Trigger::Error, with_snippet("Hit a rate limit", &message))
        }
        TurnOutcome::Completed => {
            if continues {
                return;
            }
            let in_review = task.as_ref().is_some_and(|t| t.status == "review");
            // A task the project chat follows reports to it; the project
            // chat's own turn end is the one to hear about. Unless it's
            // done and waiting for the user's review.
            if task.as_ref().is_some_and(|t| t.engaged_with_project) && !in_review {
                return;
            }
            let reply = db::load_messages(&state.db, session_id)
                .into_iter()
                .rev()
                .find(|m| m.role == "assistant" && !m.content.trim().is_empty())
                .map(|m| m.content)
                .unwrap_or_default();
            let label = if in_review {
                "Ready for review"
            } else {
                "Finished"
            };
            (Trigger::Complete, with_snippet(label, &reply))
        }
    };
    notify(app, session_id, trigger, reason);
}

/// A tool call on `session_id` (or a sub-agent of it) is waiting for
/// approval. `title` is the request's own title ("Run command", a tool
/// name).
pub fn on_permission(app: &AppHandle, session_id: &str, title: &str, detail: &str) {
    let reason = with_snippet(&format!("Needs permission: {title}"), detail);
    notify(app, session_id, Trigger::Permission, reason);
}

/// The agent on `session_id` asked the user a question (an elicitation).
pub fn on_ask(app: &AppHandle, session_id: &str, message: &str) {
    notify(
        app,
        session_id,
        Trigger::Ask,
        with_snippet("Asked a question", message),
    );
}

/// The conversation the user answers `session_id` in: a sub-agent's
/// requests are shown in its parent's chat.
fn top_level(state: &AppState, session_id: &str) -> String {
    state
        .sub_agent_parents
        .lock()
        .unwrap()
        .get(session_id)
        .cloned()
        .unwrap_or_else(|| session_id.to_string())
}

fn notify(app: &AppHandle, session_id: &str, trigger: Trigger, body: String) {
    let state = app.state::<AppState>();
    let prefs = state.preferences.lock().unwrap().clone();
    if !trigger.enabled(&prefs) {
        return;
    }
    let target = top_level(&state, session_id);
    if state.notifications.on_screen(&target) {
        return;
    }
    if !state
        .notifications
        .claim((target.clone(), trigger), Instant::now())
    {
        return;
    }
    let title = chat_title(&state, &target);
    if prefs.notify_attention && trigger.blocks() {
        if let Some(window) = main_window(app) {
            let _ = window.request_user_attention(Some(UserAttentionType::Informational));
        }
    }
    show(app, target, title, body, prefs.notification_sound);
}

/// "Task 12: Fix the build" for a task chat, else the chat's title, else
/// its project's folder name.
fn chat_title(state: &AppState, conversation_id: &str) -> String {
    if let Some(task) = db::task_for_conversation(&state.db, conversation_id) {
        return format!("Task {}: {}", task.number, task.title);
    }
    let conversation = db::get_conversation(&state.db, conversation_id);
    let project = conversation.as_ref().and_then(|c| {
        std::path::Path::new(&c.project_root)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
    });
    match conversation {
        Some(c) if c.role.as_deref() == Some("project") => {
            format!("{} board", project.unwrap_or_default())
                .trim()
                .to_string()
        }
        Some(c) => c
            .title
            .filter(|t| !t.trim().is_empty())
            .or(project)
            .unwrap_or_else(|| "New chat".into()),
        None => "AI Leash".into(),
    }
}

/// `label`, then the first line-ish of `text` collapsed to one line.
fn with_snippet(label: &str, text: &str) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.is_empty() {
        return label.to_string();
    }
    let snippet = if flat.chars().count() > SNIPPET_CHARS {
        let cut: String = flat.chars().take(SNIPPET_CHARS).collect();
        format!("{}…", cut.trim_end())
    } else {
        flat
    };
    format!("{label}\n{snippet}")
}

fn main_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    app.webview_windows().into_values().next()
}

/// Brings the window up and asks the frontend to open `conversation_id`.
fn open_chat(app: &AppHandle, conversation_id: &str) {
    if let Some(window) = main_window(app) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = app.emit(
        "notification://open",
        json!({ "conversationId": conversation_id }),
    );
}

/// Shows the notification and waits, on a thread of its own, for a click.
fn show(app: &AppHandle, conversation_id: String, title: String, body: String, sound: bool) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut notification = notify_rust::Notification::new();
        notification.summary(&title).body(&body);
        configure(&app, &mut notification, sound);
        let handle = match notification.show() {
            Ok(handle) => handle,
            Err(e) => {
                eprintln!("[notifications] couldn't show a notification: {e}");
                return;
            }
        };
        handle.wait_for_action(|action| {
            if action == "default" {
                open_chat(&app, &conversation_id);
            }
        });
    });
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_burst_on_one_chat_makes_one_notification() {
        let state = NotificationState::default();
        let t0 = Instant::now();
        let key = ("c1".to_string(), Trigger::Permission);
        assert!(state.claim(key.clone(), t0));
        assert!(!state.claim(key.clone(), t0 + Duration::from_secs(1)));
        // Another chat, or another trigger on the same chat, still goes.
        assert!(state.claim(("c2".to_string(), Trigger::Permission), t0));
        assert!(state.claim(("c1".to_string(), Trigger::Complete), t0));
        // And the same one again once the window has passed.
        assert!(state.claim(key, t0 + COALESCE + Duration::from_secs(1)));
    }

    #[test]
    fn on_screen_needs_focus_and_the_chat_shown() {
        let state = NotificationState::default();
        state.visible.lock().unwrap().insert("c1".into());
        assert!(state.on_screen("c1"));
        assert!(!state.on_screen("c2"));
        state.focused.store(false, Ordering::Relaxed);
        assert!(!state.on_screen("c1"));
    }

    #[test]
    fn snippets_are_one_short_line() {
        assert_eq!(with_snippet("Finished", "  "), "Finished");
        assert_eq!(
            with_snippet("Finished", "Done.\n\nAll  tests pass."),
            "Finished\nDone. All tests pass."
        );
        let long = "word ".repeat(100);
        let body = with_snippet("Finished", &long);
        let snippet = body.lines().nth(1).unwrap();
        assert!(snippet.ends_with('…'));
        assert!(snippet.chars().count() <= SNIPPET_CHARS + 1);
    }

    #[test]
    fn toggles_gate_each_trigger_and_the_master_switch_all() {
        let mut prefs = Preferences::default();
        assert!(Trigger::Complete.enabled(&prefs));
        assert!(Trigger::Ask.enabled(&prefs));
        assert!(Trigger::Permission.enabled(&prefs));
        prefs.notify_on_complete = false;
        assert!(!Trigger::Complete.enabled(&prefs));
        prefs.notify_on_error = true;
        assert!(Trigger::Error.enabled(&prefs));
        prefs.notifications_enabled = false;
        assert!(!Trigger::Error.enabled(&prefs));
        assert!(!Trigger::Ask.enabled(&prefs));
    }
}
