mod agent_loop;
pub(crate) mod agent_switch;
pub(crate) mod events;
pub mod history;
pub mod live;
pub mod queue;
mod sub_agents;
pub(crate) mod transcript;
pub mod usage;

use crate::app_context::AppContext;
use crate::backend::{self, NativeBackend};
use crate::db;
use crate::state::{blocking, AppState};
use crate::tools::ToolCall;
use ai_leash_protocol::transcript::TurnOutcome;
use history::emit_thread_changed;
use serde::{Deserialize, Serialize};
use serde_json::json;

pub use agent_loop::Reply;
pub(crate) use agent_loop::{
    push_call, push_message, push_message_with, push_result, remember_in_memory, rewrite_row,
    save_row, start_writing,
};
pub(crate) use sub_agents::{
    background_result_call, open_background_turn, run_sub_agent, save_turn_start,
};

#[derive(Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<ToolCall>>,
    /// Files the user attached to this (user) message — see
    /// `crate::attachments`. Never serialized: this struct doubles as the
    /// literal message a native provider gets, and each provider turns
    /// these into its own content parts (`provider::wire`).
    #[serde(default, skip_serializing)]
    pub attachments: Vec<crate::attachments::Attachment>,
}

pub struct TurnResult {
    pub content: String,
    pub tool_calls: Option<Vec<ToolCall>>,
    pub prompt_tokens: Option<u64>,
    pub completion_tokens: Option<u64>,
}

/// A turn starts on `thread_id`. Every turn, native or ACP, goes through here
/// and `turn_ended`, so `AppState::generating` always says what's running, and
/// everyone hears of it: the thread's followers (`live.rs`), and with
/// `thread://generating` the lists of threads. `autonomous`: nobody typed this
/// turn (see `agent_loop::run_with_cancellation`).
pub(crate) fn turn_started(ctx: &AppContext, thread_id: &str, autonomous: bool) {
    start_turn(ctx, thread_id, autonomous, !autonomous);
}

/// `turn_started` for a turn that isn't autonomous, and isn't the queued
/// message's either: an ACP agent's own, or one the app opens there. A message
/// that's on its way stays so until its own turn starts.
pub(crate) fn turn_started_ahead(ctx: &AppContext, thread_id: &str) {
    start_turn(ctx, thread_id, false, false);
}

fn start_turn(ctx: &AppContext, thread_id: &str, autonomous: bool, is_queued_message: bool) {
    let state = &ctx.state;
    {
        let mut generating = state.generating.lock().unwrap();
        generating.insert(thread_id.to_string());
        if is_queued_message {
            state.message_queue.turn_started(thread_id);
        } else if !autonomous {
            state.message_queue.release(thread_id);
        }
    }
    live::turn_started(state, thread_id, autonomous);
    emit_generating(ctx, thread_id, true, autonomous);
}

/// The turn is over, once its messages are saved. `error`: why it failed, for
/// the user.
pub(crate) fn turn_ended(
    ctx: &AppContext,
    thread_id: &str,
    autonomous: bool,
    outcome: TurnOutcome,
    error: Option<String>,
) {
    let state = &ctx.state;
    state.generating.lock().unwrap().remove(thread_id);
    if state.reconnect_after_turn.lock().unwrap().remove(thread_id) {
        crate::backend::disconnect(state, thread_id);
    }
    live::turn_ended(state, thread_id, outcome, error);
    emit_generating(ctx, thread_id, false, autonomous);
}

fn emit_generating(ctx: &AppContext, thread_id: &str, active: bool, autonomous: bool) {
    let _ = ctx.emit(
        "thread://generating",
        json!({ "threadId": thread_id, "active": active, "autonomous": autonomous }),
    );
    // A turn can be a thread's first.
    crate::projects::changed(ctx);
}

