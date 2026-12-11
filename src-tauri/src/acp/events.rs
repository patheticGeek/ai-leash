use super::discovery::{apply_config_options, apply_current_mode, available_commands_payload};
use crate::chat::{self, ChatMessage};
use crate::db;
use crate::state::AppState;
use crate::tools;
use agent_client_protocol::schema::v1::{
    ContentBlock, SessionUpdate, ToolCall, ToolCallContent, ToolCallStatus, ToolCallUpdate,
};
use serde_json::json;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use tauri::{AppHandle, Emitter, Manager};

/// Emits one protocol-level ACP event for the global debug devtools panel.
/// Emitted on a single app-wide channel (not a per-conversation
/// `chat://{id}/...` one) with the conversation id embedded in the payload,
/// so the frontend can capture events across every conversation at once and
/// filter by id client-side. Nothing here is persisted by the backend —
/// whether the frontend keeps or drops these is entirely its call (see
/// `debugSlice.ts`'s capture-only-while-enabled behavior).
/// Whether anything is capturing `acp://debug` — Settings > Debug's "Enable
/// debug mode" turns it on (`useDebugEventCapture`, via the
/// `set_acp_debug_capture` command). Off, `emit_acp_debug` sends nothing, and the
/// busiest call site (every `session/update`) doesn't even build its JSON.
static DEBUG_CAPTURE: AtomicBool = AtomicBool::new(false);

pub(super) fn debug_capture_enabled() -> bool {
    DEBUG_CAPTURE.load(Ordering::Relaxed)
}

pub(super) fn set_debug_capture(enabled: bool) {
    DEBUG_CAPTURE.store(enabled, Ordering::Relaxed);
}

pub(super) fn emit_acp_debug(
    app: &AppHandle,
    session_id: &str,
    direction: &str,
    event: &str,
    payload: serde_json::Value,
) {
    if !debug_capture_enabled() {
        return;
    }
    let _ = app.emit(
        "acp://debug",
        json!({
            "sessionId": session_id,
            "direction": direction,
            "event": event,
            "payload": payload,
        }),
    );
}

/// Converts an ACP protocol value to real JSON for the connection
/// inspector, so the frontend's JSON viewer can render it as a collapsible
/// tree instead of an opaque string. Every ACP schema type already derives
/// `Serialize` (they go over JSON-RPC on the wire), so this should always
/// succeed; on the rare failure it falls back to Rust's pretty `Debug`
/// output wrapped as a single JSON string, so the event still has *some*
/// payload rather than being dropped.
pub(super) fn debug_json(value: &(impl serde::Serialize + std::fmt::Debug)) -> serde_json::Value {
    serde_json::to_value(value).unwrap_or_else(|_| json!(format!("{value:#?}")))
}

/// Per-connection state tracking each in-flight ACP tool call's most
/// recently seen `content`, keyed by tool-call id. `ToolCallUpdateFields`
/// replaces the content collection rather than extending it (per the ACP
/// spec), but that replacement is per-*message* — a later update that only
/// changes `status` to terminal, without re-including `content`, must still
/// see whatever an earlier update last set, not empty. Entries are removed
/// once a call reaches a terminal state.
pub(super) type PendingToolCallContent = Arc<StdMutex<HashMap<String, Vec<ToolCallContent>>>>;

/// Which kind of streamed run a `TurnSegment` is — either the agent's reply
/// or its reasoning. Kept as its own type (rather than a bare `&str`) so a
/// role switch can be detected with `==` and mapped to the right persisted
/// role (and skip the chat-session bookkeeping — see `close_segment_locked`)
/// without stringly-typed comparisons scattered around.
#[derive(PartialEq, Eq, Clone, Copy)]
enum SegmentRole {
    Assistant,
    Thinking,
}

impl SegmentRole {
    fn as_db_role(self) -> &'static str {
        match self {
            Self::Assistant => "assistant",
            Self::Thinking => "thinking",
        }
    }
}

