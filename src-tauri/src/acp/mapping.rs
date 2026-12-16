//! How ACP `session/update`s map onto our transcript, kept free of Tauri so
//! it can be tested against recorded update sequences. `TurnMapper` turns
//! each update into `Effect`s; `events.rs` applies them (DB rows, frontend
//! events). Protocol rules only, nothing keyed on which agent sent it:
//!
//! - **Message boundaries follow `messageId`.** A chunk whose `messageId`
//!   differs from the open run's starts a new message ("A change in
//!   `messageId` indicates a new message has started", ACP schema), so two
//!   messages are never glued into one.
//! - **Untagged chunks mid-tool-call are status.** An untagged text chunk
//!   (no `messageId`) that arrives while a tool call is still running isn't
//!   part of a model message — the model is waiting on the tool, not
//!   writing — so it's a status line about that work (Copilot CLI's
//!   `Info: <path>` after creating a file, sent even before its first tagged
//!   chunk when a turn opens with tool calls). It becomes an
//!   `Effect::Status` row, not reply prose. A *tagged* chunk mid-tool-call
//!   stays reply text, and so does an untagged chunk with no tool call
//!   running: Copilot's end-of-turn summary arrives that way.
//! - **Resources are status too.** A `resource_link` or embedded `resource`
//!   in the reply is shown as a status row naming it, not dropped.
//! - **Tool results fall back to `rawOutput`.** Some agents finish a tool
//!   call with no `content`, only `rawOutput` (Copilot's file views); that
//!   is what gets shown, instead of "(no output)".
//! - **Tool titles follow `tool_call_update`.** Claude Code opens a call as
//!   "Preparing file…" or "Terminal" and names it in a later update.

use agent_client_protocol::schema::v1::{
    ContentBlock, ContentChunk, EmbeddedResourceResource, ImageContent, SessionUpdate, ToolCall,
    ToolCallContent, ToolCallStatus, ToolCallUpdate,
};
use serde_json::Value;
use std::collections::HashMap;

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
    ToolCall {
        id: String,
        title: String,
        raw_input: Option<Value>,
    },
    ToolTitle {
        id: String,
        title: String,
    },
    ToolArgs {
        id: String,
        raw_input: Value,
    },
    ToolResult {
        id: String,
        result: String,
    },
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
}

impl TurnMapper {
    /// A new prompt: nothing is running and no run is open. A call the last
    /// turn left unfinished (it was cancelled) mustn't make this turn's text
    /// read as status.
    pub(super) fn start_turn(&mut self) {
        self.in_flight.clear();
        self.open_run = None;
    }

    pub(super) fn map(&mut self, update: &SessionUpdate) -> Vec<Effect> {
        match update {
            SessionUpdate::AgentMessageChunk(chunk) => self.message_chunk(chunk),
            SessionUpdate::AgentThoughtChunk(chunk) => match &chunk.content {
                ContentBlock::Text(t) => vec![self.text(SegmentRole::Thinking, chunk, &t.text)],
                _ => vec![],
            },
            SessionUpdate::ToolCall(call) => self.tool_call(call),
            SessionUpdate::ToolCallUpdate(update) => self.tool_call_update(update),
            _ => vec![],
        }
    }

