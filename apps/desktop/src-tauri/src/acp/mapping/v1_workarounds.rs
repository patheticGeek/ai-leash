//! **v1 agent workarounds: the one place that knows how particular agents
//! behave.** Everything else in `acp/` maps the protocol as written. These
//! are for the v1 agents AI Leash still supports as they are: Copilot CLI's
//! own ACP server (`copilot --acp`, the GitHub Copilot preset's opt-out)
//! and third-party v1 agents. AI Leash's own adapters and every v2 agent
//! need none of them (v2 tags every chunk with its `messageId`, and our
//! adapters never send a turn-end marker), so nothing here runs on the v2
//! path. Delete one when the agent it's for no longer needs it.
//!
//! - **Untagged chunks mid-tool-call are status** (`status_line`). An
//!   untagged text chunk (no `messageId`) that arrives while a tool call is
//!   still running isn't part of a model message (the model is waiting on
//!   the tool, not writing), so it's a status line about that work:
//!   `copilot --acp`'s `Info: <path>` after creating a file, sent even
//!   before its first tagged chunk when a turn opens with tool calls. A
//!   *tagged* chunk mid-call stays reply text, and so does an untagged chunk
//!   with no tool call running (Copilot's end-of-turn summary arrives that
//!   way).
//! - **Copilot autopilot's turn-end marker is dropped** (`hides_call`).
//!   `copilot --acp` ends an autopilot turn with a bare `Task completion`
//!   call (its `task_complete` tool) with no input or output. Shown as a
//!   tool row it split the reply: the summary before it got folded into
//!   "Worked for", leaving only the short echo after it ("Done.") on show.

use agent_client_protocol::v1::schema::{ContentBlock, ContentChunk, ToolCall, ToolKind};

/// An untagged text chunk that arrived while a tool call was running
/// (`call_running`), as the status line it is; `None` for anything else.
pub(super) fn status_line(chunk: &ContentChunk, call_running: bool) -> Option<&str> {
    match &chunk.content {
        ContentBlock::Text(t) if chunk.message_id.is_none() && call_running => Some(t.text.trim()),
        _ => None,
    }
}

/// Whether `call` is `copilot --acp`'s autopilot turn-end marker, which is
/// never shown (nor its updates).
pub(super) fn hides_call(call: &ToolCall) -> bool {
    call.title == "Task completion" && call.kind == ToolKind::Other
}

#[cfg(test)]
mod tests {
    use super::super::tests::{chunk, of_role, replay, updates};
    use super::super::TurnMapper;
    use agent_client_protocol::v1::schema::SessionUpdate;

    /// Copilot autopilot writes its summary, ends the turn with a `Task
    /// completion` tool call and then echoes a short summary as an untagged
    /// chunk. The call is dropped, so both texts are the reply with no tool
    /// row between them, and the echo (nothing running) isn't status.
    #[test]
    fn copilot_autopilot_task_completion_is_dropped() {
        let rows = replay(
            &mut TurnMapper::default(),
            &updates(&[
                r#"{"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"Created `notes/todo.md` with three items."}}"#,
                r#"{"sessionUpdate":"tool_call","toolCallId":"c1","title":"Task completion","kind":"other","status":"pending"}"#,
                r#"{"sessionUpdate":"tool_call_update","toolCallId":"c1","status":"completed"}"#,
                r#"{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Done."}}"#,
            ]),
        );
        assert_eq!(
            rows,
            [
                (
                    "assistant".into(),
                    "Created `notes/todo.md` with three items.".into()
                ),
                ("assistant".into(), "Done.".into()),
            ]
        );
    }

    /// Copilot's `Info: <path>` lines arrive untagged while its create calls
    /// run — on a fresh connection, before any tagged chunk — and read as
    /// status. A tagged chunk mid-call stays reply text, and so does
    /// untagged text once nothing is running.
    #[test]
    fn untagged_text_mid_call_is_status() {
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
}
