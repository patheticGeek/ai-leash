//! Desktop notifications when a thread needs the user or finishes (Task 134).
//! See `docs/features/notifications.md`.
//!
//! Driven from the backend, where every trigger already passes through one
//! place, so it works for every thread, on screen or not, native or ACP:
//!
//! - **Turn ended**: `on_turn_end`, from `thread::agent_loop`'s and
//!   `acp::process`'s turn ends, after `board::messaging::on_turn_end`.
//! - **Permission**: `on_permission`, from `tools::permissions`, the one
//!   path every native and ACP permission request takes.
//! - **Ask**: `on_ask`, from `acp::elicitation`'s form requests.
//!
//! Nothing is sent for a thread the user is looking at: the window is focused
//! and the frontend reported the thread as on screen (`set_visible_threads`).
//! Clicking a notification focuses the window and asks the frontend to open
//! the thread (`notification://open`). A notification closes once it's
//! dealt with (where the platform lets it): its requests answered
//! (`Waiting`), the next turn started (`on_turn_start`) or its thread on
//! screen.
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
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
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
    Failed,
    /// A failure `acp::rate_limit` recognised as a usage limit.
    RateLimited,
    /// A built-in agent ran out of iterations and waits for Continue.
    IterationLimit,
}

/// A burst of turn ends on one thread (a retry failing straight away) makes
/// one notification, not several. Questions and approvals merge while one is
/// still waiting instead (`Waiting`).
const COALESCE: Duration = Duration::from_secs(5);
/// A permission request's title can be a whole command.
const TITLE_CHARS: usize = 60;

/// In-memory, in `AppState::notifications`.
pub struct NotificationState {
    /// Whether the app's window has focus (`RunEvent::WindowEvent`).
    focused: AtomicBool,
    /// Threads the frontend shows right now: the centre tab's thread and
    /// the side panel's, when they're threads.
    visible: Mutex<HashSet<String>>,
    /// Last turn-end notification per (thread, trigger), for `COALESCE`.
    last: Mutex<HashMap<Key, Instant>>,
    /// Questions and approvals still waiting per (thread, trigger)
    /// (`Waiting`): only the first raises a notification.
    waiting: Mutex<HashMap<Key, usize>>,
    /// The notification up per (thread, trigger), to close once it's dealt
    /// with (`dismiss`).
    shown: Shown<Handle>,
}

/// A notification's thread (top-level) and trigger.
type Key = (String, Trigger);

/// What closes a shown notification. Only the freedesktop servers let
/// notify-rust close one; elsewhere a notification stays until the user
/// dismisses it.
#[cfg(all(unix, not(target_os = "macos")))]
type Handle = Arc<notify_rust::NotificationHandle>;
#[cfg(not(all(unix, not(target_os = "macos"))))]
type Handle = Arc<()>;

/// The notifications `notify` put up, by key, each with a `seq` telling it
/// from a later one for the same key and its handle, `None` until `show`'s
/// thread has it. Generic over the handle for the tests.
struct Shown<H> {
    by_key: Mutex<HashMap<Key, (u64, Option<H>)>>,
    next_seq: AtomicU64,
}

impl<H> Default for Shown<H> {
    fn default() -> Self {
        Self {
            by_key: Mutex::default(),
            next_seq: AtomicU64::new(0),
        }
    }
}

impl<H> Shown<H> {
    /// Makes room for a new notification for `key`: its `seq`, and the one
    /// it replaces, to close.
    fn reserve(&self, key: Key) -> (u64, Option<H>) {
        let seq = self.next_seq.fetch_add(1, Ordering::Relaxed);
        let old = self.by_key.lock().unwrap().insert(key, (seq, None));
        (seq, old.and_then(|(_, handle)| handle))
    }

    /// Hands notification `seq` its handle once shown. Gives it back, to
    /// close, if the notification was dismissed or replaced meanwhile.
    #[cfg_attr(not(all(unix, not(target_os = "macos"))), allow(dead_code))]
    fn attach(&self, key: &Key, seq: u64, handle: H) -> Option<H> {
        match self.by_key.lock().unwrap().get_mut(key) {
            Some((s, slot)) if *s == seq => {
                *slot = Some(handle);
                None
            }
            _ => Some(handle),
        }
    }

