//! The `read_thread` tool: another thread's transcript, read from the database,
//! so the thread needn't be open or loaded. `thread` takes exactly what
//! `send_message`'s `to` does (`messaging::recipient`): any thread a handle
//! from `list_threads` names, in any project or none, can be read. So can a
//! sub-agent, by its handle or id (`messaging::readable`), though only its
//! parent can message it. The user can already see every thread, and an
//! agent only learns handles from `list_threads` or from a mention the user
//! dropped in.
//!
//! The output is a header (title, how to link it in a reply, kind,
//! project, task status, last activity) and then the transcript: user and agent messages and notes
//! from other threads, with each tool call summarised to one line. Tool
//! outputs, thinking and status rows are left out, and a user message's
//! mentions trailer is stripped (`mentions::strip_trailer`). The header
//! shows on every page; the transcript is paged by lines like
//! `read_sub_agent`'s (`tools::paginate_lines`).

use super::messaging;
use crate::commands;
use crate::db::{self, Db, PersistedMessage};
use crate::state::AppState;
use crate::tools::{main_thread::summarize_input, paginate_lines, truncate, DEFAULT_READ_LIMIT};
use serde_json::Value;

/// The `read_thread` tool, for the thread `thread_id` (a sub-agent reads as
/// its top-level thread, though none is offered the tool). `thread` is
/// `send_message`'s `to`, or a sub-agent's handle or id.
pub(crate) fn read_thread(
    state: &AppState,
    thread_id: &str,
    args: &Value,
) -> Result<String, String> {
    let thread = args
        .get("thread")
        .and_then(Value::as_str)
        .ok_or("missing `thread`")?;
    let offset = args.get("offset").and_then(Value::as_u64).unwrap_or(1);
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .map_or(DEFAULT_READ_LIMIT, |v| v as usize);
    let from = commands::top_level_thread_id(state, thread_id);
    let target = messaging::readable(&state.db, &from, thread)?;
    let running = crate::thread::is_generating(state, &target.thread_id);
    let now = chrono::Utc::now().timestamp();
    Ok(truncate(read(
        &state.db,
        &from,
        &target.thread_id,
        Page {
            running,
            now,
            offset,
            limit,
        },
    )?))
}

/// What `read` needs besides the two threads.
struct Page {
    /// Whether the thread is in the middle of a turn.
    running: bool,
    /// Epoch seconds, for how long ago its last activity was.
    now: i64,
    offset: u64,
    limit: usize,
}

/// `thread`'s header and transcript, for top-level thread `from`.
fn read(db: &Db, from: &str, thread: &str, page: Page) -> Result<String, String> {
    let row = db::get_thread(db, thread).ok_or("That thread no longer exists.")?;
    let viewer_root = db::get_thread(db, from)
        .map(|c| c.project_root)
        .unwrap_or_default();
    let messages = db::load_messages(db, thread);
    let handle = messaging::handle(thread);

    let mut out = header(db, &row, &messages, &viewer_root, page.running, page.now);
    // How to link it, under the title line; a thread mention's summary
    // shares `header` but says this once for all its threads.
    let title_end = out.find('\n').map_or(0, |i| i + 1);
    out.insert_str(
        title_end,
        &format!("Link it in a reply as @thread:{handle} (plain text, shown as a chip).\n"),
    );
    out.push_str(&reach(db, from, &row, &viewer_root));

    // A sub-agent's user messages are its parent's prompts.
    let user = if row.role.as_deref() == Some("sub-agent") {
        "From its parent"
    } else {
        "User"
    };
    let transcript = transcript(&messages, user, |id| messaging::label(db, id, &viewer_root));
    if transcript.is_empty() {
        out.push_str("\nNo messages yet.");
        return Ok(out);
    }
    out.push_str("\nTranscript:\n");
    out.push_str(&paginate_lines(
        &transcript,
        page.offset,
        page.limit,
        &format!("thread {handle}'s transcript"),
        "read_thread again",
    ));
    Ok(out)
}

