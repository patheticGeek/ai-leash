//! How ACP `session/update`s map onto our transcript, kept free of Tauri so
//! it can be tested against update sequences in the agents' own shapes.
//! `TurnMapper` turns each update, v1 (`map_with`) or v2 (`map_v2`, in
//! `v2.rs`), into the same `Effect`s; `events.rs` applies them (DB rows and
//! the frontend's `thread::events` payloads). Protocol rules only:
//!
//! - **Message boundaries follow `messageId`.** A chunk whose `messageId`
//!   differs from the open run's starts a new message ("A change in
//!   `messageId` indicates a new message has started", ACP schema), so two
//!   messages are never glued into one.
//! - **Resources are status.** A `resource_link` or embedded `resource` in
//!   the reply is shown as a status row naming it, not dropped.
//! - **Tool results fall back to `rawOutput`.** A call that finishes with no
//!   `content`, only `rawOutput`, shows that instead of "(no output)".
//! - **Tool calls follow `tool_call_update`.** A later update's title,
//!   input, kind or locations replace what the call opened with.
//! - **Plans are their own rows.** v1 `plan` and v2 `plan_update` /
//!   `plan_removed` become one `Effect::Plan`: a to-do list's items, or a
//!   written plan with its approval state when the agent sends one (our
//!   extension's `planApproval`). An unchanged plan isn't repeated.
//! - **Compactions are their own rows.** A `compaction_update` (v1 or v2)
//!   becomes one `Effect::Compaction` when it completes, carrying the
//!   summary the agent kept (its `summary`, or `compaction_summary_chunk`s
//!   appended to it); a summary that arrives after that is a second one with
//!   the same id, which replaces the first. A failed compaction is a status
//!   row.
//!
//! What a v1 agent needs beyond the protocol is in `v1_workarounds.rs`, the
//! one place that knows how particular agents behave.

use crate::thread::events::{
    CompactionEvent, Plan, PlanEvent, PlanItem, PlanItemStatus, ToolCallEvent, ToolCallUpdateEvent,
};
use agent_client_protocol::schema::MaybeUndefined;
use agent_client_protocol::v1::schema::{
    CompactionStatus, ContentBlock, ContentChunk, EmbeddedResourceResource, ImageContent,
    PlanEntryStatus, SessionUpdate, ToolCall, ToolCallContent, ToolCallStatus, ToolCallUpdate,
};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

mod v1_workarounds;
mod v2;

pub(super) use v2::same_shape;

/// Which kind of streamed run a chunk belongs to — the agent's reply or its
/// reasoning.
#[derive(PartialEq, Eq, Clone, Copy, Debug)]
pub(super) enum SegmentRole {
    Assistant,
    Thinking,
}

impl SegmentRole {
    pub(super) fn as_db_role(self) -> &'static str {
        match self {
            Self::Assistant => "assistant",
            Self::Thinking => "thinking",
        }
    }
}

/// What one update means for the transcript.
#[derive(Debug, PartialEq)]
pub(super) enum Effect {
    /// Reply or reasoning text. `new_message`: close the open run first even
    /// if it's the same role (the agent started a new message).
    Text {
        role: SegmentRole,
        text: String,
        new_message: bool,
    },
    Image(ImageContent),
    /// A status line: its own `status` row, shown as a notice.
    Status(String),
    ToolCall(ToolCallEvent),
    /// More about a call already shown (only the fields that changed).
    ToolUpdate(ToolCallUpdateEvent),
    ToolResult {
        id: String,
        result: String,
    },
    /// What a call still running has output so far (its streamed content
    /// or the agent terminal it embeds), whole each time. Shown live,
    /// never stored: the `ToolResult` is what the transcript keeps.
    ToolOutput {
        id: String,
        output: String,
    },
    /// The plan changed (or, with no `plan`, went away).
    Plan(PlanEvent),
    /// The context was compacted (or, for an id already shown, its summary
    /// changed): a `compaction` row of its own.
    Compaction(CompactionEvent),
}

