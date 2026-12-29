use super::discovery::{
    apply_config_options, apply_current_mode, available_commands_payload,
    available_commands_payload_v2, ConfigOption,
};
use super::mapping::{Effect, SegmentRole, TurnMapper};
use crate::app_context::AppContext;
use crate::db;
use crate::host::{Answer, Caller, Follow, Join};
use crate::thread::events::{CompactionEvent, PlanEvent, ToolCallEvent};
use crate::thread::live::{self, Writing};
use crate::thread::{self, ChatMessage};
use crate::tools::{self, edit_files, sub_agent_tools};
use agent_client_protocol::v1::schema::SessionUpdate;
use agent_client_protocol::v2::schema as v2;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::registry::AgentMessagesTopic;
use ai_leash_protocol::transcript::ContextUsage;
use ai_leash_protocol::window::{AgentMessage, AgentMessagesEvent, MessageDirection};
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};

/// Whether anyone looks at what the agents are told and say: the window in debug
/// mode. If not, the busiest call site (every `session/update`) doesn't even
/// build its JSON.
pub(super) fn debug_capture_enabled(ctx: &AppContext) -> bool {
    let topics = &ctx.state.topics;
    topics.is_followed::<AgentMessagesTopic>("")
}

/// Tells one message of an agent program's for the debug panel, which has those
/// of every thread and filters them itself. None of them is kept here.
pub(super) fn emit_acp_debug(
    ctx: &AppContext,
    thread_id: &str,
    direction: MessageDirection,
    event: &str,
    payload: serde_json::Value,
) {
    let message = AgentMessage {
        thread_id: thread_id.to_string(),
        direction,
        event: event.to_string(),
        payload,
    };
    let messages = vec![message];
    let topics = &ctx.state.topics;
    topics.tell::<AgentMessagesTopic>("", AgentMessagesEvent::Messages { messages });
}

impl Follow for AgentMessagesTopic {
    async fn state(_: &AppContext, _: &Caller, _: &Empty) -> Answer<Empty> {
        Ok(Empty {})
    }

