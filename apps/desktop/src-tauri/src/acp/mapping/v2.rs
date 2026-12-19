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
//! - **Plans** are `Effect::Plan`s (each `plan_update` replaces the plan
//!   with that `planId`, `plan_removed` drops it): a to-do list's items, or
//!   Markdown with the approval state our extension's `planApproval` gives.
//! - **Notices, compaction and sub-agents** have no row type of their own
//!   in the transcript yet, so each becomes a status row: a notice as its
//!   title and description, a compaction when it finished, and a sub-agent
//!   when it first appears and when it goes idle.

use super::{raw_output_text, wire_name, Effect, SegmentRole, TurnMapper};
use crate::chat::events::{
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
    /// Compactions whose end was shown.
    compactions: HashSet<String>,
}

impl V2State {
    pub(super) fn start_turn(&mut self) {
        self.messages.clear();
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
                if let Some(call) = self.v2.calls.get_mut(&chunk.tool_call_id.to_string()) {
                    call.content.push(chunk.content.clone());
                }
                vec![]
            }
            SessionUpdate::TerminalOutputChunk(chunk) => {
                self.v2
                    .terminals
                    .entry(chunk.terminal_id.to_string())
                    .or_default()
                    .extend(terminal_bytes(&chunk.data));
                vec![]
            }
            SessionUpdate::TerminalUpdate(update) => {
                if let Some(output) = update.output.value() {
                    self.v2
                        .terminals
                        .insert(update.terminal_id.to_string(), terminal_bytes(&output.data));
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
            SessionUpdate::CompactionUpdate(update) => {
                let text = match update.status.value() {
                    Some(CompactionStatus::Completed) => "Context compacted".to_string(),
                    Some(CompactionStatus::Failed) => match update.error.value() {
                        Some(e) => format!("Compaction failed: {e}"),
                        None => "Compaction failed".to_string(),
                    },
                    _ => return vec![],
                };
                if self.v2.compactions.insert(update.compaction_id.to_string()) {
                    self.status(&text)
                } else {
                    vec![]
                }
            }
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
    /// notices and compactions are status, and so is a sub-agent when it
    /// starts and when it goes idle.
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
                ("status", "Context compacted"),
                ("status", "Sub-agent: Explore\n\nFind the parser"),
                ("status", "Sub-agent finished: Explore"),
            ])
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