/// One contiguous run of same-kind streamed text within a single ACP turn —
/// the agent's reply or its reasoning. A turn can freely alternate between
/// reply text, thinking, and tool calls any number of times before it
/// resolves, so each run gets its own DB row (via `message_id`, lazily
/// reserved on the run's first chunk) rather than one row per turn: if every
/// run in a turn shared one row, a run that starts *after* a tool call would
/// still land in a row created *before* it, keeping that row's original
/// (now stale) position when the conversation is reloaded — the mid-turn
/// text would render ahead of the tool call it actually followed. Closed out
/// (see `close_segment_locked`) whenever the next chunk is a different role,
/// a tool call arrives, or the turn ends.
pub(super) struct TurnSegment {
    role: SegmentRole,
    message_id: Option<i64>,
    buffer: String,
    /// Images the agent sent in this run (`ContentBlock::Image`), staged
    /// and stored as the message's attachments.
    attachments: Vec<crate::attachments::Attachment>,
    /// Throttles the run's live writes to its DB row (see `StreamingWrite`).
    write: db::StreamingWrite,
    /// Only for `Drop`'s final flush.
    app: AppHandle,
}

/// However a run ends — closed by the next run or a tool call, the turn
/// resolving, the turn failing, the next prompt resetting the slot, or the
/// agent process going away — whatever its throttled writes hadn't saved
/// yet is written to its row here.
impl Drop for TurnSegment {
    fn drop(&mut self) {
        let state = self.app.state::<AppState>();
        self.write.flush(&state.db, &self.buffer);
    }
}

/// The run currently being streamed into, if any — `None` between runs (a
/// fresh connection, right after a tool call, or right after
/// `AcpCommand::Prompt` resets it for a new turn — see `process.rs`).
pub(super) type CurrentSegment = Arc<StdMutex<Option<TurnSegment>>>;

/// Closes out whatever run is open on an already-locked slot, leaving it
/// empty. On the DB side it only writes what the chunks' throttled writes
/// hadn't saved yet (they keep the row at most `STREAMING_WRITE_INTERVAL`
/// behind — see `TurnSegment`'s `Drop` for the paths that don't come
/// through here); otherwise this only mirrors a
/// finished *assistant* run into `chat_sessions` (`remember_in_memory`), the
/// same in-memory bookkeeping `push_message` gives tool calls and results.
/// Thinking runs are never mirrored there: `chat_sessions` is also what a
/// conversation's *built-in*-provider turns get sent as literal API message
/// history if this same session later switches off ACP, and `"thinking"` is
/// not a role either provider's chat API understands.
fn close_segment_locked(app: &AppHandle, session_id: &str, slot: &mut Option<TurnSegment>) {
    let Some(mut seg) = slot.take() else { return };
    let state = app.state::<AppState>();
    seg.write.flush(&state.db, &seg.buffer);
    if (seg.buffer.is_empty() && seg.attachments.is_empty()) || seg.role != SegmentRole::Assistant {
        return;
    }
    let message = ChatMessage {
        role: "assistant".into(),
        content: std::mem::take(&mut seg.buffer),
        tool_calls: None,
        attachments: std::mem::take(&mut seg.attachments),
    };
    match seg.message_id {
        Some(_) => chat::remember_in_memory(&state, session_id, message),
        None => chat::push_message(&state, session_id, message),
    }
}

/// Closes out whatever run is currently open — see `close_segment_locked`.
/// Called at the end of a whole ACP turn (`process.rs`), once the agent's
/// `PromptRequest` has resolved and nothing further will extend it.
pub(super) fn close_segment(app: &AppHandle, session_id: &str, current: &CurrentSegment) {
    close_segment_locked(app, session_id, &mut current.lock().unwrap());
}

