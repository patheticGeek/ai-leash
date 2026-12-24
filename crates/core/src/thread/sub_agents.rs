use super::agent_loop::{push_message, run_agent_loop};
use super::ChatMessage;
use crate::app_context::AppContext;
use crate::backend::{BackgroundResult, NativeBackend};
use crate::tools::{ToolCall, ToolCallFunction};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use uuid::Uuid;

/// Runs one turn of an isolated sub-agent, for `spawn_sub_agent` and
/// `message_sub_agent`: its own history (just the given prompt the first
/// time, its earlier runs after that) and its own `thread://{sub_thread_id}/...`
/// event stream, so the UI can render it as a nested thread under the
/// parent's `spawn_sub_agent` tool call. It shares the parent's cancellation
/// flag (stopping the parent stops any sub-agent it spawned) and scopes
/// AGENTS.md/skills/touched-directory tracking to the *parent* thread, so
/// work the sub-agent does still counts toward the parent's directory
/// scoping. It cannot itself call `spawn_sub_agent` — sub-agents are capped
/// at one level deep.
///
/// Every message pushed during the run is durably persisted to SQLite via
/// `push_message`, just like a top-level thread's — only the in-memory
/// `thread_messages` copy is dropped once this returns (see below), so
/// `load_thread_history`/`tools::read_sub_agent` can still recover the
/// full transcript afterward straight from disk.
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

        let loop_result =
            run_agent_loop(ctx, sub_thread_id, owner_thread_id, native, cancel_flag).await;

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
        };
        match (loop_result, final_text) {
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
        }
    })
}

/// The `turn_start` row and its live event alone, for a turn that opens
/// with no message of the user's: an ACP agent's own
/// (`acp::events::push_turn_start`), or one a background result starts
/// (`open_background_turn`). The transcript shows that turn apart from the
/// one before it, live (`thread://{thread_id}/turn_start`) and after a
/// reload; its time (`db::set_message_duration`) and figures
/// (`db::close_ledger_turn`) land on it, so they don't replace the turn
/// before's. Never sent to a model as history (`thread::history`).
pub(crate) fn save_turn_start(ctx: &AppContext, thread_id: &str) {
    let state = &ctx.state;
    if let Ok(root) = crate::commands::get_thread_root(state, thread_id) {
        crate::db::save_message(
            &state.db,
            thread_id,
            &root.project_root.to_string_lossy(),
            &ChatMessage {
                role: "turn_start".into(),
                content: String::new(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
    }
    let _ = ctx.emit(&format!("thread://{thread_id}/turn_start"), ());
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

/// Persists and emits the `sub_agent_result` tool-call/tool-result pair a
/// finished sub-agent's result is represented as in `thread_id`'s own
/// transcript — a real pair, not a bare injected message, so it renders in
/// the UI exactly like any other tool call (live, via these two events; and
/// on reload, via `messagesToEntries`' existing assistant-tool_calls/tool
/// pairing) instead of being an invisible, dangling `tool`-role message with
/// nothing to attach it to.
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
    let (call_id, call, output) = background_result_messages(tool, arguments.clone(), result);
    push_message(state, thread_id, call);
    let _ = ctx.emit(
        &format!("thread://{thread_id}/tool_call"),
        crate::thread::events::ToolCallEvent::native(&call_id, tool, arguments),
    );
    push_message(state, thread_id, output);
    let _ = ctx.emit(
        &format!("thread://{thread_id}/tool_result"),
        crate::thread::events::ToolResultEvent::new(&call_id, result),
    );
}

/// The tool-call/tool-result pair `record_background_result` records, with
/// its call id: also written straight to the database at startup for a
/// sub-agent the app quit in the middle of
/// (`tools::sub_agent_tools::interrupt_orphaned_sub_agents`).
pub(crate) fn background_result_messages(
    tool: &str,
    arguments: serde_json::Value,
    result: &str,
) -> (String, ChatMessage, ChatMessage) {
    let call_id = Uuid::new_v4().to_string();
    let call = ChatMessage {
        role: "assistant".into(),
        content: String::new(),
        tool_calls: Some(vec![ToolCall {
            id: Some(call_id.clone()),
            function: ToolCallFunction {
                name: tool.into(),
                arguments,
            },
            ..Default::default()
        }]),
        attachments: Vec::new(),
    };
    let output = ChatMessage {
        role: "tool".into(),
        content: result.to_string(),
        tool_calls: None,
        attachments: Vec::new(),
    };
    (call_id, call, output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// The turn a background result starts opens with its marker, then the
    /// result as a tool call and its output, saved and sent alike.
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

        let events = t.events.take();
        let names: Vec<_> = events.iter().map(|(name, _)| name.as_str()).collect();
        assert_eq!(
            names,
            [
                "thread://t1/turn_start",
                "thread://t1/tool_call",
                "thread://t1/tool_result",
            ]
        );
        assert_eq!(events[1].1["name"], "sub_agent_result");
        assert_eq!(events[2].1["result"], "Done.");
        assert_eq!(events[1].1["id"], events[2].1["id"]);

        let saved = crate::db::load_messages(t.ctx.db(), "t1");
        let roles: Vec<_> = saved.iter().map(|m| m.role.as_str()).collect();
        assert_eq!(roles, ["turn_start", "assistant", "tool"]);
    }
}
