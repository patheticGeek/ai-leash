//! Messaging between chats: the project chat, task chats, side chats and
//! plain chats can all message each other with `send_message` (sub-agents
//! can't: they only answer the chat that spawned them, see
//! `tools::sub_agent_tools`). Nothing is ever forwarded on its own: a chat
//! only hears from another when that chat sends it something, and a reply
//! is just another `send_message`. A chat's own reply only reaches the user.
//!
//! A message is addressed by `to` (`resolve`): `"project"`, a task's number
//! (`"Task 12"`), `"parent"` from a side chat (its main chat), a
//! chat's handle (`handle`, as `list_chats` shows it) or a title only one
//! chat has. Names and titles only match in the sender's own scope: its
//! project's chats (a projectless chat: other projectless chats) and its own
//! side chats. A handle also reaches any other chat `list_chats` can show,
//! in any project or none, so a chat in another project is always
//! addressed by its handle.
//!
//! `list_chats` lists one `Scope` at a time: the caller's project by
//! default, chats without a project, the caller's side chats, or another
//! project, named by its name or root path. `read_chat`
//! (`super::read_chat`) reads any chat `to` can name, and a sub-agent too,
//! by its handle or id (`readable`); `send_message` still can't reach one.
//!
//! Every delivery lands in the receiver's transcript, tagged with the
//! sending conversation (`messages.from_conversation_id`), and says how to
//! answer. It goes one of two ways:
//!
//! - **Woken**: a user-role message the receiver answers with a turn of its
//!   own (`Backend::continue_turn`) — right away, or, if it's mid-turn,
//!   once that turn ends (`Mailroom::queued`, flushed by `on_turn_end`).
//! - **Note**: an `event` row it sees as context on its next turn, without
//!   one being started for it. Our own loop gets it in history; an ACP
//!   agent keeps its own, so it gets pending notes prepended to its next
//!   prompt (`with_pending_notes`).
//!
//! Agents answering each other could go on forever, so once a chat has had
//! `MAX_AGENT_MESSAGES_IN_A_ROW` agent messages since a person last wrote
//! in it, further ones arrive as notes until someone does.

use crate::backend::{registry, Backend};
use crate::chat::history::emit_conversation_changed;
use crate::chat::{self, ChatMessage};
use crate::commands;
use crate::db::{self, ConversationSummary};
use crate::state::{AppState, ConversationRoot};
use crate::tools::PermissionLevel;
use serde_json::json;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};

pub const MAX_AGENT_MESSAGES_IN_A_ROW: usize = 8;

/// How many characters of a conversation id its handle is.
const HANDLE_LEN: usize = 8;

/// In-memory delivery state; lives in `AppState::mailroom`. Lost on exit:
/// a queued message is already in its sender's transcript as the tool call
/// that sent it.
#[derive(Default)]
pub struct Mailroom {
    /// Messages waiting for a busy conversation's turn to end.
    queued: Mutex<HashMap<String, Vec<Queued>>>,
    /// Notes an ACP agent hasn't been sent yet.
    notes: Mutex<HashMap<String, Vec<String>>>,
}

impl Mailroom {
    /// Everything waiting for `session_id`, as one message from the last
    /// sender — off the queue, so it's delivered once.
    fn take_queued(&self, session_id: &str) -> Option<(String, String)> {
        let queued = self.queued.lock().unwrap().remove(session_id)?;
        let from = queued.last()?.from.clone();
        let text = queued
            .into_iter()
            .map(|q| q.text)
            .collect::<Vec<_>>()
            .join("\n\n---\n\n");
        Some((from, text))
    }
}

struct Queued {
    from: String,
    text: String,
}

/// How a woken delivery went.
pub enum Delivered {
    Now,
    /// The receiver is mid-turn; it gets this once that turn ends.
    Queued,
    /// Too many agent messages in a row; left as a note instead.
    Paused,
}

/// A chat's handle: the start of its id, short enough to type, which
/// `list_chats` shows and `send_message` takes.
pub(crate) fn handle(conversation_id: &str) -> &str {
    let end = conversation_id
        .char_indices()
        .nth(HANDLE_LEN)
        .map_or(conversation_id.len(), |(i, _)| i);
    &conversation_id[..end]
}

/// Who `conversation_id` is, as the messages it sends are labelled, to a
/// chat in `viewer_root` (empty when that chat has no project): its project
/// is named when it isn't the viewer's.
pub(super) fn label(db: &db::Db, conversation_id: &str, viewer_root: &str) -> String {
    let who = who(db, conversation_id);
    match db::get_conversation(db, conversation_id) {
        Some(c) if c.project_root != viewer_root => format!("{who} {}", place(db, &c.project_root)),
        _ => who,
    }
}

/// `label` without the project.
pub(super) fn who(db: &db::Db, conversation_id: &str) -> String {
    if let Some(task) = db::task_for_conversation(db, conversation_id) {
        return format!("Task {} ({})", task.number, task.title);
    }
    match db::get_conversation(db, conversation_id) {
        Some(c) if c.role.as_deref() == Some("project") => "the project chat".into(),
        Some(c) if c.role.as_deref() == Some("side") => {
            let main = db::side_chat_main(db, conversation_id).unwrap_or_default();
            format!("a side chat of {}", who(db, &main))
        }
        Some(c) if c.role.as_deref() == Some("sub-agent") => {
            let parent = db::sub_agent_parent(db, conversation_id).unwrap_or_default();
            format!(
                "the sub-agent \"{}\" of {}",
                c.title.as_deref().unwrap_or("Sub-agent"),
                who(db, &parent)
            )
        }
        Some(c) => format!("the chat \"{}\"", c.title.as_deref().unwrap_or("Untitled")),
        None => "another chat".into(),
    }
}

