//! A side thread's two tools for reading its main thread (`ThreadKind::Side`),
//! from the database, not the UI. A side thread starts with none of the main
//! thread's history in its prompt, which keeps it cheap; these give it the
//! main thread on demand:
//!
//! - `read_main_thread`: the thread as the user sees it outside the
//!   "Worked for" folds: each turn's opening message and the agent's final
//!   reply. Newest turns first by page, oldest first within one.
//! - `read_main_thread_turn`: one turn's Worked-for section: the tool calls
//!   (name and a short input summary) and the agent's intermediate text.
//!
//! Neither returns tool outputs or thinking. `split_turns` does the same
//! split the transcript does (`groupEntries` in
//! `packages/core/src/transcript/entryGrouping.ts`): a turn starts at a user
//! message or a note from another thread, and its reply is the trailing run of
//! agent text that closes it; everything before that is its work.
//!
//! Offered only to side threads, natively (`tools::execute_tool`) and over
//! the MCP bridge (`mcp_bridge::server`, which answers them in-process).

use crate::db::{self, Db, PersistedMessage};
use crate::state::AppState;
use serde_json::{json, Value};

pub(crate) const MAIN_THREAD_TOOLS: &[&str] = &["read_main_thread", "read_main_thread_turn"];

/// Turns per page when the agent doesn't say.
const DEFAULT_TURNS: usize = 10;
const MAX_TURNS: usize = 50;
/// Longest a message or reply is shown in `read_main_thread`, and an
/// intermediate text in `read_main_thread_turn`.
const MAX_TEXT: usize = 3_000;
/// Longest a tool call's input summary is.
const MAX_SUMMARY: usize = 160;

pub(crate) fn read_main_thread_def() -> Value {
    json!({
        "name": "read_main_thread",
        "description": "Read the main thread this side thread was opened from, as the user sees it outside its \"Worked for\" sections: for each turn, the user's message (or a note from another thread) and the agent's final reply, plus how much work the turn took. Tool outputs, thinking and the agent's intermediate text are left out; read_main_thread_turn shows one turn's work. Returns the latest turns by default; page back with `before`.",
        "parameters": {
            "type": "object",
            "properties": {
                "before": { "type": "integer", "description": "Only turns numbered below this one (turns are numbered from 1, oldest first). Omit for the latest turns." },
                "limit": { "type": "integer", "description": "How many turns to return, at most 50. Defaults to 10." }
            },
            "required": []
        }
    })
}

pub(crate) fn read_main_thread_turn_def() -> Value {
    json!({
        "name": "read_main_thread_turn",
        "description": "Drill into one turn of the main thread: what happened inside its \"Worked for\" section, in order: each tool call (its name and a short summary of its input, such as a file path or command) and the agent's intermediate text. Tool outputs are left out. Use it only when the question is about how that turn's work was done; read_main_thread gives the turn numbers.",
        "parameters": {
            "type": "object",
            "properties": {
                "turn": { "type": "integer", "description": "The turn's number, from read_main_thread" }
            },
            "required": ["turn"]
        }
    })
}

/// Runs one of `MAIN_THREAD_TOOLS` for side thread `thread_id`.
pub(crate) fn execute(
    state: &AppState,
    thread_id: &str,
    name: &str,
    args: &Value,
) -> Result<String, String> {
    let main = db::side_thread_main(&state.db, thread_id)
        .ok_or("Only a side thread can read its main thread, and this isn't one.")?;
    let running = crate::thread::is_generating(state, &main);
    match name {
        "read_main_thread" => Ok(read_main_thread(&state.db, &main, running, args)),
        "read_main_thread_turn" => read_main_thread_turn(&state.db, &main, running, args),
        other => Err(format!("unknown tool `{other}`")),
    }
}

/// What opens a turn.
#[derive(Debug, Clone, PartialEq)]
enum Opener {
    /// A message typed by the user, or sent by another thread (`from`).
    User { text: String, from: Option<String> },
    /// A note another thread left (`board::messaging`), which doesn't wake
    /// the thread but shows in it.
    Note { text: String, from: Option<String> },
    /// Agent output before any message (rare: an old or compacted thread).
    None,
}

/// One step of a turn's work.
#[derive(Debug, Clone, PartialEq)]
enum Step {
    Text(String),
    Tool { name: String, summary: String },
}

#[derive(Debug, Clone, PartialEq)]
struct Turn {
    /// 1-based, oldest first.
    number: usize,
    opener: Opener,
    work: Vec<Step>,
    /// The final reply: the turn's trailing agent text, joined.
    reply: String,
}

