//! The project board as tools, so an agent can plan and track work by
//! chatting: list, read, create and update tasks, start them, and manage
//! epics. Offered natively and over the MCP bridge, but not all of them to
//! every thread: `board_tools_for` picks them by thread kind, and `refusal`
//! turns down a call to one the thread wasn't offered.
//!
//! Tasks are named the way people name them — `Task 12` — and a task's own thread
//! can leave the task out entirely: `update_task` and `read_task` default to
//! the task the calling thread was started for.

use crate::app_context::AppContext;
use crate::board::{self, lifecycle, messaging, read_thread};
use crate::commands;
use crate::db::{self, AgentDefaults, Epic, NewEpic, NewTask, Task, TaskPatch};
use crate::state::AppState;
use crate::thread_context::{BackendKind, ThreadContext, ThreadKind};
use crate::tools::main_thread::uint_arg;
use serde_json::{json, Value};
use std::cmp::Reverse;

/// How many tasks `list_tasks` returns when it isn't told, and at most.
const DEFAULT_LISTED: usize = 50;
const MAX_LISTED: usize = 200;

pub(crate) fn board_defs() -> Vec<Value> {
    let status = json!({ "type": "string", "enum": db::TASK_STATUSES });
    let priority = json!({ "type": "string", "enum": db::TASK_PRIORITIES });
    let mut sizes: Vec<Value> = db::TASK_SIZES.iter().map(|e| json!(e)).collect();
    sizes.push(Value::Null);
    let size = json!({
        "type": ["string", "null"],
        "enum": sizes,
        "description": "T-shirt size of the work; null clears it"
    });
    vec![
        json!({
            "name": "list_tasks",
            "description": "List the tasks on this project's board (its Kanban board), one line each: ID or number, status, priority, size, epic, title, whether its thread is working, and its issue's link. Done tasks are left out unless `include_done` is set, and those of parked epics unless you name the `epic`. Open tasks come first, then done ones, latest first.",
            "parameters": {
                "type": "object",
                "properties": {
                    "status": status.clone(),
                    "epic": { "type": "string", "description": "Only tasks in this epic (its title)" },
                    "include_done": { "type": "boolean" },
                    "offset": { "type": "integer", "description": "1-based task to start listing from. Omit to start at the first." },
                    "limit": { "type": "integer", "description": "Maximum number of tasks to return, at most 200. Defaults to 50." }
                },
                "required": []
            }
        }),
        json!({
            "name": "read_task",
            "description": "Read one task in full: description, status, priority, size, epic, issue and pull request links, and its threads. Omit `task` for this thread's own: the one it was started for, or else the only one linked to it.",
            "parameters": {
                "type": "object",
                "properties": {
                    "task": { "type": "string", "description": "The task's ID or number, e.g. \"Task 12\"" }
                },
                "required": []
            }
        }),
        json!({
            "name": "create_tasks",
            "description": "Add one or more tasks to this project's board. Use it to break work down into tasks the user can see, prioritise and start. New tasks go to Todo unless `status` says otherwise. Each can set a model, effort level and permission for its thread; omit them to use Settings > Thread > Task thread values.",
            "parameters": {
                "type": "object",
                "properties": {
                    "tasks": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "title": { "type": "string", "description": "Short, imperative: what needs doing" },
                                "description": { "type": "string", "description": "Markdown: context, acceptance criteria, pointers into the code" },
                                "status": status.clone(),
                                "priority": priority.clone(),
                                "size": { "type": "string", "enum": db::TASK_SIZES, "description": "T-shirt size of the work" },
                                "model": { "type": "string", "description": "A model id offered by the task thread agent from Settings" },
                                "effort": { "type": "string", "description": "An effort level offered by the task thread agent from Settings" },
                                "permission": { "type": "string", "enum": ["ask-first", "auto-review", "full-access"], "description": "AI Leash's own tools' permission level: ask-first asks before every action, auto-review runs file edits in the project and asks about the rest, full-access never asks" },
                                "agent_mode": { "type": "string", "description": "For agents with their own modes: one of those modes" },
                                "epic": { "type": "string", "description": "Epic title to group it under; created if it doesn't exist yet" },
                                "id": { "type": "string", "description": "What the task is called, in place of its number: for one that comes from another tracker, its ID there (\"ENG-482\"). At most 25 characters, unique on the board. Leave it out otherwise" },
                                "issue_url": { "type": "string", "description": "Link to the issue it's about, on any tracker" },
                                "pull_request_url": { "type": "string", "description": "Link to its pull request, on any host" }
                            },
                            "required": ["title"]
                        }
                    }
                },
                "required": ["tasks"]
            }
        }),
        json!({
            "name": "update_task",
            "description": "Change a task: any of its title, description, status, priority, size, epic, ID, links, model, effort level or permission. Omit `task` for this thread's own (the one it was started for, or else the only one linked to it), e.g. to set status \"review\" when your work on it is finished. Setting status \"done\" also closes the other threads that only work on it, with the worktree that was made for one (also one that was there before, if the user's settings say so), so it fails if that has uncommitted changes or unmerged commits, or one of those threads has something to clean up. Your own thread stays open. Leave Done to the user unless they asked you for it. With `dropped`, status \"done\" closes a task nobody is going to do.",
            "parameters": {
                "type": "object",
                "properties": {
                    "task": { "type": "string", "description": "The task's ID or number, e.g. \"Task 12\"" },
                    "title": { "type": "string" },
                    "description": { "type": "string" },
                    "status": status,
                    "priority": priority,
                    "size": size,
                    "epic": { "type": ["string", "null"], "description": "Epic title (created if new); null removes it from its epic" },
                    "id": { "type": ["string", "null"], "description": "What the task is called, in place of its number: for one that comes from another tracker, its ID there (\"ENG-482\"). At most 25 characters, unique on the board. null goes back to the number" },
                    "issue_url": { "type": ["string", "null"], "description": "Link to the issue it's about, on any tracker" },
                    "pull_request_url": { "type": ["string", "null"], "description": "Link to its pull request, on any host" },
                    "dropped": { "type": "boolean", "description": "With status \"done\": it's dropped, not done" },
                    "model": { "type": "string", "description": "Model override for the task thread agent from Settings" },
                    "effort": { "type": "string", "description": "Effort level override" },
                    "permission": { "type": "string", "enum": ["ask-first", "auto-review", "full-access"] },
                    "agent_mode": { "type": "string" }
                },
                "required": []
            }
        }),
        json!({
            "name": "link_tasks",
            "description": "Say which tasks on the board this thread works on, one or several. The user sees them on the thread and the thread on each task's card, and can finish them with it. When the user finishes the last of them, the thread is done too. Link what you work on here, not what you only plan or mention.",
            "parameters": {
                "type": "object",
                "properties": {
                    "tasks": { "type": "array", "items": { "type": "string" }, "description": "IDs or numbers of tasks to link, e.g. [\"Task 12\"]" },
                    "unlink": { "type": "array", "items": { "type": "string" }, "description": "The same, of tasks to unlink" }
                },
                "required": []
            }
        }),
        json!({
            "name": "start_task",
            "description": "Start a task: it gets a thread of its own (in a new git worktree, in a git project) which immediately starts working on it, and moves to In progress. It reports back to you when it's done. Not for a task that an open thread works on already: send that one a message. Optional agent, model, effort, permission and agent_mode arguments override the task's saved settings and Settings > Thread > Task thread values. Omit them to inherit those values. Call list_agent_options first for valid agent, model, effort and mode values.",
            "parameters": {
                "type": "object",
                "properties": {
                    "task": { "type": "string", "description": "The task's ID or number, e.g. \"Task 12\"" },
                    "agent": { "type": "string", "description": "Which agent runs it: an agent's id or label from list_agent_options" },
                    "model": { "type": "string", "description": "A model id that agent offers" },
                    "effort": { "type": "string", "description": "An effort level that agent offers" },
                    "permission": { "type": "string", "enum": ["ask-first", "auto-review", "full-access"], "description": "AI Leash's own tools' permission level: ask-first asks before every action, auto-review runs file edits in the project and asks about the rest, full-access never asks" },
                    "agent_mode": { "type": "string", "description": "A mode offered by the selected agent" }
                },
                "required": ["task"]
            }
        }),
        json!({
            "name": "send_message",
            "description": "Message another thread, which is woken up to act on it. Nothing is forwarded between threads on its own: the other thread only hears what you send, and you only hear back if it sends you something, so when a message from another thread asks for something, answer it with send_message, since your reply in this thread only reaches the user. Address it as \"project\" (your project thread), a task's number or ID (\"Task 12\") for the thread in your project that works on it (of several, the one linked last), \"main\" from a side thread (its main thread, the one it was opened from), or a handle or exact title from list_threads. A handle reaches any thread list_threads shows, in any scope, so a thread in another project or without one is addressed by its handle; titles only match threads in your own project and your side threads. Make the message self-contained, and don't repeat it in your own reply.",
            "parameters": {
                "type": "object",
                "properties": {
                    "to": { "type": "string", "description": "\"project\", a task's number or ID (\"Task 12\"), \"main\" (a side thread's main thread), a thread's handle from list_threads (any scope), or an exact title from your own project's threads" },
                    "message": { "type": "string", "description": "What to tell them, self-contained" }
                },
                "required": ["to", "message"]
            }
        }),
        json!({
            "name": "list_threads",
            "description": "List threads you can message with send_message: their handles, titles, project when it isn't yours, and what to pass as `to`. Lists one scope at a time: your current project's threads by default (without a project: the other threads without one). To link a thread in a reply, write @thread:<handle> as plain text, not in backticks: the app shows it as a chip.",
            "parameters": {
                "type": "object",
                "properties": {
                    "scope": { "type": "string", "description": "Which threads: \"project\" (the default) for your current project's, \"no_project\" for threads without a project, \"side\" for your own side threads, or another project's name or root path for that project's threads" }
                },
                "required": []
            }
        }),
        json!({
            "name": "read_thread",
            "description": "Read another thread's transcript: a header with its title, kind (project, task, side, sub-agent or plain thread), project, task status and last activity, then its messages: the user's, the agent's, and messages and notes from other threads, with each tool call summarised to one line (tool outputs and thinking are left out). Name the thread the way send_message's `to` does: \"project\", a task's number (\"Task 12\"), \"main\" from a side thread, or a handle or exact title from list_threads; a handle reaches a thread in any project. A sub-agent's handle or id (from a mention the user dropped in) reads it too, though only the thread that spawned it can message it, with message_sub_agent. Use it for another thread's context, not to check on a thread you just messaged: it answers with send_message. For long transcripts, page with offset/limit.",
            "parameters": {
                "type": "object",
                "properties": {
                    "thread": { "type": "string", "description": "\"project\", a task's number (\"Task 12\"), \"main\" (a side thread's main thread), a thread's handle from list_threads (any scope) or a sub-agent's, or an exact title from your own project's threads" },
                    "offset": { "type": "integer", "description": "1-based line of the transcript to start reading from. Omit to start at line 1." },
                    "limit": { "type": "integer", "description": "Maximum number of transcript lines to return. Defaults to 2000." }
                },
                "required": ["thread"]
            }
        }),
        json!({
            "name": "list_epics",
            "description": "List this project's epics (groups of related tasks) with how many open tasks each has.",
            "parameters": { "type": "object", "properties": {}, "required": [] }
        }),
        json!({
            "name": "create_epic",
            "description": "Add an epic: a group of related tasks on this project's board.",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": { "type": "string" },
                    "description": { "type": "string" }
                },
                "required": ["title"]
            }
        }),
    ]
}