    fn message_chunk(&mut self, chunk: &ContentChunk) -> Vec<Effect> {
        let tagged = chunk.message_id.is_some();
        match &chunk.content {
            ContentBlock::Text(t) if !tagged && !self.in_flight.is_empty() => {
                self.status(t.text.trim())
            }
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
        let id = chunk.message_id.as_ref().map(|id| id.to_string());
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

    fn tool_call(&mut self, call: &ToolCall) -> Vec<Effect> {
        self.open_run = None;
        let id = call.tool_call_id.to_string();
        let mut effects = vec![Effect::ToolCall {
            id: id.clone(),
            title: call.title.clone(),
            raw_input: call.raw_input.clone(),
        }];
        if is_terminal(Some(call.status)) {
            effects.push(Effect::ToolResult {
                result: tool_result(&call.content, call.raw_output.as_ref(), call.status),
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

    fn tool_call_update(&mut self, update: &ToolCallUpdate) -> Vec<Effect> {
        let id = update.tool_call_id.to_string();
        let fields = &update.fields;
        let mut effects = vec![];
        if let Some(title) = fields.title.as_ref().filter(|t| !t.is_empty()) {
            effects.push(Effect::ToolTitle {
                id: id.clone(),
                title: title.clone(),
            });
        }
        if let Some(raw_input) = &fields.raw_input {
            effects.push(Effect::ToolArgs {
                id: id.clone(),
                raw_input: raw_input.clone(),
            });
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
                result: tool_result(&call.content, call.raw_output.as_ref(), status),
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
/// chat's tool rows read as a failure). A failed call reads `rawOutput`
/// first: its `content` can still be the change it set out to make (a
/// create's diff), while the reason it failed is in `rawOutput`.
fn tool_result(
    content: &[ToolCallContent],
    raw_output: Option<&Value>,
    status: ToolCallStatus,
) -> String {
    let failed = status == ToolCallStatus::Failed;
    let from_content = || (!content.is_empty()).then(|| summarize_tool_call_content(content));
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

pub(super) fn summarize_tool_call_content(content: &[ToolCallContent]) -> String {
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
            ToolCallContent::Terminal(_) => "[terminal output not shown]".to_string(),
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

    /// The transcript rows `events.rs` would write for a sequence of
    /// updates, as `(role, content)`: open runs extend, everything else
    /// closes them.
    fn replay(mapper: &mut TurnMapper, updates: &[SessionUpdate]) -> Vec<(String, String)> {
        let mut rows: Vec<(String, String)> = vec![];
        let mut open: Option<usize> = None;
        let mut calls: HashMap<String, usize> = HashMap::new();
        for update in updates {
            for effect in mapper.map(update) {
                match effect {
                    Effect::Text {
                        role,
                        text,
                        new_message,
                    } => match open {
                        Some(i) if rows[i].0 == role.as_db_role() && !new_message => {
                            rows[i].1.push_str(&text)
                        }
                        _ => {
                            rows.push((role.as_db_role().into(), text));
                            open = Some(rows.len() - 1);
                        }
                    },
                    Effect::Image(_) => {}
                    Effect::Status(s) => {
                        rows.push(("status".into(), s));
                        open = None;
                    }
                    Effect::ToolCall { id, title, .. } => {
                        rows.push(("tool_call".into(), title));
                        calls.insert(id, rows.len() - 1);
                        open = None;
                    }
                    Effect::ToolTitle { id, title } => {
                        if let Some(&i) = calls.get(&id) {
                            rows[i].1 = title;
                        }
                    }
                    Effect::ToolArgs { .. } => {}
                    Effect::ToolResult { result, .. } => rows.push(("tool".into(), result)),
                }
            }
        }
        rows
    }

    fn recorded(jsonl: &str) -> Vec<SessionUpdate> {
        jsonl
            .lines()
            .filter(|l| !l.trim().is_empty())
            .map(|l| serde_json::from_str(l).expect("a recorded session/update"))
            .collect()
    }

    fn of_role<'a>(rows: &'a [(String, String)], role: &str) -> Vec<&'a str> {
        rows.iter()
            .filter(|(r, _)| r == role)
            .map(|(_, c)| c.as_str())
            .collect()
    }

    /// Copilot CLI (Claude model) creating files: it sends `Info: <path>` as
    /// untagged message chunks while the create calls are still running.
    #[test]
    fn copilot_info_lines_become_status_not_reply_text() {
        let rows = replay(
            &mut TurnMapper::default(),
            &recorded(include_str!("testdata/copilot_info_lines.jsonl")),
        );
        assert_eq!(
            of_role(&rows, "status"),
            [
                "Info: /tmp/t126/scratch/package.json",
                "Info: /tmp/t126/scratch/src/a.js",
                "Info: /tmp/t126/scratch/src/a.test.js",
            ]
        );
        let replies = of_role(&rows, "assistant");
        assert!(replies.iter().all(|r| !r.contains("Info:")), "{replies:#?}");
        assert!(replies.last().unwrap().starts_with("I created `src/a.js`"));
        // The failed creates read as failures, from `rawOutput`.
        assert!(of_role(&rows, "tool").contains(&"Error: Parent directory does not exist"));
    }

    /// Copilot autopilot ends a turn with a `Task completion` tool call and
    /// then its summary as an untagged chunk. With no call running, that
    /// summary is the reply, not status.
    #[test]
    fn copilot_autopilot_summary_stays_the_final_reply() {
        let rows = replay(
            &mut TurnMapper::default(),
            &recorded(include_str!("testdata/copilot_autopilot_end.jsonl")),
        );
        assert!(of_role(&rows, "status").is_empty(), "{rows:#?}");
        let (role, last) = rows.last().unwrap();
        assert_eq!(role, "assistant");
        assert_eq!(
            last,
            "Created `notes/todo.md` with a 3-item todo list and verified that the file exists."
        );
    }

    /// Copilot's file views finish with `rawOutput` and no `content`.
    #[test]
    fn tool_results_fall_back_to_raw_output() {
        let rows = replay(
            &mut TurnMapper::default(),
            &recorded(include_str!("testdata/copilot_raw_output.jsonl")),
        );
        let results = of_role(&rows, "tool");
        assert!(results.contains(&"hello\n"), "{results:#?}");
        assert!(results.contains(&"This is a one-line note.\n"));
        assert!(!results.contains(&"(no output)"));
        // Thinking and each turn's reply are rows of their own.
        assert_eq!(of_role(&rows, "thinking").len(), 1);
        assert_eq!(
            of_role(&rows, "assistant"),
            [
                "Created `hello.txt` and `notes.md`, then edited `hello.txt` from `hi` to `hello`.",
                "You're welcome!",
            ]
        );
    }

    /// Claude Code names its calls in a later update; the reply is untouched.
    #[test]
    fn claude_code_tool_titles_follow_updates() {
        let rows = replay(
            &mut TurnMapper::default(),
            &recorded(include_str!("testdata/claude_code_write_read.jsonl")),
        );
        assert_eq!(
            of_role(&rows, "tool_call"),
            ["Write hello.txt", "Read hello.txt"]
        );
        assert!(of_role(&rows, "status").is_empty());
        assert_eq!(of_role(&rows, "assistant").len(), 1);
        assert!(of_role(&rows, "tool").contains(&"```\n1\thi\n```"));
    }

    fn chunk(text: &str, id: Option<&str>) -> SessionUpdate {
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

    /// A turn that opens with tool calls: Copilot's `Info:` lines arrive
    /// before any tagged chunk on the connection (seen in the running app),
    /// and still read as status. A tagged chunk mid-call stays reply text.
    #[test]
    fn untagged_text_mid_call_is_status_even_before_any_tagged_chunk() {
        let call: SessionUpdate = serde_json::from_str(
            r#"{"sessionUpdate":"tool_call","toolCallId":"t1","title":"Creating a.js","status":"pending"}"#,
        )
        .unwrap();
        let done: SessionUpdate = serde_json::from_str(
            r#"{"sessionUpdate":"tool_call_update","toolCallId":"t1","status":"completed"}"#,
        )
        .unwrap();
        let rows = replay(
            &mut TurnMapper::default(),
            &[
                call,
                chunk("Info: /p/a.js", None),
                chunk("Info: /p/a.test.js", None),
                chunk("Still working.", Some("m1")),
                done,
                chunk("Created both files.", None),
            ],
        );
        assert_eq!(
            of_role(&rows, "status"),
            ["Info: /p/a.js", "Info: /p/a.test.js"]
        );
        assert_eq!(
            of_role(&rows, "assistant"),
            ["Still working.", "Created both files."]
        );
    }

    /// A call a cancelled turn never finished doesn't turn the next turn's
    /// untagged text into status.
    #[test]
    fn a_new_turn_forgets_unfinished_calls() {
        let call: SessionUpdate = serde_json::from_str(
            r#"{"sessionUpdate":"tool_call","toolCallId":"t1","title":"Run","status":"in_progress"}"#,
        )
        .unwrap();
        let mut mapper = TurnMapper::default();
        replay(&mut mapper, &[chunk("Working.", Some("a")), call]);
        mapper.start_turn();
        let rows = replay(&mut mapper, &[chunk("Done.", None)]);
        assert_eq!(rows, [("assistant".to_string(), "Done.".to_string())]);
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
    fn summarizes_mixed_tool_call_content() {
        let content = vec![ToolCallContent::Content(
            agent_client_protocol::schema::v1::Content::new(ContentBlock::from(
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
}