/// Appends one chunk of text to the currently open run of `role`, starting a
/// fresh run first if none is open or the open one is the other role —
/// closing that one out in the process so its bookkeeping isn't lost (see
/// `close_segment_locked`).
fn push_segment_chunk(
    app: &AppHandle,
    session_id: &str,
    current: &CurrentSegment,
    role: SegmentRole,
    text: &str,
) {
    let mut slot = current.lock().unwrap();
    if !matches!(slot.as_ref(), Some(seg) if seg.role == role) {
        close_segment_locked(app, session_id, &mut slot);
        let state = app.state::<AppState>();
        let message_id = chat::start_streaming_message(&state, session_id, role.as_db_role());
        *slot = Some(TurnSegment {
            role,
            message_id,
            buffer: String::new(),
            attachments: Vec::new(),
            write: db::StreamingWrite::new(message_id),
            app: app.clone(),
        });
    }
    let seg = slot.as_mut().expect("just inserted above if absent");
    seg.buffer.push_str(text);
    let state = app.state::<AppState>();
    seg.write.update(&state.db, &seg.buffer);
}

/// Adds an image the agent sent to the open assistant run (starting one if
/// need be), staged as an attachment (`super::attachments::stage_agent_image`)
/// and saved on the run's row; the frontend gets it on
/// `chat://{session_id}/attachment` and shows it under the message.
fn push_segment_image(
    app: &AppHandle,
    session_id: &str,
    current: &CurrentSegment,
    image: &agent_client_protocol::schema::v1::ImageContent,
) {
    let Some(attachment) = super::attachments::stage_agent_image(image) else {
        return;
    };
    push_segment_chunk(app, session_id, current, SegmentRole::Assistant, "");
    let mut slot = current.lock().unwrap();
    let Some(seg) = slot.as_mut() else { return };
    seg.attachments.push(attachment.clone());
    if let Some(id) = seg.message_id {
        let state = app.state::<AppState>();
        db::set_message_attachments(&state.db, id, &seg.attachments);
    }
    drop(slot);
    let _ = app.emit(&format!("chat://{session_id}/attachment"), &attachment);
}

/// Set for the duration of a `session/load` call — the agent replays a
/// resumed session's whole history back as ordinary notifications before
/// that request resolves, and our SQLite transcript already has that
/// history (that's the entire premise of resuming), so replaying it through
/// `handle_session_notification` would just duplicate every past message on
/// each reconnect. See `process.rs`'s use of this around its
/// `LoadSessionRequest` call.
pub(super) type SuppressReplay = Arc<AtomicBool>;

