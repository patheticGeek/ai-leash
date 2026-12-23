//! The message queue (#122): what the user typed while a thread's
//! turn was running, sent one message per turn by the backend itself —
//! whether or not that thread is on screen, native or ACP alike.
//!
//! The rows live in the DB (`db::queued_messages`), each with its files and
//! the agent/model/effort/mode it was queued with, so the queue survives
//! switching threads and restarts. The frontend only renders it (`thread://queue`
//! carries a thread's whole queue after every change) and calls the
//! commands below.
//!
//! **When it drains.** Every turn end, native (`agent_loop`) or ACP
//! (`acp::process`), goes through `board::messaging::on_turn_end`, which
//! calls `on_turn_end` here first. `/compact` and `!commands` don't run a
//! turn, so their commands call `drain` when they finish. Nothing is sent on
//! launch: what's still queued after a restart waits for the next turn end,
//! or Send now.
//!
//! **Once only.** `drain` takes the head off the table in one step under
//! the DB lock, and `QueueGate` lets only one message per thread be
//! on its way at a time: from being taken until its turn starts
//! (`thread::set_generating`), any further trigger is a no-op.
//!
//! **Stop holds it.** Stopping a turn (`cancel_prompt`) holds the queue at
//! that turn's end instead of sending the next message; it stays queued for
//! Send now or the next turn end. Send now on a busy thread stops the
//! running turn *without* holding, moving the message to the head first, so
//! it's what goes out when that turn ends.
//!
//! **Failures.** A send that fails before its turn started (the agent was
//! turned off, an attachment is gone, the agent process died) puts the
//! message back at the head with the error, shown on it in the queue.
//! A turn that fails once running already saved the message, so it isn't
//! put back; the error goes to the thread as any turn's would.

use crate::app_context::AppContext;
use crate::attachments::Attachment;
use crate::backend::{self, registry};
use crate::db::{self, NewQueuedMessage, QueuedMessage};
use crate::legacy_app::LegacyApp;
use crate::shell::AppHandleExt;
use crate::state::AppState;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

/// In-memory send state, in `AppState::message_queue`.
#[derive(Default)]
pub struct QueueGate {
    /// Thread → the token of the queued message on its way whose
    /// turn hasn't started yet.
    in_flight: Mutex<HashMap<String, u64>>,
    /// Threads whose next turn end mustn't send (they were stopped).
    held: Mutex<HashSet<String>>,
    next_token: AtomicU64,
}

impl QueueGate {
    /// Claims the right to send `thread_id`'s next message, or None if one
    /// is already on its way.
    fn begin(&self, thread_id: &str) -> Option<u64> {
        let mut in_flight = self.in_flight.lock().unwrap();
        if in_flight.contains_key(thread_id) {
            return None;
        }
        let token = self.next_token.fetch_add(1, Ordering::Relaxed);
        in_flight.insert(thread_id.to_string(), token);
        Some(token)
    }

    /// A user turn started on `thread_id`: whatever was on its way has
    /// arrived, and a Stop before it is no longer the latest word.
    pub(crate) fn turn_started(&self, thread_id: &str) {
        self.in_flight.lock().unwrap().remove(thread_id);
        self.held.lock().unwrap().remove(thread_id);
    }

    /// Gives up a claim. True when it was still ours — its turn never
    /// started, so the message was never delivered.
    fn abandon(&self, thread_id: &str, token: u64) -> bool {
        let mut in_flight = self.in_flight.lock().unwrap();
        if in_flight.get(thread_id) == Some(&token) {
            in_flight.remove(thread_id);
            true
        } else {
            false
        }
    }

    pub(crate) fn hold(&self, thread_id: &str) {
        self.held.lock().unwrap().insert(thread_id.to_string());
    }

    fn release(&self, thread_id: &str) {
        self.held.lock().unwrap().remove(thread_id);
    }

    fn take_hold(&self, thread_id: &str) -> bool {
        self.held.lock().unwrap().remove(thread_id)
    }
}

fn emit_queue(app: &AppHandle, thread_id: &str) {
    let state = app.state::<AppState>();
    let messages = db::list_queued_messages(&state.db, thread_id);
    let _ = app.emit(
        "thread://queue",
        json!({ "threadId": thread_id, "messages": messages }),
    );
}

/// Takes `thread_id`'s next message to send, if it's idle, has one, and
/// none is already on its way. The caller sends it with the token.
fn take_next(state: &AppState, thread_id: &str) -> Option<(QueuedMessage, u64)> {
    if super::is_generating(state, thread_id) {
        return None;
    }
    let token = state.message_queue.begin(thread_id)?;
    match db::take_queued_message(&state.db, thread_id) {
        Some(message) => Some((message, token)),
        None => {
            state.message_queue.abandon(thread_id, token);
            None
        }
    }
}

/// What a turn end does with the queue: nothing if that turn was stopped,
/// else take the next message.
fn take_at_turn_end(state: &AppState, thread_id: &str) -> Option<(QueuedMessage, u64)> {
    if state.message_queue.take_hold(thread_id) {
        return None;
    }
    take_next(state, thread_id)
}