/// What's known so far about a tool call still running. `ToolCallUpdate`
/// replaces `content` per message rather than extending it, but a later
/// update that only flips `status` to terminal must still see what an
/// earlier one set.
#[derive(Default)]
struct PendingCall {
    content: Vec<ToolCallContent>,
    raw_output: Option<Value>,
}

/// Per-connection mapping state.
#[derive(Default)]
pub(super) struct TurnMapper {
    /// Tool calls that haven't reached a terminal status, by id.
    in_flight: HashMap<String, PendingCall>,
    /// The open run's role and `messageId`, to spot a new message. Cleared
    /// whenever something else (a tool call, a status row) closes the run.
    open_run: Option<(SegmentRole, Option<String>)>,
    /// v1 calls `v1_workarounds` hides, so their updates are dropped too.
    hidden: HashSet<String>,
    /// The plans shown, by plan id, so an unchanged one isn't repeated.
    plans: HashMap<String, Plan>,
    /// The `plan` row this turn wrote for each plan id (`events.rs`).
    plan_rows: HashMap<String, i64>,
    /// Compactions seen, by id, for the whole connection (a summary can
    /// come after the turn that compacted).
    compactions: HashMap<String, Compaction>,
    /// The `compaction` row written for each compaction id (`events.rs`).
    compaction_rows: HashMap<String, i64>,
    /// ACP v2's state (see `v2.rs`).
    v2: v2::V2State,
}

/// Where a compaction stands, in either version's terms.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum CompactionState {
    InProgress,
    Completed,
    Failed,
}

/// One compaction update in either version's terms: what it changes.
#[derive(Default)]
pub(super) struct CompactionChange<'a> {
    /// The status it sets, if it sets one.
    pub(super) state: Option<CompactionState>,
    /// A whole new summary (`Some(None)` clears it).
    pub(super) summary: Option<Option<String>>,
    /// Text appended to the summary (`compaction_summary_chunk`).
    pub(super) append: Option<&'a str>,
    pub(super) error: Option<&'a str>,
}

/// A compaction's `summary` patch: omitted leaves it, `null` clears it, a
/// list of blocks replaces it with their text.
pub(super) fn summary_patch<T>(
    summary: &MaybeUndefined<Vec<T>>,
    text: impl Fn(&T) -> Option<&String>,
) -> Option<Option<String>> {
    match summary {
        MaybeUndefined::Undefined => None,
        MaybeUndefined::Null => Some(None),
        MaybeUndefined::Value(blocks) => Some(Some(
            blocks
                .iter()
                .filter_map(text)
                .map(String::as_str)
                .collect::<Vec<_>>()
                .join("\n\n"),
        )),
    }
}

/// What's known of one compaction.
#[derive(Default)]
struct Compaction {
    summary: String,
    /// Its end (a compaction row, or a failure status) was shown.
    shown: bool,
    completed: bool,
}

/// v1 has one plan per session, with no id of its own.
const V1_PLAN_ID: &str = "plan";

/// An ACP enum's wire name (`ToolKind::Execute` → `"execute"`).
pub(super) fn wire_name(value: &impl serde::Serialize) -> Option<String> {
    match serde_json::to_value(value).ok()? {
        Value::String(s) => Some(s),
        _ => None,
    }
}

impl TurnMapper {
    /// A new prompt: nothing is running and no run is open. A call the last
    /// turn left unfinished (it was cancelled) mustn't make this turn's text
    /// read as status.
    pub(super) fn start_turn(&mut self) {
        self.in_flight.clear();
        self.open_run = None;
        self.hidden.clear();
        self.plan_rows.clear();
        self.v2.start_turn();
    }

    /// The row this turn wrote for plan `plan_id`, if any.
    pub(super) fn plan_row(&self, plan_id: &str) -> Option<i64> {
        self.plan_rows.get(plan_id).copied()
    }