/// A turn while it's being read: its agent output in order, `None` for a
/// thinking block (which ends a run of reply text, as in the transcript).
struct Building {
    opener: Opener,
    items: Vec<Option<Step>>,
}

impl Building {
    fn finish(self, number: usize) -> Turn {
        let mut items = self.items;
        let mut reply = vec![];
        while let Some(Some(Step::Text(_))) = items.last() {
            if let Some(Some(Step::Text(text))) = items.pop() {
                reply.push(text);
            }
        }
        reply.reverse();
        Turn {
            number,
            opener: self.opener,
            work: items.into_iter().flatten().collect(),
            reply: reply.join("\n\n"),
        }
    }
}

/// The main thread's turns, oldest first. `label` names the thread a
/// `from_thread_id` points at.
fn split_turns(messages: &[PersistedMessage], label: impl Fn(&str) -> String) -> Vec<Turn> {
    let mut turns: Vec<Turn> = vec![];
    let mut current: Option<Building> = None;
    let push = |current: &mut Option<Building>, turns: &mut Vec<Turn>| {
        if let Some(building) = current.take() {
            let number = turns.len() + 1;
            turns.push(building.finish(number));
        }
    };
    for message in messages {
        let from = message.from_thread_id.as_deref().map(&label);
        match message.role.as_str() {
            "user" => {
                push(&mut current, &mut turns);
                let text = crate::mentions::strip_trailer(&message.content)
                    .trim()
                    .to_string();
                current = Some(Building {
                    opener: Opener::User { text, from },
                    items: vec![],
                });
            }
            "event" => {
                push(&mut current, &mut turns);
                current = Some(Building {
                    opener: Opener::Note {
                        text: message.content.trim().to_string(),
                        from,
                    },
                    items: vec![],
                });
            }
            "assistant" | "thinking" => {
                let building = current.get_or_insert_with(|| Building {
                    opener: Opener::None,
                    items: vec![],
                });
                if message.role == "thinking" {
                    building.items.push(None);
                    continue;
                }
                let text = message.content.trim();
                if !text.is_empty() {
                    building.items.push(Some(Step::Text(text.to_string())));
                }
                for call in message.tool_calls.iter().flatten() {
                    building.items.push(Some(Step::Tool {
                        name: call.function.name.clone(),
                        summary: summarize_input(&call.function.arguments),
                    }));
                }
            }
            // Tool outputs, and anything else, aren't shown.
            _ => {}
        }
    }
    push(&mut current, &mut turns);
    turns
}

/// A tool call's input in a line: the argument that says what it acted on
/// (a path, a command, a pattern…) when there is one, else the arguments as
/// compact JSON, cut to `MAX_SUMMARY`.
pub(crate) fn summarize_input(args: &Value) -> String {
    const KEYS: &[&str] = &[
        "path",
        "file_path",
        "filePath",
        "command",
        "cmd",
        "pattern",
        "query",
        "url",
        "description",
        "task",
        "to",
        "title",
        "name",
        "scope",
    ];
    let text = match args {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Object(map) => KEYS
            .iter()
            .find_map(|k| map.get(*k).and_then(Value::as_str))
            .map(str::to_string)
            .unwrap_or_else(|| {
                if map.is_empty() {
                    String::new()
                } else {
                    args.to_string()
                }
            }),
        other => other.to_string(),
    };
    cut(
        &text.split_whitespace().collect::<Vec<_>>().join(" "),
        MAX_SUMMARY,
    )
}

/// `text`, cut to `max` characters with a note of how much was left out.
fn cut(text: &str, max: usize) -> String {
    let total = text.chars().count();
    if total <= max {
        return text.to_string();
    }
    let kept: String = text.chars().take(max).collect();
    format!("{kept}… [{} more characters left out]", total - max)
}

/// How a `from_thread_id` is named: the project thread, a task's thread
/// by number, or the thread's title.
fn thread_label(db: &Db, id: &str) -> String {
    let thread = db::get_thread(db, id);
    if thread.as_ref().and_then(|c| c.role.as_deref()) == Some("project") {
        return "the project thread".into();
    }
    if let Some(task) = db::task_for_thread(db, id) {
        return format!("Task {}'s thread", task.number);
    }
    match thread.and_then(|c| c.title) {
        Some(title) => format!("the thread *{title}*"),
        None => "another thread".into(),
    }
}