    /// Each counts as one of those a follower may be behind, or there'd be no end
    /// to what's kept for a window that can't take them.
    fn join(_: &mut AgentMessagesEvent, next: AgentMessagesEvent) -> Join<AgentMessagesEvent> {
        Join::After(next)
    }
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
/// resolves, so each run gets its own DB row (reserved on the run's first
/// chunk) rather than one row per turn: if every run in a turn shared one
/// row, a run that starts *after* a tool call would still land in a row
/// created *before* it, and show ahead of the tool call it actually followed.
/// Closed out (see `close_segment_locked`) whenever the next chunk is a
/// different role, a tool call arrives, or the turn ends.
pub(super) struct TurnSegment {
    role: SegmentRole,
    writing: Writing,
    /// Images the agent sent in this run (`ContentBlock::Image`), staged
    /// and stored as the message's attachments.
    attachments: Vec<crate::attachments::Attachment>,
    /// Only for `Drop`'s final flush.
    ctx: AppContext,
}

/// However a run ends — closed by the next run or a tool call, the turn
/// resolving, the turn failing, the next prompt resetting the slot, or the
/// agent process going away — whatever its throttled writes hadn't saved
/// yet is written to its row here.
impl Drop for TurnSegment {
    fn drop(&mut self) {
        self.writing.flush(&self.ctx.state);
    }
}

/// The run currently being streamed into, if any — `None` between runs (a
/// fresh connection, right after a tool call, or right after
/// `AcpCommand::Prompt` resets it for a new turn — see `process.rs`).
pub(super) type CurrentSegment = Arc<StdMutex<Option<TurnSegment>>>;

/// Closes out whatever run is open on an already-locked slot, leaving it
/// empty. Its row was kept current while it streamed (`Writing`), so besides
/// what that still had to save this only mirrors a finished *assistant* run
/// into `thread_messages` (`remember_in_memory`), the same in-memory
/// bookkeeping `push_message` gives tool calls and results. Thinking runs are
/// never mirrored there: `thread_messages` is also what a thread's
/// *built-in*-provider turns get sent as literal API message history if this
/// same session later switches off ACP, and `"thinking"` is not a role either
/// provider's chat API understands.
fn close_segment_locked(ctx: &AppContext, thread_id: &str, slot: &mut Option<TurnSegment>) {
    let Some(mut seg) = slot.take() else { return };
    let state = &ctx.state;
    let writing = std::mem::replace(&mut seg.writing, Writing::new(None));
    let is_saved = writing.message_id().is_some();
    let content = writing.end(state, thread_id);
    let attachments = std::mem::take(&mut seg.attachments);
    if (content.is_empty() && attachments.is_empty()) || seg.role != SegmentRole::Assistant {
        return;
    }
    let message = ChatMessage {
        role: "assistant".into(),
        content,
        tool_calls: None,
        attachments,
    };
    if is_saved {
        thread::remember_in_memory(state, thread_id, message);
    } else {
        thread::push_message(state, thread_id, message);
    }
}

/// Closes out whatever run is currently open — see `close_segment_locked`.
/// Called at the end of a whole ACP turn (`process.rs`), once the agent's
/// `PromptRequest` has resolved and nothing further will extend it.
pub(super) fn close_segment(ctx: &AppContext, thread_id: &str, current: &CurrentSegment) {
    close_segment_locked(ctx, thread_id, &mut current.lock().unwrap());
}

/// The currently open run of `role`: a fresh one if none is open, the open
/// one is the other role, or `new_message` says the agent started another
/// message (a new `messageId`, see `mapping.rs`), closing the old run out in
/// the process so its bookkeeping isn't lost (see `close_segment_locked`).
fn open_segment<'a>(
    ctx: &AppContext,
    thread_id: &str,
    slot: &'a mut Option<TurnSegment>,
    role: SegmentRole,
    new_message: bool,
) -> &'a mut TurnSegment {
    if new_message || !matches!(slot.as_ref(), Some(seg) if seg.role == role) {
        close_segment_locked(ctx, thread_id, slot);
    }
    slot.get_or_insert_with(|| TurnSegment {
        role,
        writing: thread::start_writing(&ctx.state, thread_id, role.as_db_role()),
        attachments: Vec::new(),
        ctx: ctx.clone(),
    })
}

/// A status line from the agent (see `mapping.rs`): closes the open run and
/// gets a `status` row of its own, which the thread shows as a notice and
/// never sends to a model as history (`thread::history`).
fn push_status(ctx: &AppContext, thread_id: &str, current: &CurrentSegment, text: String) {
    close_segment(ctx, thread_id, current);
    thread::save_row(&ctx.state, thread_id, "status", text);
}

/// The agent started a turn of its own, with no prompt open (Claude Code
/// picking up a background task it was waiting on): a `turn_start` row,
/// never sent to a model as history (`thread::history`), so the transcript
/// shows that turn apart from the one before it, and its time lands on it
/// (`db::set_turn_seconds`).
pub(super) fn push_turn_start(ctx: &AppContext, thread_id: &str, current: &CurrentSegment) {
    close_segment(ctx, thread_id, current);
    thread::save_turn_start(ctx, thread_id);
}

