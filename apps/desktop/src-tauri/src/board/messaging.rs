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
//! chat has. Only chats in the sender's own project are reachable; a
//! projectless chat reaches other projectless chats.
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

/// Who `conversation_id` is, as the messages it sends are labelled.
fn label(db: &db::Db, conversation_id: &str) -> String {
    if let Some(task) = db::task_for_conversation(db, conversation_id) {
        return format!("Task {} ({})", task.number, task.title);
    }
    match db::get_conversation(db, conversation_id) {
        Some(c) if c.role.as_deref() == Some("project") => "the project chat".into(),
        Some(c) if c.role.as_deref() == Some("side") => {
            let main = db::side_chat_main(db, conversation_id).unwrap_or_default();
            format!("a side chat of {}", label(db, &main))
        }
        Some(c) => format!("the chat \"{}\"", c.title.as_deref().unwrap_or("Untitled")),
        None => "another chat".into(),
    }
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

/// Who a `send_message` goes to, worked out before anything is delivered.
#[derive(Debug, PartialEq)]
struct Recipient {
    conversation_id: String,
    /// How the sender's result names it: "the project chat", "Task 12".
    label: String,
}

/// The chats `from` can reach by handle or title: every listed chat in its
/// project (projectless chats: every projectless chat), plus its own side
/// chats, which the sidebar doesn't list. Not itself.
fn reachable(db: &db::Db, from: &str, project_root: &str) -> Vec<ConversationSummary> {
    let mut chats: Vec<ConversationSummary> = db::list_all_conversations(db)
        .into_iter()
        .filter(|c| c.project_root == project_root && c.id != from)
        .collect();
    chats.extend(
        db::side_chats_of(db, from)
            .iter()
            .filter_map(|id| db::get_conversation(db, id)),
    );
    chats
}

/// How `chat` is addressed in `send_message`'s `to`, from a chat in the
/// same project: `"project"`, `"Task 12"`, or its handle.
fn address(db: &db::Db, chat: &str) -> String {
    if let Some(task) = db::task_for_conversation(db, chat) {
        return format!("Task {}", task.number);
    }
    match db::get_conversation(db, chat) {
        Some(c) if c.role.as_deref() == Some("project") => "project".into(),
        _ => handle(chat).to_string(),
    }
}

/// Whether `to` could be (the start of) a conversation id rather than a
/// title: hex digits and dashes, at least six of them.
fn looks_like_handle(to: &str) -> bool {
    to.len() >= 6 && to.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// Resolves `to` for a message from `from` (in `project_root`, empty when
/// it has no project).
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
            label: label(db, &main),
            conversation_id: main,
        });
    }

    if let Some(n) = crate::tools::board_tools::bare_number(to) {
        return Err(format!(
            "Write a task as \"Task {n}\", not `{to}`: a bare or `#` number could be anything, or a PR."
        ));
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
    let lower = to.to_lowercase();
    let by_handle: Vec<&ConversationSummary> = chats
        .iter()
        .filter(|c| c.id == to || (looks_like_handle(to) && c.id.starts_with(&lower)))
        .collect();
    let matches = if by_handle.is_empty() {
        chats
            .iter()
            .filter(|c| {
                c.title
                    .as_deref()
                    .is_some_and(|t| t.trim().eq_ignore_ascii_case(to))
            })
            .collect()
    } else {
        by_handle
    };
    match matches.as_slice() {
        [one] => Ok(Recipient {
            conversation_id: one.id.clone(),
            label: label(db, &one.id),
        }),
        [] => {
            Err(format!(
            "No chat matches `{to}`. Use \"project\"{}, \"parent\" from a side chat, or a handle \
             or exact title from list_chats.",
            if has_project { ", a task's number (\"Task 12\")" } else { "" }
        ))
        }
        many => Err(format!(
            "`{to}` matches more than one chat; use its handle instead:\n{}",
            many.iter()
                .map(|c| chat_line(db, c))
                .collect::<Vec<_>>()
                .join("\n")
        )),
    }
}

/// One `list_chats` line.
fn chat_line(db: &db::Db, chat: &ConversationSummary) -> String {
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
    format!(
        "- `{}` · {kind} · \"{title}\" (send to \"{}\")",
        handle(&chat.id),
        address(db, &chat.id)
    )
}

/// The `list_chats` tool: the chats `session_id` can message.
pub(crate) fn list_chats(state: &AppState, session_id: &str) -> Result<String, String> {
    let from = commands::top_level_session_id(state, session_id);
    let project_root = db::get_conversation(&state.db, &from)
        .map(|c| c.project_root)
        .unwrap_or_default();
    let mut chats = reachable(&state.db, &from, &project_root);
    if let Some(main) = db::side_chat_main(&state.db, &from) {
        if let Some(i) = chats.iter().position(|c| c.id == main) {
            chats.remove(i);
        }
        if let Some(row) = db::get_conversation(&state.db, &main) {
            let line = format!("{} — also \"parent\"", chat_line(&state.db, &row));
            let mut lines = vec![line];
            lines.extend(chats.iter().map(|c| chat_line(&state.db, c)));
            return Ok(lines.join("\n"));
        }
    }
    if chats.is_empty() {
        return Ok("No other chats to message.".into());
    }
    Ok(chats
        .iter()
        .map(|c| chat_line(&state.db, c))
        .collect::<Vec<_>>()
        .join("\n"))
}

/// What the receiver reads: who it's from, the message, and how to answer.
fn framed(db: &db::Db, from: &str, message: &str) -> String {
    format!(
        "Message from {}:\n\n{}\n\n(To answer, use send_message to \"{}\". Your reply here only \
         reaches the user.)",
        label(db, from),
        message.trim(),
        address(db, from)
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
    let project_root = db::get_conversation(&state.db, &from)
        .map(|c| c.project_root)
        .unwrap_or_default();
    let recipient = resolve(&state.db, &from, &project_root, to)?;
    let text = framed(&state.db, &from, message);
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
        let to_project = framed(&db, "task-chat", " done ");
        assert!(to_project.starts_with("Message from Task 1 (a):\n\ndone\n\n"));
        assert!(to_project.contains("send_message to \"Task 1\""));
        let to_task = framed(&db, &project_chat, "do x");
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
        // Another project's chats aren't reachable.
        assert!(resolve(&db, &project_chat, "/proj", "Notes elsewhere").is_err());
        // A plain chat is answered by its handle.
        assert_eq!(address(&db, a), "aaaaaaaa");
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
        let back = resolve(&db, &project_chat, "/proj", &address(&db, &side)).unwrap();
        assert_eq!(back.conversation_id, side);
        assert!(label(&db, &side).starts_with("a side chat of the project chat"));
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
