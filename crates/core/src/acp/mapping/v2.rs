//! ACP v2's `session/update`s on the same transcript `Effect`s as v1. The
//! protocol rules that differ from v1:
//!
//! - **Every message chunk carries a `messageId`**, so the v1 rule that an
//!   untagged chunk mid-tool-call is status doesn't apply; message
//!   boundaries simply follow the id.
//! - **Whole-message upserts** (`agent_message`, `agent_thought`) carry the
//!   message's content. One we haven't streamed yet is shown; one we have is
//!   already on screen chunk by chunk, so it's left alone.
//! - **There is no `tool_call`**: "the first update with an unseen
//!   `toolCallId` creates the tool call". Later updates patch it with
//!   three-state fields (omitted = unchanged, `null` = cleared, a value
//!   replaces). `tool_call_content_chunk` appends one content item.
//!   `cancelled` is a terminal status alongside `completed` and `failed`.
//! - **Agent-owned terminals** stream their output as `terminal_update` /
//!   `terminal_output_chunk`; a finished call that embeds one shows that
//!   output (the client-side `terminal/*` methods are v1 only).
//! - **Live output**: while a call runs, each content chunk and each
//!   output of a terminal it embeds shows what it has output so far
//!   (`Effect::ToolOutput`); its end status gives the result as before.
//! - **Plans** are `Effect::Plan`s (each `plan_update` replaces the plan
//!   with that `planId`, `plan_removed` drops it): a to-do list's items, or
//!   Markdown with the approval state our extension's `planApproval` gives.
//! - **Compactions** follow `mapping.rs`'s rule (a compaction row when one
//!   completes, with its summary); v2's `status` is a patch, so an update
//!   that leaves it out changes only what it carries.
//! - **Notices and sub-agents** have no row type of their own in the
//!   transcript yet, so each becomes a status row: a notice as its title and
//!   description, and a sub-agent when it first appears and when it goes
//!   idle.

use super::{
    raw_output_text, summary_patch, wire_name, CompactionChange, CompactionState, Effect,
    SegmentRole, TurnMapper,
};
use crate::thread::events::{
    Plan, PlanApproval, PlanItem, PlanItemStatus, ToolCallEvent, ToolCallUpdateEvent,
};
use agent_client_protocol::v1::schema as v1;
use agent_client_protocol::v2::schema::{
    CompactionStatus, ContentBlock, DiffChangeOperation, EmbeddedResourceResource, NoticeSeverity,
    PlanEntryStatus, PlanUpdateContent, SessionUpdate, StateUpdate, SubagentUpdate,
    ToolCallContent, ToolCallLocation, ToolCallStatus, ToolCallUpdate,
};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

/// What v2 mapping remembers across updates.
#[derive(Default)]
pub(in crate::acp) struct V2State {
    /// Every tool call this connection has seen, by id: an update for an id
    /// not in here creates the call.
    calls: HashMap<String, Call>,
    /// Agent-owned terminal output, by terminal id: the raw bytes, decoded
    /// from each chunk's base64 (v2 encodes every chunk on its own).
    terminals: HashMap<String, Vec<u8>>,
    /// Messages that have shown text this turn (streamed or whole).
    messages: HashSet<String>,
    /// Sub-agents seen, and whether their going idle was shown.
    subagents: HashMap<String, Subagent>,
}

impl V2State {
    pub(super) fn start_turn(&mut self) {
        self.messages.clear();
    }

    /// What call `id` has output so far, while it runs.
    fn live_output(&self, id: &str) -> Option<Effect> {
        let call = self
            .calls
            .get(id)
            .filter(|c| !c.done && !c.content.is_empty())?;
        Some(Effect::ToolOutput {
            id: id.to_string(),
            output: live_text(&call.content, &self.terminals),
        })
    }

