//! The `Backend` trait: whoever answers a thread — the native agent (a provider
//! driven by our own agent loop, `NativeBackend`) or an external ACP agent
//! that runs its own (`crate::acp::AcpBackend`). Sending a message, running a
//! sub-agent's task and handing a finished sub-agent's result back all go
//! through it, so `thread/`, `tools/` and `mcp_bridge` never branch on which
//! kind they're talking to.
//!
//! Methods return boxed futures rather than using `async fn`: the trait is
//! used as `dyn Backend`, and `async fn` in traits isn't object-safe. The
//! explicit future type also breaks the type-inference cycle between the
//! native agent loop, `execute_tool` and `spawn_sub_agent`.

pub mod builtin;
mod native;
pub(crate) mod offers;
pub mod presets;
pub mod registry;
mod secrets;
mod settings;

pub use native::NativeBackend;

use crate::app_context::AppContext;
use crate::attachments::Attachment;
use crate::state::AppState;
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::sync::Mutex;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// What a backend supports, so callers ask instead of checking its kind.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Capabilities {
    /// Its models can be listed; otherwise the model id is free text.
    pub model_listing: bool,
    /// Runs its own agent loop (tools, history) rather than ours — ACP.
    pub owns_agent_loop: bool,
    /// Accepts our tool definitions and returns tool calls.
    pub native_tools: bool,
    /// Streams reasoning separately from the answer.
    pub thinking: bool,
    /// Picks up a previous session's context on reconnect.
    pub resume: bool,
    /// Honors a reasoning-effort setting.
    pub effort: bool,
    /// Can run `/compact`'s summarization call.
    pub compaction: bool,
    /// Can answer the last message again (`retry`).
    pub retry: bool,
    /// Advertises its own slash commands.
    pub slash_commands: bool,
}

pub trait Backend: Send + Sync {
    fn capabilities(&self) -> Capabilities;

    /// The native agent and model this thread's sub-agents run on
    /// when `spawn_sub_agent` names no ACP agent. For an ACP backend that's
    /// the one the frontend sent along with the agent (until the backend
    /// registry replaces it — PLAN.md, Phase 5 step 3).
    fn native(&self) -> &NativeBackend;

    /// Gets ready ahead of the first message (an ACP agent's subprocess
    /// connects), so a failure shows before there's typed text to strand.
    /// Nothing to do for a backend that keeps no connection.
    fn warm(&self, _ctx: &AppContext, _session_id: &str) {}

    /// Runs the user's `message` on `thread_id`, with the files the user
    /// attached to it (`crate::attachments`, stored on the message).
    /// `client_ids`: what the clients that sent it call it, saved with it
    /// (`db::Beside::of_clients`), so they know it when they're told of it.
    /// Several when queued messages went as one. Resolves once the turn has
    /// finished, or can't come any more. An error: the message isn't in the
    /// thread, or its turn failed.
    fn send<'a>(
        &'a self,
        ctx: &'a AppContext,
        thread_id: &'a str,
        message: String,
        attachments: Vec<Attachment>,
        client_ids: &'a [String],
    ) -> BoxFuture<'a, Result<(), String>>;

    /// Takes a turn on what's already been added to `thread_id`'s history —
    /// a message another agent's thread sent it (`board::messaging`), which
    /// that code persisted itself. Nobody typed it, so it's `autonomous`.
    /// `prompt` is that message as the agent should get it: an ACP agent
    /// keeps its own history, so it's sent there as a prompt; our own loop
    /// already has it in history.
    fn continue_turn<'a>(
        &'a self,
        ctx: &'a AppContext,
        thread_id: &'a str,
        prompt: String,
    ) -> BoxFuture<'a, Result<(), String>>;

    /// Runs a sub-agent's one task under its own `sub_thread_id` and
    /// resolves to its final text. `cancel_flag` is the sub-agent's Stop.
    fn run_task<'a>(
        &'a self,
        ctx: &'a AppContext,
        owner_thread_id: &'a str,
        sub_thread_id: &'a str,
        prompt: &'a str,
        cancel_flag: &'a Arc<AtomicBool>,
    ) -> BoxFuture<'a, Result<String, String>>;

    /// Answers the last user message again from scratch. Only when
    /// `capabilities().retry` — an ACP agent keeps its own history.
    fn retry<'a>(
        &'a self,
        _ctx: &'a AppContext,
        _session_id: &'a str,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async { Err("This agent can't retry a turn.".to_string()) })
    }

    /// Summarizes `thread_id`'s transcript and replaces it with the summary.
    /// Only when `capabilities().compaction`.
    fn compact<'a>(
        &'a self,
        _ctx: &'a AppContext,
        _session_id: &'a str,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async { Err("This agent can't compact a thread.".to_string()) })
    }

    /// Something `thread_id` started in the background has finished (a
    /// sub-agent, a background terminal): records it in `thread_id`'s
    /// transcript and lets this backend react to it with a new turn nobody
    /// typed.
    fn deliver_background_result<'a>(
        &'a self,
        ctx: &'a AppContext,
        thread_id: &'a str,
        result: BackgroundResult,
    ) -> BoxFuture<'a, ()>;
}