/// Sends `thread_id`'s next queued message if it's idle. True if one went.
pub(crate) fn drain(ctx: &AppContext, thread_id: &str) -> bool {
    let app = ctx.legacy_app();
    let next = take_next(&ctx.state, thread_id);
    dispatch(app, thread_id, next)
}

/// A turn on `thread_id` just ended. True if a queued message went, which
/// starts the next turn.
pub(crate) fn on_turn_end(ctx: &AppContext, thread_id: &str) -> bool {
    let app = ctx.legacy_app();
    let next = take_at_turn_end(&ctx.state, thread_id);
    dispatch(app, thread_id, next)
}

fn dispatch(app: &AppHandle, thread_id: &str, next: Option<(QueuedMessage, u64)>) -> bool {
    let Some((message, token)) = next else {
        return false;
    };
    emit_queue(app, thread_id);
    let app = app.clone();
    tauri::async_runtime::spawn(async move { send(&app, message, token).await });
    true
}

async fn send(app: &AppHandle, message: QueuedMessage, token: u64) {
    let state = app.state::<AppState>();
    let thread_id = message.thread_id.clone();
    let result = async {
        let ids: Vec<String> = message.attachments.iter().map(|a| a.id.clone()).collect();
        let attachments = crate::attachments::load_all(&crate::attachments::root(), &ids)?;
        let backend = registry::resolve(
            &state,
            &message.backend_id,
            &message.model,
            message.effort.as_deref(),
            message.agent_mode.as_deref(),
        )?;
        registry::remember_model(app, &message.backend_id, &message.model);
        // The open thread shows it now; the backend saves it.
        let _ = app.emit(
            &format!("thread://{thread_id}/user_message"),
            json!({ "content": message.text, "attachments": attachments }),
        );
        backend
            .send(app.ctx(), &thread_id, message.text.clone(), attachments)
            .await
    }
    .await;
    let Err(error) = result else {
        return;
    };
    if state.message_queue.abandon(&thread_id, token) {
        db::requeue_at_head(&state.db, &message, &error);
        emit_queue(app, &thread_id);
    } else {
        let _ = app.emit(&format!("thread://{thread_id}/error"), error);
    }
}

/// Queues `text` (with staged `attachments` ids) at the back of
/// `thread_id`'s queue, to go with this agent choice.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn queue_message(
    app: AppHandle,
    state: State<AppState>,
    thread_id: String,
    text: String,
    attachments: Vec<String>,
    backend_id: String,
    model: String,
    effort: Option<String>,
    agent_mode: Option<String>,
) -> Result<(), String> {
    let attachments: Vec<Attachment> =
        crate::attachments::load_all(&crate::attachments::root(), &attachments)?;
    let was_empty = db::list_queued_messages(&state.db, &thread_id).is_empty();
    db::enqueue_message(
        &state.db,
        &thread_id,
        NewQueuedMessage {
            text: &text,
            attachments: &attachments,
            backend_id: &backend_id,
            model: &model,
            effort: effort.as_deref(),
            agent_mode: agent_mode.as_deref(),
        },
    );
    emit_queue(&app, &thread_id);
    // The turn it was queued behind may have ended while it was on its way
    // here. Only for a queue that was empty: older ones (kept from before a
    // restart) wait for a turn end or Send now.
    if was_empty {
        drain(app.ctx(), &thread_id);
    }
    Ok(())
}

#[tauri::command]
pub fn list_queued_messages(state: State<AppState>, thread_id: String) -> Vec<QueuedMessage> {
    db::list_queued_messages(&state.db, &thread_id)
}

#[tauri::command]
pub fn edit_queued_message(app: AppHandle, state: State<AppState>, id: i64, text: String) {
    if let Some(thread_id) = db::edit_queued_message(&state.db, id, &text) {
        emit_queue(&app, &thread_id);
    }
}

#[tauri::command]
pub fn remove_queued_message(app: AppHandle, state: State<AppState>, id: i64) {
    if let Some(thread_id) = db::remove_queued_message(&state.db, id) {
        emit_queue(&app, &thread_id);
    }
}

/// Moves a queued message to `index` (0 = next to go).
#[tauri::command]
pub fn move_queued_message(app: AppHandle, state: State<AppState>, id: i64, index: usize) {
    if let Some(thread_id) = db::move_queued_message(&state.db, id, index) {
        emit_queue(&app, &thread_id);
    }
}

/// Send now: moves the message to the head, then sends it at once if the
/// thread is idle, or stops the running turn so it goes as that turn
/// ends.
#[tauri::command]
pub fn send_queued_message_now(app: AppHandle, state: State<AppState>, id: i64) {
    let Some(thread_id) = db::move_queued_message(&state.db, id, 0) else {
        return;
    };
    emit_queue(&app, &thread_id);
    if send_now_stops_turn(&state, &thread_id) {
        backend::cancel(&state, &thread_id);
    } else {
        drain(app.ctx(), &thread_id);
    }
}