    /// Forgets notification `seq` once the user clicked or closed it.
    fn forget(&self, key: &Key, seq: u64) {
        let mut by_key = self.by_key.lock().unwrap();
        if by_key.get(key).is_some_and(|(s, _)| *s == seq) {
            by_key.remove(key);
        }
    }

    /// Takes the notifications `dismiss` picks, to close.
    fn take(&self, mut dismiss: impl FnMut(&Key) -> bool) -> Vec<H> {
        let mut taken = Vec::new();
        self.by_key.lock().unwrap().retain(|key, (_, handle)| {
            if !dismiss(key) {
                return true;
            }
            taken.extend(handle.take());
            false
        });
        taken
    }
}

impl Default for NotificationState {
    fn default() -> Self {
        Self {
            focused: AtomicBool::new(true),
            visible: Mutex::default(),
            last: Mutex::default(),
            waiting: Mutex::default(),
            shown: Shown::default(),
        }
    }
}

impl NotificationState {
    fn focused(&self) -> bool {
        self.focused.load(Ordering::Relaxed)
    }

    fn on_screen(&self, thread_id: &str) -> bool {
        self.focused() && self.visible.lock().unwrap().contains(thread_id)
    }

    /// Records a notification for `key` at `now`, or `false` if one went
    /// within `COALESCE`.
    fn claim(&self, key: Key, now: Instant) -> bool {
        let mut last = self.last.lock().unwrap();
        last.retain(|_, at| now.duration_since(*at) < COALESCE);
        if last.contains_key(&key) {
            return false;
        }
        last.insert(key, now);
        true
    }

    /// Counts a question or approval in; `true` for the first one waiting.
    fn begin_wait(&self, key: &Key) -> bool {
        let mut waiting = self.waiting.lock().unwrap();
        let count = waiting.entry(key.clone()).or_default();
        *count += 1;
        *count == 1
    }

    /// Counts one out; `true` once none is left waiting.
    fn end_wait(&self, key: &Key) -> bool {
        let mut waiting = self.waiting.lock().unwrap();
        let Some(count) = waiting.get_mut(key) else {
            return true;
        };
        *count -= 1;
        if *count > 0 {
            return false;
        }
        waiting.remove(key);
        true
    }
}

/// A question or approval waiting on the user, from `on_permission` or
/// `on_ask` until it's answered or dropped. The first one waiting on a
/// thread raises the notification; ones that come while it waits merge into
/// it. When the last is done the notification closes, so the next request
/// gets one of its own.
#[must_use = "the request counts as waiting until this is dropped"]
pub struct Waiting {
    app: AppHandle,
    key: Key,
}

impl Drop for Waiting {
    fn drop(&mut self) {
        let state = self.app.state::<AppState>();
        if state.notifications.end_wait(&self.key) {
            let key = &self.key;
            close(state.notifications.shown.take(|k| k == key));
        }
    }
}

/// Closes notifications that are no longer news. Off the caller's thread:
/// each is a D-Bus round trip.
fn close(handles: Vec<Handle>) {
    if handles.is_empty() {
        return;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    std::thread::spawn(move || {
        for handle in handles {
            tauri::async_runtime::block_on(handle.close_async());
        }
    });
    #[cfg(not(all(unix, not(target_os = "macos"))))]
    drop(handles);
}

/// Closes every notification about a thread now on screen.
fn dismiss_visible(state: &AppState) {
    if !state.notifications.focused() {
        return;
    }
    let visible = state.notifications.visible.lock().unwrap().clone();
    close(
        state
            .notifications
            .shown
            .take(|(thread, _)| visible.contains(thread)),
    );
}

/// A turn started on `thread_id`: its last "Finished" or "Turn failed" is
/// old news.
pub fn on_turn_start(app: &AppHandle, thread_id: &str) {
    let state = app.state::<AppState>();
    close(
        state
            .notifications
            .shown
            .take(|(thread, trigger)| thread == thread_id && !trigger.blocks()),
    );
}

/// The frontend reports which threads are on screen whenever that
/// changes (`useNotifications.ts`).
#[tauri::command]
pub fn set_visible_threads(state: State<AppState>, ids: Vec<String>) {
    *state.notifications.visible.lock().unwrap() = ids.into_iter().collect();
    dismiss_visible(&state);
}

/// Reads the window's focus at startup rather than assuming it: an app
/// started behind another window may get no `Focused(false)` to say so.
pub fn init_focus(app: &AppHandle) {
    if let Some(focused) = main_window(app).and_then(|w| w.is_focused().ok()) {
        app.state::<AppState>()
            .notifications
            .focused
            .store(focused, Ordering::Relaxed);
    }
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
        dismiss_visible(&state);
    }
}