/// Every tool name `execute` handles.
pub(crate) const BOARD_TOOLS: &[&str] = &[
    "list_tasks",
    "read_task",
    "create_tasks",
    "update_task",
    "link_tasks",
    "start_task",
    "send_message",
    "list_threads",
    "read_thread",
    "list_epics",
    "create_epic",
];

/// The board tools a thread of this kind is offered, with messaging
/// (`send_message`, `list_threads`, `read_thread`), which every thread but a
/// sub-agent gets, project or not. Only the project thread starts tasks: a
/// task thread it starts reports back to it, and any other thread asks it to.
/// A side thread only
/// reads the board, so it leaves its main thread's task as it is; a sub-agent
/// only reads it too, and only answers the thread that spawned it.
pub(crate) fn board_tools_for(thread: &ThreadContext) -> &'static [&'static str] {
    // No project, no board: a projectless thread and its side threads can only
    // message other threads.
    if !thread.has_project() {
        return match &thread.kind {
            ThreadKind::SubAgent { .. } => &[],
            _ => &["send_message", "list_threads", "read_thread"],
        };
    }
    match &thread.kind {
        // It plans tasks for other threads to work on, so none are linked to it.
        ThreadKind::Project => &[
            "list_tasks",
            "read_task",
            "create_tasks",
            "update_task",
            "start_task",
            "send_message",
            "list_threads",
            "read_thread",
            "list_epics",
            "create_epic",
        ],
        ThreadKind::Task { .. } | ThreadKind::Plain => &[
            "list_tasks",
            "read_task",
            "create_tasks",
            "update_task",
            "link_tasks",
            "send_message",
            "list_threads",
            "read_thread",
            "list_epics",
            "create_epic",
        ],
        ThreadKind::Side { .. } => &[
            "list_tasks",
            "read_task",
            "send_message",
            "list_threads",
            "read_thread",
        ],
        ThreadKind::SubAgent { .. } => &["list_tasks", "read_task"],
        ThreadKind::Projectless => &["send_message", "list_threads", "read_thread"],
    }
}