    pub(super) fn set_plan_row(&mut self, plan_id: &str, row: i64) {
        self.plan_rows.insert(plan_id.to_string(), row);
    }

    pub(super) fn forget_plan_row(&mut self, plan_id: &str) {
        self.plan_rows.remove(plan_id);
    }

    /// The row written for compaction `id`, if any.
    pub(super) fn compaction_row(&self, id: &str) -> Option<i64> {
        self.compaction_rows.get(id).copied()
    }

    pub(super) fn set_compaction_row(&mut self, id: &str, row: i64) {
        self.compaction_rows.insert(id.to_string(), row);
    }

    /// Compaction `id` changed: a compaction row when it completes (and
    /// again when its summary changes after that), a status row when it
    /// fails; nothing while it runs.
    pub(super) fn compaction(&mut self, id: &str, change: CompactionChange) -> Vec<Effect> {
        let c = self.compactions.entry(id.to_string()).or_default();
        let mut changed = false;
        if let Some(summary) = change.summary {
            let summary = summary.unwrap_or_default();
            changed = c.summary != summary;
            c.summary = summary;
        }
        if let Some(text) = change.append.filter(|t| !t.is_empty()) {
            c.summary.push_str(text);
            changed = true;
        }
        match change.state {
            Some(CompactionState::Failed) if !c.shown => {
                c.shown = true;
                let text = match change.error.filter(|e| !e.trim().is_empty()) {
                    Some(e) => format!("Compaction failed: {e}"),
                    None => "Compaction failed".to_string(),
                };
                return self.status(&text);
            }
            Some(CompactionState::Completed) if !c.shown => {
                c.shown = true;
                c.completed = true;
            }
            // A summary for a compaction already shown replaces it.
            _ if c.completed && changed => {}
            _ => return vec![],
        }
        let summary = c.summary.trim();
        let event = CompactionEvent {
            compaction_id: Some(id.to_string()),
            summary: (!summary.is_empty()).then(|| summary.to_string()),
        };
        self.open_run = None;
        vec![Effect::Compaction(event)]
    }

    /// `map_with` without terminal output, for the tests.
    #[cfg(test)]
    pub(super) fn map(&mut self, update: &SessionUpdate) -> Vec<Effect> {
        self.map_with(update, &|_| None)
    }

    /// `map`, with `terminal_text` giving an embedded ACP terminal's output
    /// (a command the agent ran through `terminal/create`, see
    /// `acp::terminals`) so a finished call shows it rather than a
    /// placeholder.
    pub(super) fn map_with(
        &mut self,
        update: &SessionUpdate,
        terminal_text: TerminalText,
    ) -> Vec<Effect> {
        match update {
            SessionUpdate::AgentMessageChunk(chunk) => self.message_chunk(chunk),
            SessionUpdate::AgentThoughtChunk(chunk) => match &chunk.content {
                ContentBlock::Text(t) => vec![self.text(SegmentRole::Thinking, chunk, &t.text)],
                _ => vec![],
            },
            SessionUpdate::ToolCall(call) => self.tool_call(call, terminal_text),
            SessionUpdate::ToolCallUpdate(update) => self.tool_call_update(update, terminal_text),
            // v1 has one plan per session, a to-do list; an empty one clears it.
            SessionUpdate::Plan(plan) => {
                let entries: Vec<PlanItem> = plan
                    .entries
                    .iter()
                    .map(|e| PlanItem {
                        content: e.content.clone(),
                        status: match e.status {
                            PlanEntryStatus::InProgress => PlanItemStatus::InProgress,
                            PlanEntryStatus::Completed => PlanItemStatus::Completed,
                            _ => PlanItemStatus::Pending,
                        },
                    })
                    .collect();
                let plan = (!entries.is_empty()).then_some(Plan::Items { entries });
                self.plan(V1_PLAN_ID, plan)
            }
            SessionUpdate::CompactionUpdate(update) => self.compaction(
                &update.compaction_id.to_string(),
                CompactionChange {
                    state: Some(match update.status {
                        CompactionStatus::Completed => CompactionState::Completed,
                        CompactionStatus::Failed => CompactionState::Failed,
                        _ => CompactionState::InProgress,
                    }),
                    summary: summary_patch(&update.summary, |b| match b {
                        ContentBlock::Text(t) => Some(&t.text),
                        _ => None,
                    }),
                    append: None,
                    error: update.error.value().map(String::as_str),
                },
            ),
            SessionUpdate::CompactionSummaryChunk(chunk) => match &chunk.content {
                ContentBlock::Text(t) => self.compaction(
                    &chunk.compaction_id.to_string(),
                    CompactionChange {
                        append: Some(&t.text),
                        ..Default::default()
                    },
                ),
                _ => vec![],
            },
            _ => vec![],
        }
    }