/// Adds an image the agent sent to the open assistant run (starting one if
/// need be), staged as an attachment (`super::attachments::stage_agent_image`)
/// and saved on the run's row.
fn push_segment_image(
    ctx: &AppContext,
    thread_id: &str,
    current: &CurrentSegment,
    image: &agent_client_protocol::v1::schema::ImageContent,
) {
    let Some(attachment) = super::attachments::stage_agent_image(&ctx.paths, image) else {
        return;
    };
    let state = &ctx.state;
    let mut slot = current.lock().unwrap();
    let seg = open_segment(ctx, thread_id, &mut slot, SegmentRole::Assistant, false);
    seg.attachments.push(attachment);
    if let Some(id) = seg.writing.message_id() {
        db::set_message_attachments(&state.db, id, &seg.attachments);
        live::message_saved(state, thread_id, id);
    }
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
    ctx: &AppContext,
    thread_id: &str,
    current_segment: &CurrentSegment,
    mapper: &SharedMapper,
    suppress_replay: &SuppressReplay,
    update: SessionUpdate,
) {
    if debug_capture_enabled(ctx) {
        emit_acp_debug(
            ctx,
            thread_id,
            MessageDirection::Received,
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
                .map_with(&update, &|id| terminal_text(ctx, thread_id, id));
            for effect in effects {
                apply_effect(ctx, thread_id, current_segment, mapper, effect);
            }
        }
        SessionUpdate::AvailableCommandsUpdate(update) => {
            let payload = available_commands_payload(&update.available_commands);
            super::process::cache_acp_config(ctx, thread_id, |s| {
                s.available_commands = Some(payload)
            });
        }
        // The agent changed an option itself — most visibly its mode (e.g.
        // leaving plan mode once a plan is approved).
        SessionUpdate::ConfigOptionUpdate(update) => agent_changed_options(
            ctx,
            thread_id,
            &ConfigOption::from_v1(&update.config_options),
        ),
        SessionUpdate::CurrentModeUpdate(update) => {
            let mode_id = update.current_mode_id.to_string();
            let mut known = false;
            super::process::cache_acp_config(ctx, thread_id, |s| {
                known = apply_current_mode(s, &mode_id);
            });
            if known {
                agent_changed_mode(ctx, thread_id, &mode_id);
            }
        }
        SessionUpdate::UsageUpdate(update) => {
            record_usage(ctx, thread_id, Some(update.used), Some(update.size))
        }
        SessionUpdate::SessionInfoUpdate(update) if !update.title.is_undefined() => {
            set_agent_title(ctx, thread_id, update.title.value())
        }
        // UserMessageChunk is just an echo of what we already persisted
        // before sending the prompt.
        _ => {}
    }
}

/// The agent changed an option itself — most visibly its mode (e.g.
/// leaving plan mode once a plan is approved). Kept in the cached options
/// so the thread toolbar follows it. The list is the complete set, so it
/// replaces the cached one.
fn agent_changed_options(ctx: &AppContext, thread_id: &str, options: &[ConfigOption]) {
    let mut mode = None;
    super::process::cache_acp_config(ctx, thread_id, |s| {
        apply_config_options(s, options);
        let options = s.mode_options.as_ref();
        mode = options.and_then(|m| m["currentValue"].as_str().map(str::to_string));
    });
    if let Some(mode) = mode {
        agent_changed_mode(ctx, thread_id, &mode);
    }
}

/// The mode the agent went to by itself becomes the thread's pick, so that a
/// new connection starts where the agent is rather than in the mode picked
/// before.
fn agent_changed_mode(ctx: &AppContext, thread_id: &str, mode: &str) {
    db::set_thread_mode(ctx.db(), thread_id, mode);
    thread::list::changed(ctx, thread_id);
    thread::composer::session_changed(ctx, thread_id);
}

/// `usage_update`: ACP reports the total currently-used context rather than
/// separate prompt/completion counts. v2 may leave `used` or `size` out
/// (unchanged), so those fall back to the last figure.
fn record_usage(ctx: &AppContext, thread_id: &str, used: Option<u64>, size: Option<u64>) {
    let state = &ctx.state;
    let last = state.context_usage.lock().unwrap().get(thread_id).cloned();
    let Some(prompt_tokens) = used.or(last.as_ref().map(|l| l.prompt_tokens)) else {
        return;
    };
    crate::thread::usage::record(
        ctx,
        thread_id,
        ContextUsage {
            prompt_tokens,
            completion_tokens: 0,
            context_length: size.or(last.and_then(|l| l.context_length)),
        },
    );
}