/// A turn on `thread_id` ended. `continues` is whether another turn
/// started straight away on it (a queued message, a board message), in
/// which case only a failure is worth saying.
pub fn on_turn_end(app: &AppHandle, thread_id: &str, outcome: TurnOutcome, continues: bool) {
    let state = app.state::<AppState>();
    let Some(thread) = db::get_thread(&state.db, thread_id) else {
        return;
    };
    // A sub-agent's result goes to its parent, whose own turn end is what
    // matters.
    if thread.role.as_deref() == Some("sub-agent") {
        return;
    }
    let task = db::task_for_thread(&state.db, thread_id)
        .map(|t| (t.started_by_project, t.status == "review"));
    let Some((trigger, reason)) = turn_end_notice(outcome, continues, task) else {
        return;
    };
    let reason = reason.to_string();
    let target = top_level(&state, thread_id);
    let merged = !state
        .notifications
        .claim((target.clone(), trigger), Instant::now());
    notify(app, target, trigger, reason, merged);
}

/// What a turn end says, if anything. `task`: the thread's task, as
/// (started by the project thread, in Review).
fn turn_end_notice(
    outcome: TurnOutcome,
    continues: bool,
    task: Option<(bool, bool)>,
) -> Option<(Trigger, &'static str)> {
    let finished = match outcome {
        TurnOutcome::Cancelled => return None,
        TurnOutcome::Failed => return Some((Trigger::Error, "Turn failed")),
        TurnOutcome::RateLimited => return Some((Trigger::Error, "Hit a rate limit")),
        // Nothing failed: it waits for Continue, like a finished turn waits
        // for the next message.
        TurnOutcome::IterationLimit => "Stopped at the iteration limit",
        TurnOutcome::Completed => "Finished",
    };
    if continues {
        return None;
    }
    let in_review = task.is_some_and(|(_, review)| review);
    // A task the project thread started reports to it; the project thread's
    // own turn end is the one to hear about. Unless it's done and waiting
    // for the user's review.
    if task.is_some_and(|(by_project, _)| by_project) && !in_review {
        return None;
    }
    Some((
        Trigger::Complete,
        if in_review {
            "Ready for review"
        } else {
            finished
        },
    ))
}

/// A tool call on `thread_id` (or a sub-agent of it) is waiting for
/// approval until the returned `Waiting` drops. `title` is the request's
/// own title ("Run shell command", a tool name), kept to one short line.
pub fn on_permission(app: &AppHandle, thread_id: &str, title: &str) -> Waiting {
    let reason = format!("Needs permission: {}", one_line(title, TITLE_CHARS));
    wait(app, thread_id, Trigger::Permission, reason)
}

/// The agent on `thread_id` asked the user a question (an elicitation),
/// waiting until the returned `Waiting` drops.
pub fn on_ask(app: &AppHandle, thread_id: &str) -> Waiting {
    wait(app, thread_id, Trigger::Ask, "Asked a question".to_string())
}

fn wait(app: &AppHandle, thread_id: &str, trigger: Trigger, body: String) -> Waiting {
    let state = app.state::<AppState>();
    let key = (top_level(&state, thread_id), trigger);
    let merged = !state.notifications.begin_wait(&key);
    notify(app, key.0.clone(), trigger, body, merged);
    Waiting {
        app: app.clone(),
        key,
    }
}

/// The thread the user answers `thread_id` in: a sub-agent's
/// requests are shown in its parent's thread.
fn top_level(state: &AppState, thread_id: &str) -> String {
    state
        .sub_agent_parents
        .lock()
        .unwrap()
        .get(thread_id)
        .cloned()
        .unwrap_or_else(|| thread_id.to_string())
}