pub(super) fn handle_session_notification(
    app: &AppHandle,
    session_id: &str,
    current_segment: &CurrentSegment,
    pending_tool_content: &PendingToolCallContent,
    suppress_replay: &SuppressReplay,
    update: SessionUpdate,
) {
    if debug_capture_enabled() {
        emit_acp_debug(
            app,
            session_id,
            "received",
            "session/update",
            debug_json(&update),
        );
    }
    // The command list describes the connection as it is now, not replayed
    // history — a resumed session announces it during `session/load`, and
    // dropping it would leave the composer without commands until the agent
    // happens to send it again.
    if suppress_replay.load(Ordering::Acquire)
        && !matches!(update, SessionUpdate::AvailableCommandsUpdate(_))
    {
        return;
    }
    match update {
        SessionUpdate::AgentMessageChunk(chunk) => {
            if let ContentBlock::Image(image) = &chunk.content {
                push_segment_image(app, session_id, current_segment, image);
                return;
            }
            if let ContentBlock::Text(text) = chunk.content {
                // A usage-limit notice gets a message of its own; the
                // banner itself comes from the prompt's error.
                if super::rate_limit::is_limit_notice(&text.text) {
                    let _ = app.emit(&format!("chat://{session_id}/chunk"), &text.text);
                    push_segment_chunk(
                        app,
                        session_id,
                        current_segment,
                        SegmentRole::Assistant,
                        &text.text,
                    );
                    close_segment(app, session_id, current_segment);
                    return;
                }
                let _ = app.emit(&format!("chat://{session_id}/chunk"), &text.text);
                push_segment_chunk(
                    app,
                    session_id,
                    current_segment,
                    SegmentRole::Assistant,
                    &text.text,
                );
            }
        }
        SessionUpdate::AgentThoughtChunk(chunk) => {
            if let ContentBlock::Text(text) = chunk.content {
                let _ = app.emit(&format!("chat://{session_id}/thinking"), &text.text);
                push_segment_chunk(
                    app,
                    session_id,
                    current_segment,
                    SegmentRole::Thinking,
                    &text.text,
                );
            }
        }
        SessionUpdate::ToolCall(tool_call) => {
            close_segment(app, session_id, current_segment);
            emit_tool_call(app, session_id, &tool_call, pending_tool_content)
        }
        SessionUpdate::ToolCallUpdate(update) => {
            emit_tool_call_update(app, session_id, &update, pending_tool_content)
        }
        SessionUpdate::AvailableCommandsUpdate(update) => {
            let payload = available_commands_payload(&update.available_commands);
            super::process::cache_acp_config(app, session_id, |s| {
                s.available_commands = Some(payload)
            });
        }
        // The agent changed an option itself — most visibly its mode (e.g.
        // leaving plan mode once a plan is approved). Kept in the cached
        // options so the chat bar follows it, and a mode change is announced
        // on `chat://{id}/agent_mode` so the frontend can remember it as the
        // conversation's choice (only from here: these are the agent's own
        // changes, never an echo of one the user just picked and the
        // frontend already knows about).
        SessionUpdate::ConfigOptionUpdate(update) => {
            let mut mode = None;
            super::process::cache_acp_config(app, session_id, |s| {
                apply_config_options(s, &update.config_options);
                mode = s.mode_options.as_ref().map(|m| m["currentValue"].clone());
            });
            if let Some(mode) = mode {
                let _ = app.emit(&format!("chat://{session_id}/agent_mode"), mode);
            }
        }
        SessionUpdate::CurrentModeUpdate(update) => {
            let mode_id = update.current_mode_id.to_string();
            let mut known = false;
            super::process::cache_acp_config(app, session_id, |s| {
                known = apply_current_mode(s, &mode_id);
            });
            if known {
                let _ = app.emit(&format!("chat://{session_id}/agent_mode"), mode_id);
            }
        }
        SessionUpdate::UsageUpdate(update) => {
            crate::chat::usage::record(
                app,
                &app.state::<AppState>(),
                session_id,
                crate::chat::usage::ContextUsage {
                    // ACP reports the total currently-used context rather
                    // than separate prompt/completion counts.
                    prompt_tokens: update.used,
                    completion_tokens: 0,
                    context_length: Some(update.size),
                },
            );
        }
        SessionUpdate::SessionInfoUpdate(update) if !update.title.is_undefined() => {
            let title = update.title.value().and_then(|t| strip_context_block(t));
            let state = app.state::<AppState>();
            // A task's chat keeps the task's title (set by `start_task`);
            // the sidebar already prefixes it with the task's `#N`.
            if db::get_conversation(&state.db, session_id).is_some_and(|c| c.task_id.is_some()) {
                return;
            }
            db::set_conversation_title(&state.db, session_id, title.as_deref());
            let _ = app.emit(&format!("chat://{session_id}/title"), title);
        }
        // UserMessageChunk is just an echo of what we already persisted
        // before sending the prompt; Plan/anything else are out of scope for
        // this phase.
        _ => {}
    }
}

/// Agents like Copilot CLI title a chat from their flattened first prompt,
/// which carries our context block (`guidance::first_prompt_block`); keep
/// only what precedes it, and nothing if that's empty.
fn strip_context_block(title: &str) -> Option<String> {
    let head = title
        .split_once(crate::tools::guidance::FIRST_PROMPT_MARKER)
        .map_or(title, |(head, _)| head)
        .trim();
    (!head.is_empty()).then(|| head.to_string())
}

