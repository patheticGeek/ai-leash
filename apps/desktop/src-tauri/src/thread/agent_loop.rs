use super::ChatMessage;
use crate::backend::{Backend, NativeBackend};
use crate::commands;
use crate::context;
use crate::db;
use crate::provider::{BackendError, TurnRequest};
use crate::state::AppState;
use crate::thread_context::{BackendKind, ThreadContext};
use crate::tools;
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

const MAX_MALFORMED_TOOL_CALL_RETRIES: usize = 2;

fn thread_lock(state: &AppState, thread_id: &str) -> Arc<tokio::sync::Mutex<()>> {
    state
        .thread_locks
        .lock()
        .unwrap()
        .entry(thread_id.to_string())
        .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
        .clone()
}

/// Serializes every turn for a given thread — whether it's a normal
/// user-initiated `send_prompt`/`retry_last`, or a background sub-agent job
/// autonomously resuming the thread (see `Backend::deliver_background_result`)
/// — so the two can never interleave writes to the same thread's history.
///
/// Also the single choke point for the `thread://generating` events the
/// frontend uses to know a thread is busy — emitted here rather than at
/// each call site (`send_prompt`, `retry_last`,
/// `Backend::deliver_background_result`) specifically so a background sub-agent job
/// autonomously resuming the thread (no frontend action kicks that
/// off) still reports it's working, not just user-initiated turns. This is
/// what lets the nav panel show a project as generating even while
/// you're looking at a different one — see `useGeneratingListener` (`src/
/// lib/generatingQuery.ts`), a single always-mounted top-level listener for
/// every known project rather than one per thread, since the event's own
/// payload now carries `threadId`.
///
/// `autonomous` distinguishes *why* this turn is running: `false` for
/// `send_prompt`/`retry_last` (the user is actually waiting on this one),
/// `true` for `Backend::deliver_background_result` (the model reacting to a
/// finished sub-agent on its own — nothing the user did or is necessarily
/// watching for). The event payload carries both fields so `NavPanel.tsx`'s
/// nav panel busy-dot (which should light up for *any* activity) and
/// `ThreadView.tsx`'s own Stop-button/input-disabling (which should only
/// reflect a turn the user is actually waiting on) can each use the field
/// that matters to them, off the one event.
#[allow(clippy::too_many_arguments)]
pub(super) async fn run_with_cancellation(
    app: &AppHandle,
    state: &State<'_, AppState>,
    thread_id: &str,
    scope_id: &str,
    native: &NativeBackend,
    autonomous: bool,
) -> Result<(), String> {
    let lock = thread_lock(state.inner(), thread_id);
    let _guard = lock.lock().await;

    let cancel_flag = Arc::new(AtomicBool::new(false));
    state
        .cancellations
        .lock()
        .unwrap()
        .insert(thread_id.to_string(), cancel_flag.clone());
    super::set_generating(app, thread_id, true, autonomous);

    let result = run_agent_loop(app, state, thread_id, scope_id, native, &cancel_flag).await;

    state.cancellations.lock().unwrap().remove(thread_id);
    super::set_generating(app, thread_id, false, autonomous);
    // After the reply is saved, which the board's turn-ended update quotes.
    let continues = crate::board::messaging::on_turn_end(app, thread_id);
    let outcome = match &result {
        Err(e) if e.at_iteration_limit => crate::notifications::TurnOutcome::IterationLimit,
        Err(_) => crate::notifications::TurnOutcome::Failed,
        Ok(()) if cancel_flag.load(std::sync::atomic::Ordering::SeqCst) => {
            crate::notifications::TurnOutcome::Cancelled
        }
        Ok(()) => crate::notifications::TurnOutcome::Completed,
    };
    crate::notifications::on_turn_end(app, thread_id, outcome, continues);
    result.map_err(|e| e.message)
}

