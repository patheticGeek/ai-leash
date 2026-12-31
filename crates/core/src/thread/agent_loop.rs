use super::live::{self, Writing};
use super::{history, list, ChatMessage};
use crate::app_context::AppContext;
use crate::attachments::{self, Attachment};
use crate::backend::{Backend, NativeBackend};
use crate::commands;
use crate::context;
use crate::db::{self, Beside};
use crate::provider::{BackendError, TurnRequest};
use crate::state::AppState;
use crate::thread_context::{BackendKind, ThreadContext};
use crate::tools::{self, ToolCall};
use ai_leash_protocol::transcript::{ContextUsage, ItemId, TurnOutcome};
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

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
/// user-initiated `threads.send`/`threads.retry`, or a background sub-agent job
/// autonomously resuming the thread (see `Backend::deliver_background_result`)
/// — so the two can never interleave writes to the same thread's history.
///
/// So it's also where a turn is told of (`turn_started`), whoever asked for it:
/// a background sub-agent job that resumes the thread by itself shows in the
/// nav panel just as a typed message does.
///
/// `autonomous` distinguishes *why* this turn is running: `false` for
/// `threads.send`/`threads.retry` (the user is actually waiting on this one),
/// `true` for `Backend::deliver_background_result` (the model reacting to a
/// finished sub-agent on its own — nothing the user did or is necessarily
/// watching for). The thread's row says it runs either way; the message box
/// only waits for the first (`ThreadInfo::is_autonomous`).
#[allow(clippy::too_many_arguments)]
pub(super) async fn run_with_cancellation(
    ctx: &AppContext,
    thread_id: &str,
    scope_id: &str,
    native: &NativeBackend,
    autonomous: bool,
) -> Result<(), String> {
    let state = &ctx.state;
    let lock = thread_lock(state, thread_id);
    let _guard = lock.lock().await;

    let cancel_flag = Arc::new(AtomicBool::new(false));
    state
        .cancellations
        .lock()
        .unwrap()
        .insert(thread_id.to_string(), cancel_flag.clone());
    super::turn_started(ctx, thread_id, autonomous);
    if let Some(content) = super::switch_worktree::moved_note(state, thread_id) {
        // Only for the model: the user knows, and what it does from here on is
        // saved.
        history::ensure_in_memory(state, thread_id);
        let note = ChatMessage {
            role: "user".into(),
            content,
            tool_calls: None,
            attachments: Vec::new(),
        };
        remember_in_memory(state, thread_id, note);
    }

    let result = run_agent_loop(ctx, thread_id, scope_id, native, &cancel_flag).await;

    state.cancellations.lock().unwrap().remove(thread_id);
    let was_stopped = cancel_flag.load(Ordering::SeqCst);
    let error = result.as_ref().err().cloned();
    let outcome = outcome(&result, was_stopped);
    super::turn_ended(ctx, thread_id, outcome, error);
    // After the reply is saved, which the board's turn-ended update quotes.
    let continues = crate::board::messaging::on_turn_end(ctx, thread_id);
    let outcome = match &result {
        Err(e) => crate::notifications::TurnOutcome::Failed(e.clone()),
        Ok(()) if was_stopped => crate::notifications::TurnOutcome::Cancelled,
        Ok(()) => crate::notifications::TurnOutcome::Completed,
    };
    crate::notifications::on_turn_end(ctx, thread_id, outcome, continues);
    result
}