    /// The plan `plan_id` is now `plan` (`None`: removed). Nothing when it
    /// hasn't changed.
    fn plan(&mut self, plan_id: &str, plan: Option<Plan>) -> Vec<Effect> {
        let changed = match &plan {
            Some(plan) => {
                self.plans
                    .insert(plan_id.to_string(), plan.clone())
                    .as_ref()
                    != Some(plan)
            }
            None => self.plans.remove(plan_id).is_some(),
        };
        if !changed {
            return vec![];
        }
        self.open_run = None;
        vec![Effect::Plan(PlanEvent {
            plan_id: plan_id.to_string(),
            plan,
        })]
    }

    fn message_chunk(&mut self, chunk: &ContentChunk) -> Vec<Effect> {
        if let Some(status) = v1_workarounds::status_line(chunk, !self.in_flight.is_empty()) {
            return self.status(status);
        }
        match &chunk.content {
            ContentBlock::Text(t) => vec![self.text(SegmentRole::Assistant, chunk, &t.text)],
            ContentBlock::Image(image) => {
                self.note_run(SegmentRole::Assistant, chunk);
                vec![Effect::Image(image.clone())]
            }
            ContentBlock::ResourceLink(link) => {
                let name = link.title.as_deref().unwrap_or(&link.name);
                self.status(&format!("Resource: {name} ({})", link.uri))
            }
            ContentBlock::Resource(res) => match &res.resource {
                EmbeddedResourceResource::TextResourceContents(t) => {
                    self.status(&format!("Resource: {}\n\n```\n{}\n```", t.uri, t.text))
                }
                EmbeddedResourceResource::BlobResourceContents(b) => {
                    self.status(&format!("Resource: {}", b.uri))
                }
                _ => vec![],
            },
            _ => vec![],
        }
    }

    fn text(&mut self, role: SegmentRole, chunk: &ContentChunk, text: &str) -> Effect {
        let new_message = self.note_run(role, chunk);
        Effect::Text {
            role,
            text: text.to_string(),
            new_message,
        }
    }

    /// Records the chunk's run; true if it starts a new message within a
    /// run of the same role (its `messageId` changed).
    fn note_run(&mut self, role: SegmentRole, chunk: &ContentChunk) -> bool {
        self.note_run_id(role, chunk.message_id.as_ref().map(|id| id.to_string()))
    }

    /// `note_run` by the message id itself.
    fn note_run_id(&mut self, role: SegmentRole, id: Option<String>) -> bool {
        let new_message = matches!(&self.open_run, Some((r, prev)) if *r == role && *prev != id);
        self.open_run = Some((role, id));
        new_message
    }

    fn status(&mut self, text: &str) -> Vec<Effect> {
        if text.is_empty() {
            return vec![];
        }
        self.open_run = None;
        vec![Effect::Status(text.to_string())]
    }