fn emit_tool_call(
    app: &AppHandle,
    session_id: &str,
    tool_call: &ToolCall,
    pending_tool_content: &PendingToolCallContent,
) {
    let call_id = tool_call.tool_call_id.to_string();
    let _ = app.emit(
        &format!("chat://{session_id}/tool_call"),
        json!({
            "id": &call_id,
            "name": tool_call.title,
            "arguments": tool_call.raw_input,
        }),
    );
    persist_tool_call(
        app,
        session_id,
        &call_id,
        &tool_call.title,
        &tool_call.raw_input,
    );
    if matches!(
        tool_call.status,
        ToolCallStatus::Completed | ToolCallStatus::Failed
    ) {
        let result = summarize_for_transcript(app, session_id, &tool_call.content);
        let _ = app.emit(
            &format!("chat://{session_id}/tool_result"),
            json!({ "id": &call_id, "result": &result }),
        );
        persist_tool_result(app, session_id, &result);
        pending_tool_content.lock().unwrap().remove(&call_id);
    } else if !tool_call.content.is_empty() {
        // Rare (a tool call rarely arrives non-terminal with content
        // already attached) but cheap to handle for the same reason as the
        // `ToolCallUpdate` branch below: don't let a later update that
        // omits `content` read back as if there were never any output.
        pending_tool_content
            .lock()
            .unwrap()
            .insert(call_id, tool_call.content.clone());
    }
}

fn emit_tool_call_update(
    app: &AppHandle,
    session_id: &str,
    update: &ToolCallUpdate,
    pending_tool_content: &PendingToolCallContent,
) {
    let call_id = update.tool_call_id.to_string();

    // Some ACP agents don't include the tool's input in the initial
    // `ToolCall` notification and fill it in later via an update instead —
    // forward it live so the UI isn't stuck showing whatever (possibly
    // nothing) the first notification happened to carry. See
    // `chatEntries.ts`'s `updateToolArgs` for the other half.
    if let Some(raw_input) = &update.fields.raw_input {
        let _ = app.emit(
            &format!("chat://{session_id}/tool_call_args"),
            json!({ "id": &call_id, "arguments": raw_input }),
        );
        let state = app.state::<AppState>();
        db::update_tool_call_args(&state.db, session_id, &call_id, raw_input);
    }

    // `content` replaces rather than extends within a single update, but
    // across updates the last one seen is what should stick around — see
    // `PendingToolCallContent`'s doc comment.
    if let Some(content) = &update.fields.content {
        pending_tool_content
            .lock()
            .unwrap()
            .insert(call_id.clone(), content.clone());
    }

    let is_terminal = matches!(
        update.fields.status,
        Some(ToolCallStatus::Completed) | Some(ToolCallStatus::Failed)
    );
    if !is_terminal {
        return;
    }

    let content = pending_tool_content
        .lock()
        .unwrap()
        .remove(&call_id)
        .unwrap_or_default();
    let result = summarize_for_transcript(app, session_id, &content);
    let _ = app.emit(
        &format!("chat://{session_id}/tool_result"),
        json!({ "id": &call_id, "result": &result }),
    );
    // No matching `persist_tool_call` here — a `ToolCallUpdate` always
    // follows a `ToolCall` for the same id (this is just it reaching a
    // terminal state), and that already persisted the assistant/tool_calls
    // half via `emit_tool_call` above.
    persist_tool_result(app, session_id, &result);
}

/// Persists the "assistant announced this tool call" half as a real
/// `ChatMessage` — same shape `messagesToEntries` (`chatEntries.ts`) already
/// reconstructs tool entries from for the built-in loop, so ACP tool calls
/// survive an app restart too instead of only ever being forwarded live.
/// Empty `content` here matches how a tool-calls-only assistant turn is
/// represented elsewhere (e.g. `chat::record_sub_agent_result`).
fn persist_tool_call(
    app: &AppHandle,
    session_id: &str,
    call_id: &str,
    name: &str,
    raw_input: &Option<serde_json::Value>,
) {
    let state = app.state::<AppState>();
    chat::push_message(
        &state,
        session_id,
        ChatMessage {
            role: "assistant".into(),
            content: String::new(),
            tool_calls: Some(vec![tools::ToolCall {
                id: Some(call_id.to_string()),
                function: tools::ToolCallFunction {
                    name: name.to_string(),
                    arguments: raw_input.clone().unwrap_or(serde_json::Value::Null),
                },
            }]),
            attachments: Vec::new(),
        },
    );
}