/// Why `run_agent_loop` stopped without an answer. `message` has already
/// gone to the thread as its error.
#[derive(Debug)]
pub(crate) struct LoopError {
    pub message: String,
    /// It ran out of iterations: nothing failed, it waits for the user's
    /// Continue.
    pub at_iteration_limit: bool,
}

impl From<String> for LoopError {
    fn from(message: String) -> Self {
        Self {
            message,
            at_iteration_limit: false,
        }
    }
}

impl std::fmt::Display for LoopError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn run_agent_loop(
    app: &AppHandle,
    state: &State<'_, AppState>,
    thread_id: &str,
    scope_id: &str,
    native: &NativeBackend,
    cancel_flag: &Arc<AtomicBool>,
) -> Result<(), LoopError> {
    let model = native.model.as_str();
    let effort = native.effort.as_deref();
    // What the tools this loop runs see as the thread's backend —
    // `spawn_sub_agent` hands its sub-agents' results back through it.
    let backend: Arc<dyn Backend> = Arc::new(native.clone());
    let chunk_event = format!("thread://{}/chunk", thread_id);
    let thinking_event = format!("thread://{}/thinking", thread_id);
    let done_event = format!("thread://{}/done", thread_id);
    let error_event = format!("thread://{}/error", thread_id);
    let tool_call_event = format!("thread://{}/tool_call", thread_id);
    let tool_result_event = format!("thread://{}/tool_result", thread_id);

    let root = commands::get_thread_cwd(state.inner(), scope_id).ok();
    // What kind of thread this is — read once per turn, from this thread's
    // own row (a sub-agent's, not its parent's). It decides the guidance's
    // "This thread" section and which sub-agent and board tools are offered.
    let thread = ThreadContext::load(
        &state.db,
        thread_id,
        root.as_deref().unwrap_or(std::path::Path::new("")),
        BackendKind::Native,
    );
    let mut last_call: Option<(String, Value)> = None;

    let iteration_limit = native.settings.iteration_limit;
    for _ in 0..iteration_limit {
        if cancel_flag.load(Ordering::SeqCst) {
            let _ = app.emit(&done_event, ());
            return Ok(());
        }

        // Recomputed every iteration: a tool call earlier in this same loop
        // may have just touched a new subfolder, and its scoped AGENTS.md /
        // skills should apply starting with the very next model call.
        let touched = touched_dirs_for(state, scope_id);
        if let Some(r) = &root {
            refresh_system_prompt(app, state, thread_id, r, &touched, &thread);
        }

        let history = {
            let threads = state.thread_messages.lock().unwrap();
            threads.get(thread_id).cloned().unwrap_or_default()
        };

        // Reserved before the first attempt so `stream_turn` can flush the
        // reply to disk as it streams — see `start_streaming_assistant_message`.
        // Reused (reset to empty) across retries below rather than
        // re-reserved, so a retried turn doesn't leave a stale empty row
        // behind from the failed attempt.
        let assistant_message_id = start_streaming_assistant_message(state, thread_id);

        // Backends occasionally fail a turn with a transient hiccup (e.g.
        // Ollama's "error parsing tool call" 500 when the model's own output
        // mixes raw reasoning text into where clean JSON is expected, or a
        // 5xx from an OpenAI-compatible host) — not a real error condition.
        // Retrying the exact same request a couple of times usually gets a
        // well-formed response without bothering the user. Every other kind
        // (rate limit, rejected credentials, unreachable, fatal) is surfaced
        // right away: retrying immediately wouldn't change it.
        let client = native.provider.client();
        let mut attempt = 0;
        let turn = loop {
            if let Some(id) = assistant_message_id {
                db::update_streaming_message(&state.db, id, "");
            }
            let request = TurnRequest {
                app,
                model,
                history: &history,
                chunk_event: &chunk_event,
                thinking_event: &thinking_event,
                error_event: &error_event,
                cancel_flag,
                root: root.as_deref(),
                touched_dirs: &touched,
                thread: &thread,
                message_id: assistant_message_id,
                effort,
                settings: &native.settings,
            };
            match client.stream_turn(request).await {
                Ok(t) => break t,
                Err(BackendError::Transient(_)) if attempt < MAX_MALFORMED_TOOL_CALL_RETRIES => {
                    attempt += 1;
                }
                Err(BackendError::Transient(e)) => {
                    let msg = format!("The provider kept failing even after retrying ({e}). If the model produces malformed tool calls, simplify the request or switch to a model that handles tool calling more reliably.");
                    let _ = app.emit(&error_event, &msg);
                    return Err(msg.into());
                }
                Err(e) => {
                    let msg = e.message().to_string();
                    let _ = app.emit(&error_event, &msg);
                    return Err(msg.into());
                }
            }
        };

        if let (Some(p), Some(c)) = (turn.prompt_tokens, turn.completion_tokens) {
            super::usage::record(
                app,
                state.inner(),
                thread_id,
                super::usage::ContextUsage {
                    prompt_tokens: p,
                    completion_tokens: c,
                    context_length: None,
                    cost: None,
                },
            );
        }

        let assistant_message = ChatMessage {
            role: "assistant".into(),
            content: turn.content,
            tool_calls: turn.tool_calls.clone(),
            attachments: Vec::new(),
        };
        match assistant_message_id {
            Some(id) => {
                db::finish_streaming_message(
                    &state.db,
                    id,
                    &assistant_message.content,
                    &assistant_message.tool_calls,
                );
                remember_in_memory(state, thread_id, assistant_message);
            }
            None => push_message(state, thread_id, assistant_message),
        }

        if cancel_flag.load(Ordering::SeqCst) {
            let _ = app.emit(&done_event, ());
            return Ok(());
        }

        let calls = match turn.tool_calls {
            Some(c) if !c.is_empty() => c,
            _ => {
                let _ = app.emit(&done_event, ());
                return Ok(());
            }
        };

        for call in calls {
            if cancel_flag.load(Ordering::SeqCst) {
                let _ = app.emit(&done_event, ());
                return Ok(());
            }

            let _ = app.emit(
                &tool_call_event,
                crate::thread::events::ToolCallEvent {
                    id: call.id.clone(),
                    name: call.function.name.clone(),
                    arguments: call.function.arguments.clone(),
                    kind: None,
                    locations: Vec::new(),
                },
            );

            let is_repeat = last_call.as_ref()
                == Some(&(call.function.name.clone(), call.function.arguments.clone()));

            let result = if is_repeat {
                format!(
                    "You already called `{}` with these exact same arguments and got the result above. Repeating it again will not help. Use what you already know to take a different, concrete action now (e.g. call edit_file to make the change), or tell the user what's blocking you.",
                    call.function.name
                )
            } else {
                tools::execute_tool(
                    app,
                    state,
                    crate::thread_context::BackendKind::Native,
                    scope_id,
                    call.id.as_deref(),
                    &backend,
                    &call.function.name,
                    &call.function.arguments,
                )
                .await
                .unwrap_or_else(|e| format!("Error: {e}"))
            };
            last_call = Some((call.function.name.clone(), call.function.arguments.clone()));

            let _ = app.emit(
                &tool_result_event,
                crate::thread::events::ToolResultEvent {
                    id: call.id.clone(),
                    result: result.clone(),
                },
            );
            push_message(
                state,
                thread_id,
                ChatMessage {
                    role: "tool".into(),
                    content: result,
                    tool_calls: None,
                    attachments: Vec::new(),
                },
            );
        }
    }

    let msg =
        format!("Stopped after {iteration_limit} agent iterations without finishing. Send Continue to keep going.");
    let _ = app.emit(&error_event, &msg);
    Err(LoopError {
        message: msg,
        at_iteration_limit: true,
    })
}

