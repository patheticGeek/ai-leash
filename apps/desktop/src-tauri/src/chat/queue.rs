//! The message queue (#122): what the user typed while a conversation's
//! turn was running, sent one message per turn by the backend itself —
//! whether or not that chat is on screen, native or ACP alike.
//!
//! The rows live in the DB (`db::queued_messages`), each with its files and
//! the agent/model/effort/mode it was queued with, so the queue survives
//! switching chats and restarts. The frontend only renders it (`chat://queue`
//! carries a conversation's whole queue after every change) and calls the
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
//! the DB lock, and `QueueGate` lets only one message per conversation be
//! on its way at a time: from being taken until its turn starts
//! (`chat::set_generating`), any further trigger is a no-op.
//!
//! **Stop holds it.** Stopping a turn (`cancel_prompt`) holds the queue at
//! that turn's end instead of sending the next message; it stays queued for
//! Send now or the next turn end. Send now on a busy conversation stops the
//! running turn *without* holding, moving the message to the head first, so
//! it's what goes out when that turn ends.
//!
//! **Failures.** A send that fails before its turn started (the agent was
//! turned off, an attachment is gone, the agent process died) puts the
//! message back at the head with the error, shown on it in the queue.
//! A turn that fails once running already saved the message, so it isn't
//! put back; the error goes to the chat as any turn's would.

use crate::attachments::Attachment;
use crate::backend::{self, registry};
use crate::db::{self, NewQueuedMessage, QueuedMessage};
use crate::state::AppState;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

/// In-memory send state, in `AppState::message_queue`.
#[derive(Default)]
pub struct QueueGate {
    /// Conversation → the token of the queued message on its way whose
    /// turn hasn't started yet.
    in_flight: Mutex<HashMap<String, u64>>,
    /// Conversations whose next turn end mustn't send (they were stopped).
    held: Mutex<HashSet<String>>,
    next_token: AtomicU64,
}

impl QueueGate {
    /// Claims the right to send `session_id`'s next message, or None if one
    /// is already on its way.
    fn begin(&self, session_id: &str) -> Option<u64> {
        let mut in_flight = self.in_flight.lock().unwrap();
        if in_flight.contains_key(session_id) {
            return None;
        }
        let token = self.next_token.fetch_add(1, Ordering::Relaxed);
        in_flight.insert(session_id.to_string(), token);
        Some(token)
    }

    /// A user turn started on `session_id`: whatever was on its way has
    /// arrived, and a Stop before it is no longer the latest word.
    pub(crate) fn turn_started(&self, session_id: &str) {
        self.in_flight.lock().unwrap().remove(session_id);
        self.held.lock().unwrap().remove(session_id);
    }

    /// Gives up a claim. True when it was still ours — its turn never
    /// started, so the message was never delivered.
    fn abandon(&self, session_id: &str, token: u64) -> bool {
        let mut in_flight = self.in_flight.lock().unwrap();
        if in_flight.get(session_id) == Some(&token) {
            in_flight.remove(session_id);
            true
        } else {
            false
        }
    }

    pub(crate) fn hold(&self, session_id: &str) {
        self.held.lock().unwrap().insert(session_id.to_string());
    }

    fn release(&self, session_id: &str) {
        self.held.lock().unwrap().remove(session_id);
    }

    fn take_hold(&self, session_id: &str) -> bool {
        self.held.lock().unwrap().remove(session_id)
    }
}

fn emit_queue(app: &AppHandle, session_id: &str) {
    let state = app.state::<AppState>();
    let messages = db::list_queued_messages(&state.db, session_id);
    let _ = app.emit(
        "chat://queue",
        json!({ "sessionId": session_id, "messages": messages }),
    );
}

/// Takes `session_id`'s next message to send, if it's idle, has one, and
/// none is already on its way. The caller sends it with the token.
fn take_next(state: &AppState, session_id: &str) -> Option<(QueuedMessage, u64)> {
    if super::is_generating(state, session_id) {
        return None;
    }
    let token = state.message_queue.begin(session_id)?;
    match db::take_queued_message(&state.db, session_id) {
        Some(message) => Some((message, token)),
        None => {
            state.message_queue.abandon(session_id, token);
            None
        }
    }
}

/// What a turn end does with the queue: nothing if that turn was stopped,
/// else take the next message.
fn take_at_turn_end(state: &AppState, session_id: &str) -> Option<(QueuedMessage, u64)> {
    if state.message_queue.take_hold(session_id) {
        return None;
    }
    take_next(state, session_id)
}

/// Sends `session_id`'s next queued message if it's idle. True if one went.
pub(crate) fn drain(app: &AppHandle, session_id: &str) -> bool {
    let next = take_next(&app.state::<AppState>(), session_id);
    dispatch(app, session_id, next)
}

/// A turn on `session_id` just ended. True if a queued message went, which
/// starts the next turn.
pub(crate) fn on_turn_end(app: &AppHandle, session_id: &str) -> bool {
    let next = take_at_turn_end(&app.state::<AppState>(), session_id);
    dispatch(app, session_id, next)
}