/// Drops `thread_id`'s live connection (`backend::disconnect`) so its next
/// turn reconnects — now if it's idle, else once its turn in flight ends
/// (`turn_ended`), which a connection dropped mid-turn would cut short.
/// How a thread's new checkout (`tools::attach_project`) reaches an ACP agent.
pub(crate) fn reconnect_after_turn(state: &AppState, thread_id: &str) {
    let generating = state.generating.lock().unwrap();
    if generating.contains(thread_id) {
        state
            .reconnect_after_turn
            .lock()
            .unwrap()
            .insert(thread_id.to_string());
    } else {
        drop(generating);
        crate::backend::disconnect(state, thread_id);
    }
}

/// Whether `thread_id` has a turn in flight.
pub(crate) fn is_generating(state: &AppState, thread_id: &str) -> bool {
    state.generating.lock().unwrap().contains(thread_id)
}

/// Stops `thread_id`'s turn.
fn stop(state: &AppState, thread_id: &str) {
    // Stopped means "don't keep going": its end doesn't send the next
    // queued message (see `queue`).
    state.message_queue.hold(thread_id);
    backend::cancel(state, thread_id);
}

pub fn cancel_prompt(ctx: &AppContext, thread_id: String) -> Result<(), String> {
    stop(&ctx.state, &thread_id);
    Ok(())
}

/// Signals cancellation like `cancel_prompt`, then actually waits for any
/// turn currently running for `thread_id` to stop before returning — i.e.
/// for `run_with_cancellation`'s per-thread lock (`state.thread_locks`) to
/// be released, which only happens once the turn's loop observes the flag
/// (or finishes on its own) and returns. A no-op, near-instant wait when
/// nothing is running for this thread (the lock is either absent or
/// uncontended).
///
/// Used by `history::delete_thread` so a still-running turn's
/// `push_message`/`save_message` calls can never land *after* the
/// thread's rows are gone — without this, `upsert_thread`'s
/// `INSERT ... ON CONFLICT DO UPDATE` would silently resurrect the row a
/// moment after it was deleted.
pub(crate) async fn cancel_and_await_idle(state: &AppState, thread_id: &str) {
    backend::cancel(state, thread_id);
    await_idle(state, thread_id).await;
}

/// Waits for `thread_id`'s turn in flight, if any, to end — so a
/// background result isn't written into the middle of it.
pub(crate) async fn await_idle(state: &AppState, thread_id: &str) {
    let lock = state.thread_locks.lock().unwrap().get(thread_id).cloned();
    if let Some(lock) = lock {
        let _guard = lock.lock().await;
    }
}

/// The local "/clear" command — see `ThreadView.tsx`'s `LOCAL_COMMANDS`. No
/// ACP agent implements a matching request (the protocol doesn't define
/// one), so this is entirely our own bookkeeping, not anything sent over
/// the wire: wipes the on-disk and in-memory transcript for `thread_id`
/// *and* every sub-agent it spawned (sub-agents are scoped to whichever
/// thread spawned them, so clearing/deleting one takes its sub-agents
/// with it — see `db::clear_thread`'s doc comment), and — if an ACP
/// subprocess is currently attached to any of them — drops our handle to it
/// too. That subprocess isn't killed outright (a turn could still be in
/// flight); it just winds down on its own once idle, the same as switching
/// to a different agent does (see `ensure_acp_session`'s doc comment) — the
/// *next* prompt for this thread then starts a genuinely fresh
/// `session/new` instead of continuing a thread the agent still
/// remembers everything about, since ACP has no session/truncate. That
/// guarantee depends on `db::clear_thread` also dropping this
/// thread's `acp_agent_sessions` row — without it, the stored
/// agent-native session id would survive the clear and the next connection
/// would `session/load` straight back into the same agent-side context.
/// The frontend only calls this while nothing is generating (mirroring
/// `retry_last`), so there's no live turn whose `push_message` calls could
/// otherwise land in the freshly-cleared history right after this runs.
pub async fn clear_thread(ctx: &AppContext, thread_id: String) -> Result<(), String> {
    let ctx = ctx.clone();
    blocking(move || {
        clear_thread_blocking(&ctx, &thread_id);
        Ok(())
    })
    .await
}

