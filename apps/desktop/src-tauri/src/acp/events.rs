use super::discovery::{
    apply_config_options, apply_current_mode, available_commands_payload,
    available_commands_payload_v2, ConfigOption,
};
use super::mapping::{Effect, SegmentRole, TurnMapper};
use crate::chat::events::{CompactionEvent, PlanEvent, ToolCallEvent, ToolResultEvent};
use crate::chat::{self, ChatMessage};
use crate::db;
use crate::state::AppState;
use crate::tools;
use agent_client_protocol::v1::schema::SessionUpdate;
use agent_client_protocol::v2::schema as v2;
use serde_json::json;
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

/// Per-connection `TurnMapper` (see `mapping.rs`): which tool calls are
/// still running, what they've sent so far, and the open run's
/// `messageId`. Shared between the notification handler and the prompt loop
/// (`process.rs`), which calls `start_turn` on each new prompt.
pub(super) type SharedMapper = Arc<StdMutex<TurnMapper>>;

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
/// fresh run first if none is open, the open one is the other role, or
/// `new_message` says the agent started another message (a new
/// `messageId`, see `mapping.rs`) — closing the old run out in the process
/// so its bookkeeping isn't lost (see `close_segment_locked`).
fn push_segment_chunk(
    app: &AppHandle,
    session_id: &str,
    current: &CurrentSegment,
    role: SegmentRole,
    text: &str,
    new_message: bool,
) {
    let mut slot = current.lock().unwrap();
    if new_message || !matches!(slot.as_ref(), Some(seg) if seg.role == role) {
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

/// A status line from the agent (see `mapping.rs`): closes the open run and
/// gets a `status` row of its own, which the chat shows as a notice and
/// never sends to a model as history (`chat::history`).
fn push_status(app: &AppHandle, session_id: &str, current: &CurrentSegment, text: &str) {
    close_segment(app, session_id, current);
    let state = app.state::<AppState>();
    if let Ok(root) = crate::commands::get_conversation_root(state.inner(), session_id) {
        db::save_message(
            &state.db,
            session_id,
            &root.project_root.to_string_lossy(),
            &ChatMessage {
                role: "status".into(),
                content: text.to_string(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
    }
    let _ = app.emit(&format!("chat://{session_id}/status"), text);
}

/// The agent started a turn of its own, with no prompt open (Claude Code
/// picking up a background task it was waiting on): a `turn_start` row,
/// never sent to a model as history (`chat::history`), so the transcript
/// shows that turn apart from the one before it, live
/// (`chat://{session_id}/turn_start`) and after a reload, and its duration
/// lands on its own reply (`db::set_message_duration`).
pub(super) fn push_turn_start(app: &AppHandle, session_id: &str, current: &CurrentSegment) {
    close_segment(app, session_id, current);
    save_turn_start(app, session_id);
}

/// The `turn_start` row and its live event alone, for a turn that opens
/// with no message of the user's: the agent's own (`push_turn_start`), or
/// one a background result starts (`AcpBackend::deliver_background_result`).
/// The turn's figures land on it (`db::close_ledger_turn`), so they don't
/// replace the turn before's.
pub(super) fn save_turn_start(app: &AppHandle, session_id: &str) {
    let state = app.state::<AppState>();
    if let Ok(root) = crate::commands::get_conversation_root(state.inner(), session_id) {
        db::save_message(
            &state.db,
            session_id,
            &root.project_root.to_string_lossy(),
            &ChatMessage {
                role: "turn_start".into(),
                content: String::new(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
    }
    let _ = app.emit(&format!("chat://{session_id}/turn_start"), ());
}

/// Adds an image the agent sent to the open assistant run (starting one if
/// need be), staged as an attachment (`super::attachments::stage_agent_image`)
/// and saved on the run's row; the frontend gets it on
/// `chat://{session_id}/attachment` and shows it under the message.
fn push_segment_image(
    app: &AppHandle,
    session_id: &str,
    current: &CurrentSegment,
    image: &agent_client_protocol::v1::schema::ImageContent,
) {
    let Some(attachment) = super::attachments::stage_agent_image(image) else {
        return;
    };
    push_segment_chunk(app, session_id, current, SegmentRole::Assistant, "", false);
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

/// Set for the duration of a v1 `session/load` call — the agent replays a
/// resumed session's whole history back as ordinary notifications before
/// that request resolves, and our SQLite transcript already has that
/// history (that's the entire premise of resuming), so replaying it through
/// `handle_session_notification` would just duplicate every past message on
/// each reconnect. See `connection_v1.rs`'s use of this around its
/// `LoadSessionRequest` call. v2's `session/resume` is sent without
/// `replayFrom`, so nothing should be replayed; it's set around that call
/// too, and cleared early by a `replay_complete`.
pub(super) type SuppressReplay = Arc<AtomicBool>;

pub(super) fn handle_session_notification(
    app: &AppHandle,
    session_id: &str,
    current_segment: &CurrentSegment,
    mapper: &SharedMapper,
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
        SessionUpdate::AgentMessageChunk(_)
        | SessionUpdate::AgentThoughtChunk(_)
        | SessionUpdate::ToolCall(_)
        | SessionUpdate::ToolCallUpdate(_)
        | SessionUpdate::Plan(_)
        | SessionUpdate::CompactionUpdate(_)
        | SessionUpdate::CompactionSummaryChunk(_) => {
            let effects = mapper
                .lock()
                .unwrap()
                .map_with(&update, &|id| terminal_text(app, session_id, id));
            for effect in effects {
                apply_effect(app, session_id, current_segment, mapper, effect);
            }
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
        SessionUpdate::ConfigOptionUpdate(update) => agent_changed_options(
            app,
            session_id,
            &ConfigOption::from_v1(&update.config_options),
        ),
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
            record_usage(app, session_id, Some(update.used), Some(update.size), None)
        }
        SessionUpdate::SessionInfoUpdate(update) if !update.title.is_undefined() => {
            set_agent_title(app, session_id, update.title.value())
        }
        // UserMessageChunk is just an echo of what we already persisted
        // before sending the prompt.
        _ => {}
    }
}

/// The agent changed an option itself — most visibly its mode (e.g.
/// leaving plan mode once a plan is approved). Kept in the cached options
/// so the chat bar follows it, and a mode change is announced on
/// `chat://{id}/agent_mode` so the frontend can remember it as the
/// conversation's choice (only from here: these are the agent's own
/// changes, never an echo of one the user just picked and the frontend
/// already knows about). The list is the complete set, so it replaces the
/// cached one.
fn agent_changed_options(app: &AppHandle, session_id: &str, options: &[ConfigOption]) {
    let mut mode = None;
    super::process::cache_acp_config(app, session_id, |s| {
        apply_config_options(s, options);
        mode = s.mode_options.as_ref().map(|m| m["currentValue"].clone());
    });
    if let Some(mode) = mode {
        let _ = app.emit(&format!("chat://{session_id}/agent_mode"), mode);
    }
}

/// `usage_update`: ACP reports the total currently-used context rather than
/// separate prompt/completion counts. v2 may leave `used` or `size` out
/// (unchanged), so those fall back to the last figure; `cost` (v2) is the
/// session's cumulative cost and also carries over when left out.
fn record_usage(
    app: &AppHandle,
    session_id: &str,
    used: Option<u64>,
    size: Option<u64>,
    cost: Option<crate::chat::usage::UsageCost>,
) {
    let state = app.state::<AppState>();
    let last = state.context_usage.lock().unwrap().get(session_id).cloned();
    let Some(prompt_tokens) = used.or(last.as_ref().map(|l| l.prompt_tokens)) else {
        return;
    };
    crate::chat::usage::record(
        app,
        &state,
        session_id,
        crate::chat::usage::ContextUsage {
            prompt_tokens,
            completion_tokens: 0,
            context_length: size.or(last.as_ref().and_then(|l| l.context_length)),
            cost: cost.or(last.and_then(|l| l.cost)),
        },
    );
}

/// `session_info_update`'s title, unless the chat is a task's: a task's chat
/// keeps the task's title (set by `start_task`); the sidebar already
/// prefixes it with the task's `#N`.
fn set_agent_title(app: &AppHandle, session_id: &str, title: Option<&String>) {
    let title = title.and_then(|t| strip_context_block(t));
    let state = app.state::<AppState>();
    if db::get_conversation(&state.db, session_id).is_some_and(|c| c.task_id.is_some()) {
        return;
    }
    db::set_conversation_title(&state.db, session_id, title.as_deref());
    let _ = app.emit(&format!("chat://{session_id}/title"), title);
}

/// One ACP v2 `session/update` (the connection routes `state_update`s to
/// its prompt loop itself, see `connection_v2.rs`). While a
/// `session/resume` replays history (`SuppressReplay`, cleared by
/// `replay_complete`), the transcript updates are dropped — our transcript
/// already has them — but the session's current state (commands, config
/// options, title, usage) still applies.
pub(super) fn handle_session_update_v2(
    app: &AppHandle,
    session_id: &str,
    current_segment: &CurrentSegment,
    mapper: &SharedMapper,
    suppress_replay: &SuppressReplay,
    tally: &super::ledger::SharedTally,
    update: v2::SessionUpdate,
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
    match update {
        v2::SessionUpdate::AvailableCommandsUpdate(update) => {
            let payload = available_commands_payload_v2(&update.available_commands);
            super::process::cache_acp_config(app, session_id, |s| {
                s.available_commands = Some(payload)
            });
        }
        v2::SessionUpdate::ConfigOptionUpdate(update) => agent_changed_options(
            app,
            session_id,
            &ConfigOption::from_v2(&update.config_options),
        ),
        v2::SessionUpdate::UsageUpdate(update) => {
            // The cumulative cost, for the ledger (`null` clears it).
            if !update.cost.is_undefined() {
                let cost = update
                    .cost
                    .value()
                    .map(|c| crate::chat::usage::UsageAmount {
                        amount: c.amount,
                        unit: c.currency.clone(),
                    });
                super::ledger::on_cost(app, session_id, tally, cost);
            }
            record_usage(
                app,
                session_id,
                update.used.value().copied(),
                update.size.value().copied(),
                update.cost.value().map(|c| crate::chat::usage::UsageCost {
                    amount: c.amount,
                    currency: c.currency.clone(),
                }),
            )
        }
        v2::SessionUpdate::SessionInfoUpdate(update) if !update.title.is_undefined() => {
            set_agent_title(app, session_id, update.title.value())
        }
        v2::SessionUpdate::ReplayComplete(_) => {
            suppress_replay.store(false, Ordering::Release);
        }
        update => {
            if suppress_replay.load(Ordering::Acquire) {
                return;
            }
            if let v2::SessionUpdate::CompactionUpdate(c) = &update {
                if matches!(c.status.value(), Some(v2::CompactionStatus::Completed)) {
                    tally
                        .lock()
                        .unwrap()
                        .compaction(&c.compaction_id.to_string());
                }
            }
            let effects = mapper.lock().unwrap().map_v2(&update);
            for effect in effects {
                apply_effect(app, session_id, current_segment, mapper, effect);
            }
        }
    }
}

/// An agent that doesn't take a `systemPrompt` gets our context block in its
/// first prompt (`guidance::first_prompt_block`), and may title the chat
/// from that prompt; keep only what precedes the block, and nothing if
/// that's empty.
fn strip_context_block(title: &str) -> Option<String> {
    let head = title
        .split_once(crate::tools::guidance::FIRST_PROMPT_MARKER)
        .map_or(title, |(head, _)| head)
        .trim();
    (!head.is_empty()).then(|| head.to_string())
}

/// The output of `id`, a terminal this session created through
/// `terminal/create` (`acp::terminals`), for a tool call that embeds it.
fn terminal_text(app: &AppHandle, session_id: &str, id: &str) -> Option<String> {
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
}

/// Carries out one of `TurnMapper`'s effects: the DB rows and the
/// frontend's `chat://{session_id}/…` events (`chat::events`).
fn apply_effect(
    app: &AppHandle,
    session_id: &str,
    current: &CurrentSegment,
    mapper: &SharedMapper,
    effect: Effect,
) {
    match effect {
        Effect::Text {
            role,
            text,
            new_message,
        } => {
            let channel = match role {
                SegmentRole::Assistant => "chunk",
                SegmentRole::Thinking => "thinking",
            };
            if new_message {
                let _ = app.emit(&format!("chat://{session_id}/message_break"), ());
            }
            let _ = app.emit(&format!("chat://{session_id}/{channel}"), &text);
            push_segment_chunk(app, session_id, current, role, &text, new_message);
        }
        Effect::Image(image) => push_segment_image(app, session_id, current, &image),
        Effect::Status(text) => push_status(app, session_id, current, &text),
        Effect::ToolCall(call) => {
            close_segment(app, session_id, current);
            let _ = app.emit(&format!("chat://{session_id}/tool_call"), &call);
            persist_tool_call(app, session_id, call);
        }
        // An agent that only names a call, sends its input or says where it
        // works in a later update: `chatEntries.ts`'s `updateToolCall` is the
        // other half.
        Effect::ToolUpdate(update) => {
            let _ = app.emit(&format!("chat://{session_id}/tool_call_update"), &update);
            let state = app.state::<AppState>();
            db::update_tool_call(&state.db, session_id, &update);
        }
        // No `persist_tool_call` here: the `ToolCall` for this id already
        // persisted the assistant/tool_calls half.
        Effect::ToolResult { id, result } => {
            let _ = app.emit(
                &format!("chat://{session_id}/tool_result"),
                ToolResultEvent {
                    id: Some(id),
                    result: result.clone(),
                },
            );
            persist_tool_result(app, session_id, &result);
        }
        // Live only: the call's `ToolResult` is what gets stored.
        Effect::ToolOutput { id, output } => {
            let _ = app.emit(
                &format!("chat://{session_id}/tool_output"),
                crate::chat::events::ToolOutputEvent { id, output },
            );
        }
        Effect::Plan(plan) => {
            close_segment(app, session_id, current);
            persist_plan(app, session_id, mapper, &plan);
            let _ = app.emit(&format!("chat://{session_id}/plan"), &plan);
        }
        Effect::Compaction(event) => {
            close_segment(app, session_id, current);
            persist_compaction(app, session_id, mapper, &event);
            let _ = app.emit(&format!("chat://{session_id}/compaction"), &event);
        }
    }
}

/// A compaction is a `compaction` row holding its summary (empty when the
/// agent kept none it could show), one per compaction id: a later summary
/// for the same id rewrites it. Like `status` rows, it isn't sent to a
/// model as history as such; `chat::history` stands its summary in for
/// what came before it.
fn persist_compaction(
    app: &AppHandle,
    session_id: &str,
    mapper: &SharedMapper,
    event: &CompactionEvent,
) {
    let state = app.state::<AppState>();
    let id = event.compaction_id.as_deref().unwrap_or_default();
    let existing = mapper.lock().unwrap().compaction_row(id);
    let row = existing.or_else(|| {
        let row = chat::start_streaming_message(&state, session_id, "compaction")?;
        mapper.lock().unwrap().set_compaction_row(id, row);
        Some(row)
    });
    if let Some(row) = row {
        db::update_streaming_message(&state.db, row, event.summary.as_deref().unwrap_or_default());
    }
}

/// A plan is a `plan` row holding its `PlanEvent` as JSON, one per plan id
/// per turn: the turn's first change of a plan adds the row, later ones in
/// the same turn rewrite it, and a removal deletes it (a plan shown in an
/// earlier turn stays in that turn's history). Removing an earlier turn's
/// plan writes a row holding the removal (`plan: null`), which the
/// transcript doesn't show but which tells a reloaded chat the plan is gone
/// (its pinned to-do list, its Plan tab). Like `status` rows, never sent to
/// a model as history (`chat::history`).
fn persist_plan(app: &AppHandle, session_id: &str, mapper: &SharedMapper, plan: &PlanEvent) {
    let state = app.state::<AppState>();
    let existing = mapper.lock().unwrap().plan_row(&plan.plan_id);
    match (&plan.plan, existing) {
        (None, Some(row)) => {
            db::delete_message(&state.db, row);
            mapper.lock().unwrap().forget_plan_row(&plan.plan_id);
        }
        (None, None) => {
            let Ok(json) = serde_json::to_string(plan) else {
                return;
            };
            if let Some(id) = chat::start_streaming_message(&state, session_id, "plan") {
                db::update_streaming_message(&state.db, id, &json);
            }
        }
        (Some(_), row) => {
            let Ok(json) = serde_json::to_string(plan) else {
                return;
            };
            let row = row.or_else(|| {
                let id = chat::start_streaming_message(&state, session_id, "plan")?;
                mapper.lock().unwrap().set_plan_row(&plan.plan_id, id);
                Some(id)
            });
            if let Some(row) = row {
                db::update_streaming_message(&state.db, row, &json);
            }
        }
    }
}

/// Persists the "assistant announced this tool call" half as a real
/// `ChatMessage` — same shape `messagesToEntries` (`chatEntries.ts`) already
/// reconstructs tool entries from for the built-in loop, so ACP tool calls
/// survive an app restart too instead of only ever being forwarded live.
/// Empty `content` here matches how a tool-calls-only assistant turn is
/// represented elsewhere (e.g. `chat::record_sub_agent_result`).
fn persist_tool_call(app: &AppHandle, session_id: &str, call: ToolCallEvent) {
    let state = app.state::<AppState>();
    chat::push_message(
        &state,
        session_id,
        ChatMessage {
            role: "assistant".into(),
            content: String::new(),
            tool_calls: Some(vec![tools::ToolCall {
                id: call.id,
                function: tools::ToolCallFunction {
                    name: call.name,
                    arguments: call.arguments,
                },
                kind: call.kind,
                locations: call.locations,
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
}
