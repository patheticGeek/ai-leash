//! `thread_info`: this thread's current facts, read fresh — the guidance's
//! "This thread" section is a snapshot (per turn natively, per connection
//! over the MCP bridge), so after a long run or a compaction the agent can
//! re-check its task's status. Offered to every thread kind, natively (`tools::execute_tool`)
//! and over the bridge, which relays it to the app (`mcp_bridge::server`)
//! because its `THREAD_CONTEXT_ENV` snapshot can't see later changes.

use crate::db::{self, Db};
use crate::thread::cleanup;
use crate::thread_context::{BackendKind, ThreadContext, ThreadKind};
use serde_json::{json, Value};
use std::path::Path;

pub fn thread_info_def() -> Value {
    json!({
        "name": "thread_info",
        "description": "This thread's current facts, read live: what kind of thread it is, its project, its task's number, title and status, whether the project thread started it (and so expects a report), whether it works in its own worktree or the project's main checkout, and whether something is left to clean up. Call it to re-check after a long run or a compaction instead of trusting what you were told at the start.",
        "parameters": { "type": "object", "properties": {}, "required": [] }
    })
}

/// What `thread_info` reports beyond the `ThreadContext`: the facts that change
/// while a thread runs.
#[derive(Debug, Default, PartialEq)]
struct Live {
    /// A task thread's board status (`in_progress`, `review`, …).
    task_status: Option<String>,
    /// What it works on besides, by ID and title.
    linked: Vec<String>,
    /// As `set_needs_cleanup` has it: for a sub-agent or a side thread, of the
    /// thread it belongs to.
    needs_cleanup: bool,
}

/// `thread_id`'s facts, loaded now. `backend` is the kind of agent asking.
pub fn thread_info(db: &Db, thread_id: &str, root: &Path, backend: BackendKind) -> String {
    let ctx = ThreadContext::load(db, thread_id, root, backend);
    let task = match ctx.kind {
        ThreadKind::Task { .. } => db::task_for_thread(db, thread_id),
        _ => None,
    };
    let live = Live {
        task_status: task.as_ref().map(|t| t.status.clone()),
        linked: linked_tasks(db, thread_id, task.as_ref()),
        needs_cleanup: cleanup::keeper(db, thread_id).is_some_and(|row| row.needs_cleanup),
    };
    render(&ctx, &live, root)
}

fn linked_tasks(db: &Db, thread_id: &str, own: Option<&db::Task>) -> Vec<String> {
    let linked = db::get_thread(db, thread_id).map_or(vec![], |t| t.linked_tasks);
    linked
        .into_iter()
        .filter(|task| own.is_none_or(|own| own.id != task.id))
        .map(|task| {
            let name = task.label.unwrap_or_else(|| db::task_label(task.number));
            format!("{name} (*{}*)", task.title)
        })
        .collect()
}