fn clear_thread_blocking(ctx: &AppContext, thread_id: &str) {
    let state = &ctx.state;
    // Sub-agent ids must be read *before* the DB wipe below deletes their
    // thread rows — there'd be nothing left to query afterward.
    let sub_agent_ids: Vec<String> =
        db::list_sub_agents_for_parent(&state.db, thread_id, usize::MAX)
            .into_iter()
            .map(|s| s.id)
            .collect();
    for id in std::iter::once(thread_id.to_string()).chain(sub_agent_ids) {
        backend::close(state, &id, false);
        usage::forget(ctx, &id);
    }
    db::clear_thread(&state.db, thread_id);
    live::forget(state, thread_id);
    // The row itself stays (see `db::clear_thread`), but its sub-agents
    // and activity don't — let the nav panel refresh.
    emit_thread_changed(ctx, thread_id, "cleared");
}

/// The native backend's "/compact" (`Backend::compact`). An ACP agent's
/// real context lives inside its own subprocess — nothing to compact from
/// out here — and some agents implement a genuine `/compact` of their own
/// that intercepting the name locally would otherwise shadow.
///
/// Asks the model itself for a summary of what it has seen so far (the
/// in-memory history a turn sends) — a plain one-shot completion
/// (`ModelClient::complete`, no tools, no streaming) — then wipes the
/// on-disk/in-memory history exactly like `clear_thread` does. On
/// disk the transcript becomes one `compaction` row holding the summary
/// (shown as the "Context compacted" divider, like an agent's own
/// compaction); in memory, the synthetic `user` message `history`'s
/// `compaction_context` makes of it, so the *next* real turn still has it
/// as context (and a reload rebuilds the same).
pub(crate) async fn compact(
    state: &AppState,
    thread_id: &str,
    native: &NativeBackend,
) -> Result<(), String> {
    history::ensure_in_memory(state, thread_id);
    let mut prompt_history = state
        .thread_messages
        .lock()
        .unwrap()
        .get(thread_id)
        .cloned()
        .unwrap_or_default();
    if prompt_history.is_empty() {
        return Err("Nothing to compact yet.".to_string());
    }
    prompt_history.push(ChatMessage {
        role: "user".into(),
        content: "Summarize this thread so far in a concise paragraph that preserves \
                  important context, decisions, and any unresolved tasks, so it can be used as \
                  the starting context for continuing it. Write only the summary itself, no \
                  preamble or heading."
            .into(),
        tool_calls: None,
        attachments: Vec::new(),
    });

    let summary = native
        .provider
        .client()
        .complete(&native.model, &prompt_history, &native.settings)
        .await
        .map_err(|e| e.message().to_string())?;

    state.thread_messages.lock().unwrap().remove(thread_id);
    state.touched_dirs.lock().unwrap().remove(thread_id);
    // The old figure counted the transcript that's just been replaced by
    // its summary; the next turn reports a fresh one.
    state.context_usage.lock().unwrap().remove(thread_id);
    db::clear_thread(&state.db, thread_id);
    remember_in_memory(state, thread_id, history::compaction_context(&summary));
    save_row(state, thread_id, "compaction", summary);
    live::start_over(state, thread_id);
    Ok(())
}

/// One turn of the native agent loop on a top-level thread, holding
/// its per-thread lock — shared by a typed message, a retry and a
/// finished sub-agent's result (`autonomous`).
pub(crate) async fn run_turn(
    ctx: &AppContext,
    thread_id: &str,
    native: &NativeBackend,
    autonomous: bool,
) -> Result<(), String> {
    agent_loop::run_with_cancellation(ctx, thread_id, thread_id, native, autonomous).await
}

