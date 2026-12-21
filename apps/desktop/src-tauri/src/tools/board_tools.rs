//! The project board as tools, so an agent can plan and track work by
//! chatting: list, read, create and update tasks, start them, and manage
//! epics. Offered natively and over the MCP bridge, but not all of them to
//! every chat: `board_tools_for` picks them by chat kind, and `refusal`
//! turns down a call to one the chat wasn't offered.
//!
//! Tasks are named the way people name them — `Task 12` — and a task's own chat
//! can leave the task out entirely: `update_task` and `read_task` default to
//! the task the calling conversation was started for.

use crate::board::{emit_board_changed, lifecycle, messaging, read_chat};
use crate::chat_context::{AgentBackend, ChatContext, ChatKind};
use crate::commands;
use crate::db::{self, AgentDefaults, Epic, NewEpic, NewTask, Task, TaskPatch};
use crate::state::AppState;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

pub(crate) fn board_defs() -> Vec<Value> {
    let status = json!({ "type": "string", "enum": db::TASK_STATUSES });
    let priority = json!({ "type": "string", "enum": db::TASK_PRIORITIES });
    let mut sizes: Vec<Value> = db::TASK_EFFORTS.iter().map(|e| json!(e)).collect();
    sizes.push(Value::Null);
    let effort = json!({
        "type": ["string", "null"],
        "enum": sizes,
        "description": "T-shirt size of the work; null clears it"
    });
    vec![
        json!({
            "name": "list_tasks",
            "description": "List the tasks on this project's board (its Kanban board), one line each: number, status, priority, effort, epic, title, and whether its chat is working. Done tasks are left out unless `include_done` is set.",
            "parameters": {
                "type": "object",
                "properties": {
                    "status": status.clone(),
                    "epic": { "type": "string", "description": "Only tasks in this epic (its title)" },
                    "include_done": { "type": "boolean" }
                },
                "required": []
            }
        }),
        json!({
            "name": "read_task",
            "description": "Read one task in full: description, status, priority, effort, epic, and its chat. Omit `task` to read the task this conversation was started for.",
            "parameters": {
                "type": "object",
                "properties": {
                    "task": { "type": "string", "description": "The task's number, e.g. \"Task 12\"" }
                },
                "required": []
            }
        }),
        json!({
            "name": "create_tasks",
            "description": "Add one or more tasks to this project's board. Use it to break work down into tasks the user can see, prioritise and start. New tasks go to Todo unless `status` says otherwise. Each can set a model, thinking level and permission for its chat; omit them to use Settings > Chat > Task chat values.",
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
                                "effort": { "type": "string", "enum": db::TASK_EFFORTS, "description": "T-shirt size of the work" },
                                "model": { "type": "string", "description": "A model id offered by the task chat agent from Settings" },
                                "thinking": { "type": "string", "description": "A reasoning effort offered by the task chat agent from Settings" },
                                "permission": { "type": "string", "enum": ["ask-first", "auto-review", "full-access"], "description": "AI Leash's own tools' permission level: ask-first asks before every action, auto-review runs file edits in the project and asks about the rest, full-access never asks" },
                                "agent_mode": { "type": "string", "description": "For agents with their own modes: one of those modes" },
                                "epic": { "type": "string", "description": "Epic title to group it under; created if it doesn't exist yet" }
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
            "description": "Change a task: any of its title, description, status, priority, effort, epic, model, thinking level or permission. Omit `task` to update the task this conversation was started for — e.g. set status \"review\" when your work on it is finished. Setting status \"done\" removes the task's worktree, so it fails if that has uncommitted changes or unmerged commits; leave Done to the user unless they asked.",
            "parameters": {
                "type": "object",
                "properties": {
                    "task": { "type": "string", "description": "The task's number, e.g. \"Task 12\"" },
                    "title": { "type": "string" },
                    "description": { "type": "string" },
                    "status": status,
                    "priority": priority,
                    "effort": effort,
                    "epic": { "type": ["string", "null"], "description": "Epic title (created if new); null removes it from its epic" },
                    "model": { "type": "string", "description": "Model override for the task chat agent from Settings" },
                    "thinking": { "type": "string", "description": "Reasoning effort override" },
                    "permission": { "type": "string", "enum": ["ask-first", "auto-review", "full-access"] },
                    "agent_mode": { "type": "string" }
                },
                "required": []
            }
        }),
        json!({
            "name": "start_task",
            "description": "Start a task: it gets a chat of its own (in a new git worktree, in a git project) which immediately starts working on it, and moves to In progress. Its updates come back to you. Optional agent, model, effort, permission and agent_mode arguments override the task's saved settings and Settings > Chat > Task chat values. Omit them to inherit those values. Call list_agent_options first for valid agent, model, effort and mode values.",
            "parameters": {
                "type": "object",
                "properties": {
                    "task": { "type": "string", "description": "The task's number, e.g. \"Task 12\"" },
                    "agent": { "type": "string", "description": "Which agent runs it: a backend's id or label from list_agent_options" },
                    "model": { "type": "string", "description": "A model id that agent offers" },
                    "effort": { "type": "string", "description": "A reasoning effort that agent offers" },
                    "permission": { "type": "string", "enum": ["ask-first", "auto-review", "full-access"], "description": "AI Leash's own tools' permission level: ask-first asks before every action, auto-review runs file edits in the project and asks about the rest, full-access never asks" },
                    "agent_mode": { "type": "string", "description": "A mode offered by the selected agent" }
                },
                "required": ["task"]
            }
        }),
        json!({
            "name": "send_message",
            "description": "Message another chat, which is woken up to act on it. Nothing is forwarded between chats on its own: the other chat only hears what you send, and you only hear back if it sends you something, so when a message from another chat asks for something, answer it with send_message, since your reply in this chat only reaches the user. Address it as \"project\" (your project chat), a task's number (\"Task 12\") for a started task's chat in your project, \"parent\" from a side chat (the chat it was opened from), or a handle or exact title from list_chats. A handle reaches any chat list_chats shows, in any scope, so a chat in another project or without one is addressed by its handle; titles only match chats in your own project and your side chats. Make the message self-contained, and don't repeat it in your own reply.",
            "parameters": {
                "type": "object",
                "properties": {
                    "to": { "type": "string", "description": "\"project\", a task's number (\"Task 12\"), \"parent\", a chat's handle from list_chats (any scope), or an exact title from your own project's chats" },
                    "message": { "type": "string", "description": "What to tell them, self-contained" }
                },
                "required": ["to", "message"]
            }
        }),
        json!({
            "name": "list_chats",
            "description": "List chats you can message with send_message: their handles, titles, project when it isn't yours, and what to pass as `to`. Lists one scope at a time: your current project's chats by default (without a project: the other chats without one). To link a chat in a reply, write @chat:<handle> as plain text, not in backticks: the app shows it as a chip.",
            "parameters": {
                "type": "object",
                "properties": {
                    "scope": { "type": "string", "description": "Which chats: \"project\" (the default) for your current project's, \"no_project\" for chats without a project, \"side\" for your own side chats, or another project's name or root path for that project's chats" }
                },
                "required": []
            }
        }),
        json!({
            "name": "read_chat",
            "description": "Read another chat's transcript: a header with its title, kind (project, task, side, sub-agent or plain chat), project, task status and last activity, then its messages: the user's, the agent's, and messages and notes from other chats, with each tool call summarised to one line (tool outputs and thinking are left out). Name the chat the way send_message's `to` does: \"project\", a task's number (\"Task 12\"), \"parent\" from a side chat, or a handle or exact title from list_chats; a handle reaches a chat in any project. A sub-agent's handle or id (from a reference the user dropped in) reads it too, though only its parent can message it, with message_sub_agent. Use it for another chat's context, not to check on a chat you just messaged: it answers with send_message. For long transcripts, page with offset/limit.",
            "parameters": {
                "type": "object",
                "properties": {
                    "chat": { "type": "string", "description": "\"project\", a task's number (\"Task 12\"), \"parent\", a chat's handle from list_chats (any scope) or a sub-agent's, or an exact title from your own project's chats" },
                    "offset": { "type": "integer", "description": "1-based line of the transcript to start reading from. Omit to start at line 1." },
                    "limit": { "type": "integer", "description": "Maximum number of transcript lines to return. Defaults to 2000." }
                },
                "required": ["chat"]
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
    "start_task",
    "send_message",
    "list_chats",
    "read_chat",
    "list_epics",
    "create_epic",
];

/// The board tools a chat of this kind is offered, with messaging
/// (`send_message`, `list_chats`, `read_chat`), which every chat but a
/// sub-agent gets, project or not. Only the project chat starts tasks: a
/// task chat it starts reports back to it, and any other chat asks it to.
/// A side chat only
/// reads the board, so it leaves its main chat's task as it is; a sub-agent
/// only reads it too, and only answers the chat that spawned it.
pub(crate) fn board_tools_for(chat: &ChatContext) -> &'static [&'static str] {
    // No project, no board: a projectless chat and its side chats can only
    // message other chats.
    if !chat.has_project() {
        return match &chat.kind {
            ChatKind::SubAgent { .. } => &[],
            _ => &["send_message", "list_chats", "read_chat"],
        };
    }
    match &chat.kind {
        ChatKind::Project => BOARD_TOOLS,
        ChatKind::Task { .. } | ChatKind::Plain => &[
            "list_tasks",
            "read_task",
            "create_tasks",
            "update_task",
            "send_message",
            "list_chats",
            "read_chat",
            "list_epics",
            "create_epic",
        ],
        ChatKind::Side { .. } => &[
            "list_tasks",
            "read_task",
            "send_message",
            "list_chats",
            "read_chat",
        ],
        ChatKind::SubAgent { .. } => &["list_tasks", "read_task"],
        ChatKind::Projectless => &["send_message", "list_chats", "read_chat"],
    }
}

/// `board_defs`, filtered to what `chat` is offered.
pub(crate) fn board_defs_for(chat: &ChatContext) -> Vec<Value> {
    let allowed = board_tools_for(chat);
    board_defs()
        .into_iter()
        .filter(|d| d["name"].as_str().is_some_and(|n| allowed.contains(&n)))
        .collect()
}

/// Why a chat of `kind` can't call the board tool `name`, or `None` if it
/// can. An agent may still call a tool it wasn't offered (a name it
/// remembers from an earlier list), so the call is checked too.
pub(crate) fn refusal(chat: &ChatContext, name: &str) -> Option<String> {
    if board_tools_for(chat).contains(&name) {
        return None;
    }
    if matches!(chat.kind, ChatKind::SubAgent { .. }) && name == "read_chat" {
        return Some(
            "`read_chat` can't be used by a sub-agent: you only work for the chat that spawned you. If you need another chat's context, say so in your reply.".into(),
        );
    }
    if matches!(chat.kind, ChatKind::SubAgent { .. })
        && matches!(name, "send_message" | "list_chats")
    {
        return Some(format!(
            "`{name}` can't be used by a sub-agent: you only answer the chat that spawned you, and your final reply is what it gets. Put what you'd tell anyone else in that reply."
        ));
    }
    if !chat.has_project() {
        return Some(super::needs_project("board"));
    }
    Some(match &chat.kind {
        ChatKind::Task { .. } | ChatKind::Plain => format!(
            "`{name}` can only be used from the project chat, which starts tasks and hears back from them. Ask the project chat to start it with `send_message` to \"project\"."
        ),
        ChatKind::SubAgent { .. } => format!(
            "`{name}` can't be used by a sub-agent: sub-agents only read the board (`list_tasks`, `read_task`). Put what you'd change in your result for the chat that spawned you."
        ),
        ChatKind::Side { .. } => format!(
            "`{name}` can't be used from a side chat: side chats only read the board (`list_tasks`, `read_task`), so they never change it or the main chat's task. Tell the user what you'd change, to do from the main chat."
        ),
        ChatKind::Project | ChatKind::Projectless => format!("unknown board tool `{name}`"),
    })
}

fn project_root(state: &AppState, session_id: &str) -> Result<String, String> {
    let root = commands::get_conversation_root(state, session_id)?.project_root;
    Ok(root.display().to_string())
}

fn str_arg<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key).and_then(Value::as_str)
}

/// `args.task`, or the calling conversation's own task.
fn resolve_task(
    state: &AppState,
    session_id: &str,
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
            let own = commands::top_level_session_id(state, session_id);
            db::task_for_conversation(&state.db, &own).ok_or_else(|| {
                "This conversation isn't a task's chat, so say which task (e.g. \"Task 12\")."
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
fn epic_named(app: &AppHandle, state: &AppState, root: &str, title: &str) -> Result<Epic, String> {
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
    emit_board_changed(app, root, None, "epic");
    Ok(epic)
}

fn epic_title(epics: &[Epic], id: Option<&str>) -> Option<String> {
    let id = id?;
    epics.iter().find(|e| e.id == id).map(|e| e.title.clone())
}

fn is_working(state: &AppState, task: &Task) -> bool {
    task.conversation_id
        .as_deref()
        .is_some_and(|id| crate::chat::is_generating(state, id))
}

/// One line per task: `Task 12 [in_progress] high · M · Epic — Title (working)`.
fn task_line(state: &AppState, task: &Task, epics: &[Epic]) -> String {
    let mut details = vec![task.priority.clone()];
    if let Some(effort) = &task.effort {
        details.push(effort.to_uppercase());
    }
    if let Some(epic) = epic_title(epics, task.epic_id.as_deref()) {
        details.push(epic);
    }
    let chat = if is_working(state, task) {
        " (working)"
    } else if task.conversation_id.is_some() {
        " (has a chat)"
    } else {
        ""
    };
    format!(
        "Task {} [{}] {} — {}{chat}",
        task.number,
        task.status,
        details.join(" · "),
        task.title
    )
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
    let order = |s: &str| db::TASK_STATUSES.iter().position(|x| *x == s);
    tasks.sort_by(|a, b| {
        order(&a.status)
            .cmp(&order(&b.status))
            .then(a.position.total_cmp(&b.position))
    });
    if tasks.is_empty() {
        return Ok("No tasks match.".into());
    }
    Ok(tasks
        .iter()
        .map(|t| task_line(state, t, &epics))
        .collect::<Vec<_>>()
        .join("\n"))
}

fn read_task(
    state: &AppState,
    session_id: &str,
    root: &str,
    args: &Value,
) -> Result<String, String> {
    let task = resolve_task(state, session_id, root, args)?;
    let epics = db::list_epics(&state.db, root);
    let mut out = format!(
        "Task {}: {}\nStatus: {}\nPriority: {}\nEffort: {}\nEpic: {}\n",
        task.number,
        task.title,
        task.status,
        task.priority,
        task.effort
            .as_deref()
            .map_or("unsized".into(), str::to_uppercase),
        epic_title(&epics, task.epic_id.as_deref()).unwrap_or_else(|| "none".into()),
    );
    let agent = &task.agent;
    if !agent.is_empty() {
        let parts: Vec<String> = [
            agent.backend_id.as_deref().map(|b| format!("agent {b}")),
            agent.model.as_deref().map(|m| format!("model {m}")),
            agent.thinking.as_deref().map(|t| format!("thinking {t}")),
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
    out.push_str(match (&task.conversation_id, is_working(state, &task)) {
        (Some(_), true) => "Chat: working\n",
        (Some(_), false) => "Chat: idle\n",
        (None, _) => "Chat: not started\n",
    });
    if !task.description.trim().is_empty() {
        out.push('\n');
        out.push_str(task.description.trim());
    }
    Ok(out)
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

/// The task's saved model, thinking and permission overrides.
fn agent_args(args: &Value) -> Result<Option<AgentDefaults>, String> {
    if args.get("agent").is_some() {
        return Err(
            "Choose an agent when calling `start_task`; task tools cannot save an agent selection."
                .into(),
        );
    }
    let keys = ["model", "thinking", "permission", "agent_mode"];
    if !keys.iter().any(|k| args.get(k).is_some()) {
        return Ok(None);
    }
    Ok(Some(AgentDefaults {
        backend_id: None,
        model_backend_id: None,
        model: str_arg(args, "model").map(str::to_string),
        thinking: str_arg(args, "thinking").map(str::to_string),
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

fn create_tasks(
    app: &AppHandle,
    state: &AppState,
    root: &str,
    args: &Value,
) -> Result<String, String> {
    let items = args
        .get("tasks")
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty())
        .ok_or("`tasks` must be a non-empty array")?;
    let mut created = Vec::new();
    for item in items {
        let epic_id = match str_arg(item, "epic") {
            Some(title) => Some(epic_named(app, state, root, title)?.id),
            None => None,
        };
        let task = db::create_task(
            &state.db,
            root,
            NewTask {
                title: str_arg(item, "title").unwrap_or_default().to_string(),
                description: str_arg(item, "description").unwrap_or_default().to_string(),
                status: str_arg(item, "status").map(str::to_string),
                priority: str_arg(item, "priority").map(str::to_string),
                effort: str_arg(item, "effort").map(str::to_string),
                epic_id,
                agent: agent_args(item)?.unwrap_or_default(),
            },
        )?;
        emit_board_changed(app, root, Some(&task.id), "created");
        created.push(format!("Task {}: {}", task.number, task.title));
    }
    Ok(format!("Created:\n{}", created.join("\n")))
}

async fn update_task(
    app: &AppHandle,
    state: &AppState,
    session_id: &str,
    root: &str,
    args: &Value,
) -> Result<String, String> {
    let task = resolve_task(state, session_id, root, args)?;
    let epic_id = match args.get("epic") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(title)) => Some(Some(epic_named(app, state, root, title)?.id)),
        Some(_) => return Err("`epic` must be an epic title or null".into()),
    };
    let effort = match args.get("effort") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(size)) => Some(Some(size.clone())),
        Some(_) => return Err("`effort` must be a size or null".into()),
    };
    let status = str_arg(args, "status");
    // Done goes through finishing, which removes the worktree.
    let to_done = status == Some("done") && task.status != "done";
    let mut agent = agent_args(args)?;
    if let Some(agent) = &mut agent {
        agent.model_backend_id = task.agent.model_backend_id.clone();
        if args.get("model").is_none() {
            agent.model = task.agent.model.clone();
        }
        if args.get("thinking").is_none() {
            agent.thinking = task.agent.thinking.clone();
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
        effort,
        epic_id,
        agent,
    };
    let mut task = db::update_task(&state.db, &task.id, patch)?;
    emit_board_changed(app, root, Some(&task.id), "updated");
    if to_done {
        match lifecycle::finish(app, &task.id, None, false, None).await? {
            lifecycle::FinishOutcome::Done { task: done } => task = *done,
            lifecycle::FinishOutcome::NeedsConfirmation { changes } => {
                let mut lines = changes.uncommitted;
                lines.extend(changes.unmerged_commits);
                return Err(format!(
                    "Didn't move Task {} to Done: its worktree still has work that isn't merged \
                     anywhere, and Done removes the worktree. Commit and merge it, or ask the \
                     user to move it to Done themselves (they'll be asked to confirm).\n{}",
                    task.number,
                    lines.join("\n")
                ));
            }
        }
    }
    let epics = db::list_epics(&state.db, root);
    Ok(format!("Updated: {}", task_line(state, &task, &epics)))
}

fn start_task(
    app: &AppHandle,
    state: &AppState,
    session_id: &str,
    root: &str,
    args: &Value,
) -> Result<String, String> {
    let task = resolve_task(state, session_id, root, args)?;
    let backend_id = str_arg(args, "agent")
        .map(|a| backend_named(state, a))
        .transpose()?;
    let permission_level = permission_arg(args)?;
    let caller = commands::top_level_session_id(state, session_id);
    let from_project_chat = db::list_all_conversations(&state.db)
        .iter()
        .any(|c| c.id == caller && c.role.as_deref() == Some("project"));
    lifecycle::start(
        app,
        &task.id,
        lifecycle::StartOptions {
            backend_id,
            model: str_arg(args, "model").map(str::to_string),
            effort: str_arg(args, "effort").map(str::to_string),
            agent_mode: str_arg(args, "agent_mode").map(str::to_string),
            permission_level,
            by_project_chat: from_project_chat,
        },
    )?;
    Ok(format!(
        "Started Task {} ({}): it has its own chat now and is working on it. It reports back with send_message when it's done or needs you; nothing it says reaches you otherwise.",
        task.number, task.title
    ))
}

fn list_epics(state: &AppState, root: &str) -> Result<String, String> {
    let epics = db::list_epics(&state.db, root);
    if epics.is_empty() {
        return Ok("No epics yet.".into());
    }
    let tasks = db::list_tasks(&state.db, root, None);
    Ok(epics
        .iter()
        .map(|e| {
            let open = tasks
                .iter()
                .filter(|t| t.epic_id.as_deref() == Some(&e.id) && t.status != "done")
                .count();
            let archived = if e.archived { " (archived)" } else { "" };
            format!("{}{archived} — {open} open", e.title)
        })
        .collect::<Vec<_>>()
        .join("\n"))
}

fn create_epic(
    app: &AppHandle,
    state: &AppState,
    root: &str,
    args: &Value,
) -> Result<String, String> {
    let epic = db::create_epic(
        &state.db,
        root,
        NewEpic {
            title: str_arg(args, "title").unwrap_or_default().to_string(),
            description: str_arg(args, "description").unwrap_or_default().to_string(),
            color: None,
        },
    )?;
    emit_board_changed(app, root, None, "epic");
    Ok(format!("Created epic {}.", epic.title))
}

pub(crate) async fn execute(
    app: &AppHandle,
    session_id: &str,
    name: &str,
    args: &Value,
) -> Result<String, String> {
    let state = app.state::<AppState>();
    let root = project_root(&state, session_id)?;
    // Only the kind matters here, so the backend is a placeholder.
    let chat = ChatContext::load(
        &state.db,
        session_id,
        std::path::Path::new(&root),
        AgentBackend::Native,
    );
    if let Some(why) = refusal(&chat, name) {
        return Err(why);
    }
    match name {
        "list_tasks" => list_tasks(&state, &root, args),
        "read_task" => read_task(&state, session_id, &root, args),
        "create_tasks" => create_tasks(app, &state, &root, args),
        "update_task" => update_task(app, &state, session_id, &root, args).await,
        "start_task" => start_task(app, &state, session_id, &root, args),
        "list_chats" => messaging::list_chats(&state, session_id, str_arg(args, "scope")),
        "read_chat" => read_chat::read_chat(&state, session_id, args),
        "send_message" => messaging::send_message(
            app,
            session_id,
            str_arg(args, "to").ok_or("missing `to`")?,
            str_arg(args, "message").ok_or("missing `message`")?,
        ),
        "list_epics" => list_epics(&state, &root),
        "create_epic" => create_epic(app, &state, &root, args),
        other => Err(format!("unknown board tool `{other}`")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
            "thinking": "high",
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

    fn task() -> ChatKind {
        ChatKind::Task {
            number: 1,
            title: "t".into(),
            started_by_project: false,
        }
    }

    fn ctx(kind: &ChatKind) -> ChatContext {
        ChatContext {
            kind: kind.clone(),
            backend: AgentBackend::Native,
            project_name: "demo".into(),
            project_root: "/proj/demo".into(),
            in_worktree: false,
        }
    }

    fn names(kind: &ChatKind) -> Vec<String> {
        board_defs_for(&ctx(kind))
            .iter()
            .map(|d| d["name"].as_str().unwrap().to_string())
            .collect()
    }

    #[test]
    fn each_kind_gets_its_board_tools() {
        assert_eq!(names(&ChatKind::Project), BOARD_TOOLS);
        let all_but_start_task = [
            "list_tasks",
            "read_task",
            "create_tasks",
            "update_task",
            "send_message",
            "list_chats",
            "read_chat",
            "list_epics",
            "create_epic",
        ];
        assert_eq!(names(&ChatKind::Plain), all_but_start_task);
        assert_eq!(names(&task()), all_but_start_task);
        let sub = ChatKind::SubAgent { parent: "p".into() };
        assert_eq!(names(&sub), ["list_tasks", "read_task"]);
        let side = ChatKind::Side {
            main: "m".into(),
            main_label: "a chat".into(),
        };
        assert_eq!(
            names(&side),
            [
                "list_tasks",
                "read_task",
                "send_message",
                "list_chats",
                "read_chat"
            ]
        );
    }

    #[test]
    fn refused_calls_say_who_can_make_them() {
        assert_eq!(refusal(&ctx(&ChatKind::Project), "start_task"), None);
        assert_eq!(refusal(&ctx(&task()), "update_task"), None);
        for kind in [task(), ChatKind::Plain] {
            let why = refusal(&ctx(&kind), "start_task").unwrap();
            assert!(
                why.contains("can only be used from the project chat"),
                "{why}"
            );
            assert!(why.contains("`send_message` to \"project\""), "{why}");
        }
        let sub = ChatKind::SubAgent { parent: "p".into() };
        assert_eq!(refusal(&ctx(&sub), "read_task"), None);
        let why = refusal(&ctx(&sub), "create_tasks").unwrap();
        assert!(
            why.contains("`create_tasks` can't be used by a sub-agent"),
            "{why}"
        );
        assert!(why.contains("the chat that spawned you"), "{why}");
        let why = refusal(&ctx(&sub), "read_chat").unwrap();
        assert!(
            why.contains("`read_chat` can't be used by a sub-agent"),
            "{why}"
        );
    }

    #[test]
    fn a_projectless_chat_has_no_board() {
        let sub = ChatKind::SubAgent { parent: "p".into() };
        for kind in [ChatKind::Projectless, sub.clone()] {
            let loose = ChatContext {
                project_name: String::new(),
                project_root: String::new(),
                ..ctx(&kind)
            };
            // Only messaging, and not for a sub-agent.
            let expected: &[&str] = if kind == sub {
                &[]
            } else {
                &["send_message", "list_chats", "read_chat"]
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
}