/// Notifies about `target` (a top-level thread) unless it's on screen.
/// `merged`: an earlier notification already covers this one, so only the
/// taskbar is flagged.
fn notify(app: &AppHandle, target: String, trigger: Trigger, body: String, merged: bool) {
    let state = app.state::<AppState>();
    let prefs = state.preferences.lock().unwrap().clone();
    if state.notifications.on_screen(&target) {
        return;
    }
    // Its own switch: not gated by the pop-up's switches or coalescing, so
    // every waiting question or approval flags the taskbar.
    if wants_attention(&prefs, trigger, state.notifications.focused()) {
        if let Some(window) = main_window(app) {
            let _ = window.request_user_attention(Some(UserAttentionType::Informational));
        }
    }
    if merged || !trigger.enabled(&prefs) {
        return;
    }
    let title = thread_title(&state, &target);
    let sound = prefs.notification_sound.then(|| sound_name(trigger));
    let key = (target, trigger);
    let (seq, replaced) = state.notifications.shown.reserve(key.clone());
    close(replaced.into_iter().collect());
    show(app, key, seq, title, body, sound);
}

/// Whether `trigger` flags the taskbar/dock icon: a question or approval,
/// with the switch on, while the window is in the background. Never while
/// it's focused, where nothing would end the request until focus left and
/// came back.
fn wants_attention(prefs: &Preferences, trigger: Trigger, focused: bool) -> bool {
    prefs.notify_attention && trigger.blocks() && !focused
}

/// "Task 12: Fix the build" for a task thread, else the thread's title, else
/// its project's folder name.
fn thread_title(state: &AppState, thread_id: &str) -> String {
    if let Some(task) = db::task_for_thread(&state.db, thread_id) {
        return format!("Task {}: {}", task.number, task.title);
    }
    let thread = db::get_thread(&state.db, thread_id);
    let project = thread.as_ref().and_then(|c| {
        std::path::Path::new(&c.project_root)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
    });
    match thread {
        Some(c) if c.role.as_deref() == Some("project") => {
            format!("{} board", project.unwrap_or_default())
                .trim()
                .to_string()
        }
        Some(c) => c
            .title
            .filter(|t| !t.trim().is_empty())
            .or(project)
            .unwrap_or_else(|| "New thread".into()),
        None => "AI Leash".into(),
    }
}

/// `text` collapsed to one line of at most `max` characters.
fn one_line(text: &str, max: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        return flat;
    }
    let cut: String = flat.chars().take(max).collect();
    format!("{}…", cut.trim_end())
}

fn main_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    app.webview_windows().into_values().next()
}

/// Brings the window up and asks the frontend to open `thread_id`.
fn open_thread(app: &AppHandle, thread_id: &str) {
    if let Some(window) = main_window(app) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = app.emit("notification://open", json!({ "threadId": thread_id }));
}

/// The system sound for `trigger`. A question or approval blocks the agent
/// until answered, so it gets a sound of its own, apart from the softer one
/// for a finished or failed turn.
fn sound_name(trigger: Trigger) -> &'static str {
    // Sound theme names from the freedesktop Sound Naming Specification,
    // present in both the freedesktop and KDE (Ocean) themes.
    #[cfg(all(unix, not(target_os = "macos")))]
    let (blocking, other) = ("dialog-warning", "message-new-instant");
    // Names of the system sounds in /System/Library/Sounds.
    #[cfg(target_os = "macos")]
    let (blocking, other) = ("Glass", "default");
    // Toast audio: ms-winsoundevent:Notification.Reminder / .Default.
    #[cfg(target_os = "windows")]
    let (blocking, other) = ("Reminder", "Default");
    if trigger.blocks() {
        blocking
    } else {
        other
    }
}