/// The lines a thread is introduced by, each ending in a newline: its handle
/// and title, kind (a task's number and status), project and last
/// activity, and whether it's mid-turn (`running`; `now` is epoch seconds),
/// as a thread in `viewer_root` sees them. `read_thread`'s output starts with
/// them, and so does each thread mention (`thread_mentions`).
pub(super) fn header(
    db: &Db,
    row: &db::ThreadSummary,
    messages: &[PersistedMessage],
    viewer_root: &str,
    running: bool,
    now: i64,
) -> String {
    let mut out = format!(
        "Thread `{}`: \"{}\"\n",
        messaging::handle(&row.id),
        row.title.as_deref().unwrap_or("Untitled")
    );
    out.push_str(&format!("Kind: {}\n", kind(db, row, viewer_root)));
    out.push_str(&format!(
        "Project: {}\n",
        if row.project_root.is_empty() {
            "none".to_string()
        } else {
            format!(
                "\"{}\" ({})",
                messaging::project_name(db, &row.project_root),
                row.project_root
            )
        }
    ));
    let last = messages
        .last()
        .map_or(row.updated_at, |m| m.created_at.max(row.updated_at));
    out.push_str(&format!("Last activity: {}\n", when(last, now)));
    if running {
        out.push_str("It's working on a turn right now, so the end may still change.\n");
    }
    out
}

/// The header's last line: how `from` (in `viewer_root`) messages `row`.
/// A sub-agent only takes messages from its parent, by `message_sub_agent`.
/// A thread mention ends with it for a sub-agent too (`thread_mentions`).
pub(super) fn reach(db: &Db, from: &str, row: &db::ThreadSummary, viewer_root: &str) -> String {
    match db::sub_agent_parent(db, &row.id) {
        Some(parent) if parent == from => format!(
            "You spawned it: continue it with message_sub_agent (sub_agent \"{}\").\n",
            row.id
        ),
        Some(_) => "Only its parent can message it, with message_sub_agent; send_message can't \
                    reach a sub-agent.\n"
            .into(),
        None => format!(
            "Message it with send_message to \"{}\".\n",
            messaging::address(db, &row.id, viewer_root)
        ),
    }
}

/// What kind of thread `row` is: its task (number, title, status), the
/// project thread, a side thread (and whose), a sub-agent (and whose), or a
/// plain thread. Names are as a thread in `viewer_root` sees them.
fn kind(db: &Db, row: &db::ThreadSummary, viewer_root: &str) -> String {
    if let Some(task) = db::task_for_thread(db, &row.id) {
        return format!(
            "task thread ({}: {}; status {})",
            task.name(),
            task.title,
            task.status
        );
    }
    match row.role.as_deref() {
        Some("project") => "project thread".into(),
        Some("side") => match db::side_thread_main(db, &row.id) {
            Some(main) => format!("side thread of {}", messaging::who(db, &main)),
            None => "side thread".into(),
        },
        Some("sub-agent") => match db::sub_agent_parent(db, &row.id) {
            Some(parent) => format!(
                "sub-agent of {}",
                messaging::label(db, &parent, viewer_root)
            ),
            None => "sub-agent".into(),
        },
        _ => "plain thread".into(),
    }
}

/// Epoch seconds `at` as a local date and time, and how long before `now`.
fn when(at: i64, now: i64) -> String {
    let stamp = chrono::DateTime::from_timestamp(at, 0)
        .map(|t| {
            t.with_timezone(&chrono::Local)
                .format("%Y-%m-%d %H:%M (UTC%:z)")
                .to_string()
        })
        .unwrap_or_else(|| at.to_string());
    format!("{stamp}, {}", ago(now - at))
}

/// `seconds` as "just now", "5 minutes ago", "3 hours ago", "2 days ago".
fn ago(seconds: i64) -> String {
    let (n, unit) = match seconds.max(0) {
        s if s < 60 => return "just now".into(),
        s if s < 3_600 => (s / 60, "minute"),
        s if s < 86_400 => (s / 3_600, "hour"),
        s => (s / 86_400, "day"),
    };
    format!("{n} {unit}{} ago", if n == 1 { "" } else { "s" })
}