/// Where a chat in `project_root` is, for a chat somewhere else: `in
/// project "name"`, or `(no project)`.
pub(super) fn place(db: &db::Db, project_root: &str) -> String {
    if project_root.is_empty() {
        "(no project)".into()
    } else {
        format!("in project \"{}\"", project_name(db, project_root))
    }
}

/// The name of the project at `root`: its row's, else the root itself.
pub(super) fn project_name(db: &db::Db, root: &str) -> String {
    db::list_projects(db)
        .into_iter()
        .find(|p| p.root_path == root)
        .map_or_else(|| root.to_string(), |p| p.name)
}

/// Gets a conversation ready to be added to when nobody may have opened it
/// in this run: its checkout registered and its in-memory history loaded
/// from disk — before anything new is written, or that would be loaded
/// twice.
fn prepare(state: &AppState, conversation_id: &str) -> Result<ConversationSummary, String> {
    let row = db::get_conversation(&state.db, conversation_id)
        .ok_or("that conversation no longer exists")?;
    state
        .conversation_roots
        .lock()
        .unwrap()
        .entry(conversation_id.to_string())
        .or_insert_with(|| {
            ConversationRoot::for_row(&row.project_root, row.worktree_path.as_deref())
        });
    chat::history::ensure_in_memory(state, conversation_id);
    Ok(row)
}

fn backend_id(state: &AppState, row: &ConversationSummary) -> String {
    row.backend
        .clone()
        .unwrap_or_else(|| state.backends.lock().unwrap().default_backend_id.clone())
}

/// Prepends the notes `session_id` hasn't been sent yet to `prompt` — what
/// an ACP agent gets, since it keeps its own history.
pub(crate) fn with_pending_notes(state: &AppState, session_id: &str, prompt: String) -> String {
    let notes = state.mailroom.notes.lock().unwrap().remove(session_id);
    match notes {
        Some(notes) if !notes.is_empty() => format!(
            "[Messages from other chats since your last turn]\n\n{}\n\n---\n\n{prompt}",
            notes.join("\n\n")
        ),
        _ => prompt,
    }
}

/// Has `row`'s agent read `text` at the start of its next turn, if it's an
/// ACP agent (it keeps its own history, so it gets it with its next prompt,
/// `with_pending_notes`). A native agent reads its transcript, so there's
/// nothing to do for one.
pub(crate) fn note_for_acp_agent(state: &AppState, row: &ConversationSummary, text: String) {
    if state
        .backends
        .lock()
        .unwrap()
        .is_native(&backend_id(state, row))
    {
        return;
    }
    state
        .mailroom
        .notes
        .lock()
        .unwrap()
        .entry(row.id.clone())
        .or_default()
        .push(text);
}