/// Clears any Stop hold, and says whether a turn is running that Send now
/// must stop first (its end then sends the head).
fn send_now_stops_turn(state: &AppState, thread_id: &str) -> bool {
    state.message_queue.release(thread_id);
    super::is_generating(state, thread_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::thread::tests::test_state;

    fn queue(state: &AppState, thread: &str, text: &str) -> i64 {
        db::enqueue_message(
            &state.db,
            thread,
            NewQueuedMessage {
                text,
                attachments: &[],
                backend_id: "claude",
                model: "",
                effort: None,
                agent_mode: None,
            },
        )
    }

    fn generating(state: &AppState, thread: &str, active: bool) {
        let mut set = state.generating.lock().unwrap();
        if active {
            set.insert(thread.into());
        } else {
            set.remove(thread);
        }
    }

    /// A user turn: started (what `set_generating` reports), then ended.
    fn run_turn(state: &AppState, thread: &str) {
        generating(state, thread, true);
        state.message_queue.turn_started(thread);
        generating(state, thread, false);
    }

    fn text(next: Option<(QueuedMessage, u64)>) -> Option<String> {
        next.map(|(m, _)| m.text)
    }

    #[test]
    fn drains_in_order_one_message_per_turn_end() {
        let state = test_state();
        queue(&state, "s", "one");
        queue(&state, "s", "two");
        queue(&state, "s", "three");
        // Busy: nothing goes.
        generating(&state, "s", true);
        assert!(take_next(&state, "s").is_none());
        generating(&state, "s", false);

        assert_eq!(text(take_at_turn_end(&state, "s")).as_deref(), Some("one"));
        run_turn(&state, "s");
        assert_eq!(text(take_at_turn_end(&state, "s")).as_deref(), Some("two"));
        run_turn(&state, "s");
        assert_eq!(
            text(take_at_turn_end(&state, "s")).as_deref(),
            Some("three")
        );
        run_turn(&state, "s");
        assert!(take_at_turn_end(&state, "s").is_none());
    }

    #[test]
    fn never_sends_a_second_message_before_the_first_one_s_turn_starts() {
        let state = test_state();
        queue(&state, "s", "one");
        queue(&state, "s", "two");
        assert_eq!(text(take_at_turn_end(&state, "s")).as_deref(), Some("one"));
        // Another trigger for the same moment (`/compact` finishing, a
        // second turn-end path): "two" stays put.
        assert!(take_next(&state, "s").is_none());
        assert!(take_at_turn_end(&state, "s").is_none());
        assert_eq!(db::list_queued_messages(&state.db, "s").len(), 1);
        // Other threads aren't held up by it.
        queue(&state, "other", "x");
        assert_eq!(text(take_next(&state, "other")).as_deref(), Some("x"));
    }

    #[test]
    fn a_send_that_failed_before_its_turn_started_can_go_back() {
        let state = test_state();
        queue(&state, "s", "one");
        let (message, token) = take_next(&state, "s").unwrap();
        // Never started: still ours, so it's put back, and the queue is
        // free again.
        assert!(state.message_queue.abandon("s", token));
        db::requeue_at_head(&state.db, &message, "agent is off");
        let (again, token) = take_next(&state, "s").unwrap();
        assert_eq!(again.text, "one");
        assert_eq!(again.error.as_deref(), Some("agent is off"));
        // Once its turn has started a failure isn't a lost message.
        state.message_queue.turn_started("s");
        assert!(!state.message_queue.abandon("s", token));
    }

    #[test]
    fn a_stopped_turn_holds_the_queue_and_send_now_releases_it() {
        let state = test_state();
        queue(&state, "s", "one");
        let two = queue(&state, "s", "two");
        generating(&state, "s", true);
        // Stop: the turn's end sends nothing.
        state.message_queue.hold("s");
        generating(&state, "s", false);
        assert!(take_at_turn_end(&state, "s").is_none());
        assert_eq!(db::list_queued_messages(&state.db, "s").len(), 2);

        // Send now on an idle thread: straight out, the picked one first.
        state.message_queue.hold("s");
        db::move_queued_message(&state.db, two, 0);
        assert!(!send_now_stops_turn(&state, "s"));
        assert_eq!(text(take_next(&state, "s")).as_deref(), Some("two"));
    }

    #[test]
    fn send_now_on_a_busy_thread_stops_the_turn_and_goes_at_its_end() {
        let state = test_state();
        queue(&state, "s", "one");
        let two = queue(&state, "s", "two");
        generating(&state, "s", true);
        db::move_queued_message(&state.db, two, 0);
        assert!(send_now_stops_turn(&state, "s"));
        // The stopped turn ends: not held, so the picked message goes.
        generating(&state, "s", false);
        assert_eq!(text(take_at_turn_end(&state, "s")).as_deref(), Some("two"));
    }
}