fn load_turns(db: &Db, main: &str) -> Vec<Turn> {
    split_turns(&db::load_messages(db, main), |id| thread_label(db, id))
}

fn uint_arg(args: &Value, key: &str) -> Option<usize> {
    args.get(key)
        .and_then(|v| v.as_u64().or_else(|| v.as_str()?.trim().parse().ok()))
        .map(|n| n as usize)
}

fn opener_heading(opener: &Opener) -> String {
    match opener {
        Opener::User { from: None, .. } => "the user".into(),
        Opener::User { from: Some(f), .. } => format!("a message from {f}"),
        Opener::Note { from: Some(f), .. } => format!("a note from {f}"),
        Opener::Note { from: None, .. } => "a note".into(),
        Opener::None => "no message".into(),
    }
}

fn opener_text(opener: &Opener) -> &str {
    match opener {
        Opener::User { text, .. } | Opener::Note { text, .. } => text,
        Opener::None => "",
    }
}

/// "6 tool calls and 2 texts", or `None` for a turn with no work.
fn work_size(work: &[Step]) -> Option<String> {
    let tools = work
        .iter()
        .filter(|s| matches!(s, Step::Tool { .. }))
        .count();
    let texts = work.len() - tools;
    let plural =
        |n: usize, one: &str, many: &str| format!("{n} {}", if n == 1 { one } else { many });
    let mut parts = vec![];
    if tools > 0 {
        parts.push(plural(tools, "tool call", "tool calls"));
    }
    if texts > 0 {
        parts.push(plural(texts, "intermediate text", "intermediate texts"));
    }
    (!parts.is_empty()).then(|| parts.join(" and "))
}

fn read_main_thread(db: &Db, main: &str, running: bool, args: &Value) -> String {
    render_page(&load_turns(db, main), running, args)
}

fn render_page(turns: &[Turn], running: bool, args: &Value) -> String {
    let total = turns.len();
    if total == 0 {
        return if running {
            "The main thread has no turns yet; its first is still starting.".into()
        } else {
            "The main thread is empty: nothing has been said in it yet.".into()
        };
    }
    let limit = uint_arg(args, "limit")
        .unwrap_or(DEFAULT_TURNS)
        .clamp(1, MAX_TURNS);
    let end = uint_arg(args, "before")
        .map(|b| b.saturating_sub(1))
        .unwrap_or(total)
        .min(total);
    if end == 0 {
        return format!("There are no turns before turn 1; the main thread has {total}.");
    }
    let start = end.saturating_sub(limit);
    let page = &turns[start..end];

    let mut out = format!(
        "The main thread has {total} turn{}; these are turns {}–{}.",
        if total == 1 { "" } else { "s" },
        start + 1,
        end,
    );
    if start > 0 {
        out.push_str(&format!(
            " For earlier ones, call read_main_thread with before={}.",
            start + 1
        ));
    }
    if end < total {
        out.push_str(&format!(" There are {} newer turns.", total - end));
    }
    for turn in page {
        let in_flight = running && turn.number == total;
        out.push_str(&format!(
            "\n\n## Turn {} · {}\n\n{}",
            turn.number,
            opener_heading(&turn.opener),
            cut(opener_text(&turn.opener), MAX_TEXT),
        ));
        let worked = work_size(&turn.work)
            .map(|size| {
                format!(
                    " (worked: {size}; read_main_thread_turn turn={} for details)",
                    turn.number
                )
            })
            .unwrap_or_default();
        let reply = if turn.reply.is_empty() {
            if in_flight {
                "(still working on it)".to_string()
            } else if matches!(turn.opener, Opener::Note { .. }) {
                "(none: a note doesn't wake the thread)".to_string()
            } else {
                "(none: the turn ended without a final reply, e.g. it was stopped)".to_string()
            }
        } else {
            let mut reply = cut(&turn.reply, MAX_TEXT);
            if in_flight {
                reply.push_str("\n\n(still being written: this turn is running)");
            }
            reply
        };
        out.push_str(&format!("\n\n### Reply{worked}\n\n{reply}"));
    }
    super::truncate(out)
}

fn read_main_thread_turn(
    db: &Db,
    main: &str,
    running: bool,
    args: &Value,
) -> Result<String, String> {
    render_turn(&load_turns(db, main), running, args)
}

