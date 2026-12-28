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
//! - **A phone asks to connect**: `on_pair_request`, from `remote::server`.
//!
//! Nothing is sent for a thread the user is looking at: the window is focused
//! and the frontend reported the thread as on screen (`window.set_visible_threads`).
//!
//! This decides whether to notify and what to say. Showing it is the host's,
//! through the context's `Notifier` (`os_notifications.rs` in the app).

use crate::app_context::AppContext;
use crate::db;
use crate::host::{Answer, Caller, Handle};
use crate::state::AppState;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::preferences::DevicePreferences;
use ai_leash_protocol::registry::WindowSetVisibleThreads;
use ai_leash_protocol::window::VisibleThreadsParams;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// What a notification is for. Each has its own toggle in Settings.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Trigger {
    Complete,
    Ask,
    Permission,
    Error,
}

impl Trigger {
    fn enabled(self, prefs: &DevicePreferences) -> bool {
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

/// What to show the user, already worded.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Notification {
    /// What a click opens.
    pub opens: Target,
    pub title: String,
    pub body: String,
    pub sound: bool,
    /// Also ask for attention on the taskbar or dock, until the app's window
    /// gets focus.
    pub attention: bool,
}

/// What a click on a notification opens.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Target {
    Thread(String),
    /// Settings > Connectivity.
    Connectivity,
}

/// Shows notifications: the host's side of this module.
pub trait Notifier: Send + Sync {
    /// Must not block: it's called from the middle of a turn.
    fn show(&self, notification: Notification);
}

/// How a turn ended, for `on_turn_end`.
#[derive(Debug)]
pub enum TurnOutcome {
    Completed,
    /// The user stopped it; they know.
    Cancelled,
    /// With what the window shows of it.
    Failed(String),
    /// A failure `acp::rate_limit` recognised as a usage limit.
    RateLimited {
        reset_at_ms: i64,
    },
}

/// A burst of the same event on one thread (several permission requests in a
/// row, a retry failing straight away) makes one notification, not several.
const COALESCE: Duration = Duration::from_secs(5);
/// A permission request's title can be a whole command.
const TITLE_CHARS: usize = 60;

/// A turn that ended well, with nothing else to say about it.
const FINISHED: &str = "Finished";