/// Rebuilds the guidance (with its "This thread" section) and AGENTS.md/
/// memory/skills, and keeps them as the first (system)
/// message in history, refreshed on every turn rather than only once at the
/// start of a thread — otherwise editing AGENTS.md (or adding a skill) after
/// a thread already started would never be picked up for that thread.
fn refresh_system_prompt(
    app: &AppHandle,
    state: &State<'_, AppState>,
    thread_id: &str,
    root: &std::path::Path,
    touched_dirs: &[std::path::PathBuf],
    thread: &ThreadContext,
) {
    let mut threads = state.thread_messages.lock().unwrap();
    let history = threads.entry(thread_id.to_string()).or_default();
    let system_prompt = context::build_system_prompt(root, touched_dirs, thread);
    let has_system_first = history.first().is_some_and(|m| m.role == "system");

    let _ = app.emit(
        &format!("thread://{thread_id}/system_prompt"),
        &system_prompt,
    );

    match (has_system_first, system_prompt) {
        (true, Some(content)) => history[0].content = content,
        (true, None) => {
            history.remove(0);
        }
        (false, Some(content)) => history.insert(
            0,
            ChatMessage {
                role: "system".into(),
                content,
                tool_calls: None,
                attachments: Vec::new(),
            },
        ),
        (false, None) => {}
    }
}