/// Shows the notification and waits, on a thread of its own, for a click
/// or for it to close. `seq` is its place in `NotificationState::shown`;
/// `sound` is the sound to play, if any (`sound_name`).
fn show(
    app: &AppHandle,
    key: Key,
    seq: u64,
    title: String,
    body: String,
    sound: Option<&'static str>,
) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut notification = notify_rust::Notification::new();
        notification.summary(&title).body(&body);
        configure(&app, &mut notification, sound);
        let state = app.state::<AppState>();
        let handle = match notification.show() {
            Ok(handle) => handle,
            Err(e) => {
                eprintln!("[notifications] couldn't show a notification: {e}");
                state.notifications.shown.forget(&key, seq);
                return;
            }
        };
        // Shared with `close`, which ends this wait by closing it.
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            let handle = Arc::new(handle);
            if let Some(stale) = state.notifications.shown.attach(&key, seq, handle.clone()) {
                close(vec![stale]);
            }
            tauri::async_runtime::block_on(handle.wait_for_action_async(|response| {
                use notify_rust::NotificationResponse;
                if matches!(response, NotificationResponse::Default) {
                    open_thread(&app, &key.0);
                }
            }));
        }
        #[cfg(not(all(unix, not(target_os = "macos"))))]
        handle.wait_for_action(|action| {
            if action == "default" {
                open_thread(&app, &key.0);
            }
        });
        state.notifications.shown.forget(&key, seq);
    });
}

#[cfg(all(unix, not(target_os = "macos")))]
fn configure(_app: &AppHandle, n: &mut notify_rust::Notification, sound: Option<&str>) {
    // XDG servers only report a click on the body as the "default" action
    // when the notification offers one; most don't draw it as a button.
    // The bundles install the app icon under the binary's name.
    n.appname("AI Leash")
        .icon("ai-leash")
        .action("default", "Open");
    match sound {
        Some(name) => n.sound_name(name),
        None => n.hint(notify_rust::Hint::SuppressSound(true)),
    };
}

#[cfg(target_os = "macos")]
fn configure(app: &AppHandle, n: &mut notify_rust::Notification, sound: Option<&str>) {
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
    if let Some(name) = sound {
        n.sound_name(name);
    }
}

