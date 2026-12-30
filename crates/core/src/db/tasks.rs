//! `tasks` table access — the cards on a project's board (see
//! `board/mod.rs` for the commands and `epics.rs` for what they're grouped
//! by).
//!
//! A task belongs to a `projects` row and is addressed two ways: its uuid,
//! and a short per-project `number` (shown as `Task 12`, see `task_label`) taken
//! from `projects.next_task_number`, which is what people and agents actually
//! type. Numbers are never reused, even after a delete, so an old `Task 12` in a
//! transcript can't silently start meaning a different task.
//!
//! Plain words (not `#12`) keep task numbers apart from GitHub PR and issue
//! numbers in the same sentence ("PR #198 for Task 114"), so a reference must
//! say it's a task: `parse_task_number` takes no `#12`, and no bare `12`
//! either, which could be any number.
//!
//! A task can also have a name of its own, its `label` (`ENG-482`), which is
//! shown in place of the number: what it's called where it was imported from.
//! `Task 12` still finds it.
//!
//! Order within a column is a fractional `position`: moving a card writes
//! only that card's row, picking the midpoint between its new neighbours.
//! When two neighbours get too close to split (`MIN_GAP`), the column is
//! renumbered first.

use super::projects::{ensure_project_connection, existing_project_id};
use super::{now, Db};
use ai_leash_protocol::board::BoardSummary;
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const TASK_STATUSES: &[&str] = &["backlog", "todo", "in_progress", "review", "done"];
pub const TASK_PRIORITIES: &[&str] = &["urgent", "high", "medium", "low"];
pub const TASK_SIZES: &[&str] = &["xs", "s", "m", "l", "xl"];

/// Gap between consecutive positions after a renumber, and for a card
/// appended to the end of a column.
const POSITION_STEP: f64 = 1024.0;
/// Below this, two neighbours are renumbered before a card goes between.
const MIN_GAP: f64 = 1e-6;

/// Overrides for a task thread. The legacy task `backend_id` is ignored;
/// `model_backend_id` associates a saved model selection with its provider.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentDefaults {
    /// A backend's registry id (one of our providers, or an ACP agent).
    pub backend_id: Option<String>,
    pub model_backend_id: Option<String>,
    pub model: Option<String>,
    /// Reasoning effort. Stored as `thinking` before the effort rename.
    #[serde(alias = "thinking")]
    pub effort: Option<String>,
    /// AI Leash's own permission level (`tools::PermissionLevel`'s ids).
    pub permission_mode: Option<String>,
    /// An ACP agent's own mode, for agents that offer modes.
    pub agent_mode: Option<String>,
}

impl AgentDefaults {
    /// Empty strings dropped, and `permission_mode` checked.
    pub fn cleaned(self) -> Result<Self, String> {
        let keep = |v: Option<String>| v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        let cleaned = Self {
            backend_id: keep(self.backend_id),
            model_backend_id: keep(self.model_backend_id),
            model: keep(self.model),
            effort: keep(self.effort),
            permission_mode: keep(self.permission_mode),
            agent_mode: keep(self.agent_mode),
        };
        if let Some(mode) = cleaned.permission_mode.as_deref() {
            check(
                mode,
                &["ask-first", "auto-review", "full-access"],
                "permission level",
            )?;
        }
        Ok(cleaned)
    }

    pub fn is_empty(&self) -> bool {
        self == &Self::default()
    }

    fn to_column(&self) -> Option<String> {
        (!self.is_empty()).then(|| serde_json::to_string(self).unwrap_or_default())
    }