/// How a run of the loop ended.
pub(super) fn outcome(result: &Result<(), String>, was_stopped: bool) -> TurnOutcome {
    match result {
        Err(_) => TurnOutcome::Failed,
        Ok(()) if was_stopped => TurnOutcome::Stopped,
        Ok(()) => TurnOutcome::Done,
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn run_agent_loop(
    ctx: &AppContext,
    thread_id: &str,
    scope_id: &str,
    native: &NativeBackend,
    cancel_flag: &Arc<AtomicBool>,
) -> Result<(), String> {
    let state = &ctx.state;
    let model = native.model.as_str();
    let effort = native.effort.as_deref();
    // What the tools this loop runs see as the thread's backend —
    // `spawn_sub_agent` hands its sub-agents' results back through it.
    let backend: Arc<dyn Backend> = Arc::new(native.clone());

    let mut last_call: Option<(String, Value)> = None;
    // Our own loop asks for `model` by its id, and the providers answer
    // with it: the turn's replied model is the one picked
    // (`db::thread_turns`), never shown as a different one.
    if !model.is_empty() {
        crate::db::finish_turn(
            &state.db,
            thread_id,
            live::opener(state, thread_id),
            &crate::db::TurnModels {
                agent_label: (!native.id.is_empty())
                    .then(|| super::agent_switch::agent_label(state, &native.id)),
                selected_model: Some(model.to_string()),
                replied_model: Some(model.to_string()),
                replied_effort: effort.map(str::to_string),
                ..Default::default()
            },
        );
    }

    let iteration_limit = native.settings.iteration_limit;
    for _ in 0..iteration_limit {
        if cancel_flag.load(Ordering::SeqCst) {
            return Ok(());
        }

        // Read every iteration too: `switch_worktree` changes them.
        let root = commands::get_thread_cwd(state, thread_id).ok();
        // What kind of thread this is, from this thread's own row (a
        // sub-agent's, not its parent's). It decides the guidance's
        // "This thread" section and which sub-agent and board tools are offered.
        let thread = ThreadContext::load(
            &state.db,
            thread_id,
            root.as_deref().unwrap_or(std::path::Path::new("")),
            BackendKind::Native,
        );
        // Recomputed every iteration: a tool call earlier in this same loop
        // may have just touched a new subfolder, and its scoped AGENTS.md /
        // skills should apply starting with the very next model call.
        let touched = touched_dirs_for(state, scope_id);
        if let Some(r) = &root {
            refresh_system_prompt(ctx, thread_id, r, &touched, &thread);
        }

        let history = {
            let threads = state.thread_messages.lock().unwrap();
            threads.get(thread_id).cloned().unwrap_or_default()
        };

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
        let (turn, reply) = loop {
            let mut reply = Reply::new(ctx, thread_id);
            let request = TurnRequest {
                ctx,
                model,
                history: &history,
                reply: &mut reply,
                cancel_flag,
                root: root.as_deref(),
                touched_dirs: &touched,
                thread: &thread,
                effort,
                settings: &native.settings,
            };
            match client.stream_turn(request).await {
                Ok(t) => break (t, reply),
                Err(BackendError::Transient(_)) if attempt < MAX_MALFORMED_TOOL_CALL_RETRIES => {
                    attempt += 1;
                    reply.discard();
                }
                Err(BackendError::Transient(e)) => {
                    return Err(format!("The provider kept failing even after retrying ({e}). If the model produces malformed tool calls, simplify the request or switch to a model that handles tool calling more reliably."));
                }
                Err(e) => return Err(e.message().to_string()),
            }
        };

        if let (Some(p), Some(c)) = (turn.prompt_tokens, turn.completion_tokens) {
            super::usage::record(
                ctx,
                thread_id,
                ContextUsage {
                    prompt_tokens: p,
                    completion_tokens: c,
                    context_length: None,
                },
            );
        }

        let message_id = reply.end(turn.content, turn.tool_calls.clone());

        if cancel_flag.load(Ordering::SeqCst) {
            return Ok(());
        }

        let calls = match turn.tool_calls {
            Some(c) if !c.is_empty() => c,
            _ => return Ok(()),
        };

        for (nth, call) in calls.into_iter().enumerate() {
            if cancel_flag.load(Ordering::SeqCst) {
                return Ok(());
            }

            let is_repeat = last_call.as_ref()
                == Some(&(call.function.name.clone(), call.function.arguments.clone()));

            let result = if is_repeat {
                format!(
                    "You already called `{}` with these exact same arguments and got the result above. Repeating it again will not help. Use what you already know to take a different, concrete action now (e.g. call edit_file to make the change), or tell the user what's blocking you.",
                    call.function.name
                )
                .into()
            } else {
                tools::execute_tool(
                    ctx,
                    crate::thread_context::BackendKind::Native,
                    scope_id,
                    thread_id,
                    call.id.as_deref(),
                    &backend,
                    &call.function.name,
                    &call.function.arguments,
                )
                .await
                .unwrap_or_else(|e| format!("Error: {e}").into())
            };
            last_call = Some((call.function.name.clone(), call.function.arguments.clone()));

            let answers = message_id.map(|id| db::call_item(id, nth));
            if let (Some(call), Some(diff)) = (answers, &result.diff) {
                db::set_call_diff(&state.db, call, diff);
            }
            let images = stage_images(ctx, result.images).await;
            push_result_with(state, thread_id, answers, result.text, images);
        }
    }

    Err(format!("Stopped after {iteration_limit} agent iterations without finishing. Send Continue to keep going."))
}

/// Rebuilds the guidance (with its "This thread" section) and AGENTS.md/
/// memory/skills, and keeps them as the first (system)
/// message in history, refreshed on every turn rather than only once at the
/// start of a thread — otherwise editing AGENTS.md (or adding a skill) after
/// a thread already started would never be picked up for that thread.
fn refresh_system_prompt(
    ctx: &AppContext,
    thread_id: &str,
    root: &std::path::Path,
    touched_dirs: &[std::path::PathBuf],
    thread: &ThreadContext,
) {
    let mut threads = ctx.state.thread_messages.lock().unwrap();
    let history = threads.entry(thread_id.to_string()).or_default();
    let system_prompt = context::build_system_prompt(&ctx.paths, root, touched_dirs, thread);
    let has_system_first = history.first().is_some_and(|m| m.role == "system");

    match (has_system_first, system_prompt.clone()) {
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
    drop(threads);
    live::system_prompt(&ctx.state, thread_id, system_prompt);
}

fn touched_dirs_for(state: &AppState, thread_id: &str) -> Vec<std::path::PathBuf> {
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

/// Saves a message, tells those who follow the thread (`live.rs`), and adds it
/// to what a native turn sends. Both backends' messages go through here.
/// Returns its row, if it could be saved.
pub(crate) fn push_message(state: &AppState, thread_id: &str, message: ChatMessage) -> Option<i64> {
    push_message_with(state, thread_id, message, Beside::default())
}

pub(crate) fn push_message_with(
    state: &AppState,
    thread_id: &str,
    message: ChatMessage,
    beside: Beside,
) -> Option<i64> {
    history::ensure_in_memory(state, thread_id);
    let id = save(state, thread_id, &message, beside);
    remember_in_memory(state, thread_id, message);
    id
}

/// The same for a message no model gets as such (a status line, a turn's
/// start, a plan).
pub(crate) fn save_row(
    state: &AppState,
    thread_id: &str,
    role: &str,
    content: String,
) -> Option<i64> {
    let message = ChatMessage {
        role: role.into(),
        content,
        tool_calls: None,
        attachments: Vec::new(),
    };
    save(state, thread_id, &message, Beside::default())
}

/// `save_row` for a row that's there already.
pub(crate) fn rewrite_row(state: &AppState, thread_id: &str, id: i64, content: &str) {
    db::update_streaming_message(&state.db, id, content);
    live::message_saved(state, thread_id, id);
}

fn save(state: &AppState, thread_id: &str, message: &ChatMessage, beside: Beside) -> Option<i64> {
    let root = commands::get_thread_root(state, thread_id).ok()?;
    let root = root.project_root.to_string_lossy();
    let id = db::save_message_with(&state.db, thread_id, &root, message, beside)?;
    match beside.answers {
        Some(call) => live::result_saved(state, thread_id, call),
        None => live::message_saved(state, thread_id, id),
    }
    // It can be the one that names the thread.
    if message.role == "user" {
        list::tell(state, thread_id);
    }
    Some(id)
}

/// Saves a tool call: a message of its own, as an ACP agent's calls are.
/// Returns its item.
pub(crate) fn push_call(state: &AppState, thread_id: &str, call: ToolCall) -> Option<ItemId> {
    let message = ChatMessage {
        role: "assistant".into(),
        content: String::new(),
        tool_calls: Some(vec![call]),
        attachments: Vec::new(),
    };
    push_message(state, thread_id, message).map(|id| db::call_item(id, 0))
}

/// Saves the result of the call `answers` (`None`: it couldn't be saved, or
/// isn't known).
pub(crate) fn push_result(
    state: &AppState,
    thread_id: &str,
    answers: Option<ItemId>,
    result: String,
) {
    push_result_with(state, thread_id, answers, result, Vec::new());
}

/// Keeps the images a tool gave as an attached one is kept, for each request
/// to have them again. One that can't be is left out.
async fn stage_images(ctx: &AppContext, images: Vec<Vec<u8>>) -> Vec<Attachment> {
    let root = attachments::root(&ctx.paths);
    let stage = move || {
        let staged = images
            .into_iter()
            .filter_map(|image| attachments::stage_bytes(&root, "screenshot", image).ok());
        Ok(staged.collect())
    };
    crate::state::blocking(stage).await.unwrap_or_default()
}

fn push_result_with(
    state: &AppState,
    thread_id: &str,
    answers: Option<ItemId>,
    result: String,
    attachments: Vec<Attachment>,
) {
    let message = ChatMessage {
        role: "tool".into(),
        content: result,
        tool_calls: None,
        attachments,
    };
    let beside = Beside {
        answers,
        ..Default::default()
    };
    push_message_with(state, thread_id, message, beside);
}

/// The in-memory half of `push_message`, for a reply that was saved as it
/// streamed.
pub(crate) fn remember_in_memory(state: &AppState, thread_id: &str, message: ChatMessage) {
    state
        .thread_messages
        .lock()
        .unwrap()
        .entry(thread_id.to_string())
        .or_default()
        .push(message);
}

/// Text that an agent starts to write, as a message of this role: what comes
/// is saved while it streams (`Writing`), so an app crash mid-reply loses at
/// most what arrived after the last flush. A turn can alternate between
/// `assistant` and `thinking` any number of times; each run is a row of its
/// own, from when it began, so the order holds.
pub(crate) fn start_writing(state: &AppState, thread_id: &str, role: &str) -> Writing {
    history::ensure_in_memory(state, thread_id);
    let root = commands::get_thread_root(state, thread_id).ok();
    let id = root.and_then(|root| {
        let root = root.project_root.to_string_lossy();
        db::start_streaming_message(&state.db, thread_id, &root, role)
    });
    Writing::new(id)
}

/// What a native model says in one go, saved and told as it streams: a
/// thought, then the text.
pub struct Reply {
    ctx: AppContext,
    thread_id: String,
    thinking: Option<Writing>,
    text: Option<Writing>,
}

impl Reply {
    pub(crate) fn new(ctx: &AppContext, thread_id: &str) -> Self {
        Self {
            ctx: ctx.clone(),
            thread_id: thread_id.into(),
            thinking: None,
            text: None,
        }
    }

    pub(crate) fn text(&mut self, more: &str) {
        let (state, id) = (&self.ctx.state, &self.thread_id);
        self.text
            .get_or_insert_with(|| start_writing(state, id, "assistant"))
            .push(state, id, more);
    }

    pub(crate) fn thinking(&mut self, more: &str) {
        let (state, id) = (&self.ctx.state, &self.thread_id);
        self.thinking
            .get_or_insert_with(|| start_writing(state, id, "thinking"))
            .push(state, id, more);
    }

    /// A piece of the reply couldn't be read. The rest may still come.
    pub(crate) fn failed(&self, error: String) {
        live::notice(&self.ctx.state, &self.thread_id, error);
    }

    /// The attempt failed, and there's another.
    fn discard(mut self) {
        let pieces = [self.thinking.take(), self.text.take()];
        for writing in pieces.into_iter().flatten() {
            writing.discard(&self.ctx.state, &self.thread_id);
        }
    }

    /// The model is done, with `content` as its text and these calls to make.
    /// Returns the message they're in.
    fn end(mut self, content: String, tool_calls: Option<Vec<ToolCall>>) -> Option<i64> {
        let (state, thread_id) = (&self.ctx.state, self.thread_id.as_str());
        if let Some(thinking) = self.thinking.take() {
            thinking.end(state, thread_id);
        }
        let has_calls = tool_calls.as_ref().is_some_and(|calls| !calls.is_empty());
        let message = ChatMessage {
            role: "assistant".into(),
            content,
            tool_calls,
            attachments: Vec::new(),
        };
        let writing = self.text.take();
        let Some(id) = writing.as_ref().and_then(Writing::message_id) else {
            if message.content.is_empty() && !has_calls {
                remember_in_memory(state, thread_id, message);
                return None;
            }
            return push_message(state, thread_id, message);
        };
        db::finish_streaming_message(&state.db, id, &message.content, &message.tool_calls);
        if has_calls || writing.is_some_and(|w| w.text() != message.content || w.is_long()) {
            live::message_saved(state, thread_id, id);
        }
        remember_in_memory(state, thread_id, message);
        Some(id)
    }
}

/// However it ends, what arrived is saved.
impl Drop for Reply {
    fn drop(&mut self) {
        for writing in [&mut self.thinking, &mut self.text].into_iter().flatten() {
            writing.flush(&self.ctx.state);
        }
    }
}
