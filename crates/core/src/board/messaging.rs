//! Messaging between threads: the project thread, task threads, side threads and
//! plain threads can all message each other with `send_message` (sub-agents
//! can't: they only answer the thread that spawned them, see
//! `tools::sub_agent_tools`). Nothing is ever forwarded on its own: a thread
//! only hears from another when that thread sends it something, and a reply
//! is just another `send_message`. A thread's own reply only reaches the user.
//!
//! A message is addressed by `to` (`resolve`): `"project"`, a task's number
//! (`"Task 12"`), `"main"` (or `"parent"`) from a side thread (its main thread), a
//! thread's handle (`handle`, as `list_threads` shows it) or a title only one
//! thread has. Names and titles only match in the sender's own scope: its
//! project's threads (a projectless thread: other projectless threads) and its own
//! side threads. A handle also reaches any other thread `list_threads` can show,
//! in any project or none, so a thread in another project is always
//! addressed by its handle.
//!
//! `list_threads` lists one `Scope` at a time: the caller's project by
//! default, threads without a project, the caller's side threads, or another
//! project, named by its name or root path. `read_thread`
//! (`super::read_thread`) reads any thread `to` can name, and a sub-agent too,
//! by its handle or id (`readable`); `send_message` still can't reach one.
//!
//! Every delivery lands in the receiver's transcript, tagged with the
//! sending thread (`messages.from_thread_id`), and says how to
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
//! Agents answering each other could go on forever, so once a thread has had
//! `MAX_AGENT_MESSAGES_IN_A_ROW` agent messages since a person last wrote
//! in it, further ones arrive as notes until someone does.

use crate::app_context::AppContext;
use crate::backend::{registry, Backend};
use crate::commands;
use crate::db::{self, ThreadSummary};
use crate::state::{AppState, ThreadRoot};
use crate::thread::history::emit_thread_changed;
use crate::thread::{self, ChatMessage};
use crate::tools::PermissionLevel;
use serde_json::json;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

pub const MAX_AGENT_MESSAGES_IN_A_ROW: usize = 8;

/// How many characters of a thread id its handle is.
const HANDLE_LEN: usize = 8;

/// In-memory delivery state; lives in `AppState::mailroom`. Lost on exit:
/// a queued message is already in its sender's transcript as the tool call
/// that sent it.
#[derive(Default)]
pub struct Mailroom {
    /// Messages waiting for a busy thread's turn to end.
    queued: Mutex<HashMap<String, Vec<Queued>>>,
    /// Notes an ACP agent hasn't been sent yet.
    notes: Mutex<HashMap<String, Vec<String>>>,
}