/// `board_defs`, filtered to what `thread` is offered.
pub(crate) fn board_defs_for(thread: &ThreadContext) -> Vec<Value> {
    let allowed = board_tools_for(thread);
    board_defs()
        .into_iter()
        .filter(|d| d["name"].as_str().is_some_and(|n| allowed.contains(&n)))
        .collect()
}

/// Why a thread of `kind` can't call the board tool `name`, or `None` if it
/// can. An agent may still call a tool it wasn't offered (a name it
/// remembers from an earlier list), so the call is checked too.
pub(crate) fn refusal(thread: &ThreadContext, name: &str) -> Option<String> {
    if board_tools_for(thread).contains(&name) {
        return None;
    }
    if matches!(thread.kind, ThreadKind::SubAgent { .. }) && name == "read_thread" {
        return Some(
            "`read_thread` can't be used by a sub-agent: you only work for the thread that spawned you. If you need another thread's context, say so in your reply.".into(),
        );
    }
    if matches!(thread.kind, ThreadKind::SubAgent { .. })
        && matches!(name, "send_message" | "list_threads")
    {
        return Some(format!(
            "`{name}` can't be used by a sub-agent: you only answer the thread that spawned you, and your final reply is what it gets. Put what you'd tell anyone else in that reply."
        ));
    }
    if !thread.has_project() {
        return Some(super::needs_project("board"));
    }
    Some(match &thread.kind {
        ThreadKind::Task { .. } | ThreadKind::Plain => format!(
            "`{name}` can only be used from the project thread, which starts tasks and hears back from them. Ask the project thread to start it with `send_message` to \"project\"."
        ),
        ThreadKind::SubAgent { .. } => format!(
            "`{name}` can't be used by a sub-agent: sub-agents only read the board (`list_tasks`, `read_task`). Put what you'd change in your result for the thread that spawned you."
        ),
        ThreadKind::Side { .. } => format!(
            "`{name}` can't be used from a side thread: side threads only read the board (`list_tasks`, `read_task`), so they never change it or the main thread's task. Tell the user what you'd change, to do from the main thread."
        ),
        ThreadKind::Project | ThreadKind::Projectless => format!("unknown board tool `{name}`"),
    })
}

fn project_root(state: &AppState, thread_id: &str) -> Result<String, String> {
    let root = commands::get_thread_root(state, thread_id)?.project_root;
    Ok(root.display().to_string())
}

fn str_arg<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key).and_then(Value::as_str)
}

/// `args.effort`, the reasoning effort, or `args.thinking`, what
/// `create_tasks` and `update_task` called it before.
pub(crate) fn effort_arg(args: &Value) -> Option<&Value> {
    args.get("effort").or_else(|| args.get("thinking"))
}

/// `args.task`, or the calling thread's own task.
fn resolve_task(
    state: &AppState,
    thread_id: &str,
    root: &str,
    args: &Value,
) -> Result<Task, String> {
    match str_arg(args, "task") {
        Some(reference) => db::find_task(&state.db, root, reference).ok_or_else(|| {
            match bare_number(reference) {
                Some(n) => format!(
                    "Write a task as \"Task {n}\", not `{reference}`: a bare or `#` number could be anything, or a PR."
                ),
                None => format!("No task `{reference}` on this board; list_tasks shows them."),
            }
        }),
        None => {
            let own = commands::top_level_thread_id(state, thread_id);
            // The one it was started for, or else the only one it works on.
            let linked = || {
                let thread = db::get_thread(&state.db, &own)?;
                match thread.linked_tasks.as_slice() {
                    [only] => db::get_task(&state.db, &only.id),
                    _ => None,
                }
            };
            let task = db::task_for_thread(&state.db, &own).or_else(linked);
            task.ok_or_else(|| {
                "This thread isn't a task's thread, so say which task (e.g. \"Task 12\")."
                    .into()
            })
        }
    }
}

/// The number in `12` or `#12`, which `db::parse_task_number` refuses, for
/// an error that says to write `Task 12`.
pub(crate) fn bare_number(reference: &str) -> Option<&str> {
    let r = reference.trim();
    let digits = r.strip_prefix('#').unwrap_or(r);
    (!digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())).then_some(digits)
}

/// An epic by title, created when it doesn't exist yet.
fn epic_named(ctx: &AppContext, root: &str, title: &str) -> Result<Epic, String> {
    let state = &ctx.state;
    if let Some(epic) = db::find_epic(&state.db, root, title) {
        return Ok(epic);
    }
    let epic = db::create_epic(
        &state.db,
        root,
        NewEpic {
            title: title.to_string(),
            ..Default::default()
        },
    )?;
    board::changed(ctx, &epic.project_id);
    Ok(epic)
}

fn epic_title(epics: &[Epic], id: Option<&str>) -> Option<String> {
    let id = id?;
    epics.iter().find(|e| e.id == id).map(|e| e.title.clone())
}

fn is_working(state: &AppState, task: &Task) -> bool {
    let threads = db::open_threads_of_task(&state.db, &task.id);
    threads
        .iter()
        .any(|id| crate::thread::is_generating(state, id))
}