/// The other half of a persisted tool call — see `persist_tool_call`.
fn persist_tool_result(app: &AppHandle, session_id: &str, result: &str) {
    let state = app.state::<AppState>();
    chat::push_message(
        &state,
        session_id,
        ChatMessage {
            role: "tool".into(),
            content: result.to_string(),
            tool_calls: None,
            attachments: Vec::new(),
        },
    );
}

pub(super) fn summarize_tool_call_content(content: &[ToolCallContent]) -> String {
    summarize_tool_call_content_with(content, &|_| None)
}

/// `summarize_tool_call_content`, with an embedded ACP terminal (a command
/// the agent ran through `terminal/create`, see `acp::terminals`) shown as
/// its output rather than a placeholder.
fn summarize_for_transcript(
    app: &AppHandle,
    session_id: &str,
    content: &[ToolCallContent],
) -> String {
    summarize_tool_call_content_with(content, &|id| {
        let term = app.state::<AppState>().bg_terminals.get(id)?;
        if term.session_id != session_id {
            return None;
        }
        let (_, _, mut text) = term.plain_output(None);
        if crate::bg_terminals::keep_tail(&mut text, crate::tools::MAX_TOOL_OUTPUT) {
            text.insert_str(0, "…\n");
        }
        Some(if text.trim().is_empty() {
            "(no output)".to_string()
        } else {
            text.trim_end().to_string()
        })
    })
}

fn summarize_tool_call_content_with(
    content: &[ToolCallContent],
    terminal_text: &dyn Fn(&str) -> Option<String>,
) -> String {
    let parts: Vec<String> = content
        .iter()
        .map(|item| match item {
            ToolCallContent::Content(c) => match &c.content {
                ContentBlock::Text(t) => t.text.clone(),
                ContentBlock::Image(i) => format!("[image: {}]", i.mime_type),
                _ => "[non-text content]".to_string(),
            },
            ToolCallContent::Diff(d) => format!("Modified {}", d.path.display()),
            ToolCallContent::Terminal(t) => terminal_text(&t.terminal_id.to_string())
                .unwrap_or_else(|| "[terminal output not shown]".to_string()),
            _ => "[unsupported content]".to_string(),
        })
        .collect();
    if parts.is_empty() {
        "(no output)".to_string()
    } else {
        parts.join("\n")
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn agent_titles_drop_our_context_block() {
        use super::strip_context_block as strip;
        assert_eq!(
            strip("hello [AI Leash, the harness…").as_deref(),
            Some("hello")
        );
        assert_eq!(strip("[AI Leash, the harness…"), None);
        assert_eq!(strip("Fix bug").as_deref(), Some("Fix bug"));
    }

    use super::*;
    use agent_client_protocol::schema::v1::TextContent;

    #[test]
    fn summarizes_mixed_tool_call_content() {
        let content = vec![ToolCallContent::Content(
            agent_client_protocol::schema::v1::Content::new(ContentBlock::Text(TextContent::new(
                "hello",
            ))),
        )];
        assert_eq!(summarize_tool_call_content(&content), "hello");
        assert_eq!(summarize_tool_call_content(&[]), "(no output)");
    }

    #[test]
    fn an_embedded_terminal_shows_its_output_when_known() {
        let content = vec![ToolCallContent::Terminal(
            agent_client_protocol::schema::v1::Terminal::new(
                agent_client_protocol::schema::v1::TerminalId::new("t1"),
            ),
        )];
        assert_eq!(
            summarize_tool_call_content_with(&content, &|id| Some(format!("output of {id}"))),
            "output of t1"
        );
        assert_eq!(
            summarize_tool_call_content(&content),
            "[terminal output not shown]"
        );
    }
}