/// Leaves `text` in `to`'s transcript as a note from `from`: shown, and seen
/// by the agent on its next turn, without starting one.
pub(crate) fn note(app: &AppHandle, to: &str, from: &str, text: &str) -> Result<(), String> {
    let state = app.state::<AppState>();
    let row = prepare(&state, to)?;
    db::save_message_from(
        &state.db,
        to,
        &row.project_root,
        &ChatMessage {
            role: "event".into(),
            content: text.to_string(),
            tool_calls: None,
            attachments: Vec::new(),
        },
        Some(from),
    );
    if state
        .backends
        .lock()
        .unwrap()
        .is_native(&backend_id(&state, &row))
    {
        chat::remember_in_memory(
            &state,
            to,
            ChatMessage {
                role: "user".into(),
                content: text.to_string(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
    } else {
        state
            .mailroom
            .notes
            .lock()
            .unwrap()
            .entry(to.to_string())
            .or_default()
            .push(text.to_string());
    }
    let _ = app.emit(
        &format!("chat://{to}/board_note"),
        json!({ "from": from, "content": text, "notice": null }),
    );
    emit_conversation_changed(app, to, "message");
    Ok(())
}

/// Which preferences' defaults a woken conversation runs with when its row
/// doesn't name a model: Settings > Chat's project chat, side chat or task
/// chat ones (a plain chat's row always names one).
fn preference_role(row: &ConversationSummary) -> &'static str {
    match row.role.as_deref() {
        Some("project") => "project",
        Some("side") => "side",
        _ => "task",
    }
}

/// The backend `row`'s conversation answers on when Rust starts its turn
/// (nobody sent from its chat bar): its saved agent, model, effort and mode,
/// else Settings > Chat's defaults for its kind of chat. Also the
/// permission level it runs at if its row has none.
pub(crate) fn row_backend(
    state: &AppState,
    row: &ConversationSummary,
) -> Result<(Arc<dyn Backend>, PermissionLevel), String> {
    let role = preference_role(row);
    let id = backend_id(state, row);
    let (configured_applies, configured_model, configured_effort, configured_mode, level_default) = {
        let prefs = state.preferences.lock().unwrap();
        (
            prefs.default_applies_to(role, &id),
            prefs.default_model(role).trim().to_string(),
            prefs.default_effort(role).trim().to_string(),
            prefs.default_agent_mode(role).trim().to_string(),
            PermissionLevel::parse(prefs.default_permission(role)).unwrap_or_default(),
        )
    };
    let model = row
        .model
        .as_deref()
        .filter(|model| !model.trim().is_empty())
        .map(str::to_string)
        .or_else(|| {
            (configured_applies && !configured_model.is_empty()).then_some(configured_model)
        })
        .unwrap_or_default();
    let effort = row.effort.clone().or_else(|| {
        (configured_applies && !configured_effort.is_empty()).then_some(configured_effort)
    });
    let agent_mode = row
        .agent_mode
        .clone()
        .or_else(|| (configured_applies && !configured_mode.is_empty()).then_some(configured_mode));
    let backend = registry::resolve(state, &id, &model, effort.as_deref(), agent_mode.as_deref())?;
    Ok((backend, level_default))
}

/// Sends `text` to `to` from `from` and has it answer — now, or once its
/// current turn ends.
pub(crate) fn wake(
    app: &AppHandle,
    to: &str,
    from: &str,
    text: String,
) -> Result<Delivered, String> {
    let state = app.state::<AppState>();
    if chat::is_generating(&state, to) {
        state
            .mailroom
            .queued
            .lock()
            .unwrap()
            .entry(to.to_string())
            .or_default()
            .push(Queued {
                from: from.to_string(),
                text,
            });
        return Ok(Delivered::Queued);
    }
    if db::consecutive_agent_messages(&state.db, to) >= MAX_AGENT_MESSAGES_IN_A_ROW {
        note(
            app,
            to,
            from,
            &format!(
                "{text}\n\n(Not answered automatically: other chats have messaged this one \
                 {MAX_AGENT_MESSAGES_IN_A_ROW} times in a row. Write here to carry on.)"
            ),
        )?;
        return Ok(Delivered::Paused);
    }
    let row = prepare(&state, to)?;
    let (backend, level_default) = row_backend(&state, &row)?;
    if row.permission_mode.is_none() {
        crate::tools::set_level(&state, to, level_default);
    }
    let message = ChatMessage {
        role: "user".into(),
        content: text.clone(),
        tool_calls: None,
        attachments: Vec::new(),
    };
    db::save_message_from(&state.db, to, &row.project_root, &message, Some(from));
    chat::remember_in_memory(&state, to, message);
    let _ = app.emit(
        &format!("chat://{to}/agent_message"),
        json!({ "from": from, "content": &text }),
    );
    emit_conversation_changed(app, to, "message");
    let app = app.clone();
    let to = to.to_string();
    tauri::async_runtime::spawn(async move {
        // A failure shows on the conversation's own error event.
        let _ = backend.continue_turn(&app, &to, text).await;
    });
    Ok(Delivered::Now)
}

/// Who a `send_message` goes to, worked out before anything is delivered;
/// also the chat a `read_chat` reads.
#[derive(Debug, PartialEq)]
pub(super) struct Recipient {
    pub(super) conversation_id: String,
    /// How the sender's result names it: "the project chat", "Task 12".
    pub(super) label: String,
}

/// Which chats `list_chats` lists, from its `scope` (`parse_scope`).
#[derive(Debug, PartialEq)]
enum Scope {
    /// The chats in the project at this root.
    Project(String),
    /// Chats without a project.
    NoProject,
    /// The caller's own side chats, which no other scope lists.
    Side,
}

/// Reads `list_chats`'s `scope` for a caller in `project_root` (empty when
/// it has no project). Left out, it's the caller's own project, or chats
/// without a project for a caller that has none. Anything but `"project"`,
/// `"no_project"` and `"side"` names a project by its name or root path.
fn parse_scope(db: &db::Db, project_root: &str, scope: Option<&str>) -> Result<Scope, String> {
    let scope = scope.unwrap_or_default().trim().trim_matches('"').trim();
    let has_project = !project_root.is_empty();
    if scope.is_empty() {
        return Ok(if has_project {
            Scope::Project(project_root.to_string())
        } else {
            Scope::NoProject
        });
    }
    if scope.eq_ignore_ascii_case("project") {
        if has_project {
            return Ok(Scope::Project(project_root.to_string()));
        }
        return Err(format!(
            "This chat has no project, so there's no current project to list. Use scope \
             \"no_project\" for chats without one, \"side\" for this chat's side chats, or a \
             project's name or path ({}).",
            known_projects(&db::list_projects(db))
        ));
    }
    if scope.eq_ignore_ascii_case("no_project") {
        return Ok(Scope::NoProject);
    }
    if scope.eq_ignore_ascii_case("side") {
        return Ok(Scope::Side);
    }
    let projects = db::list_projects(db);
    let path = match scope.trim_end_matches('/') {
        "" => scope,
        path => path,
    };
    if let Some(project) = projects
        .iter()
        .find(|p| p.root_path == scope || p.root_path.trim_end_matches('/') == path)
    {
        return Ok(Scope::Project(project.root_path.clone()));
    }
    let named: Vec<&db::ProjectSummary> = projects
        .iter()
        .filter(|p| p.name.eq_ignore_ascii_case(scope))
        .collect();
    match named.as_slice() {
        [one] => Ok(Scope::Project(one.root_path.clone())),
        [] => Err(format!(
            "There's no project `{scope}` ({}). Or use scope \"project\" for this chat's own \
             project, \"no_project\" for chats without one, or \"side\" for its side chats.",
            known_projects(&projects)
        )),
        many => Err(format!(
            "More than one project is called `{scope}`; pass its path instead: {}.",
            many.iter()
                .map(|p| format!("`{}`", p.root_path))
                .collect::<Vec<_>>()
                .join(", ")
        )),
    }
}

/// The projects a `scope` can name, for an error.
fn known_projects(projects: &[db::ProjectSummary]) -> String {
    if projects.is_empty() {
        return "there are no projects yet".into();
    }
    format!(
        "known projects: {}",
        projects
            .iter()
            .map(|p| format!("\"{}\"", p.name))
            .collect::<Vec<_>>()
            .join(", ")
    )
}

/// The chats in `scope` that `from` can message. Not itself.
fn chats_in(db: &db::Db, from: &str, scope: &Scope) -> Vec<ConversationSummary> {
    let root = match scope {
        Scope::Project(root) => root.as_str(),
        Scope::NoProject => "",
        Scope::Side => {
            return db::side_chats_of(db, from)
                .iter()
                .filter_map(|id| db::get_conversation(db, id))
                .collect();
        }
    };
    db::list_all_conversations(db)
        .into_iter()
        .filter(|c| c.project_root == root && c.id != from)
        .collect()
}

/// The chats `from` can reach by title: every listed chat in its project
/// (projectless chats: every projectless chat), plus its own side chats,
/// which the sidebar doesn't list. Not itself.
fn reachable(db: &db::Db, from: &str, project_root: &str) -> Vec<ConversationSummary> {
    let own = if project_root.is_empty() {
        Scope::NoProject
    } else {
        Scope::Project(project_root.to_string())
    };
    let mut chats = chats_in(db, from, &own);
    chats.extend(chats_in(db, from, &Scope::Side));
    chats
}

/// How `chat` is addressed in `send_message`'s `to` by a chat in
/// `viewer_root`: `"project"` or `"Task 12"` from the same project, else its
/// handle, which works from anywhere.
pub(super) fn address(db: &db::Db, chat: &str, viewer_root: &str) -> String {
    let row = db::get_conversation(db, chat);
    if row.as_ref().is_some_and(|c| c.project_root != viewer_root) {
        return handle(chat).to_string();
    }
    if let Some(task) = db::task_for_conversation(db, chat) {
        return format!("Task {}", task.number);
    }
    match row {
        Some(c) if c.role.as_deref() == Some("project") => "project".into(),
        _ => handle(chat).to_string(),
    }
}

/// Whether `to` could be (the start of) a conversation id rather than a
/// title: hex digits and dashes, at least six of them.
fn looks_like_handle(to: &str) -> bool {
    to.len() >= 6 && to.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// The chats among `chats` that `to` names by id or handle.
fn by_handle<'a>(chats: &'a [ConversationSummary], to: &str) -> Vec<&'a ConversationSummary> {
    let lower = to.to_lowercase();
    chats
        .iter()
        .filter(|c| c.id == to || (looks_like_handle(to) && c.id.starts_with(&lower)))
        .collect()
}

/// The chat top-level conversation `from` means by `to`: `send_message`'s
/// `to`, and `read_chat`'s `chat`, which takes exactly the same (`resolve`).
pub(super) fn recipient(db: &db::Db, from: &str, to: &str) -> Result<Recipient, String> {
    let project_root = db::get_conversation(db, from)
        .map(|c| c.project_root)
        .unwrap_or_default();
    resolve(db, from, &project_root, to)
}

/// The chat top-level conversation `from` can read by `chat`: whatever
/// `recipient` resolves, else a sub-agent's conversation, named by its
/// handle or id. Sub-agents are hidden, so `recipient` never reaches one:
/// only its parent messages it (`message_sub_agent`), but any chat can read
/// it (`read_chat`, an `@chat:` reference). Never use this for sending.
pub(super) fn readable(db: &db::Db, from: &str, chat: &str) -> Result<Recipient, String> {
    let err = match recipient(db, from, chat) {
        Ok(found) => return Ok(found),
        Err(err) => err,
    };
    let to = chat.trim().trim_matches('"').trim();
    let viewer_root = db::get_conversation(db, from)
        .map(|c| c.project_root)
        .unwrap_or_default();
    let subs = db::list_sub_agent_conversations(db);
    match by_handle(&subs, to).as_slice() {
        [one] => Ok(Recipient {
            conversation_id: one.id.clone(),
            label: label(db, &one.id, &viewer_root),
        }),
        [] => Err(err),
        _ => Err(format!(
            "`{to}` matches more than one sub-agent; use its full id instead."
        )),
    }
}

/// `send_message`'s recipient for `to`: `recipient`'s, with a sub-agent
/// refused by name rather than as a chat nobody has.
fn message_recipient(db: &db::Db, from: &str, to: &str) -> Result<Recipient, String> {
    recipient(db, from, to).map_err(|err| match readable(db, from, to) {
        Ok(sub) if db::is_sub_agent(db, &sub.conversation_id) => format!(
            "`{}` is {}. send_message can't reach a sub-agent: only the chat that spawned it \
             can, with message_sub_agent. read_chat can still read it.",
            to.trim(),
            sub.label
        ),
        _ => err,
    })
}

/// Resolves `to` for a message from `from` (in `project_root`, empty when
/// it has no project): in `from`'s own scope first, then by handle among
/// every chat `list_chats` lists.
fn resolve(db: &db::Db, from: &str, project_root: &str, to: &str) -> Result<Recipient, String> {
    let to = to.trim().trim_matches('"').trim();
    if to.is_empty() {
        return Err("`to` is empty".into());
    }
    let has_project = !project_root.is_empty();

    if to.eq_ignore_ascii_case("project") || to.eq_ignore_ascii_case("project chat") {
        if !has_project {
            return Err("This chat has no project, so there's no project chat to message.".into());
        }
        let project_chat = db::ensure_project_chat(db, project_root);
        if project_chat == from {
            return Err("This is the project chat.".into());
        }
        return Ok(Recipient {
            conversation_id: project_chat,
            label: "the project chat".into(),
        });
    }

    if to.eq_ignore_ascii_case("parent") || to.eq_ignore_ascii_case("main") {
        let main = db::side_chat_main(db, from).ok_or(
            "Only a side chat has a parent (the chat it was opened from). Address this one by \
             \"project\", a task's number, or a handle from list_chats.",
        )?;
        return Ok(Recipient {
            label: label(db, &main, project_root),
            conversation_id: main,
        });
    }

    // A handle can be all digits, so a bare number is only refused when no
    // chat has it as its handle.
    if let Some(n) = crate::tools::board_tools::bare_number(to) {
        let all = db::list_all_conversations(db);
        if to.starts_with('#') || by_handle(&all, to).is_empty() {
            return Err(format!(
                "Write a task as \"Task {n}\", not `{to}`: a bare or `#` number could be anything, or a PR."
            ));
        }
    }
    if has_project {
        if let Some(number) = db::parse_task_number(to) {
            let task = db::find_task(db, project_root, to)
                .ok_or_else(|| format!("There's no Task {number} on this project's board."))?;
            let conversation_id = task.conversation_id.clone().ok_or_else(|| {
                format!(
                    "Task {} hasn't been started, so it has no chat to message yet.",
                    task.number
                )
            })?;
            if conversation_id == from {
                return Err("That's this chat.".into());
            }
            return Ok(Recipient {
                conversation_id,
                label: format!("Task {}", task.number),
            });
        }
    }

    let chats = reachable(db, from, project_root);
    let mut matches = by_handle(&chats, to);
    if matches.is_empty() {
        matches = chats
            .iter()
            .filter(|c| {
                c.title
                    .as_deref()
                    .is_some_and(|t| t.trim().eq_ignore_ascii_case(to))
            })
            .collect();
    }
    // Not in its own scope: a handle still reaches a chat anywhere else.
    let anywhere: Vec<ConversationSummary>;
    if matches.is_empty() {
        anywhere = db::list_all_conversations(db)
            .into_iter()
            .filter(|c| c.id != from)
            .collect();
        matches = by_handle(&anywhere, to);
    }
    match matches.as_slice() {
        [one] => Ok(Recipient {
            conversation_id: one.id.clone(),
            label: label(db, &one.id, project_root),
        }),
        [] => Err(format!(
            "No chat matches `{to}`. Use \"project\"{}, \"parent\" from a side chat, a handle \
             from list_chats (any scope), or an exact title from your own project's list.",
            if has_project {
                ", a task's number (\"Task 12\")"
            } else {
                ""
            }
        )),
        many => Err(format!(
            "`{to}` matches more than one chat; use its handle instead:\n{}",
            many.iter()
                .map(|c| chat_line(db, c, project_root))
                .collect::<Vec<_>>()
                .join("\n")
        )),
    }
}

/// One `list_chats` line, for a caller in `viewer_root`: the chat's
/// project shows when it isn't the caller's.
fn chat_line(db: &db::Db, chat: &ConversationSummary, viewer_root: &str) -> String {
    let title = chat.title.as_deref().unwrap_or("Untitled");
    let kind = if let Some(task) = db::task_for_conversation(db, &chat.id) {
        format!("Task {}'s chat", task.number)
    } else {
        match chat.role.as_deref() {
            Some("project") => "the project chat".into(),
            Some("side") => "a side chat of this chat".into(),
            _ => "chat".into(),
        }
    };
    let place = if chat.project_root == viewer_root {
        String::new()
    } else {
        format!(" {}", place(db, &chat.project_root))
    };
    format!(
        "- `{}` · {kind} · \"{title}\"{place} (send to \"{}\")",
        handle(&chat.id),
        address(db, &chat.id, viewer_root)
    )
}

/// The `list_chats` tool: the chats `session_id` can message in `scope`
/// (`parse_scope`).
pub(crate) fn list_chats(
    state: &AppState,
    session_id: &str,
    scope: Option<&str>,
) -> Result<String, String> {
    let from = commands::top_level_session_id(state, session_id);
    chat_list(&state.db, &from, scope)
}

/// `list_chats` for top-level conversation `from`.
fn chat_list(db: &db::Db, from: &str, scope: Option<&str>) -> Result<String, String> {
    let project_root = db::get_conversation(db, from)
        .map(|c| c.project_root)
        .unwrap_or_default();
    let scope = parse_scope(db, &project_root, scope)?;
    let mut chats = chats_in(db, from, &scope);
    let (heading, none) = match &scope {
        Scope::Project(root) if *root == project_root => (
            format!("Chats in this project (\"{}\"):", project_name(db, root)),
            "No other chats in this project.".to_string(),
        ),
        Scope::Project(root) => (
            format!(
                "Chats in project \"{}\" ({root}), each sent to by its handle:",
                project_name(db, root)
            ),
            format!("No chats in project \"{}\".", project_name(db, root)),
        ),
        Scope::NoProject if project_root.is_empty() => (
            "Chats without a project, like this one:".to_string(),
            "No other chats without a project.".to_string(),
        ),
        Scope::NoProject => (
            "Chats without a project, each sent to by its handle:".to_string(),
            "No chats without a project.".to_string(),
        ),
        Scope::Side => (
            "This chat's side chats:".to_string(),
            "This chat has no side chats.".to_string(),
        ),
    };
    let mut lines = Vec::new();
    // A side chat's main chat comes first, as its "parent".
    if let Some(main) = db::side_chat_main(db, from) {
        if let Some(i) = chats.iter().position(|c| c.id == main) {
            let row = chats.remove(i);
            lines.push(format!(
                "{} — also \"parent\"",
                chat_line(db, &row, &project_root)
            ));
        }
    }
    lines.extend(chats.iter().map(|c| chat_line(db, c, &project_root)));
    let mut text = if lines.is_empty() {
        none
    } else {
        format!("{heading}\n{}", lines.join("\n"))
    };
    let sides = db::side_chats_of(db, from).len();
    if scope != Scope::Side && sides > 0 {
        text.push_str(&format!(
            "\n\nThis chat also has {sides} side chat{}: list them with scope \"side\".",
            if sides == 1 { "" } else { "s" }
        ));
    }
    Ok(text)
}

/// What the receiver, in `to_root` (empty when it has no project), reads:
/// who it's from, the message, and how to answer from there.
fn framed(db: &db::Db, from: &str, to_root: &str, message: &str) -> String {
    format!(
        "Message from {}:\n\n{}\n\n(To answer, use send_message to \"{}\". Your reply here only \
         reaches the user.)",
        label(db, from, to_root),
        message.trim(),
        address(db, from, to_root)
    )
}

/// The `send_message` tool: from the calling conversation to `to` (see
/// `resolve`). Wakes the receiver; its answer only comes back if it sends
/// one.
pub(crate) fn send_message(
    app: &AppHandle,
    session_id: &str,
    to: &str,
    message: &str,
) -> Result<String, String> {
    if message.trim().is_empty() {
        return Err("`message` is empty".into());
    }
    let state = app.state::<AppState>();
    let from = commands::top_level_session_id(&state, session_id);
    let recipient = message_recipient(&state.db, &from, to)?;
    let to_root = db::get_conversation(&state.db, &recipient.conversation_id)
        .map(|c| c.project_root)
        .unwrap_or_default();
    let text = framed(&state.db, &from, &to_root, message);
    let name = recipient.label;
    Ok(
        match wake(app, &recipient.conversation_id, &from, text)? {
            Delivered::Now => format!("Sent to {name}. It answers with send_message if it has something to say; nothing else it writes comes back."),
            Delivered::Queued => format!("Sent: {name} is busy and gets it once its current turn ends."),
            Delivered::Paused => format!("Left as a note: {name} has had too many agent messages in a row, so it isn't answering them automatically until the user writes there."),
        },
    )
}

/// A turn on `session_id` just ended (`chat::set_generating`). Anything
/// that waited for it goes now — once: it's taken off the queue before it's
/// sent. `true` when that starts another turn.
pub(crate) fn on_turn_end(app: &AppHandle, session_id: &str) -> bool {
    // The user's own queued message goes first; whatever else waited
    // waits for the turn it starts to end.
    if chat::queue::on_turn_end(app, session_id) {
        return true;
    }
    let state = app.state::<AppState>();
    if let Some((from, text)) = state.mailroom.take_queued(session_id) {
        let _ = wake(app, session_id, &from, text);
        return true;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use db::{Db, NewTask};

    fn temp_db() -> Db {
        Db::open(std::env::temp_dir().join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4())))
    }

    /// A started Task 1 in "/proj" with chat "task-chat"; and the project
    /// chat's id.
    fn board() -> (Db, String) {
        let db = temp_db();
        let project_chat = db::ensure_project_chat(&db, "/proj");
        let task = db::create_task(
            &db,
            "/proj",
            NewTask {
                title: "a".into(),
                ..Default::default()
            },
        )
        .unwrap();
        db::set_task_conversation(&db, &task.id, Some("task-chat"), true);
        (db, project_chat)
    }

    fn chat(db: &Db, id: &str, root: &str, title: &str) {
        db::save_message(
            db,
            id,
            root,
            &ChatMessage {
                role: "user".into(),
                content: "hi".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        db::set_conversation_title(db, id, Some(title));
    }

    #[test]
    fn a_task_reaches_the_project_chat_and_back_by_number() {
        let (db, project_chat) = board();
        let to_project = resolve(&db, "task-chat", "/proj", "project").unwrap();
        assert_eq!(to_project.conversation_id, project_chat);
        for to in ["#1", "1"] {
            let err = resolve(&db, &project_chat, "/proj", to).unwrap_err();
            assert!(err.contains("Write a task as \"Task 1\""), "{err}");
        }
        for to in ["Task 1", "task 1", "task-1"] {
            let to_task = resolve(&db, &project_chat, "/proj", to).unwrap();
            assert_eq!(to_task.conversation_id, "task-chat", "{to}");
            assert_eq!(to_task.label, "Task 1");
        }
        assert!(resolve(&db, &project_chat, "/proj", "project").is_err());
        assert!(resolve(&db, "task-chat", "/proj", "Task 1").is_err());
        assert!(resolve(&db, "task-chat", "/proj", "Task 9").is_err());
    }

    #[test]
    fn a_message_says_who_it_is_from_and_how_to_answer() {
        let (db, project_chat) = board();
        let to_project = framed(&db, "task-chat", "/proj", " done ");
        assert!(to_project.starts_with("Message from Task 1 (a):\n\ndone\n\n"));
        assert!(to_project.contains("send_message to \"Task 1\""));
        let to_task = framed(&db, &project_chat, "/proj", "do x");
        assert!(to_task.starts_with("Message from the project chat:"));
        assert!(to_task.contains("send_message to \"project\""));
    }

    #[test]
    fn plain_chats_are_reached_by_handle_or_a_unique_title() {
        let (db, project_chat) = board();
        let a = "aaaaaaaa-1111-4000-8000-000000000000";
        let b = "bbbbbbbb-2222-4000-8000-000000000000";
        let c = "cccccccc-3333-4000-8000-000000000000";
        chat(&db, a, "/proj", "Notes");
        chat(&db, b, "/proj", "Twin");
        chat(&db, c, "/proj", "Twin");
        chat(&db, "elsewhere", "/other", "Notes elsewhere");

        assert_eq!(handle(a), "aaaaaaaa");
        assert_eq!(
            resolve(&db, &project_chat, "/proj", "aaaaaaaa")
                .unwrap()
                .conversation_id,
            a
        );
        assert_eq!(
            resolve(&db, &project_chat, "/proj", "notes")
                .unwrap()
                .conversation_id,
            a
        );
        let twins = resolve(&db, &project_chat, "/proj", "Twin").unwrap_err();
        assert!(
            twins.contains("`bbbbbbbb`") && twins.contains("`cccccccc`"),
            "{twins}"
        );
        assert_eq!(
            resolve(&db, &project_chat, "/proj", "bbbbbbbb")
                .unwrap()
                .conversation_id,
            b
        );
        // Another project's chats aren't reachable by title.
        assert!(resolve(&db, &project_chat, "/proj", "Notes elsewhere").is_err());
        // A plain chat is answered by its handle.
        assert_eq!(address(&db, a, "/proj"), "aaaaaaaa");
    }

    #[test]
    fn a_side_chat_reaches_its_parent_and_is_reached_back() {
        let (db, project_chat) = board();
        let side = "dddddddd-4444-4000-8000-000000000000".to_string();
        db::ensure_side_chat(&db, &side, &project_chat).unwrap();
        let up = resolve(&db, &side, "/proj", "parent").unwrap();
        assert_eq!(up.conversation_id, project_chat);
        assert_eq!(up.label, "the project chat");
        // Only side chats have a parent.
        assert!(resolve(&db, "task-chat", "/proj", "parent").is_err());
        // The main chat answers it by its handle.
        let back = resolve(&db, &project_chat, "/proj", &address(&db, &side, "/proj")).unwrap();
        assert_eq!(back.conversation_id, side);
        assert!(label(&db, &side, "/proj").starts_with("a side chat of the project chat"));
    }

    #[test]
    fn projectless_chats_have_no_project_or_tasks() {
        let db = temp_db();
        let a = "aaaaaaaa-1111-4000-8000-000000000000";
        let b = "bbbbbbbb-2222-4000-8000-000000000000";
        chat(&db, a, "", "One");
        chat(&db, b, "", "Two");
        assert!(resolve(&db, a, "", "project").is_err());
        assert_eq!(resolve(&db, a, "", "Two").unwrap().conversation_id, b);
        assert!(resolve(&db, a, "", "Task 1").is_err());
    }

    const PLAIN: &str = "aaaaaaaa-1111-4000-8000-000000000000";
    const SIDE: &str = "dddddddd-4444-4000-8000-000000000000";
    const OTHER_TASK: &str = "eeeeeeee-5555-4000-8000-000000000000";
    const LOOSE: &str = "ffffffff-6666-4000-8000-000000000000";
    const LOOSE_TOO: &str = "abababab-7777-4000-8000-000000000000";

    /// `board()`, plus a plain chat and a side chat of the project chat in
    /// "/proj", project "other" with its project chat and a started Task 1,
    /// and two chats without a project. Returns the db and both project
    /// chats.
    fn two_projects() -> (Db, String, String) {
        let (db, project_chat) = board();
        chat(&db, PLAIN, "/proj", "Notes");
        db::ensure_side_chat(&db, SIDE, &project_chat).unwrap();
        let other_chat = db::ensure_project_chat(&db, "/other");
        chat(&db, OTHER_TASK, "/other", "Other task");
        let task = db::create_task(
            &db,
            "/other",
            NewTask {
                title: "o".into(),
                ..Default::default()
            },
        )
        .unwrap();
        db::set_task_conversation(&db, &task.id, Some(OTHER_TASK), true);
        chat(&db, LOOSE, "", "Loose");
        chat(&db, LOOSE_TOO, "", "Loose too");
        (db, project_chat, other_chat)
    }

    #[test]
    fn list_chats_lists_the_callers_project_by_default() {
        let (db, project_chat, _) = two_projects();
        for scope in [None, Some("project"), Some("proj"), Some("/proj")] {
            let list = chat_list(&db, &project_chat, scope).unwrap();
            assert!(
                list.starts_with("Chats in this project (\"proj\"):"),
                "{list}"
            );
            assert!(list.contains("`aaaaaaaa` · chat · \"Notes\" (send to \"aaaaaaaa\")"));
            assert!(!list.contains("eeeeeeee") && !list.contains("ffffffff"));
            // Its side chats are their own scope.
            assert!(!list.contains("`dddddddd`"));
            assert!(
                list.ends_with("This chat also has 1 side chat: list them with scope \"side\".")
            );
        }
    }

    #[test]
    fn list_chats_lists_side_chats_and_chats_without_a_project() {
        let (db, project_chat, _) = two_projects();
        let side = chat_list(&db, &project_chat, Some("side")).unwrap();
        assert!(side.starts_with("This chat's side chats:"), "{side}");
        assert!(side.contains("`dddddddd` · a side chat of this chat"));
        assert!(!side.contains("aaaaaaaa"));
        assert_eq!(
            chat_list(&db, PLAIN, Some("side")).unwrap(),
            "This chat has no side chats."
        );

        let loose = chat_list(&db, &project_chat, Some("no_project")).unwrap();
        assert!(loose.contains("`ffffffff` · chat · \"Loose\" (no project) (send to \"ffffffff\")"));
        assert!(!loose.contains("aaaaaaaa"));
    }

    #[test]
    fn list_chats_lists_another_project_by_name_or_path() {
        let (db, project_chat, other_chat) = two_projects();
        for scope in ["other", "OTHER", "/other", "/other/"] {
            let list = chat_list(&db, &project_chat, Some(scope)).unwrap();
            assert!(
                list.starts_with("Chats in project \"other\" (/other)"),
                "{list}"
            );
            assert!(list.contains(&format!(
                "`{}` · the project chat · \"Board\" in project \"other\" (send to \"{}\")",
                handle(&other_chat),
                handle(&other_chat)
            )));
            // "Task 1" would be this project's Task 1, so it's the handle.
            assert!(list.contains(
                "`eeeeeeee` · Task 1's chat · \"Other task\" in project \"other\" (send to \"eeeeeeee\")"
            ));
            assert!(!list.contains("aaaaaaaa"));
        }
        let err = chat_list(&db, &project_chat, Some("nowhere")).unwrap_err();
        assert!(err.contains("There's no project `nowhere`"), "{err}");
        assert!(
            err.contains("\"proj\"") && err.contains("\"other\""),
            "{err}"
        );
    }

    #[test]
    fn a_projectless_chat_lists_chats_without_a_project_by_default() {
        let (db, _, _) = two_projects();
        let list = chat_list(&db, LOOSE, None).unwrap();
        assert!(
            list.starts_with("Chats without a project, like this one:"),
            "{list}"
        );
        assert!(list.contains("`abababab` · chat · \"Loose too\" (send to \"abababab\")"));
        assert!(!list.contains("`ffffffff`") && !list.contains("aaaaaaaa"));
        let err = chat_list(&db, LOOSE, Some("project")).unwrap_err();
        assert!(err.contains("no current project") && err.contains("\"no_project\""));
        assert!(
            err.contains("known projects:") && err.contains("\"proj\""),
            "{err}"
        );
        // It can still look at a project's chats.
        let list = chat_list(&db, LOOSE, Some("proj")).unwrap();
        assert!(list.contains("`aaaaaaaa` · chat · \"Notes\" in project \"proj\""));
    }

    #[test]
    fn a_handle_reaches_a_chat_in_any_project_but_a_title_does_not() {
        let (db, project_chat, other_chat) = two_projects();
        let there = resolve(&db, &project_chat, "/proj", "eeeeeeee").unwrap();
        assert_eq!(there.conversation_id, OTHER_TASK);
        assert_eq!(there.label, "Task 1 (o) in project \"other\"");
        assert!(resolve(&db, &project_chat, "/proj", "Other task").is_err());
        // "Task 1" and "project" stay this project's.
        assert_eq!(
            resolve(&db, &project_chat, "/proj", "Task 1")
                .unwrap()
                .conversation_id,
            "task-chat"
        );
        assert_eq!(
            resolve(&db, OTHER_TASK, "/other", "project")
                .unwrap()
                .conversation_id,
            other_chat
        );

        let loose = resolve(&db, &project_chat, "/proj", "ffffffff").unwrap();
        assert_eq!(loose.conversation_id, LOOSE);
        assert_eq!(loose.label, "the chat \"Loose\" (no project)");
        assert!(resolve(&db, &project_chat, "/proj", "Loose").is_err());
        let back = resolve(&db, LOOSE, "", handle(&project_chat)).unwrap();
        assert_eq!(back.conversation_id, project_chat);
        assert_eq!(back.label, "the project chat in project \"proj\"");
    }

    #[test]
    fn a_handle_of_only_digits_is_a_handle_not_a_task_number() {
        let (db, project_chat) = board();
        let digits = "64597868-1111-4000-8000-000000000000";
        chat(&db, digits, "/other", "Digits");
        assert_eq!(
            resolve(&db, &project_chat, "/proj", "64597868")
                .unwrap()
                .conversation_id,
            digits
        );
        let err = resolve(&db, &project_chat, "/proj", "#64597868").unwrap_err();
        assert!(err.contains("Write a task as"), "{err}");
        let err = resolve(&db, &project_chat, "/proj", "12345678").unwrap_err();
        assert!(err.contains("Write a task as \"Task 12345678\""), "{err}");
    }

    #[test]
    fn a_message_from_another_project_is_answered_by_handle() {
        let (db, project_chat, _) = two_projects();
        let to_other = framed(&db, &project_chat, "/other", "hi");
        assert!(
            to_other.starts_with("Message from the project chat in project \"proj\":"),
            "{to_other}"
        );
        assert!(to_other.contains(&format!("send_message to \"{}\"", handle(&project_chat))));
        let from_other = framed(&db, OTHER_TASK, "/proj", "done");
        assert!(from_other.starts_with("Message from Task 1 (o) in project \"other\":"));
        assert!(from_other.contains("send_message to \"eeeeeeee\""));
        let to_loose = framed(&db, PLAIN, "", "hey");
        assert!(to_loose.starts_with("Message from the chat \"Notes\" in project \"proj\":"));
        // Within a project it's still the short name.
        assert!(framed(&db, OTHER_TASK, "/other", "x").contains("send_message to \"Task 1\""));
    }

    #[test]
    fn a_sub_agent_is_readable_but_send_message_refuses_it() {
        let (db, project_chat) = board();
        chat(&db, "aaaaaaaa-1111", "/proj", "Notes");
        let sub = "5ab5ab5a-6666-4000-8000-000000000000";
        db::record_sub_agent_started(&db, sub, "aaaaaaaa-1111", "Check the tests", "model", None);

        assert!(recipient(&db, &project_chat, "5ab5ab5a").is_err());
        for chat in ["5ab5ab5a", sub, "\"5AB5AB5A\""] {
            let found = readable(&db, &project_chat, chat).unwrap();
            assert_eq!(found.conversation_id, sub);
            assert_eq!(
                found.label,
                "the sub-agent \"Check the tests\" of the chat \"Notes\""
            );
        }
        // A chat send_message reaches still resolves the same way.
        assert_eq!(
            readable(&db, &project_chat, "Notes").unwrap(),
            recipient(&db, &project_chat, "Notes").unwrap()
        );
        assert!(readable(&db, &project_chat, "Check the tests").is_err());

        let err = message_recipient(&db, &project_chat, "5ab5ab5a").unwrap_err();
        assert!(
            err.starts_with(
                "`5ab5ab5a` is the sub-agent \"Check the tests\" of the chat \"Notes\". \
                 send_message can't reach a sub-agent: only the chat that spawned it can, with \
                 message_sub_agent."
            ),
            "{err}"
        );
        let unknown = message_recipient(&db, &project_chat, "ffffffff").unwrap_err();
        assert!(unknown.starts_with("No chat matches"), "{unknown}");
    }

    #[test]
    fn a_queued_message_is_delivered_once() {
        let mailroom = Mailroom::default();
        for text in ["one", "two"] {
            mailroom
                .queued
                .lock()
                .unwrap()
                .entry("task-chat".into())
                .or_default()
                .push(Queued {
                    from: "project".into(),
                    text: text.into(),
                });
        }
        let (from, text) = mailroom.take_queued("task-chat").unwrap();
        assert_eq!(from, "project");
        assert_eq!(text, "one\n\n---\n\ntwo");
        assert!(mailroom.take_queued("task-chat").is_none());
    }
}