#[cfg(target_os = "windows")]
fn configure(app: &AppHandle, n: &mut notify_rust::Notification, sound: Option<&str>) {
    // The installer registers the app under its identifier; a dev build
    // isn't registered, so its toasts show as PowerShell's.
    if !tauri::is_dev() {
        n.app_id(&app.config().identifier);
    }
    n.sound_name(sound.unwrap_or("None"));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_burst_on_one_thread_makes_one_notification() {
        let state = NotificationState::default();
        let t0 = Instant::now();
        let key = ("c1".to_string(), Trigger::Permission);
        assert!(state.claim(key.clone(), t0));
        assert!(!state.claim(key.clone(), t0 + Duration::from_secs(1)));
        // Another thread, or another trigger on the same thread, still goes.
        assert!(state.claim(("c2".to_string(), Trigger::Permission), t0));
        assert!(state.claim(("c1".to_string(), Trigger::Complete), t0));
        // And the same one again once the window has passed.
        assert!(state.claim(key, t0 + COALESCE + Duration::from_secs(1)));
    }

    #[test]
    fn requests_merge_only_while_one_is_still_waiting() {
        let state = NotificationState::default();
        let key = ("c1".to_string(), Trigger::Permission);
        assert!(state.begin_wait(&key));
        // A second request while the first waits merges into it.
        assert!(!state.begin_wait(&key));
        assert!(!state.end_wait(&key));
        assert!(state.end_wait(&key));
        // Once both are answered, the next one notifies again, however soon.
        assert!(state.begin_wait(&key));
        // Another thread's or trigger's requests count on their own.
        assert!(state.begin_wait(&("c2".to_string(), Trigger::Permission)));
        assert!(state.begin_wait(&("c1".to_string(), Trigger::Ask)));
    }

    #[test]
    fn a_notification_dismissed_before_it_showed_is_closed_once_it_does() {
        let state = Shown::<u32>::default();
        let key = ("c1".to_string(), Trigger::Permission);
        let (seq, replaced) = state.reserve(key.clone());
        assert!(replaced.is_none());
        // Dismissed while `show`'s thread was still putting it up.
        assert!(state.take(|k| k == &key).is_empty());
        assert!(state.attach(&key, seq, 7).is_some());

        // Shown first, then dismissed: `take` hands it over to close.
        let (seq, _) = state.reserve(key.clone());
        assert!(state.attach(&key, seq, 7).is_none());
        assert_eq!(state.take(|(thread, _)| thread == "c1").len(), 1);
    }

    #[test]
    fn a_new_notification_replaces_the_last_for_its_key() {
        let state = Shown::<u32>::default();
        let key = ("c1".to_string(), Trigger::Complete);
        let (first, _) = state.reserve(key.clone());
        let (_, replaced) = state.reserve(key.clone());
        // Not shown yet: nothing to close, and its handle is turned away.
        assert!(replaced.is_none());
        assert!(state.attach(&key, first, 7).is_some());
        // The older one finishing doesn't forget the newer.
        state.forget(&key, first);
        assert!(state.by_key.lock().unwrap().contains_key(&key));
    }

    #[test]
    fn on_screen_needs_focus_and_the_thread_shown() {
        let state = NotificationState::default();
        state.visible.lock().unwrap().insert("c1".into());
        assert!(state.on_screen("c1"));
        assert!(!state.on_screen("c2"));
        state.focused.store(false, Ordering::Relaxed);
        assert!(!state.on_screen("c1"));
    }

    #[test]
    fn permission_titles_are_one_short_line() {
        assert_eq!(
            one_line("Run  shell\ncommand", TITLE_CHARS),
            "Run shell command"
        );
        let long = one_line(&"word ".repeat(40), TITLE_CHARS);
        assert!(long.ends_with('…'));
        assert!(long.chars().count() <= TITLE_CHARS + 1);
    }

    #[test]
    fn questions_and_approvals_sound_different_from_turn_ends() {
        assert_eq!(sound_name(Trigger::Ask), sound_name(Trigger::Permission));
        assert_eq!(sound_name(Trigger::Complete), sound_name(Trigger::Error));
        assert_ne!(sound_name(Trigger::Ask), sound_name(Trigger::Complete));
    }

    #[test]
    fn attention_is_for_blocking_requests_in_the_background_only() {
        let mut prefs = Preferences::default();
        assert!(wants_attention(&prefs, Trigger::Permission, false));
        assert!(wants_attention(&prefs, Trigger::Ask, false));
        assert!(!wants_attention(&prefs, Trigger::Permission, true));
        assert!(!wants_attention(&prefs, Trigger::Complete, false));
        // Independent of the pop-ups' switches.
        prefs.notifications_enabled = false;
        prefs.notify_on_permission = false;
        assert!(wants_attention(&prefs, Trigger::Permission, false));
        prefs.notify_attention = false;
        assert!(!wants_attention(&prefs, Trigger::Permission, false));
    }

    #[test]
    fn turn_ends_say_what_the_thread_waits_for() {
        use TurnOutcome::*;
        let notice = |o, continues, task| turn_end_notice(o, continues, task);
        assert_eq!(
            notice(Completed, false, None),
            Some((Trigger::Complete, "Finished"))
        );
        assert_eq!(
            notice(IterationLimit, false, None),
            Some((Trigger::Complete, "Stopped at the iteration limit"))
        );
        assert_eq!(
            notice(Failed, false, None),
            Some((Trigger::Error, "Turn failed"))
        );
        assert_eq!(notice(Cancelled, false, None), None);
        // A turn that carries straight on only reports a failure.
        assert_eq!(notice(Completed, true, None), None);
        assert_eq!(notice(IterationLimit, true, None), None);
        assert_eq!(
            notice(Failed, true, None),
            Some((Trigger::Error, "Turn failed"))
        );
        // A task the project thread started reports to it, until Review.
        assert_eq!(notice(Completed, false, Some((true, false))), None);
        assert_eq!(
            notice(Completed, false, Some((true, true))),
            Some((Trigger::Complete, "Ready for review"))
        );
        assert_eq!(
            notice(Completed, false, Some((false, false))),
            Some((Trigger::Complete, "Finished"))
        );
    }

    #[test]
    fn toggles_gate_each_trigger_and_the_master_switch_all() {
        let mut prefs = Preferences::default();
        assert!(Trigger::Complete.enabled(&prefs));
        assert!(Trigger::Ask.enabled(&prefs));
        assert!(Trigger::Permission.enabled(&prefs));
        // A failed turn leaves the thread waiting on the user too.
        assert!(Trigger::Error.enabled(&prefs));
        prefs.notify_on_complete = false;
        assert!(!Trigger::Complete.enabled(&prefs));
        prefs.notifications_enabled = false;
        assert!(!Trigger::Error.enabled(&prefs));
        assert!(!Trigger::Ask.enabled(&prefs));
    }
}