/// The transcript as text: a heading per message (a run of agent rows is
/// one), its text, and one `→ tool: input` line per tool call. `user`
/// heads a user message; `label` names the thread a `from_thread_id`
/// points at.
fn transcript(messages: &[PersistedMessage], user: &str, label: impl Fn(&str) -> String) -> String {
    let mut blocks: Vec<String> = vec![];
    // Whether the last block is the agent's, so its next row joins it.
    let mut in_reply = false;
    for message in messages {
        let from = message.from_thread_id.as_deref().map(&label);
        match message.role.as_str() {
            "user" => {
                let mut text = crate::mentions::strip_trailer(&message.content)
                    .trim()
                    .to_string();
                if !message.attachments.is_empty() {
                    let names: Vec<&str> = message
                        .attachments
                        .iter()
                        .map(|a| a.name.as_str())
                        .collect();
                    text.push_str(&format!("\n[attached: {}]", names.join(", ")));
                }
                let heading = match from {
                    Some(from) => format!("### Message from {from}"),
                    None => format!("### {user}"),
                };
                blocks.push(format!("{heading}\n{}", text.trim()));
                in_reply = false;
            }
            "event" => {
                let heading = match from {
                    Some(from) => format!("### Note from {from}"),
                    None => "### Note".to_string(),
                };
                blocks.push(format!("{heading}\n{}", message.content.trim()));
                in_reply = false;
            }
            crate::thread::agent_switch::ROLE => {
                if let Ok(switch) = serde_json::from_str::<crate::thread::events::AgentSwitchEvent>(
                    &message.content,
                ) {
                    let side = |s: &ai_leash_protocol::transcript::AgentSide| match &s.model {
                        Some(model) => format!("{} ({model})", s.agent),
                        None => s.agent.clone(),
                    };
                    blocks.push(format!(
                        "### Switched from {} to {}",
                        side(&switch.from),
                        side(&switch.to)
                    ));
                }
                in_reply = false;
            }
            "compaction" => {
                blocks.push(format!(
                    "### Summary of the earlier thread (compacted)\n{}",
                    message.content.trim()
                ));
                in_reply = false;
            }
            "assistant" => {
                let mut parts = vec![];
                let text = message.content.trim();
                if !text.is_empty() {
                    parts.push(text.to_string());
                }
                let calls: Vec<String> = message
                    .tool_calls
                    .iter()
                    .flatten()
                    .map(|call| {
                        let summary = summarize_input(&call.function.arguments);
                        if summary.is_empty() {
                            format!("→ {}", call.function.name)
                        } else {
                            format!("→ {}: {summary}", call.function.name)
                        }
                    })
                    .collect();
                if !calls.is_empty() {
                    parts.push(calls.join("\n"));
                }
                if parts.is_empty() {
                    continue;
                }
                let part = parts.join("\n\n");
                match blocks.last_mut() {
                    Some(block) if in_reply => {
                        block.push_str("\n\n");
                        block.push_str(&part);
                    }
                    _ => blocks.push(format!("### Agent\n{part}")),
                }
                in_reply = true;
            }
            // Tool outputs, thinking, status rows and turn markers aren't
            // shown.
            _ => {}
        }
    }
    blocks.join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::thread::ChatMessage;
    use crate::tools::{ToolCall, ToolCallFunction};
    use db::NewTask;
    use serde_json::json;

    const PLAIN: &str = "aaaaaaaa-1111-4000-8000-000000000000";
    const ELSEWHERE: &str = "eeeeeeee-5555-4000-8000-000000000000";

    fn temp_db() -> Db {
        Db::open(
            crate::test_support::scratch_dir()
                .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4())),
        )
    }

    fn message(role: &str, content: &str) -> ChatMessage {
        ChatMessage {
            role: role.into(),
            content: content.into(),
            tool_calls: None,
            attachments: Vec::new(),
        }
    }

    fn call(name: &str, arguments: Value) -> ToolCall {
        ToolCall {
            id: Some(name.into()),
            function: ToolCallFunction {
                name: name.into(),
                arguments,
            },
            kind: None,
            locations: Vec::new(),
            diff: None,
        }
    }

    /// "/proj" with its project thread, a started Task 1 ("task-thread"), a
    /// plain thread "Notes" with a short thread, and a thread in
    /// "/other". Returns the db and the project thread.
    fn board() -> (Db, String) {
        let db = temp_db();
        let project_thread = db::ensure_project_thread(&db, "/proj");
        let task = db::create_task(
            &db,
            "/proj",
            NewTask {
                title: "Fix the thing".into(),
                ..Default::default()
            },
        )
        .unwrap();
        db::save_message(&db, "task-thread", "/proj", &message("user", "go"));
        db::set_task_thread(&db, &task.id, Some("task-thread"), true);

        let stored = format!(
            "look at @src/a.rs{}src/a.rs'>contents</ai-leash-mentions>",
            crate::mentions::MENTIONS_OPEN
        );
        db::save_message(&db, PLAIN, "/proj", &message("user", &stored));
        db::save_message(&db, PLAIN, "/proj", &message("thinking", "hmm"));
        db::save_message(
            &db,
            PLAIN,
            "/proj",
            &ChatMessage {
                tool_calls: Some(vec![
                    call("read_file", json!({ "path": "src/a.rs" })),
                    call("list_tasks", json!({})),
                ]),
                ..message("assistant", "Reading it.")
            },
        );
        db::save_message(&db, PLAIN, "/proj", &message("tool", "fn main() {}"));
        db::save_message(&db, PLAIN, "/proj", &message("assistant", "It's fine."));
        db::save_message_with(
            &db,
            PLAIN,
            "/proj",
            &message("user", "Message from Task 1 (Fix the thing):\n\ndone"),
            db::Beside {
                from_thread_id: Some("task-thread"),
                ..Default::default()
            },
        );
        db::set_thread_title(&db, PLAIN, Some("Notes"));

        db::save_message(&db, ELSEWHERE, "/other", &message("user", "far away"));
        db::set_thread_title(&db, ELSEWHERE, Some("Elsewhere"));
        (db, project_thread)
    }

    fn page(offset: u64, limit: usize) -> Page {
        Page {
            running: false,
            now: chrono::Utc::now().timestamp(),
            offset,
            limit,
        }
    }

    /// What `read_thread` returns for `thread` from `from`.
    fn read_as(db: &Db, from: &str, thread: &str, page: Page) -> Result<String, String> {
        let target = messaging::readable(db, from, thread)?;
        read(db, from, &target.thread_id, page)
    }

    #[test]
    fn it_takes_what_send_message_takes() {
        let (db, project_thread) = board();
        let by_handle = read_as(&db, &project_thread, "aaaaaaaa", page(1, 2000)).unwrap();
        assert_eq!(
            read_as(&db, &project_thread, "Notes", page(1, 2000)).unwrap(),
            by_handle
        );
        let task = read_as(&db, &project_thread, "Task 1", page(1, 2000)).unwrap();
        assert!(
            task.contains("Kind: task thread (Task 1: Fix the thing; status todo)"),
            "{task}"
        );
        let project = read_as(&db, "task-thread", "project", page(1, 2000)).unwrap();
        assert!(project.contains("Kind: project thread"), "{project}");
        // Another project's thread by its handle, but not by its title.
        let far = read_as(&db, &project_thread, "eeeeeeee", page(1, 2000)).unwrap();
        assert!(far.contains("Project: \"other\" (/other)"), "{far}");
        assert!(far.contains("send_message to \"eeeeeeee\""), "{far}");
        assert!(read_as(&db, &project_thread, "Elsewhere", page(1, 2000)).is_err());
        let err = read_as(&db, &project_thread, "#1", page(1, 2000)).unwrap_err();
        assert!(err.contains("Write a task as \"Task 1\""), "{err}");
    }

    #[test]
    fn it_shows_a_header_and_the_transcript_without_tool_output() {
        let (db, project_thread) = board();
        let text = read_as(&db, &project_thread, "aaaaaaaa", page(1, 2000)).unwrap();
        assert!(text.starts_with("Thread `aaaaaaaa`: \"Notes\"\nLink it in a reply as @thread:aaaaaaaa (plain text, shown as a chip).\nKind: plain thread\nProject: \"proj\" (/proj)\nLast activity: "), "{text}");
        assert!(text.contains(", just now\n"), "{text}");
        let transcript = text.split_once("\nTranscript:\n").unwrap().1;
        assert_eq!(
            transcript,
            "### User\nlook at @src/a.rs\n\n\
             ### Agent\nReading it.\n\n→ read_file: src/a.rs\n→ list_tasks\n\nIt's fine.\n\n\
             ### Message from the thread \"go\"\nMessage from Task 1 (Fix the thing):\n\ndone"
        );
        assert!(!text.contains("ai-leash-mentions") && !text.contains("contents"));
        assert!(!text.contains("hmm") && !text.contains("fn main"));
    }

    #[test]
    fn it_pages_the_transcript_but_keeps_the_header() {
        let (db, project_thread) = board();
        let first = read_as(&db, &project_thread, "aaaaaaaa", page(1, 3)).unwrap();
        assert!(
            first.contains("### User\nlook at @src/a.rs\n\n\n"),
            "{first}"
        );
        assert!(
            first.ends_with("[showing lines 1-3 of 15 in thread aaaaaaaa's transcript; call read_thread again with offset=4 to continue]"),
            "{first}"
        );
        let next = read_as(&db, &project_thread, "aaaaaaaa", page(4, 2)).unwrap();
        assert!(next.starts_with("Thread `aaaaaaaa`: \"Notes\""), "{next}");
        assert!(
            next.contains("Transcript:\n### Agent\nReading it.\n\n"),
            "{next}"
        );
        let past = read_as(&db, &project_thread, "aaaaaaaa", page(99, 10)).unwrap();
        assert!(past.contains("has only 15 lines; offset 99 is beyond the end"));
    }

    #[test]
    fn a_running_thread_and_an_empty_one_say_so() {
        let (db, project_thread) = board();
        let side = "dddddddd-4444-4000-8000-000000000000";
        db::ensure_side_thread(&db, side, &project_thread).unwrap();
        let text = read_as(
            &db,
            &project_thread,
            "dddddddd",
            Page {
                running: true,
                ..page(1, 2000)
            },
        )
        .unwrap();
        assert!(
            text.contains("Kind: side thread of the project thread"),
            "{text}"
        );
        assert!(text.contains("working on a turn right now"), "{text}");
        assert!(text.ends_with("\nNo messages yet."), "{text}");
    }

    const SUB: &str = "5ab5ab5a-6666-4000-8000-000000000000";

    /// `board()` with a finished sub-agent "Check the tests" that `PLAIN`
    /// spawned, which has a prompt and a reply.
    fn with_sub_agent() -> (Db, String) {
        let (db, project_thread) = board();
        db::record_sub_agent_started(&db, SUB, PLAIN, "Check the tests", "model", None);
        db::save_message(&db, SUB, "/proj", &message("user", "Run the tests."));
        db::save_message(&db, SUB, "/proj", &message("assistant", "They pass."));
        db::record_sub_agent_finished(&db, SUB, "done");
        (db, project_thread)
    }

    #[test]
    fn a_sub_agent_reads_by_handle_or_id_but_says_who_can_message_it() {
        let (db, project_thread) = with_sub_agent();
        let text = read_as(&db, &project_thread, "5ab5ab5a", page(1, 2000)).unwrap();
        assert!(
            text.starts_with(
                "Thread `5ab5ab5a`: \"Check the tests\"\nLink it in a reply as @thread:5ab5ab5a (plain text, shown as a chip).\nKind: sub-agent of the thread \"Notes\"\n"
            ),
            "{text}"
        );
        assert!(
            text.contains("Only its parent can message it, with message_sub_agent"),
            "{text}"
        );
        assert!(!text.contains("send_message to"), "{text}");
        assert!(
            text.ends_with(
                "Transcript:\n### From its parent\nRun the tests.\n\n### Agent\nThey pass."
            ),
            "{text}"
        );
        assert_eq!(
            read_as(&db, &project_thread, SUB, page(1, 2000)).unwrap(),
            text
        );
        // Not by its title: it isn't on any list.
        assert!(read_as(&db, &project_thread, "Check the tests", page(1, 2000)).is_err());
    }

    #[test]
    fn a_sub_agents_parent_is_told_to_continue_it() {
        let (db, _) = with_sub_agent();
        let text = read_as(&db, PLAIN, "5ab5ab5a", page(1, 2000)).unwrap();
        assert!(
            text.contains(&format!(
                "You spawned it: continue it with message_sub_agent (sub_agent \"{SUB}\").\n"
            )),
            "{text}"
        );
        // From another project, its parent is named with its project.
        let far = read_as(&db, ELSEWHERE, "5ab5ab5a", page(1, 2000)).unwrap();
        assert!(
            far.contains("Kind: sub-agent of the thread \"Notes\" in project \"proj\"\n"),
            "{far}"
        );
    }

    #[test]
    fn ages_read_in_the_largest_unit() {
        assert_eq!(ago(5), "just now");
        assert_eq!(ago(60), "1 minute ago");
        assert_eq!(ago(7_200), "2 hours ago");
        assert_eq!(ago(3 * 86_400 + 5), "3 days ago");
        assert_eq!(ago(-10), "just now");
    }
}