/// One line per task: `Task 12 [in_progress] high · M · Epic — Title (working)`.
fn task_line(state: &AppState, task: &Task, epics: &[Epic]) -> String {
    let mut details = vec![task.priority.clone()];
    if let Some(size) = &task.size {
        details.push(size.to_uppercase());
    }
    if let Some(epic) = epic_title(epics, task.epic_id.as_deref()) {
        details.push(epic);
    }
    let thread = if is_working(state, task) {
        " (working)"
    } else if !db::open_threads_of_task(&state.db, &task.id).is_empty() {
        " (has a thread)"
    } else {
        ""
    };
    let status = if task.dropped {
        "dropped"
    } else {
        &task.status
    };
    let issue = task.issue_url.as_deref();
    let issue = issue.map_or(String::new(), |url| format!(" {url}"));
    format!(
        "{} [{status}] {} — {}{thread}{issue}",
        task.name(),
        details.join(" · "),
        task.title
    )
}

/// By column, each as on the board, but Done with the latest finished first:
/// a cut list then leaves out the oldest.
fn sort_for_list(tasks: &mut [Task]) {
    let order = |s: &str| db::TASK_STATUSES.iter().position(|x| *x == s);
    let finished = |t: &Task| Reverse((t.completed_at.unwrap_or(t.updated_at), t.number));
    tasks.sort_by(|a, b| {
        order(&a.status).cmp(&order(&b.status)).then_with(|| {
            if a.status == "done" {
                finished(a).cmp(&finished(b))
            } else {
                a.position.total_cmp(&b.position)
            }
        })
    });
}

fn list_tasks(state: &AppState, root: &str, args: &Value) -> Result<String, String> {
    let include_done = args
        .get("include_done")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let epics = db::list_epics(&state.db, root);
    let epic = match str_arg(args, "epic") {
        Some(title) => Some(
            db::find_epic(&state.db, root, title)
                .ok_or_else(|| format!("No epic `{title}`; list_epics shows them."))?,
        ),
        None => None,
    };
    let status = str_arg(args, "status");
    let mut tasks: Vec<Task> = db::list_tasks(&state.db, root, None)
        .into_iter()
        .filter(|t| status.is_none_or(|s| t.status == s))
        .filter(|t| include_done || status == Some("done") || t.status != "done")
        .filter(|t| {
            epic.as_ref()
                .is_none_or(|e| t.epic_id.as_deref() == Some(&e.id))
        })
        .collect();
    sort_for_list(&mut tasks);
    // The user put those aside, so they aren't on the board.
    let is_parked = |t: &Task| {
        let of = |e: &&Epic| t.epic_id.as_deref() == Some(&e.id);
        epic.is_none() && t.status != "done" && epics.iter().find(of).is_some_and(|e| e.archived)
    };
    let (parked, tasks): (Vec<Task>, Vec<Task>) = tasks.into_iter().partition(is_parked);
    let total = tasks.len();
    let offset = uint_arg(args, "offset").unwrap_or(1).max(1);
    let limit = uint_arg(args, "limit")
        .unwrap_or(DEFAULT_LISTED)
        .clamp(1, MAX_LISTED);
    let page = tasks.iter().skip(offset - 1).take(limit);
    let mut lines: Vec<String> = page.map(|t| task_line(state, t, &epics)).collect();
    let end = offset - 1 + lines.len();
    let past_end = total > 0 && lines.is_empty();
    if past_end {
        let match_ = if total == 1 {
            "task matches"
        } else {
            "tasks match"
        };
        lines.push(format!(
            "Only {total} {match_}; offset {offset} is beyond the end."
        ));
    }
    if !parked.is_empty() {
        lines.push(format!(
            "({} more in parked epics, which `list_epics` shows)",
            parked.len()
        ));
    }
    if lines.is_empty() {
        return Ok("No tasks match.".into());
    }
    let mut out = lines.join("\n");
    if !past_end && end < total {
        out.push_str(&format!(
            "\n\n[showing tasks {offset}-{end} of {total}; call list_tasks again with offset={} for the next ones]",
            end + 1
        ));
    } else if !past_end && offset > 1 && total > 0 {
        out.push_str(&format!("\n\n[showing tasks {offset}-{end} of {total}]"));
    }
    Ok(out)
}

fn read_task(
    state: &AppState,
    thread_id: &str,
    root: &str,
    args: &Value,
) -> Result<String, String> {
    Ok(describe(
        state,
        &resolve_task(state, thread_id, root, args)?,
    ))
}

/// A task in full, as an agent reads it.
pub(crate) fn describe(state: &AppState, task: &Task) -> String {
    let root = db::project_root_for_id(&state.db, &task.project_id).unwrap_or_default();
    let epics = db::list_epics(&state.db, &root);
    let mut out = format!(
        "{}: {}\nStatus: {}\nPriority: {}\nSize: {}\nEpic: {}\n",
        task.name(),
        task.title,
        if task.dropped {
            "done (dropped)"
        } else {
            &task.status
        },
        task.priority,
        task.size
            .as_deref()
            .map_or("unsized".into(), str::to_uppercase),
        epic_title(&epics, task.epic_id.as_deref()).unwrap_or_else(|| "none".into()),
    );
    for (what, url) in [
        ("Issue", &task.issue_url),
        ("Pull request", &task.pull_request_url),
    ] {
        if let Some(url) = url {
            out.push_str(&format!("{what}: {url}\n"));
        }
    }
    let agent = &task.agent;
    if !agent.is_empty() {
        let parts: Vec<String> = [
            agent.backend_id.as_deref().map(|b| format!("agent {b}")),
            agent.model.as_deref().map(|m| format!("model {m}")),
            agent.effort.as_deref().map(|t| format!("effort {t}")),
            agent
                .permission_mode
                .as_deref()
                .map(|p| format!("permission {p}")),
            agent.agent_mode.as_deref().map(|m| format!("mode {m}")),
        ]
        .into_iter()
        .flatten()
        .collect();
        out.push_str(&format!("Starts with: {}\n", parts.join(", ")));
    }
    let threads = db::threads_on_board(&state.db, &task.project_id, Some(&task.id));
    let threads = threads.get(&task.id).map_or(&[][..], Vec::as_slice);
    if threads.is_empty() {
        out.push_str("Threads: none\n");
    }
    for thread in threads {
        let is = if thread.is_done {
            "done"
        } else if crate::thread::is_generating(state, &thread.id) {
            "working"
        } else {
            "idle"
        };
        let title = thread.title.as_deref().unwrap_or("Untitled");
        out.push_str(&format!(
            "Thread `{}` \"{title}\": {is}\n",
            messaging::handle(&thread.id)
        ));
    }
    if !task.description.trim().is_empty() {
        out.push('\n');
        out.push_str(task.description.trim());
    }
    out
}