impl Mailroom {
    /// Everything waiting for `thread_id`, as one message from the last
    /// sender — off the queue, so it's delivered once.
    fn take_queued(&self, thread_id: &str) -> Option<(String, String)> {
        let queued = self.queued.lock().unwrap().remove(thread_id)?;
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

/// A thread's handle: the start of its id, short enough to type, which
/// `list_threads` shows and `send_message` takes.
pub(crate) fn handle(thread_id: &str) -> &str {
    let end = thread_id
        .char_indices()
        .nth(HANDLE_LEN)
        .map_or(thread_id.len(), |(i, _)| i);
    &thread_id[..end]
}

/// Who `thread_id` is, as the messages it sends are labelled, to a
/// thread in `viewer_root` (empty when that thread has no project): its project
/// is named when it isn't the viewer's.
pub(super) fn label(db: &db::Db, thread_id: &str, viewer_root: &str) -> String {
    let who = who(db, thread_id);
    match db::get_thread(db, thread_id) {
        Some(c) if c.project_root != viewer_root => format!("{who} {}", place(db, &c.project_root)),
        _ => who,
    }
}

/// `label` without the project.
pub(super) fn who(db: &db::Db, thread_id: &str) -> String {
    if let Some(task) = db::task_for_thread(db, thread_id) {
        return format!("Task {} ({})", task.number, task.title);
    }
    match db::get_thread(db, thread_id) {
        Some(c) if c.role.as_deref() == Some("project") => "the project thread".into(),
        Some(c) if c.role.as_deref() == Some("side") => {
            let main = db::side_thread_main(db, thread_id).unwrap_or_default();
            format!("a side thread of {}", who(db, &main))
        }
        Some(c) if c.role.as_deref() == Some("sub-agent") => {
            let parent = db::sub_agent_parent(db, thread_id).unwrap_or_default();
            format!(
                "the sub-agent \"{}\" of {}",
                c.title.as_deref().unwrap_or("Sub-agent"),
                who(db, &parent)
            )
        }
        Some(c) => format!(
            "the thread \"{}\"",
            c.title.as_deref().unwrap_or("Untitled")
        ),
        None => "another thread".into(),
    }
}

/// Where a thread in `project_root` is, for a thread somewhere else: `in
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

/// Gets a thread ready to be added to when nobody may have opened it
/// in this run: its checkout registered and its in-memory history loaded
/// from disk — before anything new is written, or that would be loaded
/// twice.
pub(crate) fn prepare(state: &AppState, thread_id: &str) -> Result<ThreadSummary, String> {
    let row = db::get_thread(&state.db, thread_id).ok_or("that thread no longer exists")?;
    state
        .thread_roots
        .lock()
        .unwrap()
        .entry(thread_id.to_string())
        .or_insert_with(|| ThreadRoot::for_row(&row.project_root, row.worktree_path.as_deref()));
    thread::history::ensure_in_memory(state, thread_id);
    Ok(row)
}

/// The registry id of the agent `row`'s thread is on.
pub(crate) fn backend_id(state: &AppState, row: &ThreadSummary) -> String {
    row.backend
        .clone()
        .unwrap_or_else(|| state.backends.lock().unwrap().default_backend_id.clone())
}

/// Prepends the notes `thread_id` hasn't been sent yet to `prompt` — what
/// an ACP agent gets, since it keeps its own history.
pub(crate) fn with_pending_notes(state: &AppState, thread_id: &str, prompt: String) -> String {
    let notes = state.mailroom.notes.lock().unwrap().remove(thread_id);
    match notes {
        Some(notes) if !notes.is_empty() => format!(
            "[Messages from other threads since your last turn]\n\n{}\n\n---\n\n{prompt}",
            notes.join("\n\n")
        ),
        _ => prompt,
    }
}

/// Has `row`'s agent read `text` at the start of its next turn, if it's an
/// ACP agent (it keeps its own history, so it gets it with its next prompt,
/// `with_pending_notes`). A native agent reads its transcript, so there's
/// nothing to do for one.
pub(crate) fn note_for_acp_agent(state: &AppState, row: &ThreadSummary, text: String) {
    // Read the id first: `backend_id` takes the `backends` lock itself.
    let id = backend_id(state, row);
    if state.backends.lock().unwrap().is_native(&id) {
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
pub(crate) fn note(ctx: &AppContext, to: &str, from: &str, text: &str) -> Result<(), String> {
    let state = &ctx.state;
    let row = prepare(state, to)?;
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
    // Read the id first: `backend_id` takes the `backends` lock itself.
    let id = backend_id(state, &row);
    if state.backends.lock().unwrap().is_native(&id) {
        thread::remember_in_memory(
            state,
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
    let _ = ctx.emit(
        &format!("thread://{to}/board_note"),
        json!({ "from": from, "content": text, "notice": null }),
    );
    emit_thread_changed(ctx, to, "message");
    Ok(())
}

/// Which preferences' defaults a woken thread runs with when its row
/// doesn't name a model: Settings > Thread's project thread, side thread or task
/// thread ones (a plain thread's row always names one).
fn preference_role(row: &ThreadSummary) -> &'static str {
    match row.role.as_deref() {
        Some("project") => "project",
        Some("side") => "side",
        _ => "task",
    }
}

/// Who answers a thread, and how, when nobody sent from its thread toolbar:
/// what its row has, else Settings > Thread's defaults for its kind of thread.
pub(crate) struct RowSelection {
    pub(crate) backend_id: String,
    /// Empty: none is picked.
    pub(crate) model: String,
    pub(crate) effort: Option<String>,
    pub(crate) agent_mode: Option<String>,
    /// The level the user chose for it, or that threads like it start with.
    pub(crate) level: PermissionLevel,
}

pub(crate) fn row_selection(state: &AppState, row: &ThreadSummary) -> RowSelection {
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
    let chosen = row.permission_mode.as_deref();
    RowSelection {
        backend_id: id,
        model,
        effort,
        agent_mode,
        level: chosen
            .and_then(PermissionLevel::parse)
            .unwrap_or(level_default),
    }
}

/// The backend `row`'s thread answers on when Rust starts its turn
/// (`row_selection`), and the permission level it runs at if its row has none.
pub(crate) fn row_backend(
    state: &AppState,
    row: &ThreadSummary,
) -> Result<(Arc<dyn Backend>, PermissionLevel), String> {
    let picked = row_selection(state, row);
    let backend = registry::resolve(
        state,
        &picked.backend_id,
        &picked.model,
        picked.effort.as_deref(),
        picked.agent_mode.as_deref(),
    )?;
    Ok((backend, picked.level))
}

/// Sends `text` to `to` from `from` and has it answer — now, or once its
/// current turn ends.
pub(crate) fn wake(
    ctx: &AppContext,
    to: &str,
    from: &str,
    text: String,
) -> Result<Delivered, String> {
    let state = &ctx.state;
    if thread::is_generating(state, to) {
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
            ctx,
            to,
            from,
            &format!(
                "{text}\n\n(Not answered automatically: other threads have messaged this one \
                 {MAX_AGENT_MESSAGES_IN_A_ROW} times in a row. Write here to carry on.)"
            ),
        )?;
        return Ok(Delivered::Paused);
    }
    let row = prepare(state, to)?;
    let (backend, level_default) = row_backend(state, &row)?;
    if row.permission_mode.is_none() {
        crate::tools::set_level(state, to, level_default);
    }
    let message = ChatMessage {
        role: "user".into(),
        content: text.clone(),
        tool_calls: None,
        attachments: Vec::new(),
    };
    db::save_message_from(&state.db, to, &row.project_root, &message, Some(from));
    thread::remember_in_memory(state, to, message);
    let _ = ctx.emit(
        &format!("thread://{to}/agent_message"),
        json!({ "from": from, "content": &text }),
    );
    emit_thread_changed(ctx, to, "message");
    let task_ctx = ctx.clone();
    let to = to.to_string();
    ctx.spawn(async move {
        // A failure shows on the thread's own error event.
        let _ = backend.continue_turn(&task_ctx, &to, text).await;
    });
    Ok(Delivered::Now)
}

/// Who a `send_message` goes to, worked out before anything is delivered;
/// also the thread a `read_thread` reads.
#[derive(Debug, PartialEq)]
pub(super) struct Recipient {
    pub(super) thread_id: String,
    /// How the sender's result names it: "the project thread", "Task 12".
    pub(super) label: String,
}

/// Which threads `list_threads` lists, from its `scope` (`parse_scope`).
#[derive(Debug, PartialEq)]
enum Scope {
    /// The threads in the project at this root.
    Project(String),
    /// Threads without a project.
    NoProject,
    /// The caller's own side threads, which no other scope lists.
    Side,
}

/// Reads `list_threads`'s `scope` for a caller in `project_root` (empty when
/// it has no project). Left out, it's the caller's own project, or threads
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
            "This thread has no project, so there's no current project to list. Use scope \
             \"no_project\" for threads without one, \"side\" for this thread's side threads, or a \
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
            "There's no project `{scope}` ({}). Or use scope \"project\" for this thread's own \
             project, \"no_project\" for threads without one, or \"side\" for its side threads.",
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

/// The threads in `scope` that `from` can message. Not itself.
fn threads_in(db: &db::Db, from: &str, scope: &Scope) -> Vec<ThreadSummary> {
    let root = match scope {
        Scope::Project(root) => root.as_str(),
        Scope::NoProject => "",
        Scope::Side => {
            return db::side_threads_of(db, from)
                .iter()
                .filter_map(|id| db::get_thread(db, id))
                .collect();
        }
    };
    db::list_all_threads(db)
        .into_iter()
        .filter(|c| c.project_root == root && c.id != from)
        .collect()
}

/// The threads `from` can reach by title: every listed thread in its project
/// (projectless threads: every projectless thread), plus its own side threads,
/// which the nav panel doesn't list. Not itself.
fn reachable(db: &db::Db, from: &str, project_root: &str) -> Vec<ThreadSummary> {
    let own = if project_root.is_empty() {
        Scope::NoProject
    } else {
        Scope::Project(project_root.to_string())
    };
    let mut threads = threads_in(db, from, &own);
    threads.extend(threads_in(db, from, &Scope::Side));
    threads
}

/// How `thread` is addressed in `send_message`'s `to` by a thread in
/// `viewer_root`: `"project"` or `"Task 12"` from the same project, else its
/// handle, which works from anywhere.
pub(super) fn address(db: &db::Db, thread: &str, viewer_root: &str) -> String {
    let row = db::get_thread(db, thread);
    if row.as_ref().is_some_and(|c| c.project_root != viewer_root) {
        return handle(thread).to_string();
    }
    if let Some(task) = db::task_for_thread(db, thread) {
        return format!("Task {}", task.number);
    }
    match row {
        Some(c) if c.role.as_deref() == Some("project") => "project".into(),
        _ => handle(thread).to_string(),
    }
}

/// Whether `to` could be (the start of) a thread id rather than a
/// title: hex digits and dashes, at least six of them.
fn looks_like_handle(to: &str) -> bool {
    to.len() >= 6 && to.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// The threads among `threads` that `to` names by id or handle.
fn by_handle<'a>(threads: &'a [ThreadSummary], to: &str) -> Vec<&'a ThreadSummary> {
    let lower = to.to_lowercase();
    threads
        .iter()
        .filter(|c| c.id == to || (looks_like_handle(to) && c.id.starts_with(&lower)))
        .collect()
}

/// The thread top-level thread `from` means by `to`: `send_message`'s
/// `to`, and `read_thread`'s `thread`, which takes exactly the same (`resolve`).
pub(super) fn recipient(db: &db::Db, from: &str, to: &str) -> Result<Recipient, String> {
    let project_root = db::get_thread(db, from)
        .map(|c| c.project_root)
        .unwrap_or_default();
    resolve(db, from, &project_root, to)
}

/// The thread top-level thread `from` can read by `thread`: whatever
/// `recipient` resolves, else a sub-agent's thread, named by its
/// handle or id. Sub-agents are hidden, so `recipient` never reaches one:
/// only its parent messages it (`message_sub_agent`), but any thread can read
/// it (`read_thread`, an `@thread:` mention). Never use this for sending.
pub(super) fn readable(db: &db::Db, from: &str, thread: &str) -> Result<Recipient, String> {
    let err = match recipient(db, from, thread) {
        Ok(found) => return Ok(found),
        Err(err) => err,
    };
    let to = thread.trim().trim_matches('"').trim();
    let viewer_root = db::get_thread(db, from)
        .map(|c| c.project_root)
        .unwrap_or_default();
    let subs = db::list_sub_agent_threads(db);
    match by_handle(&subs, to).as_slice() {
        [one] => Ok(Recipient {
            thread_id: one.id.clone(),
            label: label(db, &one.id, &viewer_root),
        }),
        [] => Err(err),
        _ => Err(format!(
            "`{to}` matches more than one sub-agent; use its full id instead."
        )),
    }
}

/// `send_message`'s recipient for `to`: `recipient`'s, with a sub-agent
/// refused by name rather than as a thread nobody has.
fn message_recipient(db: &db::Db, from: &str, to: &str) -> Result<Recipient, String> {
    recipient(db, from, to).map_err(|err| match readable(db, from, to) {
        Ok(sub) if db::is_sub_agent(db, &sub.thread_id) => format!(
            "`{}` is {}. send_message can't reach a sub-agent: only the thread that spawned it \
             can, with message_sub_agent. read_thread can still read it.",
            to.trim(),
            sub.label
        ),
        _ => err,
    })
}

/// Resolves `to` for a message from `from` (in `project_root`, empty when
/// it has no project): in `from`'s own scope first, then by handle among
/// every thread `list_threads` lists.
fn resolve(db: &db::Db, from: &str, project_root: &str, to: &str) -> Result<Recipient, String> {
    let to = to.trim().trim_matches('"').trim();
    if to.is_empty() {
        return Err("`to` is empty".into());
    }
    let has_project = !project_root.is_empty();

    if to.eq_ignore_ascii_case("project") || to.eq_ignore_ascii_case("project thread") {
        if !has_project {
            return Err(
                "This thread has no project, so there's no project thread to message.".into(),
            );
        }
        let project_thread = db::ensure_project_thread(db, project_root);
        if project_thread == from {
            return Err("This is the project thread.".into());
        }
        return Ok(Recipient {
            thread_id: project_thread,
            label: "the project thread".into(),
        });
    }

    if to.eq_ignore_ascii_case("parent") || to.eq_ignore_ascii_case("main") {
        let main = db::side_thread_main(db, from).ok_or(
            "Only a side thread has a main thread (the thread it was opened from). Address this one by \
             \"project\", a task's number, or a handle from list_threads.",
        )?;
        return Ok(Recipient {
            label: label(db, &main, project_root),
            thread_id: main,
        });
    }

    // A handle can be all digits, so a bare number is only refused when no
    // thread has it as its handle.
    if let Some(n) = crate::tools::board_tools::bare_number(to) {
        let all = db::list_all_threads(db);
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
            let thread_id = task.thread_id.clone().ok_or_else(|| {
                format!(
                    "Task {} hasn't been started, so it has no thread to message yet.",
                    task.number
                )
            })?;
            if thread_id == from {
                return Err("That's this thread.".into());
            }
            return Ok(Recipient {
                thread_id,
                label: format!("Task {}", task.number),
            });
        }
    }

    let threads = reachable(db, from, project_root);
    let mut matches = by_handle(&threads, to);
    if matches.is_empty() {
        matches = threads
            .iter()
            .filter(|c| {
                c.title
                    .as_deref()
                    .is_some_and(|t| t.trim().eq_ignore_ascii_case(to))
            })
            .collect();
    }
    // Not in its own scope: a handle still reaches a thread anywhere else.
    let anywhere: Vec<ThreadSummary>;
    if matches.is_empty() {
        anywhere = db::list_all_threads(db)
            .into_iter()
            .filter(|c| c.id != from)
            .collect();
        matches = by_handle(&anywhere, to);
    }
    match matches.as_slice() {
        [one] => Ok(Recipient {
            thread_id: one.id.clone(),
            label: label(db, &one.id, project_root),
        }),
        [] => Err(format!(
            "No thread matches `{to}`. Use \"project\"{}, \"main\" from a side thread, a handle \
             from list_threads (any scope), or an exact title from your own project's list.",
            if has_project {
                ", a task's number (\"Task 12\")"
            } else {
                ""
            }
        )),
        many => Err(format!(
            "`{to}` matches more than one thread; use its handle instead:\n{}",
            many.iter()
                .map(|c| thread_line(db, c, project_root))
                .collect::<Vec<_>>()
                .join("\n")
        )),
    }
}

/// One `list_threads` line, for a caller in `viewer_root`: the thread's
/// project shows when it isn't the caller's.
fn thread_line(db: &db::Db, thread: &ThreadSummary, viewer_root: &str) -> String {
    let title = thread.title.as_deref().unwrap_or("Untitled");
    let kind = if let Some(task) = db::task_for_thread(db, &thread.id) {
        format!("Task {}'s thread", task.number)
    } else {
        match thread.role.as_deref() {
            Some("project") => "the project thread".into(),
            Some("side") => "a side thread of this thread".into(),
            _ => "thread".into(),
        }
    };
    let place = if thread.project_root == viewer_root {
        String::new()
    } else {
        format!(" {}", place(db, &thread.project_root))
    };
    format!(
        "- `{}` · {kind} · \"{title}\"{place} (send to \"{}\")",
        handle(&thread.id),
        address(db, &thread.id, viewer_root)
    )
}

/// The `list_threads` tool: the threads `thread_id` can message in `scope`
/// (`parse_scope`).
pub(crate) fn list_threads(
    state: &AppState,
    thread_id: &str,
    scope: Option<&str>,
) -> Result<String, String> {
    let from = commands::top_level_thread_id(state, thread_id);
    thread_list(&state.db, &from, scope)
}

/// `list_threads` for top-level thread `from`.
fn thread_list(db: &db::Db, from: &str, scope: Option<&str>) -> Result<String, String> {
    let project_root = db::get_thread(db, from)
        .map(|c| c.project_root)
        .unwrap_or_default();
    let scope = parse_scope(db, &project_root, scope)?;
    let mut threads = threads_in(db, from, &scope);
    let (heading, none) = match &scope {
        Scope::Project(root) if *root == project_root => (
            format!("Threads in this project (\"{}\"):", project_name(db, root)),
            "No other threads in this project.".to_string(),
        ),
        Scope::Project(root) => (
            format!(
                "Threads in project \"{}\" ({root}), each sent to by its handle:",
                project_name(db, root)
            ),
            format!("No threads in project \"{}\".", project_name(db, root)),
        ),
        Scope::NoProject if project_root.is_empty() => (
            "Threads without a project, like this one:".to_string(),
            "No other threads without a project.".to_string(),
        ),
        Scope::NoProject => (
            "Threads without a project, each sent to by its handle:".to_string(),
            "No threads without a project.".to_string(),
        ),
        Scope::Side => (
            "This thread's side threads:".to_string(),
            "This thread has no side threads.".to_string(),
        ),
    };
    let mut lines = Vec::new();
    // A side thread's main thread comes first, as its "main".
    if let Some(main) = db::side_thread_main(db, from) {
        if let Some(i) = threads.iter().position(|c| c.id == main) {
            let row = threads.remove(i);
            lines.push(format!(
                "{} — also \"main\"",
                thread_line(db, &row, &project_root)
            ));
        }
    }
    lines.extend(threads.iter().map(|c| thread_line(db, c, &project_root)));
    let mut text = if lines.is_empty() {
        none
    } else {
        format!("{heading}\n{}", lines.join("\n"))
    };
    let sides = db::side_threads_of(db, from).len();
    if scope != Scope::Side && sides > 0 {
        text.push_str(&format!(
            "\n\nThis thread also has {sides} side thread{}: list them with scope \"side\".",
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

/// The `send_message` tool: from the calling thread to `to` (see
/// `resolve`). Wakes the receiver; its answer only comes back if it sends
/// one.
pub(crate) fn send_message(
    ctx: &AppContext,
    thread_id: &str,
    to: &str,
    message: &str,
) -> Result<String, String> {
    if message.trim().is_empty() {
        return Err("`message` is empty".into());
    }
    let state = &ctx.state;
    let from = commands::top_level_thread_id(state, thread_id);
    let recipient = message_recipient(&state.db, &from, to)?;
    let to_root = db::get_thread(&state.db, &recipient.thread_id)
        .map(|c| c.project_root)
        .unwrap_or_default();
    let text = framed(&state.db, &from, &to_root, message);
    let name = recipient.label;
    Ok(
        match wake(ctx, &recipient.thread_id, &from, text)? {
            Delivered::Now => format!("Sent to {name}. It answers with send_message if it has something to say; nothing else it writes comes back."),
            Delivered::Queued => format!("Sent: {name} is busy and gets it once its current turn ends."),
            Delivered::Paused => format!("Left as a note: {name} has had too many agent messages in a row, so it isn't answering them automatically until the user writes there."),
        },
    )
}

/// A turn on `thread_id` just ended (`thread::set_generating`). Anything
/// that waited for it goes now — once: it's taken off the queue before it's
/// sent. `true` when that starts another turn.
pub(crate) fn on_turn_end(ctx: &AppContext, thread_id: &str) -> bool {
    // The user's own queued message goes first; whatever else waited
    // waits for the turn it starts to end.
    if thread::queue::on_turn_end(ctx, thread_id) {
        return true;
    }
    let state = &ctx.state;
    if let Some((from, text)) = state.mailroom.take_queued(thread_id) {
        let _ = wake(ctx, thread_id, &from, text);
        return true;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use db::{Db, NewTask};

    fn temp_db() -> Db {
        Db::open(
            crate::test_support::scratch_dir()
                .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4())),
        )
    }

    /// A started Task 1 in "/proj" with thread "task-thread"; and the project
    /// thread's id.
    fn board() -> (Db, String) {
        let db = temp_db();
        let project_thread = db::ensure_project_thread(&db, "/proj");
        let task = db::create_task(
            &db,
            "/proj",
            NewTask {
                title: "a".into(),
                ..Default::default()
            },
        )
        .unwrap();
        db::set_task_thread(&db, &task.id, Some("task-thread"), true);
        (db, project_thread)
    }

    fn thread(db: &Db, id: &str, root: &str, title: &str) {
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
        db::set_thread_title(db, id, Some(title));
    }

    #[test]
    fn a_note_is_saved_and_shown_without_starting_a_turn() {
        let t = crate::app_context::tests::test_context();
        thread(t.ctx.db(), "to", "/proj", "Receiver");
        db::set_thread_backend(t.ctx.db(), "to", "/proj", "claude-code", None, None, None);

        note(&t.ctx, "to", "from", "fyi").unwrap();

        assert!(!thread::is_generating(&t.ctx.state, "to"));
        assert_eq!(
            t.events.take(),
            [
                (
                    "thread://to/board_note".into(),
                    json!({ "from": "from", "content": "fyi", "notice": null })
                ),
                (
                    "thread://changed".into(),
                    json!({ "threadId": "to", "reason": "message" })
                ),
            ]
        );
        assert!(note(&t.ctx, "missing", "from", "fyi").is_err());
        assert!(t.events.take().is_empty());
    }

    #[test]
    fn a_task_reaches_the_project_thread_and_back_by_number() {
        let (db, project_thread) = board();
        let to_project = resolve(&db, "task-thread", "/proj", "project").unwrap();
        assert_eq!(to_project.thread_id, project_thread);
        for to in ["#1", "1"] {
            let err = resolve(&db, &project_thread, "/proj", to).unwrap_err();
            assert!(err.contains("Write a task as \"Task 1\""), "{err}");
        }
        for to in ["Task 1", "task 1", "task-1"] {
            let to_task = resolve(&db, &project_thread, "/proj", to).unwrap();
            assert_eq!(to_task.thread_id, "task-thread", "{to}");
            assert_eq!(to_task.label, "Task 1");
        }
        assert!(resolve(&db, &project_thread, "/proj", "project").is_err());
        assert!(resolve(&db, "task-thread", "/proj", "Task 1").is_err());
        assert!(resolve(&db, "task-thread", "/proj", "Task 9").is_err());
    }

    #[test]
    fn a_message_says_who_it_is_from_and_how_to_answer() {
        let (db, project_thread) = board();
        let to_project = framed(&db, "task-thread", "/proj", " done ");
        assert!(to_project.starts_with("Message from Task 1 (a):\n\ndone\n\n"));
        assert!(to_project.contains("send_message to \"Task 1\""));
        let to_task = framed(&db, &project_thread, "/proj", "do x");
        assert!(to_task.starts_with("Message from the project thread:"));
        assert!(to_task.contains("send_message to \"project\""));
    }

    #[test]
    fn plain_threads_are_reached_by_handle_or_a_unique_title() {
        let (db, project_thread) = board();
        let a = "aaaaaaaa-1111-4000-8000-000000000000";
        let b = "bbbbbbbb-2222-4000-8000-000000000000";
        let c = "cccccccc-3333-4000-8000-000000000000";
        thread(&db, a, "/proj", "Notes");
        thread(&db, b, "/proj", "Twin");
        thread(&db, c, "/proj", "Twin");
        thread(&db, "elsewhere", "/other", "Notes elsewhere");

        assert_eq!(handle(a), "aaaaaaaa");
        assert_eq!(
            resolve(&db, &project_thread, "/proj", "aaaaaaaa")
                .unwrap()
                .thread_id,
            a
        );
        assert_eq!(
            resolve(&db, &project_thread, "/proj", "notes")
                .unwrap()
                .thread_id,
            a
        );
        let twins = resolve(&db, &project_thread, "/proj", "Twin").unwrap_err();
        assert!(
            twins.contains("`bbbbbbbb`") && twins.contains("`cccccccc`"),
            "{twins}"
        );
        assert_eq!(
            resolve(&db, &project_thread, "/proj", "bbbbbbbb")
                .unwrap()
                .thread_id,
            b
        );
        // Another project's threads aren't reachable by title.
        assert!(resolve(&db, &project_thread, "/proj", "Notes elsewhere").is_err());
        // A plain thread is answered by its handle.
        assert_eq!(address(&db, a, "/proj"), "aaaaaaaa");
    }

    #[test]
    fn a_side_thread_reaches_its_main_thread_and_is_reached_back() {
        let (db, project_thread) = board();
        let side = "dddddddd-4444-4000-8000-000000000000".to_string();
        db::ensure_side_thread(&db, &side, &project_thread).unwrap();
        let up = resolve(&db, &side, "/proj", "main").unwrap();
        assert_eq!(up.thread_id, project_thread);
        assert_eq!(up.label, "the project thread");
        // "parent" still means the same.
        let old = resolve(&db, &side, "/proj", "parent").unwrap();
        assert_eq!(old.thread_id, project_thread);
        // Only side threads have a main thread.
        assert!(resolve(&db, "task-thread", "/proj", "main").is_err());
        // The main thread answers it by its handle.
        let back = resolve(&db, &project_thread, "/proj", &address(&db, &side, "/proj")).unwrap();
        assert_eq!(back.thread_id, side);
        assert!(label(&db, &side, "/proj").starts_with("a side thread of the project thread"));
    }

    #[test]
    fn projectless_threads_have_no_project_or_tasks() {
        let db = temp_db();
        let a = "aaaaaaaa-1111-4000-8000-000000000000";
        let b = "bbbbbbbb-2222-4000-8000-000000000000";
        thread(&db, a, "", "One");
        thread(&db, b, "", "Two");
        assert!(resolve(&db, a, "", "project").is_err());
        assert_eq!(resolve(&db, a, "", "Two").unwrap().thread_id, b);
        assert!(resolve(&db, a, "", "Task 1").is_err());
    }

    const PLAIN: &str = "aaaaaaaa-1111-4000-8000-000000000000";
    const SIDE: &str = "dddddddd-4444-4000-8000-000000000000";
    const OTHER_TASK: &str = "eeeeeeee-5555-4000-8000-000000000000";
    const LOOSE: &str = "ffffffff-6666-4000-8000-000000000000";
    const LOOSE_TOO: &str = "abababab-7777-4000-8000-000000000000";

    /// `board()`, plus a plain thread and a side thread of the project thread in
    /// "/proj", project "other" with its project thread and a started Task 1,
    /// and two threads without a project. Returns the db and both project
    /// threads.
    fn two_projects() -> (Db, String, String) {
        let (db, project_thread) = board();
        thread(&db, PLAIN, "/proj", "Notes");
        db::ensure_side_thread(&db, SIDE, &project_thread).unwrap();
        let other_thread = db::ensure_project_thread(&db, "/other");
        thread(&db, OTHER_TASK, "/other", "Other task");
        let task = db::create_task(
            &db,
            "/other",
            NewTask {
                title: "o".into(),
                ..Default::default()
            },
        )
        .unwrap();
        db::set_task_thread(&db, &task.id, Some(OTHER_TASK), true);
        thread(&db, LOOSE, "", "Loose");
        thread(&db, LOOSE_TOO, "", "Loose too");
        (db, project_thread, other_thread)
    }

    #[test]
    fn list_threads_lists_the_callers_project_by_default() {
        let (db, project_thread, _) = two_projects();
        for scope in [None, Some("project"), Some("proj"), Some("/proj")] {
            let list = thread_list(&db, &project_thread, scope).unwrap();
            assert!(
                list.starts_with("Threads in this project (\"proj\"):"),
                "{list}"
            );
            assert!(list.contains("`aaaaaaaa` · thread · \"Notes\" (send to \"aaaaaaaa\")"));
            assert!(!list.contains("eeeeeeee") && !list.contains("ffffffff"));
            // Its side threads are their own scope.
            assert!(!list.contains("`dddddddd`"));
            assert!(list
                .ends_with("This thread also has 1 side thread: list them with scope \"side\"."));
        }
    }

    #[test]
    fn list_threads_lists_side_threads_and_threads_without_a_project() {
        let (db, project_thread, _) = two_projects();
        let side = thread_list(&db, &project_thread, Some("side")).unwrap();
        assert!(side.starts_with("This thread's side threads:"), "{side}");
        assert!(side.contains("`dddddddd` · a side thread of this thread"));
        assert!(!side.contains("aaaaaaaa"));
        assert_eq!(
            thread_list(&db, PLAIN, Some("side")).unwrap(),
            "This thread has no side threads."
        );

        let loose = thread_list(&db, &project_thread, Some("no_project")).unwrap();
        assert!(
            loose.contains("`ffffffff` · thread · \"Loose\" (no project) (send to \"ffffffff\")")
        );
        assert!(!loose.contains("aaaaaaaa"));
    }

    #[test]
    fn list_threads_lists_another_project_by_name_or_path() {
        let (db, project_thread, other_thread) = two_projects();
        for scope in ["other", "OTHER", "/other", "/other/"] {
            let list = thread_list(&db, &project_thread, Some(scope)).unwrap();
            assert!(
                list.starts_with("Threads in project \"other\" (/other)"),
                "{list}"
            );
            assert!(list.contains(&format!(
                "`{}` · the project thread · \"Board\" in project \"other\" (send to \"{}\")",
                handle(&other_thread),
                handle(&other_thread)
            )));
            // "Task 1" would be this project's Task 1, so it's the handle.
            assert!(list.contains(
                "`eeeeeeee` · Task 1's thread · \"Other task\" in project \"other\" (send to \"eeeeeeee\")"
            ));
            assert!(!list.contains("aaaaaaaa"));
        }
        let err = thread_list(&db, &project_thread, Some("nowhere")).unwrap_err();
        assert!(err.contains("There's no project `nowhere`"), "{err}");
        assert!(
            err.contains("\"proj\"") && err.contains("\"other\""),
            "{err}"
        );
    }

    #[test]
    fn a_projectless_thread_lists_threads_without_a_project_by_default() {
        let (db, _, _) = two_projects();
        let list = thread_list(&db, LOOSE, None).unwrap();
        assert!(
            list.starts_with("Threads without a project, like this one:"),
            "{list}"
        );
        assert!(list.contains("`abababab` · thread · \"Loose too\" (send to \"abababab\")"));
        assert!(!list.contains("`ffffffff`") && !list.contains("aaaaaaaa"));
        let err = thread_list(&db, LOOSE, Some("project")).unwrap_err();
        assert!(err.contains("no current project") && err.contains("\"no_project\""));
        assert!(
            err.contains("known projects:") && err.contains("\"proj\""),
            "{err}"
        );
        // It can still look at a project's threads.
        let list = thread_list(&db, LOOSE, Some("proj")).unwrap();
        assert!(list.contains("`aaaaaaaa` · thread · \"Notes\" in project \"proj\""));
    }

    #[test]
    fn a_handle_reaches_a_thread_in_any_project_but_a_title_does_not() {
        let (db, project_thread, other_thread) = two_projects();
        let there = resolve(&db, &project_thread, "/proj", "eeeeeeee").unwrap();
        assert_eq!(there.thread_id, OTHER_TASK);
        assert_eq!(there.label, "Task 1 (o) in project \"other\"");
        assert!(resolve(&db, &project_thread, "/proj", "Other task").is_err());
        // "Task 1" and "project" stay this project's.
        assert_eq!(
            resolve(&db, &project_thread, "/proj", "Task 1")
                .unwrap()
                .thread_id,
            "task-thread"
        );
        assert_eq!(
            resolve(&db, OTHER_TASK, "/other", "project")
                .unwrap()
                .thread_id,
            other_thread
        );

        let loose = resolve(&db, &project_thread, "/proj", "ffffffff").unwrap();
        assert_eq!(loose.thread_id, LOOSE);
        assert_eq!(loose.label, "the thread \"Loose\" (no project)");
        assert!(resolve(&db, &project_thread, "/proj", "Loose").is_err());
        let back = resolve(&db, LOOSE, "", handle(&project_thread)).unwrap();
        assert_eq!(back.thread_id, project_thread);
        assert_eq!(back.label, "the project thread in project \"proj\"");
    }

    #[test]
    fn a_handle_of_only_digits_is_a_handle_not_a_task_number() {
        let (db, project_thread) = board();
        let digits = "64597868-1111-4000-8000-000000000000";
        thread(&db, digits, "/other", "Digits");
        assert_eq!(
            resolve(&db, &project_thread, "/proj", "64597868")
                .unwrap()
                .thread_id,
            digits
        );
        let err = resolve(&db, &project_thread, "/proj", "#64597868").unwrap_err();
        assert!(err.contains("Write a task as"), "{err}");
        let err = resolve(&db, &project_thread, "/proj", "12345678").unwrap_err();
        assert!(err.contains("Write a task as \"Task 12345678\""), "{err}");
    }

    #[test]
    fn a_message_from_another_project_is_answered_by_handle() {
        let (db, project_thread, _) = two_projects();
        let to_other = framed(&db, &project_thread, "/other", "hi");
        assert!(
            to_other.starts_with("Message from the project thread in project \"proj\":"),
            "{to_other}"
        );
        assert!(to_other.contains(&format!("send_message to \"{}\"", handle(&project_thread))));
        let from_other = framed(&db, OTHER_TASK, "/proj", "done");
        assert!(from_other.starts_with("Message from Task 1 (o) in project \"other\":"));
        assert!(from_other.contains("send_message to \"eeeeeeee\""));
        let to_loose = framed(&db, PLAIN, "", "hey");
        assert!(to_loose.starts_with("Message from the thread \"Notes\" in project \"proj\":"));
        // Within a project it's still the short name.
        assert!(framed(&db, OTHER_TASK, "/other", "x").contains("send_message to \"Task 1\""));
    }

    #[test]
    fn a_sub_agent_is_readable_but_send_message_refuses_it() {
        let (db, project_thread) = board();
        thread(&db, "aaaaaaaa-1111", "/proj", "Notes");
        let sub = "5ab5ab5a-6666-4000-8000-000000000000";
        db::record_sub_agent_started(&db, sub, "aaaaaaaa-1111", "Check the tests", "model", None);

        assert!(recipient(&db, &project_thread, "5ab5ab5a").is_err());
        for thread in ["5ab5ab5a", sub, "\"5AB5AB5A\""] {
            let found = readable(&db, &project_thread, thread).unwrap();
            assert_eq!(found.thread_id, sub);
            assert_eq!(
                found.label,
                "the sub-agent \"Check the tests\" of the thread \"Notes\""
            );
        }
        // A thread send_message reaches still resolves the same way.
        assert_eq!(
            readable(&db, &project_thread, "Notes").unwrap(),
            recipient(&db, &project_thread, "Notes").unwrap()
        );
        assert!(readable(&db, &project_thread, "Check the tests").is_err());

        let err = message_recipient(&db, &project_thread, "5ab5ab5a").unwrap_err();
        assert!(
            err.starts_with(
                "`5ab5ab5a` is the sub-agent \"Check the tests\" of the thread \"Notes\". \
                 send_message can't reach a sub-agent: only the thread that spawned it can, with \
                 message_sub_agent."
            ),
            "{err}"
        );
        let unknown = message_recipient(&db, &project_thread, "ffffffff").unwrap_err();
        assert!(unknown.starts_with("No thread matches"), "{unknown}");
    }

    #[test]
    fn a_queued_message_is_delivered_once() {
        let mailroom = Mailroom::default();
        for text in ["one", "two"] {
            mailroom
                .queued
                .lock()
                .unwrap()
                .entry("task-thread".into())
                .or_default()
                .push(Queued {
                    from: "project".into(),
                    text: text.into(),
                });
        }
        let (from, text) = mailroom.take_queued("task-thread").unwrap();
        assert_eq!(from, "project");
        assert_eq!(text, "one\n\n---\n\ntwo");
        assert!(mailroom.take_queued("task-thread").is_none());
    }

    /// A thread with no saved agent falls back to the default one, read
    /// under the `backends` lock: noting it must not take that lock twice
    /// (it hung, holding the lock, before).
    #[test]
    fn noting_a_thread_without_a_saved_agent_does_not_deadlock() {
        let state = crate::thread::tests::test_state();
        thread(&state.db, "t", "/proj", "a");
        let row = db::get_thread(&state.db, "t").unwrap();
        assert!(row.backend.is_none());
        let id = backend_id(&state, &row);
        let native = state.backends.lock().unwrap().is_native(&id);
        note_for_acp_agent(&state, &row, "hello".into());
        let queued = state.mailroom.notes.lock().unwrap().get("t").cloned();
        assert_eq!(queued.is_some(), !native);
    }
}