fn render_turn(turns: &[Turn], running: bool, args: &Value) -> Result<String, String> {
    let number = uint_arg(args, "turn").ok_or("Say which turn, e.g. turn=3.")?;
    let turn = turns.get(number.wrapping_sub(1)).ok_or_else(|| {
        format!(
            "The main thread has no turn {number}; it has {}.",
            turns.len()
        )
    })?;
    let mut out = format!(
        "Turn {number} of the main thread · {}:\n\n{}",
        opener_heading(&turn.opener),
        cut(opener_text(&turn.opener), 1_000),
    );
    if turn.work.is_empty() {
        out.push_str("\n\nIt had no Worked-for section: no tool calls or intermediate text.");
    } else {
        out.push_str("\n\n## Worked for (tool outputs left out)\n");
        for (i, step) in turn.work.iter().enumerate() {
            let line = match step {
                Step::Tool { name, summary } if summary.is_empty() => format!("tool `{name}`"),
                Step::Tool { name, summary } => format!("tool `{name}`: {summary}"),
                Step::Text(text) => format!("agent text:\n\n{}\n", cut(text, MAX_TEXT)),
            };
            out.push_str(&format!("\n{}. {line}", i + 1));
        }
    }
    if running && number == turns.len() {
        out.push_str("\n\n(This turn is still running; there may be more.)");
    } else if !turn.reply.is_empty() {
        out.push_str("\n\nIts final reply is in read_main_thread.");
    }
    Ok(super::truncate(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::{ToolCall, ToolCallFunction};

    fn msg(role: &str, content: &str) -> PersistedMessage {
        PersistedMessage {
            id: 0,
            role: role.into(),
            content: content.into(),
            tool_calls: None,
            created_at: 0,
            duration_seconds: None,
            from_thread_id: None,
            attachments: vec![],
            notice: None,
            turn_report: None,
        }
    }

    fn call(content: &str, name: &str, args: Value) -> PersistedMessage {
        PersistedMessage {
            tool_calls: Some(vec![ToolCall {
                id: Some("c".into()),
                function: ToolCallFunction {
                    name: name.into(),
                    arguments: args,
                },
                ..Default::default()
            }]),
            ..msg("assistant", content)
        }
    }

    fn transcript() -> Vec<PersistedMessage> {
        vec![
            msg("user", "Fix the build"),
            msg("thinking", "hmm"),
            call(
                "Let me look.",
                "read_file",
                json!({ "path": "src/main.rs" }),
            ),
            msg("tool", "fn main() {} // SECRET OUTPUT"),
            call("", "shell", json!({ "command": "cargo build" })),
            msg("tool", "error[E0425]"),
            msg("assistant", "Fixed it: a missing import."),
            msg("assistant", "Tests pass too."),
            PersistedMessage {
                from_thread_id: Some("proj".into()),
                ..msg("event", "Task 3 handed back")
            },
            msg("user", "thanks"),
            msg("assistant", "You're welcome."),
        ]
    }

    fn turns() -> Vec<Turn> {
        split_turns(&transcript(), |id| format!("thread {id}"))
    }

    #[test]
    fn splits_turns_into_opener_work_and_final_reply() {
        let turns = turns();
        assert_eq!(turns.len(), 3);
        let first = &turns[0];
        assert_eq!(
            first.opener,
            Opener::User {
                text: "Fix the build".into(),
                from: None
            }
        );
        assert_eq!(
            first.work,
            vec![
                Step::Text("Let me look.".into()),
                Step::Tool {
                    name: "read_file".into(),
                    summary: "src/main.rs".into()
                },
                Step::Tool {
                    name: "shell".into(),
                    summary: "cargo build".into()
                },
            ]
        );
        assert_eq!(
            first.reply,
            "Fixed it: a missing import.\n\nTests pass too."
        );
        assert_eq!(
            turns[1].opener,
            Opener::Note {
                text: "Task 3 handed back".into(),
                from: Some("thread proj".into())
            }
        );
        assert_eq!(turns[2].reply, "You're welcome.");
        assert!(turns[2].work.is_empty());
    }

    #[test]
    fn a_turn_that_ends_on_a_tool_call_has_no_reply() {
        let messages = vec![
            msg("user", "go"),
            call("Working…", "shell", json!({ "command": "ls" })),
        ];
        let turns = split_turns(&messages, |_| String::new());
        assert_eq!(turns[0].reply, "");
        assert_eq!(turns[0].work.len(), 2);
    }

    #[test]
    fn thinking_ends_the_reply_run() {
        let messages = vec![
            msg("user", "go"),
            msg("assistant", "first"),
            msg("thinking", "…"),
            msg("assistant", "second"),
        ];
        let turns = split_turns(&messages, |_| String::new());
        assert_eq!(turns[0].reply, "second");
        assert_eq!(turns[0].work, vec![Step::Text("first".into())]);
    }

    #[test]
    fn the_page_shows_messages_and_replies_but_no_outputs_or_work_text() {
        let text = render_page(&turns(), false, &json!({}));
        assert!(text.contains("The main thread has 3 turns; these are turns 1–3."));
        assert!(text.contains("## Turn 1 · the user\n\nFix the build"));
        assert!(text.contains("Fixed it: a missing import.\n\nTests pass too."));
        assert!(text.contains("worked: 2 tool calls and 1 intermediate text"));
        assert!(text.contains("read_main_thread_turn turn=1"));
        assert!(text.contains("## Turn 2 · a note from thread proj"));
        assert!(!text.contains("SECRET OUTPUT"));
        assert!(!text.contains("Let me look."));
        assert!(!text.contains("hmm"));
        assert!(!text.contains("before="));
    }

    #[test]
    fn pages_back_from_the_latest_turns() {
        let messages: Vec<PersistedMessage> = (1..=25)
            .flat_map(|n| {
                [
                    msg("user", &format!("q{n}")),
                    msg("assistant", &format!("a{n}")),
                ]
            })
            .collect();
        let turns = split_turns(&messages, |_| String::new());
        let latest = render_page(&turns, false, &json!({}));
        assert!(latest.contains("these are turns 16–25."));
        assert!(latest.contains("call read_main_thread with before=16"));
        assert!(!latest.contains("q15"));
        let earlier = render_page(&turns, false, &json!({ "before": 16, "limit": 5 }));
        assert!(earlier.contains("these are turns 11–15."));
        assert!(earlier.contains("There are 10 newer turns."));
        assert!(earlier.contains("## Turn 11 · the user\n\nq11"));
        assert!(!earlier.contains("q16"));
        let none = render_page(&turns, false, &json!({ "before": 1 }));
        assert!(none.contains("no turns before turn 1"));
    }

    #[test]
    fn the_running_turn_is_marked() {
        let messages = vec![
            msg("user", "go"),
            call("", "shell", json!({ "command": "ls" })),
        ];
        let turns = split_turns(&messages, |_| String::new());
        assert!(render_page(&turns, true, &json!({})).contains("(still working on it)"));
        assert!(render_page(&turns, false, &json!({})).contains("ended without a final reply"));
        assert!(render_turn(&turns, true, &json!({ "turn": 1 }))
            .unwrap()
            .contains("still running"));
    }

    #[test]
    fn drilling_into_a_turn_lists_its_work_without_outputs() {
        let text = render_turn(&turns(), false, &json!({ "turn": 1 })).unwrap();
        assert!(text.contains("1. agent text:\n\nLet me look."));
        assert!(text.contains("2. tool `read_file`: src/main.rs"));
        assert!(text.contains("3. tool `shell`: cargo build"));
        assert!(!text.contains("SECRET OUTPUT"));
        assert!(!text.contains("error[E0425]"));
        assert!(text.contains("Its final reply is in read_main_thread."));

        let quiet = render_turn(&turns(), false, &json!({ "turn": "3" })).unwrap();
        assert!(quiet.contains("no Worked-for section"));
        assert!(render_turn(&turns(), false, &json!({ "turn": 9 })).is_err());
        assert!(render_turn(&turns(), false, &json!({ "turn": 0 })).is_err());
        assert!(render_turn(&turns(), false, &json!({})).is_err());
    }

    #[test]
    fn input_summaries_pick_the_telling_argument() {
        assert_eq!(
            summarize_input(&json!({ "file_path": "/a/b.rs", "limit": 3 })),
            "/a/b.rs"
        );
        assert_eq!(summarize_input(&json!("ls -la")), "ls -la");
        assert_eq!(summarize_input(&json!({})), "");
        assert_eq!(summarize_input(&json!({ "x": 1 })), r#"{"x":1}"#);
        let long = summarize_input(&json!({ "command": "a\n".repeat(200) }));
        assert!(long.contains("more characters left out"));
        assert!(!long.contains('\n'));
    }

    #[test]
    fn mentions_trailers_are_stripped_from_user_messages() {
        let trailer = format!("look{}", crate::mentions::MENTIONS_OPEN);
        let turns = split_turns(&[msg("user", &format!("{trailer}stuff"))], |_| {
            String::new()
        });
        assert_eq!(opener_text(&turns[0].opener), "look");
    }
}