/// A backend's id from what an agent named it by: its id or its label.
fn backend_named(state: &AppState, agent: &str) -> Result<String, String> {
    let backends = state.backends.lock().unwrap();
    backends
        .backends
        .iter()
        .find(|b| b.id == agent || b.label.eq_ignore_ascii_case(agent))
        .map(|b| b.id.clone())
        .ok_or_else(|| format!("No agent `{agent}`; list_agent_options shows the configured ones."))
}

/// The task's saved model, effort and permission overrides.
fn agent_args(args: &Value) -> Result<Option<AgentDefaults>, String> {
    if args.get("agent").is_some() {
        return Err(
            "Choose an agent when calling `start_task`; task tools cannot save an agent selection."
                .into(),
        );
    }
    let keys = ["model", "effort", "thinking", "permission", "agent_mode"];
    if !keys.iter().any(|k| args.get(k).is_some()) {
        return Ok(None);
    }
    Ok(Some(AgentDefaults {
        backend_id: None,
        model_backend_id: None,
        model: str_arg(args, "model").map(str::to_string),
        effort: effort_arg(args).and_then(Value::as_str).map(str::to_string),
        permission_mode: str_arg(args, "permission").map(str::to_string),
        agent_mode: str_arg(args, "agent_mode").map(str::to_string),
    }))
}

fn permission_arg(args: &Value) -> Result<Option<String>, String> {
    let Some(value) = args.get("permission") else {
        return Ok(None);
    };
    let value = value
        .as_str()
        .ok_or("`permission` must be `ask-first`, `auto-review` or `full-access`.")?;
    crate::tools::PermissionLevel::parse(value)
        .map(|level| Some(level.id().to_string()))
        .ok_or_else(|| {
            format!(
                "Unknown permission `{value}`; use `ask-first`, `auto-review` or `full-access`."
            )
        })
}

fn create_tasks(ctx: &AppContext, root: &str, args: &Value) -> Result<String, String> {
    let items = args
        .get("tasks")
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty())
        .ok_or("`tasks` must be a non-empty array")?;
    let mut created: Vec<String> = Vec::new();
    for item in items {
        // Those before it are on the board already.
        match create_one(ctx, root, item) {
            Ok(task) => created.push(format!("{}: {}", task.name(), task.title)),
            Err(why) if created.is_empty() => return Err(why),
            Err(why) => {
                let title = str_arg(item, "title").unwrap_or_default();
                return Err(format!(
                    "Created:\n{}\n\nThen stopped at \"{title}\": {why}",
                    created.join("\n")
                ));
            }
        }
    }
    Ok(format!("Created:\n{}", created.join("\n")))
}

fn create_one(ctx: &AppContext, root: &str, item: &Value) -> Result<Task, String> {
    let epic_id = match str_arg(item, "epic") {
        Some(title) => Some(epic_named(ctx, root, title)?.id),
        None => None,
    };
    let task = db::create_task(
        &ctx.state.db,
        root,
        NewTask {
            id: None,
            title: str_arg(item, "title").unwrap_or_default().to_string(),
            description: str_arg(item, "description").unwrap_or_default().to_string(),
            status: str_arg(item, "status").map(str::to_string),
            priority: str_arg(item, "priority").map(str::to_string),
            size: str_arg(item, "size").map(str::to_string),
            epic_id,
            agent: agent_args(item)?.unwrap_or_default(),
            label: str_arg(item, "id").map(str::to_string),
            issue_url: str_arg(item, "issue_url").map(str::to_string),
            pull_request_url: str_arg(item, "pull_request_url").map(str::to_string),
        },
    )?;
    board::changed(ctx, &task.project_id);
    Ok(task)
}

/// A text that `null` clears.
fn patch_arg(args: &Value, key: &str) -> Result<Option<Option<String>>, String> {
    match args.get(key) {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::String(text)) => Ok(Some(Some(text.clone()))),
        Some(_) => Err(format!("`{key}` must be text or null")),
    }
}

/// The tasks in `args[key]`, by their IDs or numbers.
fn tasks_arg(state: &AppState, root: &str, args: &Value, key: &str) -> Result<Vec<Task>, String> {
    let Some(value) = args.get(key) else {
        return Ok(vec![]);
    };
    let references = value
        .as_array()
        .ok_or(format!("`{key}` must be an array"))?;
    let find = |reference: &Value| {
        // What the other tools take as `task`.
        resolve_task(
            state,
            "",
            root,
            &json!({ "task": reference.as_str().unwrap_or_default() }),
        )
    };
    references.iter().map(find).collect()
}

fn link_tasks(
    ctx: &AppContext,
    thread_id: &str,
    root: &str,
    args: &Value,
) -> Result<String, String> {
    let state = &ctx.state;
    let ids = |key| -> Result<Vec<String>, String> {
        let tasks = tasks_arg(state, root, args, key)?;
        Ok(tasks.into_iter().map(|t| t.id).collect())
    };
    db::link_tasks(&state.db, thread_id, &ids("tasks")?, &ids("unlink")?)?;
    crate::thread::list::changed(ctx, thread_id);
    board::links_changed(ctx, thread_id);
    let thread = db::get_thread(&state.db, thread_id).ok_or("this thread is gone")?;
    if thread.linked_tasks.is_empty() {
        return Ok("This thread has no linked tasks.".into());
    }
    let line = |t: &ai_leash_protocol::threads::LinkedTask| {
        let name = t.label.clone().unwrap_or_else(|| db::task_label(t.number));
        format!("{name}: {}", t.title)
    };
    let lines: Vec<String> = thread.linked_tasks.iter().map(line).collect();
    Ok(format!("This thread's tasks:\n{}", lines.join("\n")))
}