/// `session_info_update`'s title, unless the thread is a task's: a task's thread
/// keeps the task's title (set by `start_task`); the nav panel already
/// prefixes it with the task's `#N`. One the user named keeps that name.
fn set_agent_title(ctx: &AppContext, thread_id: &str, title: Option<&String>) {
    let title = title.and_then(|t| strip_context_block(t));
    let state = &ctx.state;
    if db::get_thread(&state.db, thread_id).is_some_and(|c| c.task_id.is_some()) {
        return;
    }
    if db::set_agent_title(&state.db, thread_id, title.as_deref()) {
        thread::list::changed(ctx, thread_id);
        crate::board::links_changed(ctx, thread_id);
    }
}

/// One ACP v2 `session/update` (the connection routes `state_update`s to
/// its prompt loop itself, see `connection_v2.rs`). While a
/// `session/resume` replays history (`SuppressReplay`, cleared by
/// `replay_complete`), the transcript updates are dropped — our transcript
/// already has them — but the session's current state (commands, config
/// options, title, usage) still applies.
pub(super) fn handle_session_update_v2(
    ctx: &AppContext,
    thread_id: &str,
    current_segment: &CurrentSegment,
    mapper: &SharedMapper,
    suppress_replay: &SuppressReplay,
    tally: &super::ledger::SharedTally,
    update: v2::SessionUpdate,
) {
    if debug_capture_enabled(ctx) {
        emit_acp_debug(
            ctx,
            thread_id,
            MessageDirection::Received,
            "session/update",
            debug_json(&update),
        );
    }
    match update {
        v2::SessionUpdate::AvailableCommandsUpdate(update) => {
            let payload = available_commands_payload_v2(&update.available_commands);
            super::process::cache_acp_config(ctx, thread_id, |s| {
                s.available_commands = Some(payload)
            });
        }
        v2::SessionUpdate::ConfigOptionUpdate(update) => agent_changed_options(
            ctx,
            thread_id,
            &ConfigOption::from_v2(&update.config_options),
        ),
        v2::SessionUpdate::UsageUpdate(update) => {
            // The cumulative cost, for the ledger (`null` clears it).
            if !update.cost.is_undefined() {
                let cost = update
                    .cost
                    .value()
                    .map(|c| ai_leash_protocol::usage::UsageAmount {
                        amount: c.amount,
                        unit: c.currency.clone(),
                    });
                super::ledger::on_cost(ctx, thread_id, tally, cost);
            }
            record_usage(
                ctx,
                thread_id,
                update.used.value().copied(),
                update.size.value().copied(),
            )
        }
        v2::SessionUpdate::SessionInfoUpdate(update) if !update.title.is_undefined() => {
            set_agent_title(ctx, thread_id, update.title.value())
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
                apply_effect(ctx, thread_id, current_segment, mapper, effect);
            }
        }
    }
}