    /// The live output of every running call that embeds `terminal`.
    fn terminal_output(&self, terminal: &str) -> Vec<Effect> {
        let mut ids: Vec<&String> = self
            .calls
            .iter()
            .filter(|(_, c)| {
                !c.done
                    && c.content.iter().any(|item| {
                        matches!(item, ToolCallContent::Terminal(t) if t.terminal_id.to_string() == terminal)
                    })
            })
            .map(|(id, _)| id)
            .collect();
        ids.sort();
        ids.into_iter()
            .filter_map(|id| self.live_output(id))
            .collect()
    }
}

#[derive(Default)]
struct Call {
    content: Vec<ToolCallContent>,
    raw_output: Option<Value>,
    done: bool,
}

#[derive(Default)]
struct Subagent {
    title: Option<String>,
    finished: bool,
}

/// A v2 value in v1's type, for the pieces whose wire shape the two
/// versions share (content blocks): the transcript code works on v1's.
pub(in crate::acp) fn same_shape<T: serde::de::DeserializeOwned>(
    value: &impl serde::Serialize,
) -> Option<T> {
    serde_json::to_value(value)
        .ok()
        .and_then(|v| serde_json::from_value(v).ok())
}

impl TurnMapper {
    /// The effects of one v2 `session/update`. Updates that aren't part of
    /// the transcript (state, usage, config, commands, titles) are handled
    /// by `events.rs` and map to nothing here.
    pub(in crate::acp) fn map_v2(&mut self, update: &SessionUpdate) -> Vec<Effect> {
        match update {
            SessionUpdate::AgentMessageChunk(chunk) => self.v2_block(
                SegmentRole::Assistant,
                &chunk.message_id.to_string(),
                &chunk.content,
            ),
            SessionUpdate::AgentThoughtChunk(chunk) => self.v2_block(
                SegmentRole::Thinking,
                &chunk.message_id.to_string(),
                &chunk.content,
            ),
            SessionUpdate::AgentMessage(message) => self.v2_whole(
                SegmentRole::Assistant,
                &message.message_id.to_string(),
                message.content.value(),
            ),
            SessionUpdate::AgentThought(thought) => self.v2_whole(
                SegmentRole::Thinking,
                &thought.message_id.to_string(),
                thought.content.value(),
            ),
            SessionUpdate::ToolCallUpdate(update) => self.v2_tool_call(update),
            SessionUpdate::ToolCallContentChunk(chunk) => {
                let id = chunk.tool_call_id.to_string();
                if let Some(call) = self.v2.calls.get_mut(&id) {
                    call.content.push(chunk.content.clone());
                }
                self.v2.live_output(&id).into_iter().collect()
            }
            SessionUpdate::TerminalOutputChunk(chunk) => {
                let terminal = chunk.terminal_id.to_string();
                self.v2
                    .terminals
                    .entry(terminal.clone())
                    .or_default()
                    .extend(terminal_bytes(&chunk.data));
                self.v2.terminal_output(&terminal)
            }
            SessionUpdate::TerminalUpdate(update) => {
                let terminal = update.terminal_id.to_string();
                if let Some(output) = update.output.value() {
                    self.v2
                        .terminals
                        .insert(terminal.clone(), terminal_bytes(&output.data));
                    return self.v2.terminal_output(&terminal);
                }
                vec![]
            }
            SessionUpdate::PlanUpdate(update) => match plan_of(&update.plan) {
                Some((id, plan)) => self.plan(&id, Some(plan)),
                None => vec![],
            },
            SessionUpdate::PlanRemoved(removed) => self.plan(&removed.plan_id.to_string(), None),
            SessionUpdate::Notice(notice) => {
                let prefix = match &notice.severity {
                    NoticeSeverity::Warning => "Warning: ",
                    NoticeSeverity::Error => "Error: ",
                    _ => "",
                };
                let text = match notice
                    .description
                    .as_deref()
                    .filter(|d| !d.trim().is_empty())
                {
                    Some(d) => format!("{prefix}{}\n\n{d}", notice.title),
                    None => format!("{prefix}{}", notice.title),
                };
                self.status(&text)
            }
            SessionUpdate::CompactionUpdate(update) => self.compaction(
                &update.compaction_id.to_string(),
                CompactionChange {
                    state: match update.status.value() {
                        Some(CompactionStatus::Completed) => Some(CompactionState::Completed),
                        Some(CompactionStatus::Failed) => Some(CompactionState::Failed),
                        Some(_) => Some(CompactionState::InProgress),
                        None => None,
                    },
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
            SessionUpdate::SubagentUpdate(update) => self.v2_subagent(update),
            _ => vec![],
        }
    }

    fn v2_block(&mut self, role: SegmentRole, id: &str, block: &ContentBlock) -> Vec<Effect> {
        match block {
            ContentBlock::Text(t) => {
                self.v2.messages.insert(id.to_string());
                let new_message = self.note_run_id(role, Some(id.to_string()));
                vec![Effect::Text {
                    role,
                    text: t.text.clone(),
                    new_message,
                }]
            }
            ContentBlock::Image(image) if role == SegmentRole::Assistant => {
                let Some(image) = same_shape::<v1::ImageContent>(image) else {
                    return vec![];
                };
                self.v2.messages.insert(id.to_string());
                self.note_run_id(role, Some(id.to_string()));
                vec![Effect::Image(image)]
            }
            ContentBlock::ResourceLink(link) if role == SegmentRole::Assistant => {
                let name = link.title.as_deref().unwrap_or(&link.name);
                self.status(&format!("Resource: {name} ({})", link.uri))
            }
            ContentBlock::Resource(res) if role == SegmentRole::Assistant => match &res.resource {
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

    fn v2_whole(
        &mut self,
        role: SegmentRole,
        id: &str,
        content: Option<&Vec<ContentBlock>>,
    ) -> Vec<Effect> {
        let Some(content) = content else {
            return vec![];
        };
        if self.v2.messages.contains(id) {
            return vec![];
        }
        content
            .iter()
            .flat_map(|block| self.v2_block(role, id, block))
            .collect()
    }

    fn v2_tool_call(&mut self, update: &ToolCallUpdate) -> Vec<Effect> {
        let id = update.tool_call_id.to_string();
        let mut effects = vec![];
        if let Some(call) = self.v2.calls.get_mut(&id) {
            let patch = ToolCallUpdateEvent {
                id: id.clone(),
                name: update.title.value().filter(|t| !t.is_empty()).cloned(),
                arguments: update.raw_input.value().cloned(),
                kind: update.kind.value().and_then(wire_name),
                locations: update.locations.value().map(|ls| paths(ls)),
            };
            if !patch.is_empty() {
                effects.push(Effect::ToolUpdate(patch));
            }
            if !update.content.is_undefined() {
                call.content = update.content.value().cloned().unwrap_or_default();
            }
            if !update.raw_output.is_undefined() {
                call.raw_output = update.raw_output.value().cloned();
            }
        } else {
            self.open_run = None;
            let title = update
                .title
                .value()
                .or(update.name.value())
                .filter(|t| !t.is_empty())
                .cloned()
                .unwrap_or_else(|| "Tool call".to_string());
            effects.push(Effect::ToolCall(ToolCallEvent {
                id: Some(id.clone()),
                name: title,
                arguments: update.raw_input.value().cloned().unwrap_or(Value::Null),
                kind: update.kind.value().and_then(wire_name),
                locations: update
                    .locations
                    .value()
                    .map(|ls| paths(ls))
                    .unwrap_or_default(),
            }));
            self.v2.calls.insert(
                id.clone(),
                Call {
                    content: update.content.value().cloned().unwrap_or_default(),
                    raw_output: update.raw_output.value().cloned(),
                    done: false,
                },
            );
        }
        let status = update.status.value();
        if matches!(
            status,
            Some(ToolCallStatus::Completed | ToolCallStatus::Failed | ToolCallStatus::Cancelled)
        ) {
            let terminals = &self.v2.terminals;
            let call = self.v2.calls.get_mut(&id).expect("inserted above");
            if !call.done {
                call.done = true;
                effects.push(Effect::ToolResult {
                    result: tool_result(call, status.expect("matched above"), terminals),
                    id,
                });
            }
        }
        effects
    }

    fn v2_subagent(&mut self, update: &SubagentUpdate) -> Vec<Effect> {
        let entry = self
            .v2
            .subagents
            .entry(update.session_id.to_string())
            .or_default();
        let first = entry.title.is_none();
        if let Some(title) = update.title.value().filter(|t| !t.is_empty()) {
            entry.title = Some(title.clone());
        }
        let idle = matches!(update.state.value(), Some(StateUpdate::Idle(_)));
        let mut texts = vec![];
        if first {
            if let Some(title) = &entry.title {
                texts.push(match update.description.value().filter(|d| !d.is_empty()) {
                    Some(d) => format!("Sub-agent: {title}\n\n{d}"),
                    None => format!("Sub-agent: {title}"),
                });
            }
        }
        if idle && !entry.finished {
            entry.finished = true;
            let name = entry
                .title
                .clone()
                .unwrap_or_else(|| update.session_id.to_string());
            texts.push(format!("Sub-agent finished: {name}"));
        }
        texts.iter().flat_map(|t| self.status(t)).collect()
    }
}

/// A `plan_update`'s plan and its id: a to-do list's items, or Markdown
/// with its approval state when the agent sends one (our extension's
/// `planApproval`). Unknown plan kinds aren't shown.
fn plan_of(plan: &PlanUpdateContent) -> Option<(String, Plan)> {
    match plan {
        PlanUpdateContent::Items(items) => Some((
            items.plan_id.to_string(),
            Plan::Items {
                entries: items
                    .entries
                    .iter()
                    .map(|e| PlanItem {
                        content: e.content.clone(),
                        status: match e.status {
                            PlanEntryStatus::InProgress => PlanItemStatus::InProgress,
                            PlanEntryStatus::Completed => PlanItemStatus::Completed,
                            PlanEntryStatus::Cancelled => PlanItemStatus::Cancelled,
                            _ => PlanItemStatus::Pending,
                        },
                    })
                    .collect(),
            },
        )),
        PlanUpdateContent::Markdown(md) => Some((
            md.plan_id.to_string(),
            Plan::Text {
                text: md.content.trim().to_string(),
                approval: md
                    .meta
                    .as_ref()
                    .and_then(|m| m.get(super::super::extension::NAMESPACE))
                    .and_then(|ours| ours.get("planApproval"))
                    .and_then(|a| serde_json::from_value::<PlanApproval>(a.clone()).ok()),
            },
        )),
        _ => None,
    }
}

/// ACP `locations` as the paths they name.
fn paths(locations: &[ToolCallLocation]) -> Vec<String> {
    locations
        .iter()
        .map(|l| l.path.0.display().to_string())
        .collect()
}

/// A finished call's result, as v1's `tool_result`: content first (raw
/// output first when it failed), `Error:` on failure; a cancelled call with
/// nothing to show says so.
fn tool_result(
    call: &Call,
    status: &ToolCallStatus,
    terminals: &HashMap<String, Vec<u8>>,
) -> String {
    let from_content = || (!call.content.is_empty()).then(|| summarize(&call.content, terminals));
    let from_raw = || call.raw_output.as_ref().and_then(raw_output_text);
    match status {
        ToolCallStatus::Failed => {
            let text = from_raw()
                .or_else(from_content)
                .unwrap_or_else(|| "(no output)".to_string());
            if text.starts_with("Error:") {
                text
            } else {
                format!("Error: {text}")
            }
        }
        ToolCallStatus::Cancelled => from_content()
            .or_else(from_raw)
            .unwrap_or_else(|| "Cancelled".to_string()),
        _ => from_content()
            .or_else(from_raw)
            .unwrap_or_else(|| "(no output)".to_string()),
    }
}

/// A running call's content as text: like `summarize`, but text chunks
/// that follow each other are one stream (each chunk is a piece of the
/// output, not a line of its own), and only its newest end is kept.
fn live_text(content: &[ToolCallContent], terminals: &HashMap<String, Vec<u8>>) -> String {
    let is_text = |item: &ToolCallContent| matches!(item, ToolCallContent::Content(c) if matches!(c.content, ContentBlock::Text(_)));
    let mut out = String::new();
    let mut after_text = false;
    for item in content {
        let text = is_text(item);
        if !out.is_empty() && !(text && after_text) {
            out.push('\n');
        }
        out.push_str(&summarize(std::slice::from_ref(item), terminals));
        after_text = text;
    }
    if crate::bg_terminals::keep_tail(&mut out, crate::tools::MAX_TOOL_OUTPUT) {
        out.insert_str(0, "…\n");
    }
    out
}

/// Terminal output bytes from a v2 `data` field, which is base64. Output
/// that isn't valid base64 is kept as it came, so a non-conforming agent's
/// plain text still shows.
fn terminal_bytes(data: &str) -> Vec<u8> {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD
        .decode(data)
        .unwrap_or_else(|_| data.as_bytes().to_vec())
}

/// v2 tool call content as text (v1's `summarize_tool_call_content`).
pub(in crate::acp) fn summarize(
    content: &[ToolCallContent],
    terminals: &HashMap<String, Vec<u8>>,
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
            ToolCallContent::Diff(d) => d
                .changes
                .iter()
                .map(|c| match &c.operation {
                    DiffChangeOperation::Add(p) => format!("Created {}", p.path.0.display()),
                    DiffChangeOperation::Delete(p) => format!("Deleted {}", p.path.0.display()),
                    DiffChangeOperation::Modify(p) => format!("Modified {}", p.path.0.display()),
                    DiffChangeOperation::Move(p) => {
                        format!("Moved {} to {}", p.old_path.0.display(), p.path.0.display())
                    }
                    DiffChangeOperation::Copy(p) => format!(
                        "Copied {} to {}",
                        p.old_path.0.display(),
                        p.path.0.display()
                    ),
                    DiffChangeOperation::Other(o) => format!("Changed ({})", o.operation),
                    _ => "Changed".to_string(),
                })
                .collect::<Vec<_>>()
                .join("\n"),
            ToolCallContent::Terminal(t) => match terminals.get(&t.terminal_id.to_string()) {
                Some(bytes) => {
                    let mut text = String::from_utf8_lossy(bytes).into_owned();
                    if crate::bg_terminals::keep_tail(&mut text, crate::tools::MAX_TOOL_OUTPUT) {
                        text.insert_str(0, "…\n");
                    }
                    if text.trim().is_empty() {
                        "(no output)".to_string()
                    } else {
                        text.trim_end().to_string()
                    }
                }
                None => "[terminal output not shown]".to_string(),
            },
            ToolCallContent::Session(s) => format!("[session: {}]", s.session_id),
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
    use super::*;
    use crate::thread::events::CompactionEvent;

    /// The transcript rows a stream of v2 `session/update` payloads makes,
    /// as `(role, content)` — the same rows as the v1 tests.
    fn replay(mapper: &mut TurnMapper, json: &[&str]) -> Vec<(String, String)> {
        let mut rows = super::super::tests::Rows::default();
        for j in json {
            let update: SessionUpdate = serde_json::from_str(j).expect("a v2 session/update");
            for effect in mapper.map_v2(&update) {
                rows.apply(effect);
            }
        }
        rows.rows
    }

    fn rows(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs
            .iter()
            .map(|(r, c)| (r.to_string(), c.to_string()))
            .collect()
    }

    /// One v2 turn: thinking, a reply, a tool call created by its first
    /// `tool_call_update`, patched, its output streamed through an agent
    /// terminal, then the closing reply as a new message.
    #[test]
    fn a_v2_turn_maps_onto_the_transcript() {
        let got = replay(
            &mut TurnMapper::default(),
            &[
                r#"{"sessionUpdate":"user_message_chunk","messageId":"u1","content":{"type":"text","text":"run the tests"}}"#,
                r#"{"sessionUpdate":"agent_thought_chunk","messageId":"t1","content":{"type":"text","text":"Need to run "}}"#,
                r#"{"sessionUpdate":"agent_thought_chunk","messageId":"t1","content":{"type":"text","text":"cargo test."}}"#,
                r#"{"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"Running them."}}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"c1","name":"Bash","kind":"execute","status":"pending","rawInput":{}}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"c1","title":"cargo test","rawInput":{"command":"cargo test"},"status":"in_progress","content":[{"type":"terminal","terminalId":"term1"}]}"#,
                r#"{"sessionUpdate":"terminal_output_chunk","terminalId":"term1","data":"dGVzdCByZXN1bHQ6IG9rLgo="}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"c1","status":"completed"}"#,
                r#"{"sessionUpdate":"agent_message_chunk","messageId":"m2","content":{"type":"text","text":"All passed."}}"#,
                r#"{"sessionUpdate":"agent_message","messageId":"m2","content":[{"type":"text","text":"All passed."}]}"#,
            ],
        );
        assert_eq!(
            got,
            rows(&[
                ("thinking", "Need to run cargo test."),
                ("assistant", "Running them."),
                ("tool_call", "cargo test"),
                ("tool", "test result: ok."),
                ("assistant", "All passed."),
            ])
        );
    }

    /// The live output of each update, as `(call id, output so far)`.
    fn live(mapper: &mut TurnMapper, json: &[&str]) -> Vec<(String, String)> {
        json.iter()
            .flat_map(|j| {
                let update: SessionUpdate = serde_json::from_str(j).expect("a v2 session/update");
                mapper.map_v2(&update)
            })
            .filter_map(|e| match e {
                Effect::ToolOutput { id, output } => Some((id, output)),
                _ => None,
            })
            .collect()
    }

    /// A running call shows its streamed content and its terminal's output
    /// as they come, whole each time; once it ends, only its result.
    #[test]
    fn a_running_call_shows_its_output_live() {
        let mut mapper = TurnMapper::default();
        let got = live(
            &mut mapper,
            &[
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"c1","title":"`for i in 1 2; do echo $i; done`","kind":"execute","status":"in_progress"}"#,
                r#"{"sessionUpdate":"tool_call_content_chunk","toolCallId":"c1","content":{"type":"content","content":{"type":"text","text":"line1\n"}}}"#,
                r#"{"sessionUpdate":"tool_call_content_chunk","toolCallId":"c1","content":{"type":"content","content":{"type":"text","text":"line2\n"}}}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"t1","title":"cargo test","status":"in_progress","content":[{"type":"terminal","terminalId":"term1"}]}"#,
                r#"{"sessionUpdate":"terminal_output_chunk","terminalId":"term1","data":"cnVubmluZwo="}"#,
                r#"{"sessionUpdate":"terminal_output_chunk","terminalId":"other","data":"eAo="}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"c1","status":"completed","content":[{"type":"content","content":{"type":"text","text":"line1\nline2"}}]}"#,
                r#"{"sessionUpdate":"tool_call_content_chunk","toolCallId":"c1","content":{"type":"content","content":{"type":"text","text":"late"}}}"#,
            ],
        );
        assert_eq!(
            got,
            vec![
                ("c1".to_string(), "line1\n".to_string()),
                ("c1".to_string(), "line1\nline2\n".to_string()),
                ("t1".to_string(), "running".to_string()),
            ]
        );
    }

    /// A whole-message upsert for a message that never streamed is shown;
    /// two messages back to back are two rows.
    #[test]
    fn an_unstreamed_whole_message_is_shown() {
        let got = replay(
            &mut TurnMapper::default(),
            &[
                r#"{"sessionUpdate":"agent_message","messageId":"m1","content":[{"type":"text","text":"First."}]}"#,
                r#"{"sessionUpdate":"agent_message_chunk","messageId":"m2","content":{"type":"text","text":"Second."}}"#,
            ],
        );
        assert_eq!(
            got,
            rows(&[("assistant", "First."), ("assistant", "Second.")])
        );
    }

    /// `null` clears a field, an omitted one stays; a failed call reads its
    /// `rawOutput` first; a repeated terminal status adds no second result.
    #[test]
    fn tool_call_patches_follow_three_state_fields() {
        let got = replay(
            &mut TurnMapper::default(),
            &[
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"w1","title":"Write a.js","status":"in_progress","content":[{"type":"content","content":{"type":"text","text":"draft"}}],"rawOutput":"old"}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"w1","content":null}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"w1","status":"failed","rawOutput":{"message":"Parent directory does not exist"}}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"w1","status":"failed"}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"e1","title":"Edit b.rs","status":"completed","content":[{"type":"diff","changes":[{"operation":"modify","path":"/p/b.rs"}]}]}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"x1","title":"Sleep","status":"cancelled"}"#,
            ],
        );
        assert_eq!(
            got,
            rows(&[
                ("tool_call", "Write a.js"),
                ("tool", "Error: Parent directory does not exist"),
                ("tool_call", "Edit b.rs"),
                ("tool", "Modified /p/b.rs"),
                ("tool_call", "Sleep"),
                ("tool", "Cancelled"),
            ])
        );
    }

    /// Plans are plan rows, shown when they change (a proposal's approval
    /// read from our extension's `_meta`, removal by `plan_removed`);
    /// a compaction is a compaction row once it completes; notices are
    /// status, and so is a sub-agent when it starts and when it goes idle.
    #[test]
    fn plans_notices_compaction_and_subagents() {
        let got = replay(
            &mut TurnMapper::default(),
            &[
                r#"{"sessionUpdate":"plan_update","plan":{"type":"items","planId":"p1","entries":[{"content":"Read code","priority":"high","status":"completed"},{"content":"Fix bug","priority":"high","status":"in_progress"}]}}"#,
                r#"{"sessionUpdate":"plan_update","plan":{"type":"items","planId":"p1","entries":[{"content":"Read code","priority":"high","status":"completed"},{"content":"Fix bug","priority":"high","status":"in_progress"}]}}"#,
                r#"{"sessionUpdate":"plan_update","plan":{"type":"markdown","planId":"plan","content":"Plan\n- a\n","_meta":{"sh.pgd.ai-leash":{"planApproval":"pending"}}}}"#,
                r#"{"sessionUpdate":"plan_update","plan":{"type":"markdown","planId":"other","content":"Notes"}}"#,
                r#"{"sessionUpdate":"plan_removed","planId":"p1"}"#,
                r#"{"sessionUpdate":"plan_removed","planId":"p1"}"#,
                r#"{"sessionUpdate":"notice","severity":"warning","title":"Approaching limit","description":"80% used"}"#,
                r#"{"sessionUpdate":"compaction_update","compactionId":"k1","status":"in_progress"}"#,
                r#"{"sessionUpdate":"compaction_update","compactionId":"k1","status":"completed"}"#,
                r#"{"sessionUpdate":"subagent_update","sessionId":"s2","title":"Explore","description":"Find the parser","state":{"state":"running"}}"#,
                r#"{"sessionUpdate":"subagent_update","sessionId":"s2","state":{"state":"idle","stopReason":"end_turn"}}"#,
            ],
        );
        assert_eq!(
            got,
            rows(&[
                (
                    "plan",
                    r#"{"planId":"p1","plan":{"kind":"items","entries":[{"content":"Read code","status":"completed"},{"content":"Fix bug","status":"in_progress"}]}}"#
                ),
                (
                    "plan",
                    r#"{"planId":"plan","plan":{"kind":"text","text":"Plan\n- a","approval":"pending"}}"#
                ),
                (
                    "plan",
                    r#"{"planId":"other","plan":{"kind":"text","text":"Notes","approval":null}}"#
                ),
                ("plan", r#"{"planId":"p1","plan":null}"#),
                ("status", "Warning: Approaching limit\n\n80% used"),
                ("compaction", ""),
                ("status", "Sub-agent: Explore\n\nFind the parser"),
                ("status", "Sub-agent finished: Explore"),
            ])
        );
    }

    /// A compaction shows once, when it completes, with the summary it has
    /// by then (whole, or appended chunk by chunk); a summary that comes
    /// later replaces it under the same id; a failure is status, with its
    /// error.
    #[test]
    fn compactions_carry_their_summary() {
        let mut mapper = TurnMapper::default();
        let effects: Vec<Effect> = [
            r#"{"sessionUpdate":"compaction_update","compactionId":"k1","status":"in_progress"}"#,
            r#"{"sessionUpdate":"compaction_summary_chunk","compactionId":"k1","content":{"type":"text","text":"Set up "}}"#,
            r#"{"sessionUpdate":"compaction_summary_chunk","compactionId":"k1","content":{"type":"text","text":"the repo."}}"#,
            r#"{"sessionUpdate":"compaction_update","compactionId":"k1","status":"completed"}"#,
            r#"{"sessionUpdate":"compaction_update","compactionId":"k1","status":"completed"}"#,
            r#"{"sessionUpdate":"compaction_update","compactionId":"k2","status":"completed"}"#,
            r#"{"sessionUpdate":"compaction_update","compactionId":"k2","summary":[{"type":"text","text":"Fixed the parser."}]}"#,
            r#"{"sessionUpdate":"compaction_update","compactionId":"k2","summary":[{"type":"text","text":"Fixed the parser."}]}"#,
            r#"{"sessionUpdate":"compaction_update","compactionId":"k3","status":"failed","error":"Summarizer failed"}"#,
            r#"{"sessionUpdate":"compaction_update","compactionId":"k3","status":"failed"}"#,
        ]
        .iter()
        .flat_map(|j| mapper.map_v2(&serde_json::from_str(j).unwrap()))
        .collect();
        let compaction = |id: &str, summary: Option<&str>| {
            Effect::Compaction(CompactionEvent {
                compaction_id: Some(id.into()),
                summary: summary.map(Into::into),
            })
        };
        assert_eq!(
            effects,
            [
                compaction("k1", Some("Set up the repo.")),
                compaction("k2", None),
                compaction("k2", Some("Fixed the parser.")),
                Effect::Status("Compaction failed: Summarizer failed".into()),
            ]
        );
    }

    /// A tool call carries its kind and locations, and a later update's.
    #[test]
    fn tool_calls_carry_kind_and_locations() {
        let mut mapper = TurnMapper::default();
        let effects: Vec<Effect> = [
            r#"{"sessionUpdate":"tool_call_update","toolCallId":"c1","title":"Read a.rs","kind":"read","status":"in_progress","locations":[{"path":"/p/a.rs"}]}"#,
            r#"{"sessionUpdate":"tool_call_update","toolCallId":"c1","kind":"edit"}"#,
        ]
        .iter()
        .flat_map(|j| mapper.map_v2(&serde_json::from_str(j).unwrap()))
        .collect();
        assert_eq!(
            effects,
            [
                Effect::ToolCall(ToolCallEvent {
                    id: Some("c1".into()),
                    name: "Read a.rs".into(),
                    arguments: Value::Null,
                    kind: Some("read".into()),
                    locations: vec!["/p/a.rs".into()],
                }),
                Effect::ToolUpdate(ToolCallUpdateEvent {
                    id: "c1".into(),
                    kind: Some("edit".into()),
                    ..Default::default()
                }),
            ]
        );
    }

    #[test]
    fn content_blocks_convert_between_versions() {
        let image: ContentBlock = serde_json::from_value(serde_json::json!(
            {"type":"image","data":"aGk=","mimeType":"image/png"}
        ))
        .unwrap();
        let v1: v1::ContentBlock = same_shape(&image).unwrap();
        assert!(matches!(v1, v1::ContentBlock::Image(ref i) if i.mime_type == "image/png"));
        let back: ContentBlock = same_shape(&v1).unwrap();
        assert_eq!(back, image);
    }
}