    fn tool_call(&mut self, call: &ToolCall, terminal_text: TerminalText) -> Vec<Effect> {
        let id = call.tool_call_id.to_string();
        if v1_workarounds::hides_call(call) {
            // The open run stays open, so the text on either side of the
            // call reads as one reply.
            self.hidden.insert(id);
            return vec![];
        }
        self.open_run = None;
        let mut effects = vec![Effect::ToolCall(ToolCallEvent {
            id: Some(id.clone()),
            name: call.title.clone(),
            arguments: call.raw_input.clone().unwrap_or(Value::Null),
            kind: wire_name(&call.kind),
            locations: call
                .locations
                .iter()
                .map(|l| l.path.display().to_string())
                .collect(),
        })];
        if is_terminal(Some(call.status)) {
            effects.push(Effect::ToolResult {
                result: tool_result(
                    &call.content,
                    call.raw_output.as_ref(),
                    call.status,
                    terminal_text,
                ),
                id,
            });
            self.in_flight.remove(&call.tool_call_id.to_string());
        } else {
            self.in_flight.insert(
                id,
                PendingCall {
                    content: call.content.clone(),
                    raw_output: call.raw_output.clone(),
                },
            );
        }
        effects
    }

    fn tool_call_update(
        &mut self,
        update: &ToolCallUpdate,
        terminal_text: TerminalText,
    ) -> Vec<Effect> {
        let id = update.tool_call_id.to_string();
        if self.hidden.contains(&id) {
            return vec![];
        }
        let fields = &update.fields;
        let mut effects = vec![];
        let patch = ToolCallUpdateEvent {
            id: id.clone(),
            name: fields.title.clone().filter(|t| !t.is_empty()),
            arguments: fields.raw_input.clone(),
            kind: fields.kind.as_ref().and_then(wire_name),
            locations: fields
                .locations
                .as_ref()
                .map(|ls| ls.iter().map(|l| l.path.display().to_string()).collect()),
        };
        if !patch.is_empty() {
            effects.push(Effect::ToolUpdate(patch));
        }
        let pending = self.in_flight.entry(id.clone()).or_default();
        if let Some(content) = &fields.content {
            pending.content = content.clone();
        }
        if let Some(raw_output) = &fields.raw_output {
            pending.raw_output = Some(raw_output.clone());
        }
        if is_terminal(fields.status) {
            let call = self.in_flight.remove(&id).unwrap_or_default();
            let status = fields.status.unwrap_or(ToolCallStatus::Completed);
            effects.push(Effect::ToolResult {
                result: tool_result(
                    &call.content,
                    call.raw_output.as_ref(),
                    status,
                    terminal_text,
                ),
                id,
            });
        }
        effects
    }
}

fn is_terminal(status: Option<ToolCallStatus>) -> bool {
    matches!(
        status,
        Some(ToolCallStatus::Completed) | Some(ToolCallStatus::Failed)
    )
}

/// The text shown as a finished call's result: its `content`, or failing
/// that its `rawOutput`, marked `Error:` when the call failed (what the
/// thread's tool rows read as a failure). A failed call reads `rawOutput`
/// first: its `content` can still be the change it set out to make (a
/// create's diff), while the reason it failed is in `rawOutput`.
fn tool_result(
    content: &[ToolCallContent],
    raw_output: Option<&Value>,
    status: ToolCallStatus,
    terminal_text: TerminalText,
) -> String {
    let failed = status == ToolCallStatus::Failed;
    let from_content =
        || (!content.is_empty()).then(|| summarize_tool_call_content_with(content, terminal_text));
    let from_raw = || raw_output.and_then(raw_output_text);
    let text = if failed {
        from_raw().or_else(from_content)
    } else {
        from_content().or_else(from_raw)
    }
    .unwrap_or_else(|| "(no output)".to_string());
    if failed && !text.starts_with("Error:") {
        format!("Error: {text}")
    } else {
        text
    }
}