/// An agent that doesn't take a `systemPrompt` gets our context block in its
/// first prompt (`guidance::first_prompt_block`), and may title the thread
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
fn terminal_text(ctx: &AppContext, thread_id: &str, id: &str) -> Option<String> {
    let term = ctx.state.bg_terminals.get(id)?;
    if term.thread_id != thread_id {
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

/// Carries out one of `TurnMapper`'s effects: saves the rows, which tells
/// the thread's followers (`thread::live`).
fn apply_effect(
    ctx: &AppContext,
    thread_id: &str,
    current: &CurrentSegment,
    mapper: &SharedMapper,
    effect: Effect,
) {
    let state = &ctx.state;
    match effect {
        Effect::Text {
            role,
            text,
            new_message,
        } => {
            let mut slot = current.lock().unwrap();
            open_segment(ctx, thread_id, &mut slot, role, new_message)
                .writing
                .push(state, thread_id, &text);
        }
        Effect::Image(image) => push_segment_image(ctx, thread_id, current, &image),
        Effect::Status(text) => push_status(ctx, thread_id, current, text),
        Effect::ToolCall(call) => {
            close_segment(ctx, thread_id, current);
            thread::push_call(state, thread_id, tool_call(call));
        }
        // An agent that only names a call, sends its input or says where it
        // works in a later update.
        Effect::ToolUpdate(update) => {
            if let Some(call) = db::update_tool_call(&state.db, thread_id, &update) {
                live::item_saved(state, thread_id, call);
            }
        }
        Effect::ToolResult { id, result } => {
            let call = db::find_call(&state.db, thread_id, &id);
            if let Some(call) = call {
                sub_agent_tools::link_spawned(state, thread_id, call, &result);
                edit_files::show_diff(state, thread_id, call);
            }
            thread::push_result(state, thread_id, call, result);
        }
        // Live only: the call's `ToolResult` is what gets stored.
        Effect::ToolOutput { id, output } => {
            if let Some(call) = db::find_call(&state.db, thread_id, &id) {
                live::output(state, thread_id, call, output);
            }
        }
        Effect::Plan(plan) => {
            close_segment(ctx, thread_id, current);
            persist_plan(ctx, thread_id, mapper, &plan);
        }
        Effect::Compaction(event) => {
            close_segment(ctx, thread_id, current);
            persist_compaction(ctx, thread_id, mapper, event);
        }
    }
}

fn tool_call(call: ToolCallEvent) -> tools::ToolCall {
    tools::ToolCall {
        id: Some(call.id),
        function: tools::ToolCallFunction {
            name: call.name,
            arguments: call.arguments,
        },
        kind: call.kind,
        locations: call.locations,
        diff: None,
    }
}

/// A compaction is a `compaction` row holding its summary (empty when the
/// agent kept none it could show), one per compaction id: a later summary
/// for the same id rewrites it. Like `status` rows, it isn't sent to a
/// model as history as such; `thread::history` stands its summary in for
/// what came before it.
fn persist_compaction(
    ctx: &AppContext,
    thread_id: &str,
    mapper: &SharedMapper,
    event: CompactionEvent,
) {
    let state = &ctx.state;
    let CompactionEvent {
        compaction_id: id,
        summary,
    } = event;
    let summary = summary.unwrap_or_default();
    let existing = mapper.lock().unwrap().compaction_row(&id);
    if let Some(row) = existing {
        thread::rewrite_row(state, thread_id, row, &summary);
    } else if let Some(row) = thread::save_row(state, thread_id, "compaction", summary) {
        mapper.lock().unwrap().set_compaction_row(&id, row);
    }
}

/// A plan is a `plan` row holding its `PlanEvent` as JSON, one per plan id
/// per turn: the turn's first change of a plan adds the row, later ones in
/// the same turn rewrite it (a plan shown in an earlier turn stays in that
/// turn's history). A removal is `plan: null`, which the transcript doesn't
/// show but which says that the plan is gone (its pinned to-do list, its Plan
/// tab). Like `status` rows, never sent to a model as history
/// (`thread::history`).
fn persist_plan(ctx: &AppContext, thread_id: &str, mapper: &SharedMapper, plan: &PlanEvent) {
    let state = &ctx.state;
    let Ok(json) = serde_json::to_string(plan) else {
        return;
    };
    let existing = mapper.lock().unwrap().plan_row(&plan.plan_id);
    if let Some(row) = existing {
        thread::rewrite_row(state, thread_id, row, &json);
    } else if let Some(row) = thread::save_row(state, thread_id, "plan", json) {
        mapper.lock().unwrap().set_plan_row(&plan.plan_id, row);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::test_support::follow;
    use crate::thread::live::tests::{open_thread, phone, window, Follower, THREAD};
    use ai_leash_protocol::transcript::TurnOutcome;

    #[tokio::test]
    async fn a_window_that_cannot_take_all_messages_starts_over() {
        let t = test_context();
        let mut following = follow(&t.ctx, Caller::Window, "agent_messages", json!({}));
        assert_eq!(following.next().await.0, json!({}));
        let say = |messages: usize| {
            for i in 0..messages {
                let direction = MessageDirection::Received;
                emit_acp_debug(&t.ctx, THREAD, direction, "said", json!(i));
            }
        };
        say(3);
        let (_, told) = following.next().await;
        let all = told.iter().map(|told| &told["messages"][0]["payload"]);
        assert_eq!(all.collect::<Vec<_>>(), [&json!(0), &json!(1), &json!(2)]);
        // None are sent meanwhile: more than any follower may be behind.
        say(1000);
        assert_eq!(following.next().await, (json!({}), vec![]));
        say(1);
        assert_eq!(following.next().await.1.len(), 1);
    }

    #[tokio::test]
    async fn an_agents_turn_is_told_as_it_reads_back() {
        let t = test_context();
        open_thread(&t);
        let (segment, mapper) = (CurrentSegment::default(), SharedMapper::default());
        let (suppress, tally) = (SuppressReplay::default(), Default::default());
        let update = |update: serde_json::Value| {
            let update = serde_json::from_value(update).unwrap();
            handle_session_update_v2(&t.ctx, THREAD, &segment, &mapper, &suppress, &tally, update);
        };
        let text = |text: &str| json!({ "type": "text", "text": text });
        let said = |id: &str, more: &str| json!({ "sessionUpdate": "agent_message_chunk", "messageId": id, "content": text(more) });
        let plan = |status: &str| {
            let entry = json!({ "content": "Look", "priority": "high", "status": status });
            json!({ "sessionUpdate": "plan_update",
                "plan": { "type": "items", "planId": "p", "entries": [entry] } })
        };
        let mut follower = Follower::new(&t, window()).await;
        let mut far = Follower::new(&t, phone()).await;

        live::turn_started(&t.ctx.state, THREAD, false);
        update(
            json!({ "sessionUpdate": "agent_thought_chunk", "messageId": "t1",
            "content": text("Hm") }),
        );
        for more in ["Let me", " look", " 🎉."] {
            update(said("m1", more));
        }
        update(plan("in_progress"));
        update(
            json!({ "sessionUpdate": "tool_call_update", "toolCallId": "c1",
            "title": "Run", "kind": "execute", "status": "in_progress" }),
        );
        for line in ["one\n", "two\n"] {
            update(
                json!({ "sessionUpdate": "tool_call_content_chunk", "toolCallId": "c1",
                "content": { "type": "content", "content": text(line) } }),
            );
        }
        // Its output isn't saved, but is there for whoever comes now.
        follower.agrees(&t, window()).await;
        assert_eq!(
            follower.lines(),
            [
                "thinking: Hm",
                "reply: Let me look 🎉.",
                "plan: -",
                "tool: one\ntwo\n",
            ]
        );
        // A call that's told more of, while the agent goes on to talk.
        update(said("m2", "Meanwhile"));
        update(
            json!({ "sessionUpdate": "tool_call_update", "toolCallId": "c1",
            "title": "Run the tests", "status": "completed",
            "content": [{ "type": "content", "content": text("one\ntwo\nok") }] }),
        );
        update(plan("completed"));
        update(said("m3", "Done."));
        close_segment(&t.ctx, THREAD, &segment);
        live::turn_ended(&t.ctx.state, THREAD, TurnOutcome::Done, None);

        follower.agrees(&t, window()).await;
        far.agrees(&t, phone()).await;
        assert_eq!(
            follower.lines(),
            [
                "thinking: Hm",
                "reply: Let me look 🎉.",
                "plan: -",
                "tool: one\ntwo\nok",
                "reply: Meanwhile",
                "reply: Done.",
            ]
        );
        let items = Vec::from_iter(follower.items.values());
        assert_eq!(items[2]["plan"]["items"][0]["status"], "completed");
        assert_eq!(items[3]["call"]["name"], "Run the tests");
    }

    /// An agent that calls `spawn_sub_agent` twice at once, over the bridge:
    /// each sub-agent is on the call that started it.
    #[tokio::test]
    async fn an_agents_sub_agents_are_on_the_call_that_started_them() {
        let t = test_context();
        open_thread(&t);
        let state = &t.ctx.state;
        let (segment, mapper) = (CurrentSegment::default(), SharedMapper::default());
        let suppress = SuppressReplay::default();
        let update = |update: serde_json::Value| {
            let update = serde_json::from_value(update).unwrap();
            handle_session_notification(&t.ctx, THREAD, &segment, &mapper, &suppress, update);
        };
        let mut follower = Follower::new(&t, window()).await;

        live::turn_started(state, THREAD, false);
        for id in ["c1", "c2"] {
            update(json!({ "sessionUpdate": "tool_call", "toolCallId": id,
                "title": "mcp__ai-leash__spawn_sub_agent", "status": "pending" }));
        }
        let started = [
            ("11111111-a", "Look"),
            ("22222222-b", "Test"),
            ("33333333-c", "Look"),
        ];
        for (id, description) in started {
            db::record_sub_agent_started(&state.db, id, THREAD, description, "", None);
        }
        let result = |ids: std::ops::Range<usize>| {
            sub_agent_tools::spawned(started[ids].iter().map(|(id, d)| (*d, *id)))
        };
        // The second call's comes first, and as JSON.
        update(
            json!({ "sessionUpdate": "tool_call_update", "toolCallId": "c2",
            "status": "completed", "rawOutput": { "result": [{ "text": result(2..3) }] } }),
        );
        update(
            json!({ "sessionUpdate": "tool_call_update", "toolCallId": "c1",
            "status": "completed", "rawOutput": result(0..2) }),
        );
        // One that only lists them started none.
        update(
            json!({ "sessionUpdate": "tool_call", "toolCallId": "c3", "title": "List",
            "status": "completed", "rawOutput": "11111111, 22222222, 33333333" }),
        );
        live::turn_ended(state, THREAD, TurnOutcome::Done, None);

        follower.agrees(&t, window()).await;
        let sub_agents = Vec::from_iter(follower.items.values().map(|item| {
            let ids = item["subAgents"].as_array().into_iter().flatten();
            Vec::from_iter(ids.map(|s| s["threadId"].as_str().unwrap().to_string()))
        }));
        assert_eq!(
            sub_agents,
            [vec!["11111111-a", "22222222-b"], vec!["33333333-c"], vec![]]
        );
    }

    /// `edit_files` over the bridge: what each call changed is on that call.
    #[tokio::test]
    async fn an_agents_edits_have_their_diffs() {
        let t = test_context();
        open_thread(&t);
        let state = &t.ctx.state;
        let (segment, mapper) = (CurrentSegment::default(), SharedMapper::default());
        let suppress = SuppressReplay::default();
        let update = |update: serde_json::Value| {
            let update = serde_json::from_value(update).unwrap();
            handle_session_notification(&t.ctx, THREAD, &segment, &mapper, &suppress, update);
        };
        let mut follower = Follower::new(&t, window()).await;
        thread::turn_started(&t.ctx, THREAD, false);
        let args = |text: &str| json!({ "edits": [{ "path": "a", "new_text": text }] });
        for id in ["c1", "c2", "c3"] {
            update(json!({ "sessionUpdate": "tool_call", "toolCallId": id,
                "title": "ai-leash: edit_files", "status": "pending" }));
            update(
                json!({ "sessionUpdate": "tool_call_update", "toolCallId": id,
                "rawInput": args(id) }),
            );
        }
        for id in ["c2", "c1"] {
            state
                .edit_diffs
                .keep(THREAD, args(id), format!("diff {id}"));
        }
        for id in ["c1", "c2", "c3"] {
            update(
                json!({ "sessionUpdate": "tool_call_update", "toolCallId": id,
                "status": "completed", "rawOutput": "Edited" }),
            );
        }
        thread::turn_ended(&t.ctx, THREAD, TurnOutcome::Done, None);
        follower.agrees(&t, window()).await;
        let calls = follower.items.values().map(|item| item["call"].clone());
        let diffs = Vec::from_iter(calls.map(|call| call["diff"].clone()));
        assert_eq!(diffs, [json!("diff c1"), json!("diff c2"), json!(null)]);
    }

    #[test]
    fn agent_titles_drop_our_context_block() {
        use strip_context_block as strip;
        assert_eq!(
            strip("hello [AI Leash, the harness…").as_deref(),
            Some("hello")
        );
        assert_eq!(strip("[AI Leash, the harness…"), None);
        assert_eq!(strip("Fix bug").as_deref(), Some("Fix bug"));
    }
}