/// Why an agent can't move a task to Done, which the user still can.
fn not_done(task: &db::Task, unfinished: lifecycle::Unfinished) -> String {
    let mut lost = unfinished.changes.uncommitted;
    lost.extend(unfinished.changes.unmerged_commits);
    let mut why = Vec::new();
    if !lost.is_empty() {
        why.push(format!(
            "Its worktree still has work that isn't merged anywhere, and Done removes the \
             worktree. Commit and merge it:\n{}",
            lost.join("\n")
        ));
    }
    if !unfinished.to_clean_up.is_empty() {
        let clean_up = "A thread this would close left something to clean up. Ask it to clean up \
                        with `send_message`: it calls `set_needs_cleanup` with false after.";
        why.push(clean_up.into());
    }
    format!(
        "Didn't move {} to Done.\n\n{}\n\nOr ask the user to move it to Done themselves \
         (they'll be asked to confirm).",
        task.name(),
        why.join("\n\n")
    )
}

async fn update_task(
    ctx: &AppContext,
    thread_id: &str,
    root: &str,
    args: &Value,
) -> Result<String, String> {
    let state = &ctx.state;
    let task = resolve_task(state, thread_id, root, args)?;
    let epic_id = match args.get("epic") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(title)) => Some(Some(epic_named(ctx, root, title)?.id)),
        Some(_) => return Err("`epic` must be an epic title or null".into()),
    };
    let size = match args.get("size") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(size)) => Some(Some(size.clone())),
        Some(_) => return Err("`size` must be a size or null".into()),
    };
    let status = str_arg(args, "status");
    // Done goes through finishing, which removes the worktree.
    let to_done = status == Some("done") && task.status != "done";
    let dropped = args.get("dropped").and_then(Value::as_bool) == Some(true);
    if dropped && !to_done {
        return Err("`dropped` goes with status `done`, for a task that isn't done yet.".into());
    }
    let mut agent = agent_args(args)?;
    if let Some(agent) = &mut agent {
        agent.model_backend_id = task.agent.model_backend_id.clone();
        if args.get("model").is_none() {
            agent.model = task.agent.model.clone();
        }
        if effort_arg(args).is_none() {
            agent.effort = task.agent.effort.clone();
        }
        if args.get("permission").is_none() {
            agent.permission_mode = task.agent.permission_mode.clone();
        }
        if args.get("agent_mode").is_none() {
            agent.agent_mode = task.agent.agent_mode.clone();
        }
    }
    let patch = TaskPatch {
        title: str_arg(args, "title").map(str::to_string),
        description: str_arg(args, "description").map(str::to_string),
        status: status.filter(|_| !to_done).map(str::to_string),
        priority: str_arg(args, "priority").map(str::to_string),
        size,
        epic_id,
        agent,
        label: patch_arg(args, "id")?,
        issue_url: patch_arg(args, "issue_url")?,
        pull_request_url: patch_arg(args, "pull_request_url")?,
    };
    let is_renamed = patch.title.is_some() || patch.label.is_some();
    let mut task = db::update_task(&state.db, &task.id, patch)?;
    board::changed(ctx, &task.project_id);
    if is_renamed {
        board::threads_changed(ctx, &db::threads_of_task(&state.db, &task.id));
    }
    if to_done {
        let own = commands::top_level_thread_id(state, thread_id);
        let place = db::DonePlace {
            dropped,
            ..Default::default()
        };
        // Nobody is asked about a worktree that was picked: it's as it's set.
        match lifecycle::finish(ctx, &task.id, place, false, Some(&own), None).await? {
            lifecycle::FinishOutcome::AsksWorktree(_) => {}
            lifecycle::FinishOutcome::Done { task: done } => task = *done,
            lifecycle::FinishOutcome::NeedsConfirmation(unfinished) => {
                return Err(not_done(&task, unfinished));
            }
        }
    }
    let epics = db::list_epics(&state.db, root);
    Ok(format!("Updated: {}", task_line(state, &task, &epics)))
}

fn start_task(
    ctx: &AppContext,
    thread_id: &str,
    root: &str,
    args: &Value,
) -> Result<String, String> {
    let state = &ctx.state;
    let task = resolve_task(state, thread_id, root, args)?;
    let backend_id = str_arg(args, "agent")
        .map(|a| backend_named(state, a))
        .transpose()?;
    let permission_level = permission_arg(args)?;
    let caller = commands::top_level_thread_id(state, thread_id);
    let from_project_thread = db::list_all_threads(&state.db)
        .iter()
        .any(|c| c.id == caller && c.role.as_deref() == Some("project"));
    lifecycle::start(
        ctx,
        &task.id,
        lifecycle::StartOptions {
            backend_id,
            model: str_arg(args, "model").map(str::to_string),
            effort: effort_arg(args).and_then(Value::as_str).map(str::to_string),
            agent_mode: str_arg(args, "agent_mode").map(str::to_string),
            permission_level,
            by_project_thread: from_project_thread,
        },
    )?;
    Ok(format!(
        "Started {} ({}): it has its own thread now and is working on it. It reports back with send_message when it's done or needs you; nothing it says reaches you otherwise.",
        task.name(), task.title
    ))
}

fn list_epics(state: &AppState, root: &str) -> Result<String, String> {
    let epics = db::list_epics(&state.db, root);
    if epics.is_empty() {
        return Ok("No epics yet.".into());
    }
    Ok(epics
        .iter()
        .map(|e| {
            let state = match e {
                e if e.archived => " (parked)",
                e if e.open_count == 0 && e.done_count + e.dropped_count > 0 => " (finished)",
                _ => "",
            };
            format!("{}{state} — {} open", e.title, e.open_count)
        })
        .collect::<Vec<_>>()
        .join("\n"))
}

fn create_epic(ctx: &AppContext, root: &str, args: &Value) -> Result<String, String> {
    let state = &ctx.state;
    let epic = db::create_epic(
        &state.db,
        root,
        NewEpic {
            title: str_arg(args, "title").unwrap_or_default().to_string(),
            description: str_arg(args, "description").unwrap_or_default().to_string(),
            color: None,
        },
    )?;
    board::changed(ctx, &epic.project_id);
    Ok(format!("Created epic {}.", epic.title))
}