fn touched_dirs_for(state: &State<'_, AppState>, thread_id: &str) -> Vec<std::path::PathBuf> {
    state
        .touched_dirs
        .lock()
        .unwrap()
        .get(thread_id)
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .collect()
}

/// `pub(crate)` so `acp.rs` can persist ACP-backed turns through the same
/// SQLite + in-memory path the built-in loop already uses.
pub(crate) fn push_message(state: &State<'_, AppState>, thread_id: &str, message: ChatMessage) {
    if let Ok(root) = commands::get_thread_root(state.inner(), thread_id) {
        db::save_message(
            &state.db,
            thread_id,
            &root.project_root.to_string_lossy(),
            &message,
        );
    }
    remember_in_memory(state, thread_id, message);
}

/// The in-memory half of `push_message`, split out for
/// `start_streaming_assistant_message`'s callers: they persist the assistant
/// turn to disk incrementally as it streams (see `TurnRequest::message_id`)
/// rather than in one `save_message` INSERT at the end,
/// so this is all that's left to do once the turn is fully known.
pub(crate) fn remember_in_memory(
    state: &State<'_, AppState>,
    thread_id: &str,
    message: ChatMessage,
) {
    state
        .thread_messages
        .lock()
        .unwrap()
        .entry(thread_id.to_string())
        .or_default()
        .push(message);
}

/// Reserves a row for the assistant's reply before a single token of it has
/// arrived, so the backend's `stream_turn` can flush accumulated content into it
/// on every chunk (`db::update_streaming_message`) instead of only once the
/// full turn finishes — otherwise an app crash mid-reply loses the whole
/// message instead of just whatever arrived after the last flush. `None`
/// when there's no resolvable project root (mirrors `push_message`'s own
/// `commands::get_root_path` guard) — callers fall back to a plain
/// `push_message` at the end in that case.
pub(crate) fn start_streaming_assistant_message(
    state: &State<'_, AppState>,
    thread_id: &str,
) -> Option<i64> {
    start_streaming_message(state, thread_id, "assistant")
}

/// General form of `start_streaming_assistant_message` — used by
/// `acp/events.rs` to reserve a row for a "thinking" run as well as an
/// "assistant" one, since a single ACP turn can freely alternate between the
/// two (and tool calls) any number of times before it resolves.
pub(crate) fn start_streaming_message(
    state: &State<'_, AppState>,
    thread_id: &str,
    role: &str,
) -> Option<i64> {
    let root = commands::get_thread_root(state.inner(), thread_id).ok()?;
    Some(db::start_streaming_message(
        &state.db,
        thread_id,
        &root.project_root.to_string_lossy(),
        role,
    ))
}