/// Drops everything after the last user message, then
/// re-runs generation on the existing history. Used for both "regenerate this
/// response" (last message is assistant/tool) and "retry this message" (last
/// message is already the user's, e.g. a previous attempt errored before any
/// reply came back) — in both cases the effect is "answer the last user
/// message again from scratch".
pub(crate) async fn retry(
    ctx: &AppContext,
    thread_id: &str,
    native: &NativeBackend,
) -> Result<(), String> {
    let state = &ctx.state;
    history::ensure_in_memory(state, thread_id);
    {
        let mut threads = state.thread_messages.lock().unwrap();
        if let Some(history) = threads.get_mut(thread_id) {
            while matches!(history.last(), Some(m) if m.role != "user") {
                history.pop();
            }
        }
    }
    db::delete_after_last_user_message(&state.db, thread_id);
    live::start_over(state, thread_id);
    run_turn(ctx, thread_id, native, false).await
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::db::Db;
    use std::sync::atomic::AtomicBool;
    use std::sync::Arc;
    use tokio::sync::Mutex as AsyncMutex;

    fn temp_db() -> Db {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        Db::open(path)
    }

    pub(crate) fn test_state() -> AppState {
        AppState::new(temp_db())
    }

    #[test]
    fn a_turn_is_tracked_from_start_to_end() {
        let t = crate::app_context::tests::test_context();
        let event = |active| {
            (
                "thread://generating".to_string(),
                json!({ "threadId": "t1", "active": active, "autonomous": false }),
            )
        };

        turn_started(&t.ctx, "t1", false);
        assert!(t.ctx.state.generating.lock().unwrap().contains("t1"));
        assert_eq!(t.events.take(), [event(true)]);

        turn_ended(&t.ctx, "t1", false, TurnOutcome::Done, None);
        assert!(t.ctx.state.generating.lock().unwrap().is_empty());
        assert_eq!(t.events.take(), [event(false)]);
    }

    #[test]
    fn top_level_session_id_resolves_a_registered_sub_agent_to_its_parent() {
        let state = test_state();
        state
            .sub_agent_parents
            .lock()
            .unwrap()
            .insert("sub-1".into(), "conv-1".into());

        assert_eq!(
            crate::commands::top_level_thread_id(&state, "sub-1"),
            "conv-1"
        );
        assert_eq!(
            crate::commands::top_level_thread_id(&state, "conv-1"),
            "conv-1"
        );
        // Ids are opaque — a lookalike that was never registered is its own root.
        assert_eq!(
            crate::commands::top_level_thread_id(&state, "conv-1::spawn_sub_agent::x"),
            "conv-1::spawn_sub_agent::x"
        );
    }

    #[test]
    fn cancel_sets_the_flag_for_a_known_session() {
        let state = test_state();
        let flag = Arc::new(AtomicBool::new(false));
        state
            .cancellations
            .lock()
            .unwrap()
            .insert("sess".to_string(), flag.clone());

        backend::cancel(&state, "sess");

        assert!(flag.load(std::sync::atomic::Ordering::SeqCst));
    }

    #[tokio::test]
    async fn cancel_and_await_idle_returns_immediately_when_nothing_is_running() {
        let state = test_state();
        // No entry in `thread_locks` for this id at all — must not hang.
        cancel_and_await_idle(&state, "sess").await;
    }

    #[tokio::test]
    async fn cancel_and_await_idle_waits_for_an_in_flight_turn_to_release_its_lock() {
        let state = test_state();
        let lock = Arc::new(AsyncMutex::new(()));
        state
            .thread_locks
            .lock()
            .unwrap()
            .insert("sess".to_string(), lock.clone());

        // Simulate `run_with_cancellation` holding the thread lock for the
        // duration of an in-flight turn.
        let guard = lock.clone().lock_owned().await;
        let released = Arc::new(AtomicBool::new(false));
        let released_writer = released.clone();
        let turn = tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(30)).await;
            released_writer.store(true, std::sync::atomic::Ordering::SeqCst);
            drop(guard);
        });

        cancel_and_await_idle(&state, "sess").await;

        assert!(
            released.load(std::sync::atomic::Ordering::SeqCst),
            "must not return before the in-flight turn actually released the lock"
        );
        turn.await.unwrap();
    }
}