/// `rawOutput` is free-form. A string is shown as is; an object's `content`
/// or `message` string if it has one (the common shapes); anything else as
/// JSON.
fn raw_output_text(raw: &Value) -> Option<String> {
    let text = match raw {
        Value::Null => return None,
        Value::String(s) => s.clone(),
        Value::Object(map) => match ["content", "message", "output"]
            .iter()
            .find_map(|k| map.get(*k).and_then(Value::as_str))
        {
            Some(s) => s.to_string(),
            None => serde_json::to_string_pretty(raw).ok()?,
        },
        other => serde_json::to_string_pretty(other).ok()?,
    };
    (!text.trim().is_empty()).then_some(text)
}

/// An embedded terminal's output by terminal id, if known (`map_with`).
pub(super) type TerminalText<'a> = &'a dyn Fn(&str) -> Option<String>;

/// v2 tool call content as text, for a permission request (no terminal
/// output: the call hasn't run yet).
pub(super) fn summarize_v2(
    content: &[agent_client_protocol::v2::schema::ToolCallContent],
) -> String {
    v2::summarize(content, &HashMap::new())
}

pub(super) fn summarize_tool_call_content(content: &[ToolCallContent]) -> String {
    summarize_tool_call_content_with(content, &|_| None)
}

fn summarize_tool_call_content_with(
    content: &[ToolCallContent],
    terminal_text: TerminalText,
) -> String {
    let parts: Vec<String> = content
        .iter()
        .map(|item| match item {
            ToolCallContent::Content(c) => match &c.content {
                ContentBlock::Text(t) => t.text.clone(),
                ContentBlock::Image(i) => format!("[image: {}]", i.mime_type),
                ContentBlock::ResourceLink(l) => format!("[resource: {}]", l.uri),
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
pub(super) mod tests {
    use super::*;

    /// The transcript rows `events.rs` would write for a stream of effects,
    /// as `(role, content)`: open runs extend, everything else closes them.
    /// Shared by the v1, v2 and workaround tests.
    #[derive(Default)]
    pub(super) struct Rows {
        pub(super) rows: Vec<(String, String)>,
        open: Option<usize>,
        calls: HashMap<String, usize>,
    }

    impl Rows {
        pub(super) fn apply(&mut self, effect: Effect) {
            let rows = &mut self.rows;
            match effect {
                Effect::Text {
                    role,
                    text,
                    new_message,
                } => match self.open {
                    Some(i) if rows[i].0 == role.as_db_role() && !new_message => {
                        rows[i].1.push_str(&text)
                    }
                    _ => {
                        rows.push((role.as_db_role().into(), text));
                        self.open = Some(rows.len() - 1);
                    }
                },
                Effect::Image(_) => rows.push(("image".into(), String::new())),
                Effect::Status(s) => {
                    rows.push(("status".into(), s));
                    self.open = None;
                }
                Effect::ToolCall(call) => {
                    rows.push(("tool_call".into(), call.name));
                    self.calls
                        .insert(call.id.unwrap_or_default(), rows.len() - 1);
                    self.open = None;
                }
                Effect::ToolUpdate(update) => {
                    if let (Some(&i), Some(name)) = (self.calls.get(&update.id), update.name) {
                        rows[i].1 = name;
                    }
                }
                Effect::ToolResult { result, .. } => rows.push(("tool".into(), result)),
                Effect::ToolOutput { .. } => {}
                Effect::Plan(event) => {
                    rows.push(("plan".into(), serde_json::to_string(&event).unwrap()));
                    self.open = None;
                }
                Effect::Compaction(event) => {
                    rows.push(("compaction".into(), event.summary.unwrap_or_default()));
                    self.open = None;
                }
            }
        }
    }

    /// `replay` for v1 updates.
    pub(super) fn replay(
        mapper: &mut TurnMapper,
        updates: &[SessionUpdate],
    ) -> Vec<(String, String)> {
        let mut rows = Rows::default();
        for update in updates {
            for effect in mapper.map(update) {
                rows.apply(effect);
            }
        }
        rows.rows
    }

    /// `session/update` payloads, in the shapes the agents send.
    pub(super) fn updates(json: &[&str]) -> Vec<SessionUpdate> {
        json.iter()
            .map(|j| serde_json::from_str(j).expect("a session/update"))
            .collect()
    }

    pub(super) fn of_role<'a>(rows: &'a [(String, String)], role: &str) -> Vec<&'a str> {
        rows.iter()
            .filter(|(r, _)| r == role)
            .map(|(_, c)| c.as_str())
            .collect()
    }

    /// v1 compactions (sent once we advertise `session.compaction`) are
    /// compaction rows with their summary, the same as v2's; a failed one
    /// is status.
    #[test]
    fn v1_compactions_are_compaction_rows() {
        let rows = replay(
            &mut TurnMapper::default(),
            &updates(&[
                r#"{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Working."}}"#,
                r#"{"sessionUpdate":"compaction_update","compactionId":"k1","status":"in_progress"}"#,
                r#"{"sessionUpdate":"compaction_update","compactionId":"k1","status":"completed","summary":[{"type":"text","text":"Earlier: set up the repo."}]}"#,
                r#"{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Done."}}"#,
                r#"{"sessionUpdate":"compaction_update","compactionId":"k2","status":"failed","error":"Too long"}"#,
            ]),
        );
        assert_eq!(
            rows,
            [
                ("assistant", "Working."),
                ("compaction", "Earlier: set up the repo."),
                ("assistant", "Done."),
                ("status", "Compaction failed: Too long"),
            ]
            .map(|(r, c)| (r.to_string(), c.to_string()))
        );
    }

    /// A finished call with no `content` shows its `rawOutput`; a failed
    /// create keeps its planned diff as `content` and says why in
    /// `rawOutput` (`copilot --acp`'s shapes).
    #[test]
    fn tool_results_fall_back_to_raw_output() {
        let rows = replay(
            &mut TurnMapper::default(),
            &updates(&[
                r#"{"sessionUpdate":"tool_call","toolCallId":"v1","title":"Viewing /p/hello.txt","kind":"read","status":"pending","rawInput":{"path":"/p/hello.txt"}}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"v1","status":"completed","rawOutput":{"content":"hello\n","detailedContent":"diff --git …"}}"#,
                r#"{"sessionUpdate":"tool_call","toolCallId":"w1","title":"Creating /p/src/a.js","kind":"edit","status":"pending","content":[{"type":"diff","path":"/p/src/a.js","oldText":"","newText":"x"}]}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"w1","status":"failed","rawOutput":{"message":"Parent directory does not exist","code":"failure"}}"#,
            ]),
        );
        assert_eq!(
            of_role(&rows, "tool"),
            ["hello\n", "Error: Parent directory does not exist"]
        );
    }

    /// A call opened with a placeholder title is named in a later update
    /// (`claude-agent-acp`'s shapes).
    #[test]
    fn tool_titles_follow_updates() {
        let rows = replay(
            &mut TurnMapper::default(),
            &updates(&[
                r#"{"sessionUpdate":"tool_call","toolCallId":"t1","title":"Preparing file…","kind":"edit","status":"pending","rawInput":{},"content":[]}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"t1","title":"Write hello.txt","rawInput":{"file_path":"/p/hello.txt"}}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"t1","status":"completed","rawOutput":"File created successfully"}"#,
            ]),
        );
        assert_eq!(of_role(&rows, "tool_call"), ["Write hello.txt"]);
        assert_eq!(of_role(&rows, "tool"), ["File created successfully"]);
    }

    pub(super) fn chunk(text: &str, id: Option<&str>) -> SessionUpdate {
        let mut c = ContentChunk::new(ContentBlock::from(text.to_string()));
        c.message_id = id.map(|i| i.to_string().into());
        SessionUpdate::AgentMessageChunk(c)
    }

    #[test]
    fn a_new_message_id_starts_a_new_message() {
        let rows = replay(
            &mut TurnMapper::default(),
            &[
                chunk("First.", Some("a")),
                chunk(" Still first.", Some("a")),
                chunk("Second.", Some("b")),
            ],
        );
        assert_eq!(
            of_role(&rows, "assistant"),
            ["First. Still first.", "Second."]
        );
    }

    #[test]
    fn resource_links_are_status() {
        let link: SessionUpdate = serde_json::from_str(
            r#"{"sessionUpdate":"agent_message_chunk","messageId":"m","content":{"type":"resource_link","name":"a.rs","uri":"file:///p/a.rs"}}"#,
        )
        .unwrap();
        let rows = replay(&mut TurnMapper::default(), &[chunk("See", Some("m")), link]);
        assert_eq!(
            of_role(&rows, "status"),
            ["Resource: a.rs (file:///p/a.rs)"]
        );
        assert_eq!(of_role(&rows, "assistant"), ["See"]);
    }

    #[test]
    fn an_embedded_terminal_shows_its_output_when_known() {
        let content = vec![ToolCallContent::Terminal(
            agent_client_protocol::v1::schema::Terminal::new(
                agent_client_protocol::v1::schema::TerminalId::new("t1"),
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

    #[test]
    fn summarizes_mixed_tool_call_content() {
        let content = vec![ToolCallContent::Content(
            agent_client_protocol::v1::schema::Content::new(ContentBlock::from(
                "hello".to_string(),
            )),
        )];
        assert_eq!(summarize_tool_call_content(&content), "hello");
        assert_eq!(summarize_tool_call_content(&[]), "(no output)");
        assert_eq!(
            raw_output_text(&serde_json::json!({"message": "nope", "code": "failure"})).as_deref(),
            Some("nope")
        );
        assert_eq!(raw_output_text(&Value::Null), None);
    }

    /// A v1 `plan` is the session's to-do list: shown when it changes, its
    /// kind and locations carried with each call, and cleared by an empty
    /// plan.
    #[test]
    fn plans_kinds_and_locations() {
        let mut mapper = TurnMapper::default();
        let plan = r#"{"sessionUpdate":"plan","entries":[{"content":"Read","priority":"high","status":"completed"},{"content":"Fix","priority":"medium","status":"in_progress"}]}"#;
        let effects: Vec<Effect> = updates(&[
            plan,
            plan,
            r#"{"sessionUpdate":"tool_call","toolCallId":"c1","title":"Read a.rs","kind":"read","status":"pending","locations":[{"path":"/p/a.rs"}]}"#,
            r#"{"sessionUpdate":"tool_call_update","toolCallId":"c1","locations":[{"path":"/p/b.rs"}]}"#,
            r#"{"sessionUpdate":"plan","entries":[]}"#,
        ])
        .iter()
        .flat_map(|u| mapper.map(u))
        .collect();
        assert_eq!(
            effects,
            [
                Effect::Plan(PlanEvent {
                    plan_id: "plan".into(),
                    plan: Some(Plan::Items {
                        entries: vec![
                            PlanItem {
                                content: "Read".into(),
                                status: PlanItemStatus::Completed
                            },
                            PlanItem {
                                content: "Fix".into(),
                                status: PlanItemStatus::InProgress
                            },
                        ]
                    }),
                }),
                Effect::ToolCall(ToolCallEvent {
                    id: Some("c1".into()),
                    name: "Read a.rs".into(),
                    arguments: Value::Null,
                    kind: Some("read".into()),
                    locations: vec!["/p/a.rs".into()],
                }),
                Effect::ToolUpdate(ToolCallUpdateEvent {
                    id: "c1".into(),
                    locations: Some(vec!["/p/b.rs".into()]),
                    ..Default::default()
                }),
                Effect::Plan(PlanEvent {
                    plan_id: "plan".into(),
                    plan: None
                }),
            ]
        );
    }
}