/// A finished piece of background work, as the thread that started it hears
/// about it: a tool-call-shaped transcript entry (`tool`, `arguments`,
/// `result`), and for an ACP agent a prompt of `header` then `result`.
pub struct BackgroundResult {
    pub tool: &'static str,
    pub arguments: serde_json::Value,
    pub header: String,
    pub result: String,
}

/// The native agent's background results waiting for their thread's turn to
/// end, in the order they came in (an ACP agent's wait on its connection's
/// command queue).
#[derive(Default)]
pub struct PendingResults(Mutex<HashMap<String, Vec<BackgroundResult>>>);

impl PendingResults {
    pub fn push(&self, thread_id: &str, result: BackgroundResult) {
        self.0
            .lock()
            .unwrap()
            .entry(thread_id.to_string())
            .or_default()
            .push(result);
    }

    /// Everything waiting for `thread_id`, which then has nothing waiting.
    pub fn take(&self, thread_id: &str) -> Vec<BackgroundResult> {
        self.0.lock().unwrap().remove(thread_id).unwrap_or_default()
    }
}

/// Stops whatever is running on `thread_id` — the native loop's
/// cancellation flag and, if an ACP agent is attached, its in-flight
/// prompt. Purely a signal: doesn't wait for the turn to notice; see
/// `thread::cancel_and_await_idle` for that.
pub fn cancel(state: &AppState, thread_id: &str) {
    if let Some(flag) = state.cancellations.lock().unwrap().get(thread_id) {
        flag.store(true, std::sync::atomic::Ordering::SeqCst);
    }
    // Fails when nothing waits.
    let _ = state.turn_stops.send(thread_id.into());
    crate::acp::cancel(state, thread_id);
}

/// Drops `thread_id`'s live connection, if its backend keeps one (an ACP
/// subprocess), without touching its history. The subprocess isn't killed
/// outright — a turn could still be in flight — it winds down once idle,
/// and the next message starts a fresh connection.
pub fn disconnect(state: &AppState, thread_id: &str) {
    state.acp_sessions.lock().unwrap().remove(thread_id);
}

/// Forgets everything held in memory for `thread_id` — its connection and
/// the history/scoping state that isn't itself in SQLite, so a DB wipe
/// alone doesn't reset it. `forget_permission_mode` is `false` for
/// "/clear" (the id is reused and keeps its permission level) and `true`
/// for a deleted thread.
pub fn close(state: &AppState, thread_id: &str, forget_permission_mode: bool) {
    disconnect(state, thread_id);
    state.thread_messages.lock().unwrap().remove(thread_id);
    state.touched_dirs.lock().unwrap().remove(thread_id);
    state.moved_from.lock().unwrap().remove(thread_id);
    crate::acp::rate_limit::cancel_timer(state, thread_id);
    // Cleared or deleted: its background terminals end with it.
    crate::bg_terminals::kill_for_session(state, thread_id, true);
    crate::browser::forget(state, thread_id);
    if forget_permission_mode {
        state.permission_levels.lock().unwrap().remove(thread_id);
    }
}

#[cfg(test)]
mod pending_results_tests {
    use super::*;

    #[test]
    fn takes_a_threads_results_once_in_order() {
        let pending = PendingResults::default();
        for (thread, id) in [("a", "1"), ("b", "2"), ("a", "3")] {
            pending.push(
                thread,
                BackgroundResult {
                    tool: "terminal_exited",
                    arguments: serde_json::Value::Null,
                    header: String::new(),
                    result: id.into(),
                },
            );
        }
        let ids = |thread| -> Vec<String> {
            pending.take(thread).into_iter().map(|r| r.result).collect()
        };
        assert_eq!(ids("a"), ["1", "3"]);
        // Another waiter on the same thread finds nothing left to run.
        assert!(ids("a").is_empty());
        assert_eq!(ids("b"), ["2"]);
    }
}