fn dispatch(app: &AppHandle, session_id: &str, next: Option<(QueuedMessage, u64)>) -> bool {
    let Some((message, token)) = next else {
        return false;
    };
    emit_queue(app, session_id);
    let app = app.clone();
    tauri::async_runtime::spawn(async move { send(&app, message, token).await });
    true
}

async fn send(app: &AppHandle, message: QueuedMessage, token: u64) {
    let state = app.state::<AppState>();
    let session_id = message.conversation_id.clone();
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
        // The open chat shows it now; the backend saves it.
        let _ = app.emit(
            &format!("chat://{session_id}/user_message"),
            json!({ "content": message.text, "attachments": attachments }),
        );
        // Asked about taking a followed task over when it was queued
        // (`take_over_task`), so it goes as is.
        backend
            .send(app, &session_id, message.text.clone(), attachments)
            .await
    }
    .await;
    let Err(error) = result else {
        return;
    };
    if state.message_queue.abandon(&session_id, token) {
        db::requeue_at_head(&state.db, &message, &error);
        emit_queue(app, &session_id);
    } else {
        let _ = app.emit(&format!("chat://{session_id}/error"), error);
    }
}

/// Queues `text` (with staged `attachments` ids) at the back of
/// `session_id`'s queue, to go with this agent choice.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn queue_message(
    app: AppHandle,
    state: State<AppState>,
    session_id: String,
    text: String,
    attachments: Vec<String>,
    backend_id: String,
    model: String,
    effort: Option<String>,
    agent_mode: Option<String>,
) -> Result<(), String> {
    let attachments: Vec<Attachment> =
        crate::attachments::load_all(&crate::attachments::root(), &attachments)?;
    let was_empty = db::list_queued_messages(&state.db, &session_id).is_empty();
    db::enqueue_message(
        &state.db,
        &session_id,
        NewQueuedMessage {
            text: &text,
            attachments: &attachments,
            backend_id: &backend_id,
            model: &model,
            effort: effort.as_deref(),
            agent_mode: agent_mode.as_deref(),
        },
    );
    emit_queue(&app, &session_id);
    // The turn it was queued behind may have ended while it was on its way
    // here. Only for a queue that was empty: older ones (kept from before a
    // restart) wait for a turn end or Send now.
    if was_empty {
        drain(&app, &session_id);
    }
    Ok(())
}

#[tauri::command]
pub fn list_queued_messages(state: State<AppState>, session_id: String) -> Vec<QueuedMessage> {
    db::list_queued_messages(&state.db, &session_id)
}

#[tauri::command]
pub fn edit_queued_message(app: AppHandle, state: State<AppState>, id: i64, text: String) {
    if let Some(session_id) = db::edit_queued_message(&state.db, id, &text) {
        emit_queue(&app, &session_id);
    }
}

#[tauri::command]
pub fn remove_queued_message(app: AppHandle, state: State<AppState>, id: i64) {
    if let Some(session_id) = db::remove_queued_message(&state.db, id) {
        emit_queue(&app, &session_id);
    }
}

/// Moves a queued message to `index` (0 = next to go).
#[tauri::command]
pub fn move_queued_message(app: AppHandle, state: State<AppState>, id: i64, index: usize) {
    if let Some(session_id) = db::move_queued_message(&state.db, id, index) {
        emit_queue(&app, &session_id);
    }
}

/// Send now: moves the message to the head, then sends it at once if the
/// conversation is idle, or stops the running turn so it goes as that turn
/// ends.
#[tauri::command]
pub fn send_queued_message_now(app: AppHandle, state: State<AppState>, id: i64) {
    let Some(session_id) = db::move_queued_message(&state.db, id, 0) else {
        return;
    };
    emit_queue(&app, &session_id);
    if send_now_stops_turn(&state, &session_id) {
        backend::cancel(&state, &session_id);
    } else {
        drain(&app, &session_id);
    }
}

/// Clears any Stop hold, and says whether a turn is running that Send now
/// must stop first (its end then sends the head).
fn send_now_stops_turn(state: &AppState, session_id: &str) -> bool {
    state.message_queue.release(session_id);
    super::is_generating(state, session_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat::tests::test_state;

    fn queue(state: &AppState, session: &str, text: &str) -> i64 {
        db::enqueue_message(
            &state.db,
            session,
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

    fn generating(state: &AppState, session: &str, active: bool) {
        let mut set = state.generating.lock().unwrap();
        if active {
            set.insert(session.into());
        } else {
            set.remove(session);
        }
    }

    /// A user turn: started (what `set_generating` reports), then ended.
    fn run_turn(state: &AppState, session: &str) {
        generating(state, session, true);
        state.message_queue.turn_started(session);
        generating(state, session, false);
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
        // Other conversations aren't held up by it.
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

        // Send now on an idle chat: straight out, the picked one first.
        state.message_queue.hold("s");
        db::move_queued_message(&state.db, two, 0);
        assert!(!send_now_stops_turn(&state, "s"));
        assert_eq!(text(take_next(&state, "s")).as_deref(), Some("two"));
    }

    #[test]
    fn send_now_on_a_busy_chat_stops_the_turn_and_goes_at_its_end() {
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
