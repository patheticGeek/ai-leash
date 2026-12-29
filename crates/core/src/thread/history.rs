//! What a model is sent of a thread that's saved.

use super::ChatMessage;
use crate::db::{self, PersistedMessage};
use crate::state::AppState;
use serde_json::json;

/// Gives `thread_id` its in-memory history (`AppState::thread_messages`, what
/// a native turn sends) from `messages` the first time it's needed in this
/// run — a no-op once it has one, since a live thread's copy can already be
/// ahead of disk.
fn hydrate_in_memory(state: &AppState, thread_id: &str, messages: &[PersistedMessage]) {
    let mut threads = state.thread_messages.lock().unwrap();
    threads
        .entry(thread_id.to_string())
        .or_insert_with(|| model_history(messages));
}

/// What a model is sent of a transcript. The latest `compaction` row with
/// a summary (the native `/compact`, or an agent's own compaction) stands
/// in for everything before it, as the summary (`compaction_context`): that
/// is all the model kept of it. One without a summary leaves the history as
/// it is.
fn model_history(messages: &[PersistedMessage]) -> Vec<ChatMessage> {
    let start = messages
        .iter()
        .rposition(|m| m.role == "compaction" && !m.content.trim().is_empty())
        .unwrap_or(0);
    messages[start..]
        .iter()
        // "thinking" rows (ACP reasoning) are never sent to a
        // provider as thread history: `thread_messages` doubles
        // as the literal message list a built-in-provider turn sends
        // over the wire, and "thinking" isn't a role either
        // provider's chat API understands. A thread that
        // switches off ACP later must not have one leak in from
        // before the switch.
        // Nor are "status" and "plan" rows (an ACP agent's status
        // lines and plans, see `acp/mapping.rs`): they were never part
        // of the model's reply. Nor "turn_start" markers
        // (`acp::events::push_turn_start`), which carry nothing, or a
        // compaction with no summary.
        .filter(|m| match m.role.as_str() {
            "thinking" | "status" | "plan" | "turn_start" | super::agent_switch::ROLE => false,
            "compaction" => !m.content.trim().is_empty(),
            _ => true,
        })
        .map(|m| match m.role.as_str() {
            "compaction" => compaction_context(&m.content),
            // A board note (`board::messaging`) is context the model
            // should see, so it goes over as a user message.
            role => ChatMessage {
                role: if role == "event" {
                    "user".into()
                } else {
                    role.to_string()
                },
                content: m.content.clone(),
                tool_calls: m.tool_calls.clone(),
                attachments: m.attachments.clone(),
            },
        })
        .collect()
}

/// The thread's history as our `seedHistory` (acp-core's `HistoryEntry`):
/// what a new session on another agent is given of it, from what a model
/// is sent (`model_history`: the latest compaction's summary stands in for
/// what came before). Consecutive user messages are one entry, and so are
/// an agent's consecutive messages in one turn, with their tool calls and
/// each call's result as text (the `tool` row that follows it). Reasoning,
/// status lines and plans aren't history; attachments go by name only.
pub(crate) fn seed_entries(messages: &[PersistedMessage]) -> Vec<serde_json::Value> {
    use serde_json::{Map, Value};
    let mut entries: Vec<Map<String, Value>> = Vec::new();
    // Tool calls of the latest agent entry still waiting for their result.
    let mut waiting = 0usize;
    let mut next_call = 0usize;
    for m in model_history(messages) {
        let mut text = m.content.trim().to_string();
        if !m.attachments.is_empty() {
            let names: Vec<&str> = m.attachments.iter().map(|a| a.name.as_str()).collect();
            text = format!("{text}\n\n[Attached: {}]", names.join(", "))
                .trim()
                .to_string();
        }
        match m.role.as_str() {
            "user" => {
                waiting = 0;
                if text.is_empty() {
                    continue;
                }
                match entries.last_mut() {
                    Some(e) if e["role"] == "user" => {
                        let joined = format!("{}\n\n{text}", e["text"].as_str().unwrap_or(""));
                        e.insert("text".into(), Value::String(joined));
                    }
                    _ => entries.push(Map::from_iter([
                        ("role".into(), json!("user")),
                        ("text".into(), Value::String(text)),
                    ])),
                }
            }
            "assistant" => {
                let calls = m.tool_calls.clone().unwrap_or_default();
                if text.is_empty() && calls.is_empty() {
                    continue;
                }
                if !matches!(entries.last(), Some(e) if e["role"] == "assistant") {
                    entries.push(Map::from_iter([
                        ("role".into(), json!("assistant")),
                        ("text".into(), json!("")),
                    ]));
                    waiting = 0;
                }
                let e = entries.last_mut().expect("just pushed");
                if !text.is_empty() {
                    let joined = match e["text"].as_str().unwrap_or("") {
                        "" => text,
                        before => format!("{before}\n\n{text}"),
                    };
                    e.insert("text".into(), Value::String(joined));
                }
                if !calls.is_empty() {
                    let list = e
                        .entry("toolCalls")
                        .or_insert_with(|| json!([]))
                        .as_array_mut()
                        .expect("an array");
                    // Earlier calls that never got a result keep theirs.
                    waiting = 0;
                    for call in calls {
                        next_call += 1;
                        list.push(json!({
                            "id": call.id.unwrap_or_else(|| format!("call-{next_call}")),
                            "name": call.function.name,
                            "arguments": call.function.arguments,
                            "result": { "success": false, "text": "No result was recorded." },
                        }));
                        waiting += 1;
                    }
                }
            }
            "tool" => {
                let Some(list) = entries
                    .last_mut()
                    .filter(|e| e["role"] == "assistant")
                    .and_then(|e| e.get_mut("toolCalls"))
                    .and_then(Value::as_array_mut)
                else {
                    continue;
                };
                if waiting == 0 {
                    continue;
                }
                let index = list.len() - waiting;
                waiting -= 1;
                let failed = text.starts_with("Error:");
                list[index]["result"] = json!({ "success": !failed, "text": m.content });
            }
            _ => {}
        }
    }
    entries.into_iter().map(Value::Object).collect()
}