pub(crate) async fn execute(
    ctx: &AppContext,
    thread_id: &str,
    name: &str,
    args: &Value,
) -> Result<String, String> {
    let state = &ctx.state;
    let root = project_root(state, thread_id)?;
    // Only the kind matters here, so the backend is a placeholder.
    let thread = ThreadContext::load(
        &state.db,
        thread_id,
        std::path::Path::new(&root),
        BackendKind::Native,
    );
    if let Some(why) = refusal(&thread, name) {
        return Err(why);
    }
    match name {
        "list_tasks" => list_tasks(state, &root, args),
        "read_task" => read_task(state, thread_id, &root, args),
        "create_tasks" => create_tasks(ctx, &root, args),
        "update_task" => update_task(ctx, thread_id, &root, args).await,
        "link_tasks" => link_tasks(ctx, thread_id, &root, args),
        "start_task" => start_task(ctx, thread_id, &root, args),
        "list_threads" => messaging::list_threads(state, thread_id, str_arg(args, "scope")),
        "read_thread" => read_thread::read_thread(state, thread_id, args),
        "send_message" => messaging::send_message(
            ctx,
            thread_id,
            str_arg(args, "to").ok_or("missing `to`")?,
            str_arg(args, "message").ok_or("missing `message`")?,
        ),
        "list_epics" => list_epics(state, &root),
        "create_epic" => create_epic(ctx, &root, args),
        other => Err(format!("unknown board tool `{other}`")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;

    #[test]
    fn every_definition_is_handled() {
        let names: Vec<String> = board_defs()
            .iter()
            .map(|d| d["name"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(names, BOARD_TOOLS);
    }

    #[test]
    fn task_settings_do_not_choose_a_backend_and_start_accepts_overrides() {
        let saved = agent_args(&json!({
            "model": "model-x",
            "effort": "high",
            "permission": "full-access"
        }))
        .unwrap()
        .unwrap();
        assert_eq!(saved.backend_id, None);
        assert_eq!(saved.model.as_deref(), Some("model-x"));
        assert_eq!(
            agent_args(&json!({"agent": "Ollama"})).unwrap_err(),
            "Choose an agent when calling `start_task`; task tools cannot save an agent selection."
        );

        assert_eq!(
            permission_arg(&json!({"permission": "ask-first"}))
                .unwrap()
                .as_deref(),
            Some("ask-first")
        );
        assert_eq!(
            permission_arg(&json!({"permission": "full-access"}))
                .unwrap()
                .as_deref(),
            Some("full-access")
        );
        assert!(permission_arg(&json!({"permission": "bypass"})).is_err());
        assert!(permission_arg(&json!({"permission": 1})).is_err());

        let definitions = board_defs();
        let start = definitions
            .iter()
            .find(|d| d["name"] == "start_task")
            .unwrap();
        let properties = start["parameters"]["properties"].as_object().unwrap();
        for field in ["agent", "model", "effort", "permission", "agent_mode"] {
            assert!(properties.contains_key(field), "missing {field}");
        }
        assert_eq!(start["parameters"]["required"], json!(["task"]));
        let update = definitions
            .iter()
            .find(|d| d["name"] == "update_task")
            .unwrap();
        assert!(update["parameters"]["properties"].get("agent").is_none());
        let create = definitions
            .iter()
            .find(|d| d["name"] == "create_tasks")
            .unwrap();
        assert!(
            create["parameters"]["properties"]["tasks"]["items"]["properties"]
                .get("agent")
                .is_none()
        );
    }

    fn task() -> ThreadKind {
        ThreadKind::Task {
            name: "Task 1".into(),
            title: "t".into(),
            started_by_project: false,
        }
    }

    fn ctx(kind: &ThreadKind) -> ThreadContext {
        ThreadContext {
            kind: kind.clone(),
            backend: BackendKind::Native,
            project_name: "demo".into(),
            project_root: "/proj/demo".into(),
            in_worktree: false,
            elsewhere: false,
            file_tools: false,
        }
    }

    fn names(kind: &ThreadKind) -> Vec<String> {
        board_defs_for(&ctx(kind))
            .iter()
            .map(|d| d["name"].as_str().unwrap().to_string())
            .collect()
    }

    #[test]
    fn each_kind_gets_its_board_tools() {
        let mut all_but_link_tasks = BOARD_TOOLS.to_vec();
        all_but_link_tasks.retain(|name| *name != "link_tasks");
        assert_eq!(names(&ThreadKind::Project), all_but_link_tasks);
        let all_but_start_task = [
            "list_tasks",
            "read_task",
            "create_tasks",
            "update_task",
            "link_tasks",
            "send_message",
            "list_threads",
            "read_thread",
            "list_epics",
            "create_epic",
        ];
        assert_eq!(names(&ThreadKind::Plain), all_but_start_task);
        assert_eq!(names(&task()), all_but_start_task);
        let sub = ThreadKind::SubAgent { owner: "p".into() };
        assert_eq!(names(&sub), ["list_tasks", "read_task"]);
        let side = ThreadKind::Side {
            main: "m".into(),
            main_label: "a thread".into(),
        };
        assert_eq!(
            names(&side),
            [
                "list_tasks",
                "read_task",
                "send_message",
                "list_threads",
                "read_thread"
            ]
        );
    }

    #[test]
    fn refused_calls_say_who_can_make_them() {
        assert_eq!(refusal(&ctx(&ThreadKind::Project), "start_task"), None);
        assert_eq!(refusal(&ctx(&task()), "update_task"), None);
        for kind in [task(), ThreadKind::Plain] {
            let why = refusal(&ctx(&kind), "start_task").unwrap();
            assert!(
                why.contains("can only be used from the project thread"),
                "{why}"
            );
            assert!(why.contains("`send_message` to \"project\""), "{why}");
        }
        let sub = ThreadKind::SubAgent { owner: "p".into() };
        assert_eq!(refusal(&ctx(&sub), "read_task"), None);
        let why = refusal(&ctx(&sub), "create_tasks").unwrap();
        assert!(
            why.contains("`create_tasks` can't be used by a sub-agent"),
            "{why}"
        );
        assert!(why.contains("the thread that spawned you"), "{why}");
        let why = refusal(&ctx(&sub), "read_thread").unwrap();
        assert!(
            why.contains("`read_thread` can't be used by a sub-agent"),
            "{why}"
        );
    }

    #[test]
    fn a_projectless_thread_has_no_board() {
        let sub = ThreadKind::SubAgent { owner: "p".into() };
        for kind in [ThreadKind::Projectless, sub.clone()] {
            let loose = ThreadContext {
                project_name: String::new(),
                project_root: String::new(),
                ..ctx(&kind)
            };
            // Only messaging, and not for a sub-agent.
            let expected: &[&str] = if kind == sub {
                &[]
            } else {
                &["send_message", "list_threads", "read_thread"]
            };
            assert_eq!(board_tools_for(&loose), expected, "{kind:?}");
            let why = refusal(&loose, "list_tasks").unwrap();
            assert!(
                why.contains("isn't in a project, so it has no board"),
                "{why}"
            );
            assert!(why.contains("`attach_to_project`"), "{why}");
        }
    }

    /// `count` tasks in `status`, titled `<status> 1`, `<status> 2`, …
    fn add(state: &AppState, status: &str, count: usize, epic_id: Option<&str>) -> Vec<Task> {
        (1..=count)
            .map(|n| {
                let new = NewTask {
                    title: format!("{status} {n}"),
                    status: Some(status.into()),
                    epic_id: epic_id.map(str::to_string),
                    ..Default::default()
                };
                db::create_task(&state.db, "/proj", new).unwrap()
            })
            .collect()
    }

    fn list(state: &AppState, args: Value) -> String {
        list_tasks(state, "/proj", &args).unwrap()
    }

    /// The titles listed, in order.
    fn titles(list: &str) -> Vec<&str> {
        let tasks = list.lines().filter(|l| l.starts_with("Task "));
        tasks.filter_map(|l| Some(l.split_once(" — ")?.1)).collect()
    }

    #[test]
    fn a_list_that_fits_has_only_its_tasks() {
        let test = test_context();
        let state = &test.ctx.state;
        assert_eq!(list(state, json!({})), "No tasks match.");
        assert_eq!(list(state, json!({ "offset": 9 })), "No tasks match.");
        add(state, "todo", 2, None);
        add(state, "backlog", 1, None);
        let all = "Task 3 [backlog] medium — backlog 1\n\
                   Task 1 [todo] medium — todo 1\n\
                   Task 2 [todo] medium — todo 2";
        assert_eq!(list(state, json!({})), all);
        assert_eq!(list(state, json!({ "offset": 1, "limit": 3 })), all);
        add(state, "review", 47, None);
        let fifty = list(state, json!({}));
        assert_eq!(fifty.lines().count(), 50);
        assert!(!fifty.contains("[showing"), "{fifty}");
    }

    #[test]
    fn a_long_list_is_cut_and_says_how_to_go_on() {
        let test = test_context();
        let state = &test.ctx.state;
        add(state, "todo", 60, None);

        let first = list(state, json!({}));
        assert_eq!(titles(&first).len(), 50);
        assert!(
            first.ends_with("— todo 50\n\n[showing tasks 1-50 of 60; call list_tasks again with offset=51 for the next ones]"),
            "{first}"
        );

        let next = list(state, json!({ "offset": 51 }));
        assert_eq!(titles(&next).len(), 10);
        assert_eq!(titles(&next)[0], "todo 51");
        assert!(next.ends_with("— todo 60\n\n[showing tasks 51-60 of 60]"));

        assert_eq!(
            list(state, json!({ "offset": 61 })),
            "Only 60 tasks match; offset 61 is beyond the end."
        );
        assert_eq!(
            list(state, json!({ "offset": u64::MAX })),
            format!(
                "Only 60 tasks match; offset {} is beyond the end.",
                u64::MAX
            )
        );
    }

    #[test]
    fn a_lists_limit_and_offset_are_clamped() {
        let test = test_context();
        let state = &test.ctx.state;
        add(state, "todo", 205, None);
        let count = |args: Value| titles(&list(state, args)).len();
        assert_eq!(count(json!({ "limit": 1000 })), 200);
        assert_eq!(count(json!({ "limit": 0 })), 1);
        assert_eq!(count(json!({ "limit": "3" })), 3);
        assert_eq!(
            list(state, json!({ "offset": 0 })),
            list(state, json!({ "offset": 1 }))
        );
    }

    #[test]
    fn a_list_is_filtered_before_its_cut() {
        let test = test_context();
        let state = &test.ctx.state;
        let new_epic = |title: &str| {
            let new = NewEpic {
                title: title.into(),
                ..Default::default()
            };
            db::create_epic(&state.db, "/proj", new).unwrap()
        };
        let (kept, parked) = (new_epic("Kept"), new_epic("Parked"));
        let park = db::EpicPatch {
            archived: Some(true),
            ..Default::default()
        };
        db::update_epic(&state.db, &parked.id, park).unwrap();
        add(state, "todo", 3, None);
        add(state, "review", 4, Some(&kept.id));
        add(state, "backlog", 5, Some(&parked.id));
        add(state, "done", 6, None);

        let shows = |args: Value, line: &str| {
            let list = list(state, args);
            assert!(list.contains(line), "{list}");
        };
        let note = "(5 more in parked epics, which `list_epics` shows)";
        shows(json!({ "limit": 2 }), "[showing tasks 1-2 of 7;");
        // Every page has the note, with all that are parked.
        shows(json!({ "limit": 2 }), note);
        shows(json!({ "limit": 2, "offset": 7 }), note);
        shows(json!({ "limit": 2, "offset": 8 }), note);
        shows(json!({ "limit": 2, "include_done": true }), "1-2 of 13;");
        shows(json!({ "limit": 2, "status": "todo" }), "1-2 of 3;");
        shows(json!({ "limit": 2, "status": "done" }), "1-2 of 6;");
        shows(json!({ "limit": 2, "epic": "Kept" }), "1-2 of 4;");
        shows(json!({ "limit": 2, "epic": "Parked" }), "1-2 of 5;");
    }

    #[test]
    fn done_tasks_are_listed_last_and_latest_first() {
        let test = test_context();
        let state = &test.ctx.state;
        add(state, "done", 4, None);
        add(state, "todo", 2, None);
        let all = list(state, json!({ "include_done": true }));
        assert_eq!(titles(&all)[..2], ["todo 1", "todo 2"]);

        let mut tasks = db::list_tasks(&state.db, "/proj", None);
        for task in &mut tasks {
            task.completed_at = match task.title.as_str() {
                "done 1" => Some(20),
                "done 2" => Some(30),
                "done 3" | "done 4" => Some(10),
                _ => None,
            };
        }
        sort_for_list(&mut tasks);
        let order: Vec<&str> = tasks.iter().map(|t| t.title.as_str()).collect();
        assert_eq!(
            order,
            ["todo 1", "todo 2", "done 2", "done 1", "done 4", "done 3"]
        );
    }
}
