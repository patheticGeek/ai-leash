use super::agent_loop::{outcome, push_message, run_agent_loop};
use super::{live, ChatMessage};
use crate::app_context::AppContext;
use crate::backend::{BackgroundResult, NativeBackend};
use crate::tools::{ToolCall, ToolCallFunction};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use uuid::Uuid;

/// Runs one turn of an isolated sub-agent, for `spawn_sub_agent` and
/// `message_sub_agent`: its own history (just the given prompt the first
/// time, its earlier runs after that) and its own id, so
/// it's shown and followed like any thread. It shares the parent's cancellation
/// flag (stopping the parent stops any sub-agent it spawned) and scopes
/// AGENTS.md/skills/touched-directory tracking to the *parent* thread, so
/// work the sub-agent does still counts toward the parent's directory
/// scoping. It cannot itself call `spawn_sub_agent` — sub-agents are capped
/// at one level deep.
///
/// Every message pushed during the run is durably persisted to SQLite via
/// `push_message`, just like a top-level thread's — only the in-memory
/// `thread_messages` copy is dropped once this returns (see below), so
/// its tab and `tools::read_sub_agent` can still get the full transcript
/// afterward straight from disk.
///
/// This is a plain `fn` returning a boxed, type-erased future rather than an
/// `async fn` on purpose: `run_agent_loop` calls `execute_tool` which (for
/// the `spawn_sub_agent` tool) calls back into `run_sub_agent`, a genuine
/// cycle in the call graph. An `async fn`'s return type is an opaque type inferred from
/// its body, and rustc can't resolve that inference through a structural
/// cycle (`error[E0391]: cycle detected when computing type of opaque`) even
/// with `Box::pin` at the call site — boxing there only fixes the infinite
/// *size* problem, not the type-inference cycle. Giving this function an
/// explicit, already-concrete signature (`Pin<Box<dyn Future + Send>>`)
/// breaks the cycle: callers see a fixed type immediately, with nothing left
/// to infer.
#[allow(clippy::too_many_arguments)]
pub(crate) fn run_sub_agent<'a>(
    ctx: &'a AppContext,
    owner_thread_id: &'a str,
    sub_thread_id: &'a str,
    prompt: &'a str,
    native: &'a NativeBackend,
    cancel_flag: &'a Arc<AtomicBool>,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<String, String>> + Send + 'a>> {
    Box::pin(async move {
        let state = &ctx.state;
        // A sub-agent the parent continues (`message_sub_agent`) picks up
        // its own earlier transcript, dropped from memory when its last run
        // ended; a fresh one has none.
        super::history::ensure_in_memory(state, sub_thread_id);
        push_message(
            state,
            sub_thread_id,
            ChatMessage {
                role: "user".into(),
                content: prompt.to_string(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        // Where this run starts: its result is only this run's reply, never
        // one from an earlier run.
        let start = state
            .thread_messages
            .lock()
            .unwrap()
            .get(sub_thread_id)
            .map_or(0, Vec::len);

        live::turn_started(state, sub_thread_id, false);
        let loop_result =
            run_agent_loop(ctx, sub_thread_id, owner_thread_id, native, cancel_flag).await;
        let was_stopped = cancel_flag.load(Ordering::SeqCst);

        let final_text = state
            .thread_messages
            .lock()
            .unwrap()
            .remove(sub_thread_id)
            .and_then(|history| {
                history
                    .into_iter()
                    .skip(start)
                    .rev()
                    .find(|m| m.role == "assistant" && !m.content.is_empty())
                    .map(|m| m.content)
            });

        // Every outcome leaves a real assistant message as the last one in
        // this sub-agent's own transcript: `db::get_sub_agent_for_parent`/
        // `list_sub_agents_for_parent` read its result as "its last
        // message", and the handed-back text alone only reaches the
        // *parent's* transcript (`record_sub_agent_result`).
        //
        // A loop error is an error even if some text came out first — `Err`
        // makes the caller (`sub_agent_tools.rs`) record it as failed and
        // format the result as `"Error: {e}"`, the same text pushed here and
        // the same shape `AcpBackend::run_task` uses.
        let push_final = |text: String| {
            push_message(
                state,
                sub_thread_id,
                ChatMessage {
                    role: "assistant".into(),
                    content: text,
                    tool_calls: None,
                    attachments: Vec::new(),
                },
            );
            // The next run reads it all again.
            state.thread_messages.lock().unwrap().remove(sub_thread_id);
        };
        let outcome = outcome(&loop_result, was_stopped);
        let result = match (loop_result, final_text) {
            (Err(e), _) => {
                push_final(format!("Error: {e}"));
                Err(e)
            }
            (Ok(()), Some(text)) => Ok(text),
            (Ok(()), None) => {
                let text = "Subtask finished without a final response.".to_string();
                push_final(text.clone());
                Ok(text)
            }
        };
        // The error is its last message already.
        live::turn_ended(state, sub_thread_id, outcome, None);
        result
    })
}

/// The `turn_start` row alone, for a turn that opens with no message of the
/// user's: an ACP agent's own (`acp::events::push_turn_start`), or one a
/// background result starts (`open_background_turn`). The transcript shows
/// that turn apart from the one before it; its time (`db::set_turn_seconds`)
/// and figures (`db::close_ledger_turn`) land on it, so they don't replace the
/// turn before's. Never sent to a model as history (`thread::history`).
pub(crate) fn save_turn_start(ctx: &AppContext, thread_id: &str) {
    super::save_row(&ctx.state, thread_id, "turn_start", String::new());
}

/// Background results (a sub-agent's, a background terminal's exit)
/// start the turn that reacts to them, for both backends: a `turn_start`,
/// then each result. Call it only once the thread is idle and that turn is
/// about to run, so the marker can't land inside another turn.
pub(crate) fn open_background_turn(
    ctx: &AppContext,
    thread_id: &str,
    results: &[BackgroundResult],
) {
    save_turn_start(ctx, thread_id);
    for result in results {
        record_background_result(
            ctx,
            thread_id,
            result.tool,
            result.arguments.clone(),
            &result.result,
        );
    }
}

/// Saves the `sub_agent_result` tool-call/tool-result pair a finished
/// sub-agent's result is represented as in `thread_id`'s own transcript — a
/// real pair, not a bare injected message, so it shows exactly like any other
/// tool call.
///
/// Shared by both backends, through `open_background_turn` — native
/// (`backend/native.rs`) and ACP (`acp::process::open_background_turn`). For the ACP case this is
/// *purely* AI Leash's own UI/history — ACP has no way to inject a synthetic
/// historical tool call into the agent's own context, so what's actually
/// sent to that subprocess is still a plain-text prompt; without this call,
/// that prompt would have no visible transcript entry in AI Leash at all.
fn record_background_result(
    ctx: &AppContext,
    thread_id: &str,
    tool: &str,
    arguments: serde_json::Value,
    result: &str,
) {
    let state = &ctx.state;
    let call = super::push_call(state, thread_id, background_result_call(tool, arguments));
    super::push_result(state, thread_id, call, result.to_string());
}

/// The tool call a background result is saved as: also written straight to
/// the database at startup for a sub-agent the app quit in the middle of
/// (`tools::sub_agent_tools::interrupt_orphaned_sub_agents`).
pub(crate) fn background_result_call(tool: &str, arguments: serde_json::Value) -> ToolCall {
    ToolCall {
        id: Some(Uuid::new_v4().to_string()),
        function: ToolCallFunction {
            name: tool.into(),
            arguments,
        },
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// The turn a background result starts opens with its marker, then the
    /// result as a tool call and its output.
    #[test]
    fn a_background_turn_opens_with_its_marker_then_each_result() {
        let t = crate::app_context::tests::test_context();
        t.ctx.state.thread_roots.lock().unwrap().insert(
            "t1".into(),
            crate::state::ThreadRoot {
                project_root: "/p".into(),
                cwd: "/p".into(),
            },
        );

        open_background_turn(
            &t.ctx,
            "t1",
            &[BackgroundResult {
                tool: "sub_agent_result",
                arguments: json!({ "id": "sub-1" }),
                header: String::new(),
                result: "Done.".into(),
            }],
        );

        let saved = crate::db::load_messages(t.ctx.db(), "t1");
        let roles: Vec<_> = saved.iter().map(|m| m.role.as_str()).collect();
        assert_eq!(roles, ["turn_start", "assistant", "tool"]);
        assert_eq!(saved[2].answers, Some(crate::db::call_item(saved[1].id, 0)));
        assert_eq!(saved[2].content, "Done.");
    }
}