/// The message a compaction's `summary` is to a model: a `user` one, as
/// it's not something the model said.
pub(crate) fn compaction_context(summary: &str) -> ChatMessage {
    ChatMessage {
        role: "user".into(),
        content: format!("[Earlier thread compacted to save context]\n\n{summary}"),
        tool_calls: None,
        attachments: Vec::new(),
    }
}

/// `hydrate_in_memory` from disk: for code about to add to a thread, or to
/// send it to a model.
pub(crate) fn ensure_in_memory(state: &AppState, thread_id: &str) {
    if state
        .thread_messages
        .lock()
        .unwrap()
        .contains_key(thread_id)
    {
        return;
    }
    let messages = db::load_messages(&state.db, thread_id);
    hydrate_in_memory(state, thread_id, &messages);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(role: &str, content: &str) -> PersistedMessage {
        PersistedMessage {
            role: role.into(),
            content: content.into(),
            ..Default::default()
        }
    }

    #[test]
    fn seed_entries_pair_tool_calls_with_their_results() {
        use crate::tools::{ToolCall, ToolCallFunction};
        let call = |id: &str, name: &str| ToolCall {
            id: Some(id.into()),
            function: ToolCallFunction {
                name: name.into(),
                arguments: json!({ "path": "a.rs" }),
            },
            kind: None,
            locations: Vec::new(),
            diff: None,
        };
        let mut with_calls = row("assistant", "Looking.");
        with_calls.tool_calls = Some(vec![call("c1", "read"), call("c2", "grep")]);
        let messages = vec![
            row("user", "Fix the bug"),
            row("user", "in a.rs"),
            row("thinking", "hmm"),
            with_calls,
            row("tool", "fn main() {}"),
            row("tool", "Error: no matches"),
            row("status", "Running"),
            row("assistant", "Fixed it."),
            row("agent_switch", "{}"),
            row("user", "Thanks"),
        ];
        let seed = seed_entries(&messages);
        assert_eq!(
            seed,
            vec![
                json!({ "role": "user", "text": "Fix the bug\n\nin a.rs" }),
                json!({
                    "role": "assistant",
                    "text": "Looking.\n\nFixed it.",
                    "toolCalls": [
                        {
                            "id": "c1", "name": "read", "arguments": { "path": "a.rs" },
                            "result": { "success": true, "text": "fn main() {}" },
                        },
                        {
                            "id": "c2", "name": "grep", "arguments": { "path": "a.rs" },
                            "result": { "success": false, "text": "Error: no matches" },
                        },
                    ],
                }),
                json!({ "role": "user", "text": "Thanks" }),
            ]
        );
    }

    #[test]
    fn seed_entries_start_at_the_latest_summary() {
        let seed = seed_entries(&[
            row("user", "old"),
            row("assistant", "old reply"),
            row("compaction", "We fixed a.rs."),
            row("user", "next"),
        ]);
        assert_eq!(seed.len(), 1);
        assert!(seed[0]["text"].as_str().unwrap().contains("We fixed a.rs."));
        assert!(seed[0]["text"].as_str().unwrap().ends_with("next"));
    }

    fn roles(history: &[ChatMessage]) -> Vec<(&str, &str)> {
        history
            .iter()
            .map(|m| (m.role.as_str(), m.content.as_str()))
            .collect()
    }

    /// The latest compaction with a summary replaces what came before it,
    /// as a user message; one without a summary, and rows that were never
    /// the model's, are left out.
    #[test]
    fn a_compaction_summary_stands_in_for_what_came_before() {
        let history = model_history(&[
            row("user", "Old question"),
            row("assistant", "Old answer"),
            row("compaction", "First summary"),
            row("user", "Next"),
            row("compaction", "Second summary"),
            row("status", "Working"),
            row("user", "Go on"),
            row("compaction", ""),
            row("thinking", "Hmm"),
            row("assistant", "Done"),
        ]);
        assert_eq!(
            roles(&history),
            [
                (
                    "user",
                    "[Earlier thread compacted to save context]\n\nSecond summary"
                ),
                ("user", "Go on"),
                ("assistant", "Done"),
            ]
        );
    }

    /// With no summary to stand in, a compaction keeps the whole history.
    #[test]
    fn a_compaction_without_a_summary_keeps_the_history() {
        let history = model_history(&[
            row("user", "Question"),
            row("compaction", "  "),
            row("event", "A note"),
        ]);
        assert_eq!(roles(&history), [("user", "Question"), ("user", "A note")]);
    }
}