/// In-memory, in `AppState::notifications`.
pub struct NotificationState {
    /// Whether the app's window has focus (`set_focused`).
    focused: AtomicBool,
    /// Threads the frontend shows right now: the centre tab's thread and
    /// the side panel's, when they're threads.
    visible: Mutex<HashSet<String>>,
    /// Last notification per (thread, trigger), for `COALESCE`.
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
    fn on_screen(&self, thread_id: &str) -> bool {
        self.focused.load(Ordering::Relaxed) && self.visible.lock().unwrap().contains(thread_id)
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

/// The frontend reports which threads are on screen whenever that
/// changes (`useNotifications.ts`).
impl Handle for WindowSetVisibleThreads {
    async fn handle(ctx: &AppContext, _: &Caller, p: VisibleThreadsParams) -> Answer<Empty> {
        let visible = p.thread_ids.into_iter().collect();
        *ctx.state.notifications.visible.lock().unwrap() = visible;
        Ok(Empty {})
    }
}

/// The app's window gained or lost focus.
pub fn set_focused(state: &AppState, focused: bool) {
    state
        .notifications
        .focused
        .store(focused, Ordering::Relaxed);
}

/// A turn on `thread_id` ended. `continues` is whether another turn
/// started straight away on it (a queued message, a board message), in
/// which case only a failure is worth saying.
pub fn on_turn_end(ctx: &AppContext, thread_id: &str, outcome: TurnOutcome, continues: bool) {
    let state = &ctx.state;
    let Some(thread) = db::get_thread(&state.db, thread_id) else {
        return;
    };
    // A sub-agent's result goes to its parent, whose own turn end is what
    // matters.
    if thread.role.as_deref() == Some("sub-agent") {
        return;
    }
    let news = turn_news(&state.db, thread_id, &outcome, continues);
    let body =
        news.map(|(trigger, reason)| (trigger, with_reply(&state.db, thread_id, &outcome, reason)));
    // Settings > Connectivity has its own switches for the phones: the user
    // may be away from this window, or have its notifications off.
    crate::remote::on_turn_finished(ctx, thread_id, outcome, news.is_some());
    if let Some((trigger, body)) = body {
        notify(ctx, thread_id, trigger, body);
    }
}

/// A finished turn's notification says what the agent last wrote, as the
/// phone's does (`remote::hub`): "Finished" alone tells the user nothing to
/// answer. Other news keeps its words, with the reply under them.
fn with_reply(db: &db::Db, thread_id: &str, outcome: &TurnOutcome, reason: &str) -> String {
    let reply = matches!(outcome, TurnOutcome::Completed)
        .then(|| db::reply_of_latest_turn(db, thread_id))
        .flatten()
        .map(|text| crate::plain_text::of_markdown(&text, crate::remote::REPLY_UNITS))
        .filter(|text| !text.is_empty());
    match reply {
        None => reason.to_string(),
        Some(reply) if reason == FINISHED => reply,
        Some(reply) => format!("{reason}\n{reply}"),
    }
}

/// What the end of a turn has to tell the user, if anything.
fn turn_news(
    db: &db::Db,
    thread_id: &str,
    outcome: &TurnOutcome,
    continues: bool,
) -> Option<(Trigger, &'static str)> {
    match outcome {
        TurnOutcome::Cancelled => None,
        TurnOutcome::Failed(_) => Some((Trigger::Error, "Turn failed")),
        TurnOutcome::RateLimited { .. } => Some((Trigger::Error, "Hit a rate limit")),
        TurnOutcome::Completed if continues => None,
        TurnOutcome::Completed => {
            let task = db::task_for_thread(db, thread_id);
            if task.as_ref().is_some_and(|t| t.status == "review") {
                return Some((Trigger::Complete, "Ready for review"));
            }
            // A task the project thread started reports to it; the project
            // thread's own turn end is the one to hear about. Unless it's
            // done and waiting for the user's review.
            if task.is_some_and(|t| t.started_by_project) {
                return None;
            }
            Some((Trigger::Complete, FINISHED))
        }
    }
}

/// A tool call on `thread_id` (or a sub-agent of it) is waiting for
/// approval. `title` is the request's own title ("Run shell command", a
/// tool name), kept to one short line.
pub fn on_permission(ctx: &AppContext, thread_id: &str, title: &str) {
    let reason = format!("Needs permission: {}", one_line(title, TITLE_CHARS));
    notify(ctx, thread_id, Trigger::Permission, reason);
}

/// The agent on `thread_id` asked the user a question (an elicitation).
pub fn on_ask(ctx: &AppContext, thread_id: &str) {
    notify(ctx, thread_id, Trigger::Ask, "Asked a question".to_string());
}

/// A phone called `name` waits for the user to let it connect. In the window
/// a toast says so.
pub fn on_pair_request(ctx: &AppContext, name: &str) {
    let state = &ctx.state;
    let prefs = state.device_preferences.lock().unwrap().clone();
    if !prefs.notifications_enabled || state.notifications.focused.load(Ordering::Relaxed) {
        return;
    }
    ctx.notifier().show(Notification {
        opens: Target::Connectivity,
        title: format!("{name} is trying to connect"),
        body: "Allow or deny it in Settings > Connectivity".into(),
        sound: prefs.notification_sound,
        attention: prefs.notify_attention,
    });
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

fn notify(ctx: &AppContext, thread_id: &str, trigger: Trigger, body: String) {
    let state = &ctx.state;
    let prefs = state.device_preferences.lock().unwrap().clone();
    if !trigger.enabled(&prefs) {
        return;
    }
    let target = top_level(state, thread_id);
    if state.notifications.on_screen(&target) {
        return;
    }
    if !state
        .notifications
        .claim((target.clone(), trigger), Instant::now())
    {
        return;
    }
    ctx.notifier().show(Notification {
        title: thread_title(state, &target),
        opens: Target::Thread(target),
        body,
        sound: prefs.notification_sound,
        attention: prefs.notify_attention && trigger.blocks(),
    });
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
pub(crate) fn one_line(text: &str, max: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        return flat;
    }
    let cut: String = flat.chars().take(max).collect();
    format!("{}…", cut.trim_end())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;

    #[test]
    fn a_waiting_permission_is_shown_once_and_not_for_a_thread_on_screen() {
        let t = test_context();
        on_permission(&t.ctx, "t1", "Run  shell\ncommand");
        on_permission(&t.ctx, "t1", "Another, straight after");
        let shown = t.notifications.take();
        assert_eq!(shown.len(), 1);
        assert_eq!(shown[0].opens, Target::Thread("t1".into()));
        assert_eq!(shown[0].body, "Needs permission: Run shell command");
        assert_eq!(
            shown[0].attention,
            DevicePreferences::default().notify_attention
        );

        let visible = &t.ctx.state.notifications.visible;
        visible.lock().unwrap().insert("t2".into());
        on_ask(&t.ctx, "t2");
        assert!(t.notifications.take().is_empty());
        set_focused(&t.ctx.state, false);
        on_ask(&t.ctx, "t2");
        assert_eq!(t.notifications.take()[0].body, "Asked a question");
    }

    #[test]
    fn a_sub_agents_request_notifies_for_its_parent() {
        let t = test_context();
        let parents = &t.ctx.state.sub_agent_parents;
        parents.lock().unwrap().insert("sub".into(), "main".into());
        on_ask(&t.ctx, "sub");
        assert_eq!(
            t.notifications.take()[0].opens,
            Target::Thread("main".into())
        );
    }

    #[test]
    fn a_phone_asking_to_connect_is_shown_unless_the_window_has_focus() {
        let t = test_context();
        on_pair_request(&t.ctx, "Pixel");
        assert!(t.notifications.take().is_empty());
        set_focused(&t.ctx.state, false);
        on_pair_request(&t.ctx, "Pixel");
        let shown = t.notifications.take();
        assert_eq!(shown[0].opens, Target::Connectivity);
        assert_eq!(shown[0].title, "Pixel is trying to connect");
    }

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
    fn toggles_gate_each_trigger_and_the_master_switch_all() {
        let mut prefs = DevicePreferences::default();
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