    fn from_column(value: Option<String>) -> Self {
        value
            .and_then(|v| serde_json::from_str(&v).ok())
            .unwrap_or_default()
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Task {
    pub id: String,
    pub project_id: String,
    pub epic_id: Option<String>,
    pub number: i64,
    pub title: String,
    pub description: String,
    pub status: String,
    pub priority: String,
    pub size: Option<String>,
    pub position: f64,
    /// The thread that was made for it (`db::thread_tasks`).
    pub thread_id: Option<String>,
    /// Whether the project thread started it (`start_task`). Its thread then
    /// reports to the project thread with `send_message` when it's done; one
    /// the user started doesn't. Set at each start, never changed after.
    pub started_by_project: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub started_at: Option<i64>,
    pub completed_at: Option<i64>,
    /// Which agent its thread starts with, where it differs from the board's.
    pub agent: AgentDefaults,
    /// What it's called in place of `Task 12`. Unique on its board.
    pub label: Option<String>,
    pub issue_url: Option<String>,
    pub pull_request_url: Option<String>,
    /// It's in Done without having been done: nobody is going to.
    pub dropped: bool,
}

impl Task {
    /// What it's called everywhere: its label, or `Task 12`.
    pub fn name(&self) -> String {
        self.label
            .clone()
            .unwrap_or_else(|| task_label(self.number))
    }
}

const TASK_COLUMNS: &str = "id, project_id, epic_id, number, title, description, status, \
     priority, size, position, thread_id, started_by_project, created_at, \
     updated_at, started_at, completed_at, agent_defaults, label, issue_url, \
     pull_request_url, dropped";

fn task_from_row(row: &Row) -> rusqlite::Result<Task> {
    Ok(Task {
        id: row.get(0)?,
        project_id: row.get(1)?,
        epic_id: row.get(2)?,
        number: row.get(3)?,
        title: row.get(4)?,
        description: row.get(5)?,
        status: row.get(6)?,
        priority: row.get(7)?,
        size: row.get(8)?,
        position: row.get(9)?,
        thread_id: row.get(10)?,
        started_by_project: row.get(11)?,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
        started_at: row.get(14)?,
        completed_at: row.get(15)?,
        agent: AgentDefaults::from_column(row.get(16)?),
        label: row.get(17)?,
        issue_url: row.get(18)?,
        pull_request_url: row.get(19)?,
        dropped: row.get(20)?,
    })
}

/// A field-by-field change to a task. `None` leaves a field alone; for the
/// nullable fields, `Some(None)` clears it.
#[derive(Default, Debug, Clone, PartialEq)]
pub struct TaskPatch {
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub size: Option<Option<String>>,
    pub epic_id: Option<Option<String>>,
    /// Replaces the task's agent defaults as a whole.
    pub agent: Option<AgentDefaults>,
    pub label: Option<Option<String>>,
    pub issue_url: Option<Option<String>>,
    pub pull_request_url: Option<Option<String>>,
}

/// What `create_task` needs; everything but the title has a default.
#[derive(Default, Debug, Clone)]
pub struct NewTask {
    /// Its maker's own, so that one asked for twice is one task. None: a new
    /// one.
    pub id: Option<String>,
    pub title: String,
    pub description: String,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub size: Option<String>,
    pub epic_id: Option<String>,
    pub agent: AgentDefaults,
    pub label: Option<String>,
    pub issue_url: Option<String>,
    pub pull_request_url: Option<String>,
}

/// The longest label, in characters.
pub const MAX_LABEL: usize = 25;

/// `label` as it's saved for the task `number` (none yet: a new one), `None`
/// when it says nothing that the number doesn't.
fn clean_label(
    conn: &Connection,
    project_id: &str,
    task: Option<(&str, i64)>,
    label: &str,
) -> Result<Option<String>, String> {
    let label = label.trim();
    if label.is_empty() {
        return Ok(None);
    }
    if label.chars().count() > MAX_LABEL {
        return Err(format!(
            "A task's ID can have {MAX_LABEL} characters at most."
        ));
    }
    if label.chars().any(char::is_control) {
        return Err("A task's ID is one line of text.".into());
    }
    if let Some(number) = parse_task_number(label) {
        if task.is_some_and(|(_, own)| own == number) {
            return Ok(None);
        }
        return Err(format!(
            "`{label}` can't be this task's ID: that's how the task with that number is found. \
             Leave it out for the task to get a number."
        ));
    }
    let taken = conn
        .query_row(
            "SELECT title FROM tasks
             WHERE project_id = ?1 AND label = ?2 COLLATE NOCASE AND id IS NOT ?3",
            params![project_id, label, task.map(|(id, _)| id)],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match taken {
        Some(title) => Err(format!("The ID `{label}` is already used by \"{title}\".")),
        None => Ok(Some(label.to_string())),
    }
}

/// A link to an issue or a pull request, on whatever site it is. It's opened
/// when it's clicked, so it's a web address and nothing else.
fn clean_url(url: &str) -> Result<Option<String>, String> {
    let url = url.trim();
    if url.is_empty() {
        return Ok(None);
    }
    let scheme = |s: &str| {
        url.get(..s.len())
            .is_some_and(|u| u.eq_ignore_ascii_case(s))
    };
    let host = ["https://", "http://"]
        .into_iter()
        .find(|s| scheme(s))
        .map(|s| &url[s.len()..]);
    let is_link = host.is_some_and(|h| !h.is_empty() && !h.starts_with('/'))
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())
        && url.len() <= 2048;
    if is_link {
        Ok(Some(url.to_string()))
    } else {
        Err("A link is a full web address, starting with https://.".into())
    }
}

fn check(value: &str, allowed: &[&str], what: &str) -> Result<(), String> {
    if allowed.contains(&value) {
        Ok(())
    } else {
        Err(format!(
            "unknown {what} `{value}`; must be one of: {}",
            allowed.join(", ")
        ))
    }
}

fn check_epic(conn: &Connection, project_id: &str, epic_id: &str) -> Result<(), String> {
    let found: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM epics WHERE id = ?1 AND project_id = ?2",
            params![epic_id, project_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    found
        .map(|_| ())
        .ok_or_else(|| format!("no epic `{epic_id}` in this project"))
}

/// Where a card appended to `status` goes: after everything already there.
fn end_of_column(conn: &Connection, project_id: &str, status: &str) -> f64 {
    conn.query_row(
        "SELECT MAX(position) FROM tasks WHERE project_id = ?1 AND status = ?2",
        params![project_id, status],
        |r| r.get::<_, Option<f64>>(0),
    )
    .ok()
    .flatten()
    .map_or(POSITION_STEP, |max| max + POSITION_STEP)
}

/// Stamps the timestamps a status change implies: the first move into
/// `in_progress` starts the task, entering `done` completes it, and leaving
/// `done` un-completes it.
fn status_timestamps(
    conn: &Connection,
    task_id: &str,
    status: &str,
    ts: i64,
) -> Result<(), String> {
    conn.execute(
        "UPDATE tasks SET
             started_at = CASE WHEN ?2 = 'in_progress' AND started_at IS NULL
                               THEN ?3 ELSE started_at END,
             completed_at = CASE WHEN ?2 = 'done' THEN coalesce(completed_at, ?3)
                                 ELSE NULL END,
             dropped = CASE WHEN ?2 = 'done' THEN dropped ELSE 0 END
         WHERE id = ?1",
        params![task_id, status, ts],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn get_task_connection(conn: &Connection, task_id: &str) -> Option<Task> {
    conn.query_row(
        &format!("SELECT {TASK_COLUMNS} FROM tasks WHERE id = ?1"),
        params![task_id],
        task_from_row,
    )
    .optional()
    .ok()
    .flatten()
}

pub fn get_task(db: &Db, task_id: &str) -> Option<Task> {
    let conn = db.0.lock().unwrap();
    get_task_connection(&conn, task_id)
}

/// How a task's number is written everywhere: in the UI, tool output, and the
/// text agents read. A task is named with `Task::name`, which knows its label.
pub fn task_label(number: i64) -> String {
    format!("Task {number}")
}

/// The number in a task reference: `Task 12`, in any case, with a space, a
/// hyphen (`task-12`) or nothing between. `None` for anything else: `#12`
/// (a PR or issue), a bare `12`, a task's uuid.
pub fn parse_task_number(reference: &str) -> Option<i64> {
    let r = reference.trim();
    if r.len() <= 4 || !r.is_char_boundary(4) || !r[..4].eq_ignore_ascii_case("task") {
        return None;
    }
    let rest = r[4..].trim_start();
    let digits = rest.strip_prefix('-').unwrap_or(rest);
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

/// Resolves what a person or agent typed — `Task 12` (see
/// `parse_task_number`), a task's label in any case, or its uuid — to a task in
/// `project_root`'s board.
pub fn find_task(db: &Db, project_root: &str, reference: &str) -> Option<Task> {
    let conn = db.0.lock().unwrap();
    let project_id = ensure_project_connection(&conn, project_root);
    let reference = reference.trim();
    if let Some(number) = parse_task_number(reference) {
        return conn
            .query_row(
                &format!("SELECT {TASK_COLUMNS} FROM tasks WHERE project_id = ?1 AND number = ?2"),
                params![project_id, number],
                task_from_row,
            )
            .optional()
            .ok()
            .flatten();
    }
    let labelled = conn
        .query_row(
            &format!(
                "SELECT {TASK_COLUMNS} FROM tasks
                 WHERE project_id = ?1 AND label = ?2 COLLATE NOCASE"
            ),
            params![project_id, reference],
            task_from_row,
        )
        .optional()
        .ok()
        .flatten();
    labelled
        .or_else(|| get_task_connection(&conn, reference).filter(|t| t.project_id == project_id))
}

/// The task of any project that `handle` names, as `@task:` has it: its whole
/// id, or the start of it (six characters at least). None when it could be more
/// than one.
pub fn task_by_handle(db: &Db, handle: &str) -> Option<Task> {
    let conn = db.0.lock().unwrap();
    if let Some(task) = get_task_connection(&conn, handle) {
        return Some(task);
    }
    if handle.chars().count() < 6 {
        return None;
    }
    let sql = format!(
        "SELECT {TASK_COLUMNS} FROM tasks
         WHERE substr(id, 1, length(?1)) = ?1 COLLATE NOCASE LIMIT 2"
    );
    let mut query = conn.prepare(&sql).ok()?;
    let found = query.query_map(params![handle], task_from_row).ok()?;
    let mut found: Vec<Task> = found.flatten().collect();
    (found.len() == 1).then(|| found.remove(0))
}

/// The task a thread was started for, if any.
pub fn task_for_thread(db: &Db, thread_id: &str) -> Option<Task> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        &format!("SELECT {TASK_COLUMNS} FROM tasks WHERE thread_id = ?1"),
        params![thread_id],
        task_from_row,
    )
    .optional()
    .ok()
    .flatten()
}

/// One board's tasks, every column, in display order. Done tasks are only
/// included if they were completed at or after `done_since` (all of them
/// when it's `None`) — a long-lived board's Done column grows without bound.
pub fn list_tasks(db: &Db, project_root: &str, done_since: Option<i64>) -> Vec<Task> {
    let conn = db.reader();
    let Some(project_id) = existing_project_id(&conn, project_root) else {
        return vec![];
    };
    let Ok(mut stmt) = conn.prepare(&format!(
        "SELECT {TASK_COLUMNS} FROM tasks
         WHERE project_id = ?1
           AND (status != 'done' OR ?2 IS NULL OR coalesce(completed_at, updated_at) >= ?2)
         ORDER BY status, position"
    )) else {
        return vec![];
    };
    stmt.query_map(params![project_id, done_since], task_from_row)
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

/// How many tasks are in `project_root`'s Done column, shown on the toggle
/// that reveals it.
pub fn count_done_tasks(db: &Db, project_root: &str) -> i64 {
    let conn = db.reader();
    let Some(project_id) = existing_project_id(&conn, project_root) else {
        return 0;
    };
    conn.query_row(
        "SELECT count(*) FROM tasks WHERE project_id = ?1 AND status = 'done'",
        params![project_id],
        |r| r.get(0),
    )
    .unwrap_or(0)
}

/// Every project that has any tasks, by its folder.
pub fn board_summaries(db: &Db) -> Vec<BoardSummary> {
    let conn = db.reader();
    let Ok(mut stmt) = conn.prepare(
        "SELECT p.id, t.status, count(*) FROM tasks t
         JOIN projects p ON p.id = t.project_id
         GROUP BY p.root_path, t.status",
    ) else {
        return vec![];
    };
    let rows: Vec<(String, String, usize)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default();
    let mut summaries: Vec<BoardSummary> = Vec::new();
    for (project_id, status, count) in rows {
        if summaries.last().is_none_or(|s| s.project_id != project_id) {
            summaries.push(BoardSummary {
                project_id,
                ..Default::default()
            });
        }
        let Some(summary) = summaries.last_mut() else {
            continue;
        };
        match status.as_str() {
            "backlog" => summary.backlog = count,
            "todo" => summary.todo = count,
            "in_progress" => summary.in_progress = count,
            "review" => summary.review = count,
            "done" => summary.done = count,
            _ => {}
        }
    }
    summaries
}

pub fn create_task(db: &Db, project_root: &str, new: NewTask) -> Result<Task, String> {
    let title = new.title.trim();
    if title.is_empty() {
        return Err("a task needs a title".into());
    }
    let status = new.status.as_deref().unwrap_or("todo");
    let priority = new.priority.as_deref().unwrap_or("medium");
    check(status, TASK_STATUSES, "status")?;
    check(priority, TASK_PRIORITIES, "priority")?;
    if let Some(size) = new.size.as_deref() {
        check(size, TASK_SIZES, "size")?;
    }
    let agent = new.agent.clone().cleaned()?;

    let conn = db.0.lock().unwrap();
    let project_id = ensure_project_connection(&conn, project_root);
    if let Some(made) = new
        .id
        .as_deref()
        .and_then(|id| get_task_connection(&conn, id))
    {
        if made.project_id != project_id {
            return Err("another project's task has that id".into());
        }
        return Ok(made);
    }
    if let Some(epic_id) = new.epic_id.as_deref() {
        check_epic(&conn, &project_id, epic_id)?;
    }
    let label = clean_label(&conn, &project_id, None, new.label.as_deref().unwrap_or(""))?;
    let issue_url = clean_url(new.issue_url.as_deref().unwrap_or(""))?;
    let pull_request_url = clean_url(new.pull_request_url.as_deref().unwrap_or(""))?;
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let number: i64 = tx
        .query_row(
            "UPDATE projects SET next_task_number = next_task_number + 1
             WHERE id = ?1 RETURNING next_task_number - 1",
            params![project_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let id = new.id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let ts = now();
    let position = end_of_column(&tx, &project_id, status);
    tx.execute(
        "INSERT INTO tasks
         (id, project_id, epic_id, number, title, description, status, priority, size,
          position, created_at, updated_at, label, issue_url, pull_request_url)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11, ?12, ?13, ?14)",
        params![
            id,
            project_id,
            new.epic_id,
            number,
            title,
            new.description.trim(),
            status,
            priority,
            new.size,
            position,
            ts,
            label,
            issue_url,
            pull_request_url
        ],
    )
    .map_err(|e| e.to_string())?;
    status_timestamps(&tx, &id, status, ts)?;
    tx.execute(
        "UPDATE tasks SET agent_defaults = ?2 WHERE id = ?1",
        params![id, agent.to_column()],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    get_task_connection(&conn, &id).ok_or_else(|| "task vanished after insert".into())
}

/// Applies `patch`. A status change appends the task to the end of its new
/// column; use `change_task` to put it somewhere specific.
pub fn update_task(db: &Db, task_id: &str, patch: TaskPatch) -> Result<Task, String> {
    change_task(db, task_id, patch, None)
}

/// Applies `patch`, and puts the task just before `place` in its column, or at
/// the end for `Some(None)`. All of it, or nothing.
pub fn change_task(
    db: &Db,
    task_id: &str,
    patch: TaskPatch,
    place: Option<Option<&str>>,
) -> Result<Task, String> {
    let mut conn = db.0.lock().unwrap();
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let mut task = get_task_connection(&tx, task_id).ok_or("no such task")?;
    // Another place in its column is no change to the task itself, which
    // stays as recently updated as it was.
    let patch = TaskPatch {
        status: patch.status.filter(|status| *status != task.status),
        ..patch
    };
    if place.is_none() || patch != TaskPatch::default() {
        task = update_task_connection(&tx, task_id, patch)?;
    }
    if let Some(before_id) = place {
        task = move_task_connection(&tx, task_id, &task.status, before_id)?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(task)
}

fn update_task_connection(
    conn: &Connection,
    task_id: &str,
    patch: TaskPatch,
) -> Result<Task, String> {
    let current = get_task_connection(conn, task_id).ok_or("no such task")?;
    let agent = patch
        .agent
        .clone()
        .map(AgentDefaults::cleaned)
        .transpose()?;
    if let Some(status) = patch.status.as_deref() {
        check(status, TASK_STATUSES, "status")?;
    }
    if let Some(priority) = patch.priority.as_deref() {
        check(priority, TASK_PRIORITIES, "priority")?;
    }
    if let Some(Some(size)) = &patch.size {
        check(size, TASK_SIZES, "size")?;
    }
    if let Some(Some(epic_id)) = &patch.epic_id {
        check_epic(conn, &current.project_id, epic_id)?;
    }
    let label = match patch.label {
        Some(label) => clean_label(
            conn,
            &current.project_id,
            Some((task_id, current.number)),
            label.as_deref().unwrap_or(""),
        )?,
        None => current.label.clone(),
    };
    let link = |patch: Option<Option<String>>, current: &Option<String>| match patch {
        Some(url) => clean_url(url.as_deref().unwrap_or("")),
        None => Ok(current.clone()),
    };
    let issue_url = link(patch.issue_url, &current.issue_url)?;
    let pull_request_url = link(patch.pull_request_url, &current.pull_request_url)?;
    let title = match patch.title.as_deref().map(str::trim) {
        Some("") => return Err("a task needs a title".into()),
        Some(title) => title.to_string(),
        None => current.title.clone(),
    };
    let status = patch.status.unwrap_or_else(|| current.status.clone());
    let position = if status == current.status {
        current.position
    } else {
        end_of_column(conn, &current.project_id, &status)
    };
    let ts = now();
    conn.execute(
        "UPDATE tasks SET title = ?2, description = ?3, status = ?4, priority = ?5,
             size = ?6, epic_id = ?7, position = ?8, updated_at = ?9,
             label = ?10, issue_url = ?11, pull_request_url = ?12
         WHERE id = ?1",
        params![
            task_id,
            title,
            patch
                .description
                .as_deref()
                .map_or(current.description.as_str(), str::trim),
            status,
            patch.priority.unwrap_or(current.priority),
            patch.size.unwrap_or(current.size),
            patch.epic_id.unwrap_or(current.epic_id),
            position,
            ts,
            label,
            issue_url,
            pull_request_url
        ],
    )
    .map_err(|e| e.to_string())?;
    if status != current.status {
        status_timestamps(conn, task_id, &status, ts)?;
    }
    if let Some(agent) = agent {
        conn.execute(
            "UPDATE tasks SET agent_defaults = ?2 WHERE id = ?1",
            params![task_id, agent.to_column()],
        )
        .map_err(|e| e.to_string())?;
    }
    get_task_connection(conn, task_id).ok_or_else(|| "no such task".into())
}

/// Every position in one column, renumbered evenly in their current order.
fn renumber_column(conn: &Connection, project_id: &str, status: &str) {
    let ids: Vec<String> = conn
        .prepare("SELECT id FROM tasks WHERE project_id = ?1 AND status = ?2 ORDER BY position")
        .and_then(|mut stmt| {
            stmt.query_map(params![project_id, status], |r| r.get(0))?
                .collect()
        })
        .unwrap_or_default();
    for (i, id) in ids.iter().enumerate() {
        let _ = conn.execute(
            "UPDATE tasks SET position = ?2 WHERE id = ?1",
            params![id, (i as f64 + 1.0) * POSITION_STEP],
        );
    }
}

/// The positions immediately before and at `before_id` in a column (`None`
/// at either end), ignoring the task being moved.
fn neighbours(
    conn: &Connection,
    project_id: &str,
    status: &str,
    task_id: &str,
    before_id: Option<&str>,
) -> Result<(Option<f64>, Option<f64>), String> {
    let column: Vec<(String, f64)> = conn
        .prepare(
            "SELECT id, position FROM tasks
             WHERE project_id = ?1 AND status = ?2 AND id != ?3 ORDER BY position",
        )
        .and_then(|mut stmt| {
            stmt.query_map(params![project_id, status, task_id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })?
            .collect()
        })
        .map_err(|e| e.to_string())?;
    let index = match before_id {
        None => column.len(),
        Some(before) => column
            .iter()
            .position(|(id, _)| id == before)
            .ok_or("the task to place this before isn't in that column")?,
    };
    let prev = index.checked_sub(1).map(|i| column[i].1);
    let next = column.get(index).map(|(_, p)| *p);
    Ok((prev, next))
}

/// Moves a task into `status`, just before `before_id` in that column, or to
/// its end when `before_id` is `None`.
pub fn move_task(
    db: &Db,
    task_id: &str,
    status: &str,
    before_id: Option<&str>,
) -> Result<Task, String> {
    let conn = db.0.lock().unwrap();
    move_task_connection(&conn, task_id, status, before_id)
}

fn move_task_connection(
    conn: &Connection,
    task_id: &str,
    status: &str,
    before_id: Option<&str>,
) -> Result<Task, String> {
    check(status, TASK_STATUSES, "status")?;
    let current = get_task_connection(conn, task_id).ok_or("no such task")?;
    let project_id = current.project_id.as_str();
    let mut bounds = neighbours(conn, project_id, status, task_id, before_id)?;
    if let (Some(prev), Some(next)) = bounds {
        if next - prev < MIN_GAP {
            renumber_column(conn, project_id, status);
            bounds = neighbours(conn, project_id, status, task_id, before_id)?;
        }
    }
    let position = match bounds {
        (Some(prev), Some(next)) => (prev + next) / 2.0,
        (Some(prev), None) => prev + POSITION_STEP,
        (None, Some(next)) => next - POSITION_STEP,
        (None, None) => POSITION_STEP,
    };
    let ts = now();
    let updated_at = if status == current.status {
        current.updated_at
    } else {
        ts
    };
    conn.execute(
        "UPDATE tasks SET status = ?2, position = ?3, updated_at = ?4 WHERE id = ?1",
        params![task_id, status, position, updated_at],
    )
    .map_err(|e| e.to_string())?;
    if status != current.status {
        status_timestamps(conn, task_id, status, ts)?;
    }
    get_task_connection(conn, task_id).ok_or_else(|| "no such task".into())
}

/// Where on the board a task goes that's done.
#[derive(Clone, Copy, Debug, Default)]
pub struct DonePlace<'a> {
    /// The done task that it goes before, or else at the column's end.
    pub before: Option<&'a str>,
    /// Another epic, or `Some(None)`: none.
    pub epic: Option<Option<&'a str>>,
    /// It's dropped rather than done.
    pub dropped: bool,
}

/// Whether `task` can go there: once its worktree is removed it's too late to
/// refuse.
pub fn check_done_place(db: &Db, task: &Task, place: DonePlace) -> Result<(), String> {
    let conn = db.reader();
    if let Some(Some(epic_id)) = place.epic {
        check_epic(&conn, &task.project_id, epic_id)?;
    }
    neighbours(&conn, &task.project_id, "done", &task.id, place.before).map(drop)
}

/// Completes the task, and with it the threads that `closes` names, in one
/// database commit.
pub fn finish_task_records(
    db: &Db,
    task_id: &str,
    place: DonePlace,
    closes: &[String],
) -> Result<Task, String> {
    let mut conn = db.0.lock().unwrap();
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    if let Some(epic_id) = place.epic {
        let patch = TaskPatch {
            epic_id: Some(epic_id.map(str::to_string)),
            ..Default::default()
        };
        update_task_connection(&tx, task_id, patch)?;
    }
    move_task_connection(&tx, task_id, "done", place.before)?;
    tx.execute(
        "UPDATE tasks SET dropped = ?2 WHERE id = ?1",
        params![task_id, place.dropped],
    )
    .map_err(|e| e.to_string())?;
    let task = get_task_connection(&tx, task_id).ok_or("no such task")?;
    for id in closes {
        let changed = tx
            .execute("UPDATE threads SET done = 1 WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        if changed != 1 {
            return Err("the task's thread no longer exists".into());
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(task)
}

/// Links a task to the thread it was started in, and records who started it.
pub fn set_task_thread(db: &Db, task_id: &str, thread_id: Option<&str>, started_by_project: bool) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE tasks SET thread_id = ?2, started_by_project = ?3, updated_at = ?4
         WHERE id = ?1",
        params![task_id, thread_id, started_by_project, now()],
    );
    if let Some(thread_id) = thread_id {
        let _ = super::thread_tasks::link(&conn, thread_id, task_id);
    }
}

/// Other tasks in `project_root` that are in progress with a thread — in a
/// project that isn't a git repo they all share its one checkout.
pub fn running_tasks(db: &Db, project_root: &str, except_task_id: &str) -> Vec<Task> {
    let conn = db.0.lock().unwrap();
    let project_id = ensure_project_connection(&conn, project_root);
    let Ok(mut stmt) = conn.prepare(&format!(
        "SELECT {TASK_COLUMNS} FROM tasks
         WHERE project_id = ?1 AND id != ?2 AND status = 'in_progress'
           AND id IN (SELECT l.task_id FROM thread_tasks l
                      JOIN threads c ON c.id = l.thread_id WHERE c.done = 0)
         ORDER BY number"
    )) else {
        return vec![];
    };
    stmt.query_map(params![project_id, except_task_id], task_from_row)
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

pub fn delete_task(db: &Db, task_id: &str) -> Option<Task> {
    let conn = db.0.lock().unwrap();
    let task = get_task_connection(&conn, task_id)?;
    let _ = conn.execute("DELETE FROM tasks WHERE id = ?1", params![task_id]);
    let _ = conn.execute(
        "DELETE FROM thread_tasks WHERE task_id = ?1",
        params![task_id],
    );
    Some(task)
}

/// Forgets a deleted thread's links to its tasks. They stay on the board, and
/// the one it was started for can be started again.
pub(super) fn unlink_thread(conn: &Connection, thread_id: &str) {
    let _ = conn.execute(
        "UPDATE tasks SET thread_id = NULL, started_by_project = 0
         WHERE thread_id = ?1",
        params![thread_id],
    );
    let _ = conn.execute(
        "DELETE FROM thread_tasks WHERE thread_id = ?1",
        params![thread_id],
    );
}

/// Removes a project's whole board — its tasks and epics — when the
/// project itself is forgotten.
pub fn delete_project_board(db: &Db, project_root: &str) {
    let conn = db.0.lock().unwrap();
    let project_id = ensure_project_connection(&conn, project_root);
    for sql in [
        "DELETE FROM thread_tasks WHERE task_id IN (SELECT id FROM tasks WHERE project_id = ?1)",
        "DELETE FROM tasks WHERE project_id = ?1",
        "DELETE FROM epics WHERE project_id = ?1",
    ] {
        let _ = conn.execute(sql, params![project_id]);
    }
}

/// Whether `project_root` lets several tasks be in progress at once in its
/// main checkout — only consulted for projects that aren't git repos, where
/// tasks can't each get their own worktree.
pub fn parallel_main_checkout_tasks(db: &Db, project_root: &str) -> bool {
    let conn = db.reader();
    let Some(project_id) = existing_project_id(&conn, project_root) else {
        return false;
    };
    conn.query_row(
        "SELECT parallel_main_checkout_tasks FROM projects WHERE id = ?1",
        params![project_id],
        |r| r.get(0),
    )
    .unwrap_or(false)
}

pub fn set_parallel_main_checkout_tasks(db: &Db, project_root: &str, allowed: bool) {
    let conn = db.0.lock().unwrap();
    let project_id = ensure_project_connection(&conn, project_root);
    let _ = conn.execute(
        "UPDATE projects SET parallel_main_checkout_tasks = ?2 WHERE id = ?1",
        params![project_id, allowed],
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{create_epic, delete_epic, delete_thread, save_message, NewEpic};
    use crate::thread::ChatMessage;

    fn temp_db() -> Db {
        let path =
            crate::test_support::scratch_dir().join(format!("ai-leash-test-{}.db", Uuid::new_v4()));
        Db::open(path)
    }

    fn new(title: &str) -> NewTask {
        NewTask {
            title: title.into(),
            ..Default::default()
        }
    }

    fn column(db: &Db, status: &str) -> Vec<String> {
        list_tasks(db, "/proj", None)
            .into_iter()
            .filter(|t| t.status == status)
            .map(|t| t.title)
            .collect()
    }

    #[test]
    fn a_task_asked_for_again_is_the_same_one() {
        let db = temp_db();
        let asked = || NewTask {
            id: Some(Uuid::new_v4().to_string()),
            ..new("a")
        };
        let task = asked();
        let first = create_task(&db, "/proj", task.clone()).unwrap();
        let again = create_task(&db, "/proj", task.clone()).unwrap();
        assert_eq!((again.id, again.number), (first.id.clone(), first.number));
        assert_eq!(column(&db, "todo"), ["a"]);
        assert!(create_task(&db, "/other", task).is_err());
        assert_ne!(create_task(&db, "/proj", asked()).unwrap().id, first.id);
    }

    #[test]
    fn numbers_count_up_per_project_and_are_never_reused() {
        let db = temp_db();
        let a = create_task(&db, "/proj", new("a")).unwrap();
        let b = create_task(&db, "/proj", new("b")).unwrap();
        let other = create_task(&db, "/other", new("x")).unwrap();
        assert_eq!((a.number, b.number, other.number), (1, 2, 1));

        delete_task(&db, &b.id);
        let c = create_task(&db, "/proj", new("c")).unwrap();
        assert_eq!(c.number, 3);
    }

    #[test]
    fn find_task_accepts_a_number_or_an_id_but_only_in_its_own_project() {
        let db = temp_db();
        let a = create_task(&db, "/proj", new("a")).unwrap();
        create_task(&db, "/other", new("x")).unwrap();

        assert_eq!(find_task(&db, "/proj", "Task 1").unwrap().id, a.id);
        assert_eq!(find_task(&db, "/proj", "task-1").unwrap().id, a.id);
        assert!(find_task(&db, "/proj", "#1").is_none());
        assert!(find_task(&db, "/proj", "1").is_none());
        assert_eq!(find_task(&db, "/proj", &a.id).unwrap().id, a.id);
        assert!(find_task(&db, "/other", &a.id).is_none());
        assert!(find_task(&db, "/proj", "Task 9").is_none());
    }

    #[test]
    fn a_handle_is_an_id_or_its_start_in_any_project() {
        let db = temp_db();
        let a = create_task(&db, "/proj", new("a")).unwrap();
        let x = create_task(&db, "/other", new("x")).unwrap();
        let id_of = |handle: &str| task_by_handle(&db, handle).map(|t| t.id);

        assert_eq!(id_of(&a.id), Some(a.id.clone()));
        assert_eq!(id_of(&a.id[..8].to_uppercase()), Some(a.id.clone()));
        assert_eq!(id_of(&x.id[..8]), Some(x.id));
        assert_eq!(id_of(&a.id[..5]), None, "too short a start");
        assert_eq!(id_of("%%%%%%"), None);
    }

    #[test]
    fn parse_task_number_takes_only_a_reference_that_says_task() {
        for r in [
            "Task 12",
            "task 12",
            "TASK 12",
            "task12",
            "task-12",
            "Task-12",
            "Task  12",
            " Task 12 ",
        ] {
            assert_eq!(parse_task_number(r), Some(12), "{r}");
        }
        for r in [
            "", "12", "#12", "Task", "Task ", "Task-", "#", "Task #12", "Task 1x", "Task--12",
            "T-12", "-12", "+12", "PR #12", "# 12",
        ] {
            assert_eq!(parse_task_number(r), None, "{r}");
        }
        assert_eq!(
            parse_task_number("0e5f9c1a-1d2b-4c3d-8e9f-0a1b2c3d4e5f"),
            None
        );
        assert_eq!(task_label(12), "Task 12");
        assert_eq!(parse_task_number(&task_label(121)), Some(121));
    }

    #[test]
    fn create_task_rejects_unknown_values_and_empty_titles() {
        let db = temp_db();
        assert!(create_task(&db, "/proj", new("  ")).is_err());
        let bad_status = NewTask {
            status: Some("doing".into()),
            ..new("a")
        };
        assert!(create_task(&db, "/proj", bad_status).is_err());
        let bad_size = NewTask {
            size: Some("huge".into()),
            ..new("a")
        };
        assert!(create_task(&db, "/proj", bad_size).is_err());
        let bad_epic = NewTask {
            epic_id: Some("nope".into()),
            ..new("a")
        };
        assert!(create_task(&db, "/proj", bad_epic).is_err());
    }

    #[test]
    fn move_task_places_a_card_before_another_or_at_the_end() {
        let db = temp_db();
        let a = create_task(&db, "/proj", new("a")).unwrap();
        let b = create_task(&db, "/proj", new("b")).unwrap();
        let c = create_task(&db, "/proj", new("c")).unwrap();

        move_task(&db, &c.id, "todo", Some(&a.id)).unwrap();
        assert_eq!(column(&db, "todo"), ["c", "a", "b"]);

        move_task(&db, &c.id, "todo", None).unwrap();
        assert_eq!(column(&db, "todo"), ["a", "b", "c"]);

        move_task(&db, &b.id, "review", None).unwrap();
        assert_eq!(column(&db, "todo"), ["a", "c"]);
        assert_eq!(column(&db, "review"), ["b"]);

        assert!(move_task(&db, &a.id, "review", Some(&c.id)).is_err());
    }

    #[test]
    fn move_task_renumbers_a_column_once_neighbours_are_too_close() {
        let db = temp_db();
        let a = create_task(&db, "/proj", new("a")).unwrap();
        let b = create_task(&db, "/proj", new("b")).unwrap();
        let c = create_task(&db, "/proj", new("c")).unwrap();
        // Keep halving the gap between a and b by moving c, then b, in
        // between — far past where f64 midpoints would collide.
        for i in 0..80 {
            let (moving, before) = if i % 2 == 0 { (&c, &b) } else { (&b, &c) };
            move_task(&db, &moving.id, "todo", Some(&before.id)).unwrap();
        }
        let positions: Vec<f64> = list_tasks(&db, "/proj", None)
            .into_iter()
            .map(|t| t.position)
            .collect();
        assert!(positions.windows(2).all(|w| w[0] < w[1]), "{positions:?}");
        assert_eq!(column(&db, "todo")[0], a.title);
    }

    #[test]
    fn status_changes_stamp_started_and_completed() {
        let db = temp_db();
        let a = create_task(&db, "/proj", new("a")).unwrap();
        assert_eq!((a.started_at, a.completed_at), (None, None));

        let a = move_task(&db, &a.id, "in_progress", None).unwrap();
        assert!(a.started_at.is_some());
        let a = update_task(
            &db,
            &a.id,
            TaskPatch {
                status: Some("done".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(a.completed_at.is_some());
        let a = move_task(&db, &a.id, "review", None).unwrap();
        assert!(a.completed_at.is_none());
        assert!(a.started_at.is_some());
    }

    #[test]
    fn finishing_task_commits_thread_and_task_together() {
        let db = temp_db();
        let task = create_task(&db, "/proj", new("a")).unwrap();
        save_message(
            &db,
            "thread",
            "/proj",
            &ChatMessage {
                role: "user".into(),
                content: "hi".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        set_task_thread(&db, &task.id, Some("thread"), true);
        move_task(&db, &task.id, "review", None).unwrap();
        let closes = ["thread".to_string()];
        let gone = ["gone".to_string()];
        assert!(finish_task_records(&db, &task.id, DonePlace::default(), &gone).is_err());
        let missing = DonePlace {
            before: Some("missing"),
            epic: Some(None),
            ..Default::default()
        };
        assert!(finish_task_records(&db, &task.id, missing, &closes).is_err());
        assert_eq!(get_task(&db, &task.id).unwrap().status, "review");
        assert!(!super::super::get_thread(&db, "thread").unwrap().done);

        let done = finish_task_records(&db, &task.id, DonePlace::default(), &closes).unwrap();
        assert_eq!(done.status, "done");
        assert!(done.completed_at.is_some());
        assert!(super::super::get_thread(&db, "thread").unwrap().done);
        super::super::set_thread_done(&db, "thread", false).unwrap();
        assert_eq!(get_task(&db, &task.id).unwrap().status, "done");
        assert!(!super::super::get_thread(&db, "thread").unwrap().done);
    }

    #[test]
    fn failed_thread_write_rolls_back_task_completion() {
        let db = temp_db();
        let task = create_task(&db, "/proj", new("a")).unwrap();
        save_message(
            &db,
            "thread",
            "/proj",
            &ChatMessage {
                role: "user".into(),
                content: "hi".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        set_task_thread(&db, &task.id, Some("thread"), false);
        {
            let conn = db.0.lock().unwrap();
            conn.execute_batch(
                "CREATE TRIGGER reject_done BEFORE UPDATE OF done ON threads
                BEGIN SELECT RAISE(ABORT, 'rejected'); END;",
            )
            .unwrap();
        }
        assert!(
            finish_task_records(&db, &task.id, DonePlace::default(), &["thread".into()]).is_err()
        );
        let task = get_task(&db, &task.id).unwrap();
        assert_eq!(task.status, "todo");
        assert!(task.completed_at.is_none());
        assert!(!super::super::get_thread(&db, "thread").unwrap().done);
    }

    #[test]
    fn ordinary_thread_can_be_completed_and_reopened() {
        let db = temp_db();
        save_message(
            &db,
            "thread",
            "/proj",
            &ChatMessage {
                role: "user".into(),
                content: "hi".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        super::super::set_thread_done(&db, "thread", true).unwrap();
        assert!(super::super::get_thread(&db, "thread").unwrap().done);
        super::super::set_thread_done(&db, "thread", false).unwrap();
        assert!(!super::super::get_thread(&db, "thread").unwrap().done);
    }

    #[test]
    fn update_task_leaves_what_isnt_given_and_clears_what_is() {
        let db = temp_db();
        let epic = create_epic(
            &db,
            "/proj",
            NewEpic {
                title: "E".into(),
                ..Default::default()
            },
        )
        .unwrap();
        let a = create_task(
            &db,
            "/proj",
            NewTask {
                size: Some("m".into()),
                epic_id: Some(epic.id.clone()),
                ..new("a")
            },
        )
        .unwrap();

        let patch = TaskPatch {
            title: Some("renamed".into()),
            ..Default::default()
        };
        let a = update_task(&db, &a.id, patch).unwrap();
        assert_eq!(a.title, "renamed");
        assert_eq!(a.size.as_deref(), Some("m"));
        assert_eq!(a.epic_id.as_deref(), Some(epic.id.as_str()));

        let patch = TaskPatch {
            size: Some(None),
            epic_id: Some(None),
            ..Default::default()
        };
        let a = update_task(&db, &a.id, patch).unwrap();
        assert_eq!((a.size, a.epic_id), (None, None));
    }

    #[test]
    fn a_change_and_a_place_are_one() {
        let db = temp_db();
        let [a, b, c] = ["a", "b", "c"].map(|t| create_task(&db, "/proj", new(t)).unwrap());
        let to = |status: &str| TaskPatch {
            title: Some("moved".into()),
            status: Some(status.into()),
            ..Default::default()
        };
        let before = |id| Some(Some(id));
        change_task(&db, &c.id, to("todo"), before(&*b.id)).unwrap();
        assert_eq!(column(&db, "todo"), ["a", "moved", "b"]);
        change_task(&db, &c.id, TaskPatch::default(), Some(None)).unwrap();
        assert_eq!(column(&db, "todo"), ["a", "b", "moved"]);
        // Without a place it stays, or goes to the end of another column.
        change_task(&db, &a.id, to("todo"), None).unwrap();
        assert_eq!(column(&db, "todo"), ["moved", "b", "moved"]);

        // One it can't go before takes the rest back, too.
        assert!(change_task(&db, &b.id, to("review"), before(&*a.id)).is_err());
        assert_eq!(column(&db, "todo"), ["moved", "b", "moved"]);
        assert!(column(&db, "review").is_empty());
    }

    #[test]
    fn list_tasks_can_leave_out_tasks_done_before_a_cutoff() {
        let db = temp_db();
        let old = create_task(&db, "/proj", new("old")).unwrap();
        let recent = create_task(&db, "/proj", new("recent")).unwrap();
        move_task(&db, &old.id, "done", None).unwrap();
        move_task(&db, &recent.id, "done", None).unwrap();
        db.0.lock()
            .unwrap()
            .execute(
                "UPDATE tasks SET completed_at = 10 WHERE id = ?1",
                params![old.id],
            )
            .unwrap();
        create_task(&db, "/proj", new("open")).unwrap();

        let titles = |since| -> Vec<String> {
            list_tasks(&db, "/proj", since)
                .into_iter()
                .map(|t| t.title)
                .collect()
        };
        assert_eq!(titles(Some(100)), ["recent", "open"]);
        assert_eq!(titles(None).len(), 3);
        assert_eq!(count_done_tasks(&db, "/proj"), 2);
    }

    #[test]
    fn deleting_a_thread_or_epic_leaves_its_tasks() {
        let db = temp_db();
        let epic = create_epic(
            &db,
            "/proj",
            NewEpic {
                title: "E".into(),
                ..Default::default()
            },
        )
        .unwrap();
        let a = create_task(
            &db,
            "/proj",
            NewTask {
                epic_id: Some(epic.id.clone()),
                ..new("a")
            },
        )
        .unwrap();
        save_message(
            &db,
            "thread",
            "/proj",
            &ChatMessage {
                role: "user".into(),
                content: "hi".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        set_task_thread(&db, &a.id, Some("thread"), true);
        assert_eq!(task_for_thread(&db, "thread").unwrap().id, a.id);

        delete_thread(&db, "thread");
        delete_epic(&db, &epic.id);

        let a = get_task(&db, &a.id).unwrap();
        assert_eq!(a.thread_id, None);
        assert!(!a.started_by_project);
        assert_eq!(a.epic_id, None);
    }

    #[test]
    fn delete_project_board_only_touches_that_project() {
        let db = temp_db();
        create_task(&db, "/proj", new("a")).unwrap();
        create_task(&db, "/other", new("b")).unwrap();

        delete_project_board(&db, "/proj");

        assert!(list_tasks(&db, "/proj", None).is_empty());
        assert_eq!(list_tasks(&db, "/other", None).len(), 1);
    }

    #[test]
    fn board_summaries_count_each_column_per_project() {
        let db = temp_db();
        let a = create_task(&db, "/proj", new("a")).unwrap();
        create_task(&db, "/proj", new("b")).unwrap();
        create_task(&db, "/other", new("c")).unwrap();
        move_task(&db, &a.id, "review", None).unwrap();

        let summaries = board_summaries(&db);
        assert_eq!(summaries.len(), 2);
        assert_eq!(summaries[1].project_id, a.project_id);
        assert_eq!((summaries[1].todo, summaries[1].review), (1, 1));
        assert_eq!(summaries[0].todo, 1);
    }

    #[test]
    fn running_tasks_lists_other_started_in_progress_tasks() {
        let db = temp_db();
        let a = create_task(&db, "/proj", new("a")).unwrap();
        let b = create_task(&db, "/proj", new("b")).unwrap();
        let c = create_task(&db, "/proj", new("c")).unwrap();
        for t in [&a, &b, &c] {
            move_task(&db, &t.id, "in_progress", None).unwrap();
        }
        set_task_thread(&db, &a.id, Some("thread-a"), false);
        set_task_thread(&db, &b.id, Some("thread-b"), false);
        super::super::create_thread(&db, "thread-b", "/proj", None);

        let others: Vec<_> = running_tasks(&db, "/proj", &a.id)
            .into_iter()
            .map(|t| t.title)
            .collect();
        assert_eq!(others, ["b"]);
    }

    #[test]
    fn agent_defaults_saved_with_thinking_read_as_effort() {
        let old: AgentDefaults =
            serde_json::from_str(r#"{"model":"m","thinking":"high"}"#).unwrap();
        assert_eq!(old.effort.as_deref(), Some("high"));
        let saved = serde_json::to_value(&old).unwrap();
        assert_eq!(saved["effort"], "high");
        assert!(saved.get("thinking").is_none());
    }

    #[test]
    fn agent_defaults_round_trip_on_tasks() {
        let db = temp_db();
        let agent = AgentDefaults {
            backend_id: Some("claude".into()),
            model_backend_id: Some("provider".into()),
            model: Some(" ".into()),
            effort: Some("high".into()),
            permission_mode: Some("full-access".into()),
            agent_mode: None,
        };
        let a = create_task(
            &db,
            "/proj",
            NewTask {
                agent: agent.clone(),
                ..new("a")
            },
        )
        .unwrap();
        assert_eq!(a.agent.backend_id.as_deref(), Some("claude"));
        assert_eq!(a.agent.model_backend_id.as_deref(), Some("provider"));
        assert_eq!(a.agent.model, None, "blank values are dropped");

        let patch = TaskPatch {
            title: Some("b".into()),
            ..Default::default()
        };
        let a = update_task(&db, &a.id, patch).unwrap();
        assert_eq!(a.agent.effort.as_deref(), Some("high"), "untouched");
        let patch = TaskPatch {
            agent: Some(AgentDefaults::default()),
            ..Default::default()
        };
        assert!(update_task(&db, &a.id, patch).unwrap().agent.is_empty());
    }

    #[test]
    fn parallel_main_checkout_tasks_is_off_until_turned_on() {
        let db = temp_db();
        assert!(!parallel_main_checkout_tasks(&db, "/proj"));
        set_parallel_main_checkout_tasks(&db, "/proj", true);
        assert!(parallel_main_checkout_tasks(&db, "/proj"));
        assert!(!parallel_main_checkout_tasks(&db, "/other"));
    }

    #[test]
    fn a_task_can_have_an_id_of_its_own() {
        let db = temp_db();
        let labelled = |label: &str| NewTask {
            label: Some(label.into()),
            ..new("a")
        };
        let a = create_task(&db, "/proj", labelled(" ENG-482 ")).unwrap();
        assert_eq!((a.name(), a.number), ("ENG-482".into(), 1));
        for reference in ["ENG-482", "eng-482", "Task 1", &a.id] {
            assert_eq!(find_task(&db, "/proj", reference).unwrap().id, a.id);
        }
        assert!(find_task(&db, "/other", "ENG-482").is_none());

        // One task per ID on a board, and none that finds another by number.
        assert!(create_task(&db, "/proj", labelled("eng-482")).is_err());
        assert!(create_task(&db, "/proj", labelled("Task 9")).is_err());
        assert!(create_task(&db, "/proj", labelled(&"x".repeat(26))).is_err());
        create_task(&db, "/proj", labelled(&"é".repeat(25))).unwrap();
        create_task(&db, "/other", labelled("ENG-482")).unwrap();

        let relabel = |label: Option<&str>| {
            let patch = TaskPatch {
                label: Some(label.map(str::to_string)),
                ..Default::default()
            };
            update_task(&db, &a.id, patch).unwrap().name()
        };
        assert_eq!(relabel(Some("Eng-482")), "Eng-482");
        assert_eq!(relabel(Some("task 1")), "Task 1");
        assert_eq!(relabel(Some("SHOP-1")), "SHOP-1");
        assert_eq!(relabel(None), "Task 1");
    }

    #[test]
    fn a_task_links_to_web_addresses_only() {
        let db = temp_db();
        let task = create_task(&db, "/proj", new("a")).unwrap();
        let link = |url: &str| {
            let patch = TaskPatch {
                issue_url: Some(Some(url.into())),
                ..Default::default()
            };
            update_task(&db, &task.id, patch).map(|t| t.issue_url)
        };
        let jira = "https://example.atlassian.net/browse/ENG-482";
        assert_eq!(link(jira).unwrap().as_deref(), Some(jira));
        for bad in [
            "javascript:alert(1)",
            "file:///etc/passwd",
            "https://",
            "ENG-482",
            "https://a b",
        ] {
            assert!(link(bad).is_err(), "{bad}");
        }
        assert_eq!(link(" ").unwrap(), None);
    }

    #[test]
    fn another_place_in_its_column_is_no_update() {
        let db = temp_db();
        let a = create_task(&db, "/proj", new("a")).unwrap();
        let b = create_task(&db, "/proj", new("b")).unwrap();
        let age = || {
            let conn = db.0.lock().unwrap();
            conn.execute("UPDATE tasks SET updated_at = 5", []).unwrap();
        };
        let to = |status: &str| TaskPatch {
            status: Some(status.into()),
            ..Default::default()
        };
        age();
        let moved = change_task(&db, &b.id, to("todo"), Some(Some(&a.id))).unwrap();
        assert_eq!(moved.updated_at, 5);
        assert_eq!(column(&db, "todo"), ["b", "a"]);
        assert!(
            change_task(&db, &b.id, to("review"), Some(None))
                .unwrap()
                .updated_at
                > 5
        );
        // Nothing but the task: the user wants to keep it.
        age();
        let kept = change_task(&db, &a.id, TaskPatch::default(), None).unwrap();
        assert!(kept.updated_at > 5);
    }

    #[test]
    fn a_dropped_task_is_an_ordinary_one_once_it_leaves_done() {
        let db = temp_db();
        let task = create_task(&db, "/proj", new("a")).unwrap();
        let place = DonePlace {
            dropped: true,
            ..Default::default()
        };
        let task = finish_task_records(&db, &task.id, place, &[]).unwrap();
        assert_eq!((task.status.as_str(), task.dropped), ("done", true));
        let task = move_task(&db, &task.id, "todo", None).unwrap();
        assert!(!task.dropped);
    }
}