fn render(ctx: &ThreadContext, live: &Live, root: &Path) -> String {
    let mut lines = vec![];
    let kind = match &ctx.kind {
        ThreadKind::Plain => "plain thread (not started for a task)".to_string(),
        ThreadKind::Project => "the project thread (beside the board)".to_string(),
        ThreadKind::Task { name, title, .. } => format!("the thread of {name}, *{title}*"),
        ThreadKind::SubAgent { owner } => format!("sub-agent of thread `{owner}`"),
        ThreadKind::Side { main_label, .. } => {
            format!("side thread of {main_label} (read it with `read_main_thread`)")
        }
        ThreadKind::Projectless => {
            "thread without a project (`attach_to_project` ties it to one)".to_string()
        }
    };
    lines.push(format!("- Kind: {kind}"));
    lines.push(if ctx.has_project() {
        format!("- Project: {} (`{}`)", ctx.project_name, ctx.project_root)
    } else {
        "- Project: none".to_string()
    });
    if let Some(status) = &live.task_status {
        lines.push(format!("- Task status: {}", status.replace('_', " ")));
    }
    if !live.linked.is_empty() {
        lines.push(format!("- Linked tasks: {}", live.linked.join(", ")));
    }
    let place = match (ctx.in_worktree, &ctx.kind) {
        (false, _) if !ctx.has_project() => "the user's home folder",
        (false, _) => "the project's main checkout",
        // It isn't told apart by whose it is.
        (true, _) if ctx.elsewhere => &format!("the project's worktree `{}`", root.display()),
        (true, ThreadKind::SubAgent { .. }) => "the spawning thread's own worktree",
        (true, ThreadKind::Side { .. }) => "the main thread's own worktree",
        (true, _) => "this thread's own worktree, on its own branch",
    };
    lines.push(format!("- Working in: {place}"));
    if live.needs_cleanup {
        lines.push("- Something is left to clean up before it's done (`set_needs_cleanup`)".into());
    }
    if let ThreadKind::Task {
        started_by_project, ..
    } = &ctx.kind
    {
        lines.push(if *started_by_project {
            "- Started by: the project thread. Report to it with `send_message` to \"project\" when you're done; nothing you write here reaches it on its own."
                .to_string()
        } else {
            "- Started by: the user, who follows it here. Message the project thread (`send_message` to \"project\") only if you need something from it.".to_string()
        });
    }
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{
        create_task, ensure_project_thread, record_sub_agent_started, save_message,
        set_task_thread, set_thread_backend, set_thread_worktree, update_task, NewTask, TaskPatch,
    };
    use crate::thread::ChatMessage;

    fn temp_db() -> Db {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        Db::open(path)
    }

    fn say(db: &Db, id: &str) {
        let message = ChatMessage {
            role: "user".into(),
            content: "hi".into(),
            tool_calls: None,
            attachments: Vec::new(),
        };
        save_message(db, id, "/proj/demo", &message);
    }

    fn info(db: &Db, id: &str, backend: BackendKind) -> String {
        thread_info(db, id, Path::new("/elsewhere"), backend)
    }

    #[test]
    fn reports_each_kind_for_each_backend() {
        let db = temp_db();
        say(&db, "plain");
        let project = ensure_project_thread(&db, "/proj/demo");
        let task = create_task(
            &db,
            "/proj/demo",
            NewTask {
                title: "Fix it".into(),
                ..Default::default()
            },
        )
        .unwrap();
        say(&db, "task-thread");
        set_task_thread(&db, &task.id, Some("task-thread"), true);
        set_thread_worktree(&db, "task-thread", "/proj/demo", Some("/nowhere/wt"));
        record_sub_agent_started(&db, "sub", "task-thread", "look around", "m", None);

        for backend in [BackendKind::Native, BackendKind::Acp] {
            let text = info(&db, "plain", backend);
            assert!(text.contains("- Kind: plain thread"), "{text}");
            assert!(text.contains("- Project: demo (`/proj/demo`)"), "{text}");
            assert!(
                text.contains("- Working in: the project's main checkout"),
                "{text}"
            );
            assert!(!text.contains("Started by"), "{text}");

            let text = info(&db, &project, backend);
            assert!(text.contains("- Kind: the project thread"), "{text}");
            assert!(!text.contains("Task status"), "{text}");

            let text = info(&db, "task-thread", backend);
            assert!(
                text.contains(&format!(
                    "- Kind: the thread of Task {}, *Fix it*",
                    task.number
                )),
                "{text}"
            );
            assert!(
                text.contains(&format!("- Task status: {}", task.status.replace('_', " "))),
                "{text}"
            );
            assert!(
                text.contains("- Working in: this thread's own worktree, on its own branch"),
                "{text}"
            );
            assert!(
                text.contains("- Started by: the project thread. Report to it"),
                "{text}"
            );

            let text = info(&db, "sub", backend);
            assert!(
                text.contains("- Kind: sub-agent of thread `task-thread`"),
                "{text}"
            );
            assert!(
                text.contains("- Working in: the spawning thread's own worktree"),
                "{text}"
            );
            for text in [&text, &info(&db, "task-thread", backend)] {
                assert!(!text.contains("/nowhere/wt"), "{text}");
                assert!(!text.contains("Branch"), "{text}");
                assert!(!text.contains("Agent"), "{text}");
                assert!(!text.contains("model"), "{text}");
            }
        }
    }

    #[test]
    fn reads_live_status_but_not_the_agent() {
        let db = temp_db();
        let task = create_task(
            &db,
            "/proj/demo",
            NewTask {
                title: "Fix it".into(),
                ..Default::default()
            },
        )
        .unwrap();
        say(&db, "task-thread");
        set_task_thread(&db, &task.id, Some("task-thread"), false);
        assert_ne!(task.status, "review");

        // Changed after the thread started: the tool sees it.
        update_task(
            &db,
            &task.id,
            TaskPatch {
                status: Some("review".into()),
                ..Default::default()
            },
        )
        .unwrap();
        set_thread_backend(
            &db,
            "task-thread",
            "/proj/demo",
            r#"{"kind":"acp","acpId":"claude-code"}"#,
            Some("opus"),
            Some("high"),
            None,
        );
        let text = info(&db, "task-thread", BackendKind::Acp);
        assert!(text.contains("- Task status: review"), "{text}");
        assert!(text.contains("- Started by: the user"), "{text}");
        for hidden in ["claude-code", "opus", "high"] {
            assert!(!text.contains(hidden), "{text}");
        }
    }

    #[test]
    fn a_projectless_thread_reports_no_project() {
        let db = temp_db();
        let message = ChatMessage {
            role: "user".into(),
            content: "hi".into(),
            tool_calls: None,
            attachments: Vec::new(),
        };
        save_message(&db, "loose", "", &message);
        record_sub_agent_started(&db, "sub", "loose", "look around", "m", None);
        for backend in [BackendKind::Native, BackendKind::Acp] {
            let text = info(&db, "loose", backend);
            assert!(text.contains("- Kind: thread without a project"), "{text}");
            assert!(text.contains("- Project: none"), "{text}");
            assert!(
                text.contains("- Working in: the user's home folder"),
                "{text}"
            );
            assert!(!text.contains("/elsewhere"), "{text}");
            let text = info(&db, "sub", backend);
            assert!(text.contains("- Project: none"), "{text}");
        }
    }
}
