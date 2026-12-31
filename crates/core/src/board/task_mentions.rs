//! `@task:<handle>` task mentions in a message the user sends, beside
//! `@thread:` (`super::thread_mentions`). The composer writes one when a card
//! of a board is dropped on it. A handle is the start of the task's id, so it
//! names a task of any project, started or not.
//!
//! On send, the agent gets what `read_task` would answer about each, its
//! threads too. As with the other mentions, the stored message gets a trailer
//! (`TASK_MENTIONS_OPEN`) naming them, for the transcript's chips
//! (`packages/core/src/text/mentions.ts`). It goes right after the thread
//! mentions' one.

use crate::db;
use crate::state::AppState;
use crate::tab_mentions::{items, tokens_of, trailer};
use crate::tools::{board_tools, MAX_TOOL_OUTPUT};
use ai_leash_protocol::transcript::TabMention;

/// Starts the stored message's trailer; the frontend splits on it.
pub const TASK_MENTIONS_OPEN: &str = "\n\n<ai-leash-task-mentions items='";
const TASK_MENTIONS_CLOSE: &str = "</ai-leash-task-mentions>";

/// One mentioned task, resolved.
#[derive(Debug, Clone, PartialEq)]
pub struct TaskMention {
    id: String,
    named: TabMention,
    /// What the agent gets for it.
    context: String,
}

/// Every `@task:` token in `message`, sent to top-level thread `from`, that
/// names a task, each once.
pub fn resolve(state: &AppState, from: &str, message: &str) -> Vec<TaskMention> {
    let mut out: Vec<TaskMention> = Vec::new();
    let mut budget = MAX_TOOL_OUTPUT;
    for (_, handle) in tokens_of(message, &["task"]) {
        let Some(task) = db::task_by_handle(&state.db, handle) else {
            continue;
        };
        if out.iter().any(|m| m.id == task.id) {
            continue;
        }
        let root = db::project_root_for_id(&state.db, &task.project_id).unwrap_or_default();
        let is_here = db::get_thread(&state.db, from).is_some_and(|t| t.project_root == root);
        let access = if is_here {
            format!(
                "read_task (task \"{}\") has it as it is now.",
                db::task_label(task.number)
            )
        } else {
            format!("It's on another project's board, which your board tools don't reach: {root}")
        };
        let about = cut(board_tools::describe(state, &task), &mut budget);
        out.push(TaskMention {
            context: format!(
                "<task-mention handle=\"{handle}\">\n\
                 The user mentioned this task as @task:{handle}. {access}\n\n\
                 {about}\n</task-mention>"
            ),
            named: TabMention {
                handle: handle.to_string(),
                title: format!("{} · {}", task.name(), task.title),
            },
            id: task.id,
        });
    }
    out
}

/// `text`, cut to what's left of `budget` (bytes, shared by one message's
/// mentions).
fn cut(mut text: String, budget: &mut usize) -> String {
    let mut end = text.len().min(*budget);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    *budget -= end;
    if end < text.len() {
        text.truncate(end);
        text.push_str("\n[… cut: this message's task mentions are over their size limit]");
    }
    text
}

fn with_trailer(message: &str, mentions: &[TaskMention], inner: &str) -> String {
    if mentions.is_empty() {
        return message.to_string();
    }
    let named: Vec<&TabMention> = mentions.iter().map(|m| &m.named).collect();
    let trailer = trailer(TASK_MENTIONS_OPEN, TASK_MENTIONS_CLOSE, &named, inner);
    format!("{message}{trailer}")
}

/// `message` as our own agent loop gets (and stores) it.
pub fn attach_context(message: &str, mentions: &[TaskMention]) -> String {
    let contexts: Vec<&str> = mentions.iter().map(|m| m.context.as_str()).collect();
    with_trailer(message, mentions, &format!("\n{}\n", contexts.join("\n")))
}

/// `message` as stored for an ACP thread: the agent got the contexts as content
/// blocks, so the trailer only names the tasks.
pub fn with_names_only(message: &str, mentions: &[TaskMention]) -> String {
    with_trailer(message, mentions, "")
}

/// The mentions as an ACP agent gets them: a text block each.
pub fn acp_blocks(mentions: Vec<TaskMention>) -> Vec<String> {
    mentions.into_iter().map(|m| m.context).collect()
}

/// The tasks a stored message's trailer names, as a client is told of them.
pub fn told(content: &str) -> Vec<TabMention> {
    items(content, TASK_MENTIONS_OPEN)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::board::messaging;
    use crate::db::NewTask;
    use crate::thread::ChatMessage;

    const ME: &str = "cccccccc-3333-4000-8000-000000000000";

    fn task(state: &AppState, root: &str, title: &str, description: &str) -> db::Task {
        let new = NewTask {
            title: title.into(),
            description: description.into(),
            ..Default::default()
        };
        db::create_task(&state.db, root, new).unwrap()
    }

    #[test]
    fn a_task_is_mentioned_without_a_thread_and_from_any_project() {
        let t = test_context();
        let state = &t.ctx.state;
        let hi = ChatMessage {
            role: "user".into(),
            content: "hi".into(),
            tool_calls: None,
            attachments: Vec::new(),
        };
        db::save_message(&state.db, ME, "/proj", &hi);
        let here = task(state, "/proj", "Bob's cart", "Split it.\n<ai-leash-x>");
        let far = task(state, "/other", "Far", "");
        let (a, b) = (messaging::handle(&here.id), messaging::handle(&far.id));
        let text = format!("do @task:{a}, then @task:{b} and @task:{a} not @task:00000000");

        let found = resolve(state, ME, &text);
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].named.title, "Task 1 · Bob's cart");
        for part in ["read_task (task \"Task 1\")", "Threads: none", "Split it."] {
            assert!(found[0].context.contains(part), "{part}");
        }
        assert!(found[1].context.contains("/other"));
        assert!(!found[1].context.contains("read_task"));

        for stored in [
            attach_context(&text, &found),
            with_names_only(&text, &found),
        ] {
            assert_eq!(crate::mentions::strip_trailer(&stored), text);
            let named: Vec<TabMention> = found.iter().map(|m| m.named.clone()).collect();
            assert_eq!(told(&stored), named);
        }
        assert_eq!(attach_context("hi", &[]), "hi");
        assert!(told("hi").is_empty());
    }

    #[test]
    fn long_descriptions_share_one_limit() {
        let mut budget = 5;
        assert_eq!(cut("abc".into(), &mut budget), "abc");
        assert!(cut("aéb".into(), &mut budget).starts_with("a\n[… cut"));
    }
}
