//! `threads` table access: the per-row upsert shared by every message
//! write (see `messages::save_message`/`start_streaming_message`), and
//! whole-thread deletion, which cascades into everything it owns (see
//! `wipe_thread_and_sub_agents`) — deleting a thread isn't just a
//! `threads` table op, so it lives here rather than being split across
//! files.

use super::projects::{ensure_project_connection, project_id_for};
use super::thread_tasks::LINKED_TASKS;
use super::{now, Db};
use ai_leash_protocol::threads::LinkedTask;
use ai_leash_protocol::threads::{DoneCount, PickParams};
use rusqlite::{params, Connection};
use std::path::Path;

/// A thread's row, with what else is saved of it.
#[derive(Clone)]
pub struct ThreadSummary {
    pub id: String,
    pub project_id: Option<String>,
    /// The project folder, or empty for a projectless thread (no project at
    /// all, run in `commands::threads_root`; `project_id` is then `None`).
    pub project_root: String,
    pub title: Option<String>,
    pub updated_at: i64,
    /// When the thread's latest assistant message was written (epoch
    /// seconds), or `None` before its first reply. Unlike `updated_at`, which
    /// also moves on the user's own messages and on moving the thread to
    /// another project, this is only the agent's replies — the nav panel shows
    /// its age on each idle row. A streamed reply's row is written when it
    /// starts, so this is the start of the last reply, not its end.
    pub last_reply_at: Option<i64>,
    /// Whether the thread has been marked done in the nav panel — see
    /// `set_thread_done`. Completing a task thread also finishes its task.
    pub done: bool,
    /// The thread's own worktree path, if it was started in one
    /// instead of the primary checkout — see `set_thread_worktree`.
    /// Never a branch name: what's checked out at this path can change from
    /// outside the app, so clients are always told the current one (see
    /// `git_heads.rs`) instead of a stored value.
    pub worktree_path: Option<String>,
    /// The id of the agent picked for this thread (`BackendConfig::id`).
    pub backend: Option<String>,
    /// That backend's own model/effort choice — meaningless without
    /// `backend`, so always read together.
    pub model: Option<String>,
    pub effort: Option<String>,
    /// The ACP agent's own mode, when it advertises modes — see
    /// `migrations::v5_agent_mode`.
    pub agent_mode: Option<String>,
    /// Permission level for AI Leash's own tools (`tools::PermissionLevel`'s
    /// ids: "ask-first" | "auto-review" | "full-access"). Missing means "ask",
    /// same default as the in-memory enforcement side.
    pub permission_mode: Option<String>,
    /// What the thread is for, when it's special: `"project"` for a
    /// project's board thread (see `ensure_project_thread`), `"side"` for a
    /// side thread, `"sub-agent"`, or `"handoff"`.
    pub role: Option<String>,
    /// The thread a side thread or a sub-agent belongs to.
    pub owner_thread_id: Option<String>,
    /// The board task this thread was started for, if any — see
    /// `db/tasks.rs`.
    pub task_id: Option<String>,
    pub task_number: Option<i64>,
    /// All the tasks it works on, that one first unless others were there
    /// before — see `db/thread_tasks.rs`.
    pub linked_tasks: Vec<LinkedTask>,
    /// It left something behind that has yet to be reverted or removed — see
    /// `thread/cleanup.rs`.
    pub needs_cleanup: bool,
}

/// The threads of the user's own: not sub-agents' or side threads (`hidden`),
/// and of each project one project thread, the one `ensure_project_thread`
/// opens (its oldest). A database can hold more (an old race made them), and
/// listing those would let the nav panel's Board row, `list_threads` or a
/// `"project"` link name a project thread other than the one that opens.
const TOP_LEVEL: &str = "c.hidden = 0 AND (c.role IS NOT 'project' OR c.id = ( \
     SELECT p.id FROM threads p \
     WHERE p.project_id = c.project_id AND p.role = 'project' \
     ORDER BY p.created_at LIMIT 1))";

/// What a list of threads is narrowed down to. Each that's set narrows it.
#[derive(Default)]
pub struct Narrowed {
    /// A JSON array of the only ids it may have.
    pub only: Option<String>,
    /// A JSON array of ids it may not have.
    pub except: Option<String>,
    pub project_id: Option<String>,
}

/// `Narrowed`, as the first three parameters of a query.
const NARROWED: &str = "(?1 IS NULL OR c.id IN (SELECT value FROM json_each(?1))) \
     AND (?2 IS NULL OR c.id NOT IN (SELECT value FROM json_each(?2))) \
     AND (?3 IS NULL OR c.project_id = ?3)";

/// Every top-level thread across every known project. Sub-agents have a list
/// of their own (`list_sub_agents_for_parent`).
pub fn list_all_threads(db: &Db) -> Vec<ThreadSummary> {
    query_threads(&db.reader(), TOP_LEVEL, params![], None)
}

/// `list_all_threads`, narrowed down.
pub fn list_narrowed_threads(
    db: &Db,
    narrowed: &Narrowed,
    is_done: Option<bool>,
) -> Vec<ThreadSummary> {
    let filter = format!("{TOP_LEVEL} AND {NARROWED} AND (?4 IS NULL OR c.done = ?4)");
    let Narrowed {
        only,
        except,
        project_id,
    } = narrowed;
    let params = params![only, except, project_id, is_done];
    query_threads(&db.reader(), &filter, params, None)
}

/// The top-level threads that aren't done, and the side threads.
pub fn list_active_threads(db: &Db, narrowed: &Narrowed) -> Vec<ThreadSummary> {
    let filter = format!("c.done = 0 AND (c.role = 'side' OR {TOP_LEVEL}) AND {NARROWED}");
    let Narrowed {
        only,
        except,
        project_id,
    } = narrowed;
    query_threads(
        &db.reader(),
        &filter,
        params![only, except, project_id],
        None,
    )
}

/// The top-level threads that are done, `limit` at most: the latest, or those
/// after a thread that has this `updated_at` and id.
pub fn list_done_threads(
    db: &Db,
    narrowed: &Narrowed,
    after: Option<(i64, &str)>,
    limit: usize,
) -> Vec<ThreadSummary> {
    let filter = format!(
        "c.done = 1 AND {TOP_LEVEL} AND {NARROWED} \
         AND (?4 IS NULL OR c.updated_at < ?4 OR (c.updated_at = ?4 AND c.id > ?5))"
    );
    let (at, id) = after.unzip();
    let Narrowed {
        only,
        except,
        project_id,
    } = narrowed;
    let params = params![only, except, project_id, at, id];
    query_threads(&db.reader(), &filter, params, Some(limit))
}

/// How many `list_done_threads` lists in all, and how many of them have a
/// board task.
pub fn count_done_threads(db: &Db) -> DoneCount {
    let sql = format!(
        "SELECT COUNT(*), COALESCE(SUM(EXISTS (SELECT 1 FROM thread_tasks l \
         WHERE l.thread_id = c.id)), 0) FROM threads c \
         WHERE c.done = 1 AND {TOP_LEVEL}"
    );
    let read = |row: &rusqlite::Row| {
        Ok(DoneCount {
            count: row.get::<_, i64>(0)? as usize,
            task_count: row.get::<_, i64>(1)? as usize,
        })
    };
    let conn = db.reader();
    conn.query_row(&sql, [], read).unwrap_or_default()
}

/// Every sub-agent's thread (hidden, `role = 'sub-agent'`), which
/// `list_all_threads` leaves out: `read_thread` and `@thread:`
/// references still read one by its handle (`board::messaging::readable`).
pub fn list_sub_agent_threads(db: &Db) -> Vec<ThreadSummary> {
    query_threads(&db.reader(), "c.role = 'sub-agent'", params![], None)
}

/// The threads the composer's `@` picker offers in thread `thread_id`: the
/// top-level threads of its own project (the ones `list_all_threads` lists
/// there; projectless threads share the empty root), and its own side
/// threads. Never `thread_id` itself.
pub fn list_mention_threads(db: &Db, thread_id: &str) -> Vec<ThreadSummary> {
    let filter = format!(
        "c.id <> ?1 AND ( \
             (c.role = 'side' AND c.owner_thread_id = ?1) \
             OR (c.project_root = (SELECT s.project_root FROM threads s WHERE s.id = ?1) \
                 AND {TOP_LEVEL}))"
    );
    query_threads(&db.reader(), &filter, params![thread_id], None)
}

/// The top-level threads of a project, or of none.
pub fn list_project_threads(db: &Db, project_id: Option<&str>) -> Vec<ThreadSummary> {
    let filter = format!("c.project_id IS ?1 AND {TOP_LEVEL}");
    query_threads(&db.reader(), &filter, params![project_id], None)
}

/// The one used last of those that have an agent picked. Not the board, which
/// starts with settings of its own.
pub fn last_picked_thread(db: &Db, project_id: Option<&str>) -> Option<ThreadSummary> {
    let filter = "c.project_id IS ?1 AND c.backend_id IS NOT NULL \
                  AND c.hidden = 0 AND c.role IS NULL";
    query_threads(&db.reader(), filter, params![project_id], Some(1))
        .into_iter()
        .next()
}

/// One thread's row, hidden or not.
pub fn get_thread(db: &Db, thread_id: &str) -> Option<ThreadSummary> {
    let conn = db.0.lock().unwrap();
    query_threads(&conn, "c.id = ?1", params![thread_id], None)
        .into_iter()
        .next()
}

/// One thread's row, if it's one that clients list: a top-level or a side
/// thread.
pub fn get_listed_thread(db: &Db, thread_id: &str) -> Option<ThreadSummary> {
    let filter = format!("c.id = ?1 AND (c.role = 'side' OR {TOP_LEVEL})");
    query_threads(&db.reader(), &filter, params![thread_id], None)
        .into_iter()
        .next()
}

/// The threads clients list whose id starts with `handle` (as `@thread:`
/// tokens and `list_threads` have it).
pub fn threads_by_handle(db: &Db, handle: &str) -> Vec<ThreadSummary> {
    let Some(handle) = super::sub_agents::handle(handle) else {
        return vec![];
    };
    let filter = format!("substr(c.id, 1, length(?1)) = ?1 AND (c.role = 'side' OR {TOP_LEVEL})");
    query_threads(&db.reader(), &filter, params![handle], None)
}

/// What the thread is for (`ThreadSummary::role`; empty for one of the
/// user's own). `None`: there's no such thread.
pub fn thread_role(db: &Db, thread_id: &str) -> Option<String> {
    let conn = db.reader();
    conn.query_row(
        "SELECT COALESCE(role, '') FROM threads WHERE id = ?1",
        params![thread_id],
        |row| row.get(0),
    )
    .ok()
}

/// The latest first.
fn query_threads(
    conn: &Connection,
    filter: &str,
    params: &[&dyn rusqlite::ToSql],
    limit: Option<usize>,
) -> Vec<ThreadSummary> {
    let limit = limit.map_or(String::new(), |limit| format!("LIMIT {limit}"));
    let Ok(mut stmt) = conn.prepare(&format!(
        "SELECT c.id, c.project_id, c.project_root, c.title, c.updated_at, c.worktree_path, \
                c.done, c.backend_id, c.model, c.effort, c.permission_mode, c.agent_mode, c.role, \
                t.id, t.number, \
                (SELECT m.created_at FROM messages m \
                 WHERE m.thread_id = c.id AND m.role = 'assistant' \
                 ORDER BY m.id DESC LIMIT 1), \
                c.owner_thread_id, {LINKED_TASKS}, c.needs_cleanup \
         FROM threads c LEFT JOIN tasks t ON t.thread_id = c.id \
         WHERE {filter} ORDER BY c.updated_at DESC, c.id {limit}"
    )) else {
        return vec![];
    };
    stmt.query_map(params, |row| {
        Ok(ThreadSummary {
            id: row.get(0)?,
            project_id: row.get(1)?,
            project_root: row.get(2)?,
            title: row.get(3)?,
            updated_at: row.get(4)?,
            worktree_path: row.get(5)?,
            done: row.get(6)?,
            backend: row.get(7)?,
            model: row.get(8)?,
            effort: row.get(9)?,
            permission_mode: row.get(10)?,
            agent_mode: row.get(11)?,
            role: row.get(12)?,
            task_id: row.get(13)?,
            task_number: row.get(14)?,
            last_reply_at: row.get(15)?,
            owner_thread_id: row.get(16)?,
            linked_tasks: super::thread_tasks::from_column(row.get(17)?),
            needs_cleanup: row.get(18)?,
        })
    })
    .map(|rows| rows.filter_map(Result::ok).collect())
    .unwrap_or_default()
}

/// The id of `project_root`'s board thread, creating it the first time. One
/// per project: it's an ordinary listed thread with `role =
/// 'project'`, which the frontend shows as the board (with the thread docked
/// beside it) instead of in the nav panel's thread list.
pub fn ensure_project_thread(db: &Db, project_root: &str) -> String {
    let conn = db.0.lock().unwrap();
    let project_id = ensure_project_connection(&conn, project_root);
    if let Ok(id) = conn.query_row(
        "SELECT id FROM threads WHERE project_id = ?1 AND role = 'project'
         ORDER BY created_at LIMIT 1",
        params![project_id],
        |row| row.get::<_, String>(0),
    ) {
        return id;
    }
    let id = uuid::Uuid::new_v4().to_string();
    let ts = now();
    let _ = conn.execute(
        "INSERT INTO threads
         (id, project_root, project_id, title, role, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'Board', 'project', ?4, ?4)",
        params![id, project_root, project_id, ts],
    );
    id
}

/// Moves projectless thread `thread_id` into `project_root` (creating
/// the project the first time) along with every thread it owns — its
/// sub-agents and side threads — and returns the project's id. Clears any
/// worktree: a projectless thread never has one, and it now runs in the
/// project's main checkout. `None` if the thread has no row or already
/// belongs to a project.
pub fn attach_thread_to_project(db: &Db, thread_id: &str, project_root: &str) -> Option<String> {
    if project_root.is_empty() {
        return None;
    }
    let conn = db.0.lock().unwrap();
    let current: String = conn
        .query_row(
            "SELECT project_root FROM threads WHERE id = ?1",
            params![thread_id],
            |row| row.get(0),
        )
        .ok()?;
    if !current.is_empty() {
        return None;
    }
    let project_id = ensure_project_connection(&conn, project_root);
    let ts = now();
    conn.execute(
        "WITH RECURSIVE owned(id) AS (
             SELECT ?1
             UNION SELECT c.id FROM threads c JOIN owned o ON c.owner_thread_id = o.id
         )
         UPDATE threads
         SET project_root = ?2, project_id = ?3, worktree_path = NULL
         WHERE id IN (SELECT id FROM owned)",
        params![thread_id, project_root, project_id],
    )
    .ok()?;
    let _ = conn.execute(
        "UPDATE threads SET updated_at = ?2 WHERE id = ?1",
        params![thread_id, ts],
    );
    let _ = conn.execute(
        "UPDATE projects SET updated_at = ?1, last_opened_at = ?1 WHERE id = ?2",
        params![ts, project_id],
    );
    Some(project_id)
}

/// Makes a thread's row, before its first message: where it runs and what was
/// picked for it. `false` when there's one with that id, or was in this run.
pub fn create_thread(
    db: &Db,
    thread_id: &str,
    project_root: &str,
    worktree_path: Option<&str>,
) -> bool {
    let conn = db.0.lock().unwrap();
    if is_marked_deleted(&conn, thread_id) {
        return false;
    }
    let project_id = project_id_for(&conn, project_root);
    let made = conn.execute(
        "INSERT OR IGNORE INTO threads
         (id, project_root, project_id, worktree_path, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
        params![thread_id, project_root, project_id, worktree_path, now()],
    );
    made.is_ok_and(|rows| rows > 0)
}

/// Changes what's picked for a thread. `level` is its permission's id
/// (`tools::PermissionLevel`), if that's picked.
pub fn pick_for_thread(db: &Db, pick: &PickParams, level: Option<&str>) {
    let conn = db.0.lock().unwrap();
    let set = |column: &str, value: Option<&str>| {
        let sql = format!("UPDATE threads SET {column} = ?2 WHERE id = ?1");
        let _ = conn.execute(&sql, params![pick.thread_id, value]);
    };
    let agent: Option<String> = conn
        .query_row(
            "SELECT backend_id FROM threads WHERE id = ?1",
            params![pick.thread_id],
            |row| row.get(0),
        )
        .unwrap_or_default();
    // Those of the agent before mean nothing to another.
    let is_new_agent = pick.agent.is_some() && pick.agent != agent;
    if is_new_agent {
        set("backend_id", pick.agent.as_deref());
    }
    for (column, value) in [
        ("model", &pick.model),
        ("effort", &pick.effort),
        ("agent_mode", &pick.mode),
    ] {
        match value {
            Some(value) => set(column, value.as_deref()),
            None if is_new_agent => set(column, None),
            None => {}
        }
    }
    if level.is_some() {
        set("permission_mode", level);
    }
}

/// The agent changed its own mode, which is what the thread has picked now.
pub fn set_thread_mode(db: &Db, thread_id: &str, mode: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE threads SET agent_mode = ?2 WHERE id = ?1",
        params![thread_id, mode],
    );
}

/// Persists which backend/model this thread is using. Upserts
/// like `set_thread_worktree`: neither `project_root` nor this choice are
/// touched by `messages::save_message`'s own upsert.
pub fn set_thread_backend(
    db: &Db,
    thread_id: &str,
    project_root: &str,
    backend: &str,
    model: Option<&str>,
    effort: Option<&str>,
    agent_mode: Option<&str>,
) {
    let conn = db.0.lock().unwrap();
    let project_id = project_id_for(&conn, project_root);
    let ts = now();
    let _ = conn.execute(
        "INSERT INTO threads
         (id, project_root, project_id, backend_id, model, effort, agent_mode, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
         ON CONFLICT(id) DO UPDATE SET backend_id = ?4, model = ?5, effort = ?6, agent_mode = ?7",
        params![
            thread_id,
            project_root,
            project_id,
            backend,
            model,
            effort,
            agent_mode,
            ts
        ],
    );
}

/// The agent and model a turn about to run uses, on an existing thread
/// row: what the turn's record (`db::thread_turns`) takes. The frontend
/// saves the thread's pick on its own (`threads.pick`); this keeps the
/// two in step when a turn is sent before that save lands.
pub fn note_turn_backend(db: &Db, thread_id: &str, backend_id: &str, model: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE threads SET backend_id = ?2, model = coalesce(nullif(?3, ''), model)
         WHERE id = ?1",
        params![thread_id, backend_id, model],
    );
}

/// Persists the permission level — see `ThreadSummary::permission_mode`.
/// Upserts for the same reason as `set_thread_backend`.
pub fn set_thread_permission_mode(db: &Db, thread_id: &str, project_root: &str, mode: &str) {
    let conn = db.0.lock().unwrap();
    let project_id = project_id_for(&conn, project_root);
    let ts = now();
    let _ = conn.execute(
        "INSERT INTO threads
         (id, project_root, project_id, permission_mode, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT(id) DO UPDATE SET permission_mode = ?4",
        params![thread_id, project_root, project_id, mode, ts],
    );
}

/// Deletes one thread outright — its own row, `messages`, stored ACP
/// session id, and (since a sub-agent is owned by whichever thread
/// spawned it — see `wipe_thread_and_sub_agents`) every thread it
/// owns, transitively, plus *their* own rows too. Distinct from
/// `clear_thread` (the "/clear" command), which wipes the same rows
/// except the thread's own, so it stays listed; this is "remove it
/// from the nav panel for good."
pub fn delete_thread(db: &Db, thread_id: &str) {
    let conn = db.0.lock().unwrap();
    wipe_thread_and_sub_agents(&conn, thread_id);
}

/// A hidden thread for `owner`'s previous agent to write a handoff note in
/// (`thread::agent_switch`): owned by `owner`, `role = 'handoff'`, with a
/// copy of `owner`'s messages up to `end` and of its agents' saved session
/// ids, so the previous agent resumes its own session (or, the native
/// agent, reads the same history).
///
/// The thread runs on the previous agent (`backend_id`, `model`), so its
/// turn records that agent and its connection resumes rather than hands
/// off again. It asks first, whatever threads start with: it's told to use no
/// tools, and the user can't see what it does.
pub fn create_handoff_thread(
    db: &Db,
    helper: &str,
    owner: &str,
    end: Option<i64>,
    backend_id: &str,
    model: Option<&str>,
) {
    let conn = db.0.lock().unwrap();
    let ts = now();
    let _ = conn.execute(
        "INSERT INTO threads
         (id, project_root, project_id, worktree_path, created_at, updated_at,
          owner_thread_id, hidden, role, lifecycle, title, backend_id, model,
          permission_mode)
         SELECT ?1, project_root, project_id, worktree_path, ?3, ?3,
                ?2, 1, 'handoff', 'running', 'Handoff', ?4, ?5, 'ask-first'
         FROM threads WHERE id = ?2",
        params![helper, owner, ts, backend_id, model],
    );
    let _ = conn.execute(
        "INSERT INTO messages
         (thread_id, role, content, tool_calls, created_at, duration_seconds,
          from_thread_id, attachments, notice)
         SELECT ?1, role, content, tool_calls, created_at, duration_seconds,
                from_thread_id, attachments, notice
         FROM messages WHERE thread_id = ?2 AND id <= ?3 ORDER BY id",
        params![helper, owner, end.unwrap_or(i64::MAX)],
    );
    let _ = conn.execute(
        "INSERT OR REPLACE INTO acp_agent_sessions
         (thread_id, launch_command, agent_session_id, updated_at)
         SELECT ?1, launch_command, agent_session_id, updated_at
         FROM acp_agent_sessions WHERE thread_id = ?2",
        params![helper, owner],
    );
}

/// Ends a handoff thread: what it spent becomes `owner`'s (linked to the
/// turn it ran for when that turn ends), and the thread is gone.
pub fn finish_handoff_thread(db: &Db, helper: &str, owner: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE usage_ledger SET
             thread_id = ?2, turn_id = NULL,
             owner_thread_id = (SELECT owner_thread_id FROM threads WHERE id = ?2),
             thread_role = (SELECT CASE WHEN role IN ('side', 'sub-agent') THEN role END
                            FROM threads WHERE id = ?2)
         WHERE thread_id = ?1",
        params![helper, owner],
    );
    wipe_rows(&conn, helper, true);
}

/// Inserts a thread's row if it doesn't exist yet, or bumps its
/// `updated_at` if it does. Called by both `messages::save_message` and
/// `messages::start_streaming_message` since every write to a thread's
/// messages also touches its own `threads` bookkeeping row.
///
/// `false`, writing nothing, for a thread deleted this run: the message
/// mustn't be written either.
pub(super) fn upsert_thread(
    conn: &Connection,
    thread_id: &str,
    project_root: &str,
    ts: i64,
) -> bool {
    if is_marked_deleted(conn, thread_id) {
        return false;
    }
    let project_id = project_id_for(conn, project_root);
    let _ = conn.execute(
        "INSERT INTO threads
         (id, project_root, project_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?4)
         ON CONFLICT(id) DO UPDATE SET updated_at = ?4, project_root = ?2, project_id = ?3",
        params![thread_id, project_root, project_id, ts],
    );
    true
}

/// Persists the checkout chosen for a thread — the primary checkout
/// (`worktree_path: None`) or a worktree path. Upserts like `upsert_thread`,
/// as a task's thread starts with this, before any message.
pub fn set_thread_worktree(
    db: &Db,
    thread_id: &str,
    project_root: &str,
    worktree_path: Option<&str>,
) {
    let conn = db.0.lock().unwrap();
    let project_id = project_id_for(&conn, project_root);
    let ts = now();
    let _ = conn.execute(
        "INSERT INTO threads
         (id, project_root, project_id, worktree_path, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT(id) DO UPDATE SET worktree_path = ?4, borrows_worktree = 0",
        params![thread_id, project_root, project_id, worktree_path, ts],
    );
}

/// Moves a thread that there is to a worktree, or to the primary checkout, and
/// its side threads with it. `is_borrowed`: see `borrows_worktree`.
pub fn move_thread_to_worktree(
    db: &Db,
    thread_id: &str,
    worktree_path: Option<&str>,
    is_borrowed: bool,
) -> Result<(), String> {
    let conn = db.0.lock().unwrap();
    let moved = conn.execute(
        "UPDATE threads SET worktree_path = ?2, borrows_worktree = ?3
         WHERE id = ?1 OR owner_thread_id = ?1 AND role = 'side'",
        params![thread_id, worktree_path, is_borrowed],
    );
    match moved {
        Ok(0) => Err("this thread is gone".into()),
        Ok(_) => Ok(()),
        Err(why) => Err(why.to_string()),
    }
}

pub fn set_borrows_worktree(db: &Db, thread_id: &str, is_borrowed: bool) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE threads SET borrows_worktree = ?2 WHERE id = ?1",
        params![thread_id, is_borrowed],
    );
}

pub fn set_needs_cleanup(db: &Db, thread_id: &str, needs_cleanup: bool) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE threads SET needs_cleanup = ?2 WHERE id = ?1",
        params![thread_id, needs_cleanup],
    );
}

/// Whether the worktree a thread runs in isn't its own: it was there before,
/// so it stays when the thread is done.
pub fn borrows_worktree(db: &Db, thread_id: &str) -> bool {
    let conn = db.reader();
    conn.query_row(
        "SELECT borrows_worktree FROM threads WHERE id = ?1",
        params![thread_id],
        |row| row.get(0),
    )
    .unwrap_or_default()
}

/// The worktree a thread runs in, if it isn't the primary checkout —
/// see `set_thread_worktree`.
pub fn thread_worktree(db: &Db, thread_id: &str) -> Option<String> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT worktree_path FROM threads WHERE id = ?1",
        params![thread_id],
        |row| row.get(0),
    )
    .ok()
    .flatten()
}

/// Every worktree that a thread runs in, as it's saved.
pub fn thread_worktrees(db: &Db) -> Vec<String> {
    let conn = db.reader();
    conn.prepare("SELECT DISTINCT worktree_path FROM threads WHERE worktree_path IS NOT NULL")
        .and_then(|mut stmt| stmt.query_map([], |row| row.get(0))?.collect())
        .unwrap_or_default()
}

/// Whether one of the project's threads runs in the worktree at `path`.
pub fn has_thread_in(db: &Db, project_id: &str, path: &str) -> bool {
    let conn = db.reader();
    conn.query_row(
        "SELECT 1 FROM threads WHERE project_id = ?1 AND worktree_path = ?2 LIMIT 1",
        params![project_id, path],
        |_| Ok(()),
    )
    .is_ok()
}

/// The threads that run in the worktree in `folder`.
pub fn threads_in_worktree(db: &Db, folder: &Path) -> Vec<String> {
    let conn = db.reader();
    conn.prepare("SELECT id FROM threads WHERE worktree_path = ?1")
        .and_then(|mut stmt| {
            stmt.query_map(params![folder.to_string_lossy()], |row| row.get(0))?
                .collect()
        })
        .unwrap_or_default()
}

/// Whether `thread_id` already has a `threads` row.
#[cfg(test)]
pub fn thread_exists(db: &Db, thread_id: &str) -> bool {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT 1 FROM threads WHERE id = ?1",
        params![thread_id],
        |_| Ok(()),
    )
    .is_ok()
}

/// Sets or clears a thread title without changing its activity order.
pub fn set_thread_title(db: &Db, thread_id: &str, title: Option<&str>) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE threads SET title = ?1 WHERE id = ?2",
        params![title, thread_id],
    );
}

/// Gives a thread the title the user wrote, which its agent then leaves alone
/// (`set_agent_title`).
pub fn rename_thread(db: &Db, thread_id: &str, title: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE threads SET title = ?1, is_renamed = 1 WHERE id = ?2",
        params![title, thread_id],
    );
}

/// Sets the title an agent gives its thread. False if the user named it.
pub fn set_agent_title(db: &Db, thread_id: &str, title: Option<&str>) -> bool {
    let conn = db.0.lock().unwrap();
    conn.execute(
        "UPDATE threads SET title = ?1 WHERE id = ?2 AND is_renamed = 0",
        params![title, thread_id],
    )
    .is_ok_and(|changed| changed > 0)
}

/// Marks a thread done, or reopens it. What goes with that is
/// `board::lifecycle::close`.
pub fn set_thread_done(db: &Db, thread_id: &str, done: bool) -> Result<(), String> {
    let conn = db.0.lock().unwrap();
    let changed = conn
        .execute(
            "UPDATE threads SET done = ?1 WHERE id = ?2",
            params![done, thread_id],
        )
        .map_err(|e| e.to_string())?;
    if changed != 1 {
        return Err("thread is missing".into());
    }
    Ok(())
}

/// Wipes a thread's transcript for the local "/clear" command (see
/// `threads.clear`) but keeps the thread itself: its row
/// (done, worktree, backend/model/permission choice) stays, so it stays in
/// the nav panel and the next message simply continues it. Only its title is
/// reset, so the next message derives a fresh one. Everything
/// it owns (sub-agents) goes entirely, same as `delete_thread`, and so
/// does its stored ACP session and rate-limit state — see
/// `wipe_thread_and_sub_agents` for why the ACP session must go.
/// Its side threads (`side_threads.rs`) stay: each is a thread of its own, open in
/// a tab, which only `delete_thread` takes with it.
pub fn clear_thread(db: &Db, thread_id: &str) {
    let conn = db.0.lock().unwrap();
    let side_threads = side_thread_tree(&conn, thread_id);
    for id in owned_tree(&conn, thread_id) {
        if side_threads.contains(&id) {
            continue;
        }
        wipe_rows(&conn, &id, id != thread_id);
    }
    let _ = conn.execute(
        "UPDATE threads SET title = NULL, is_renamed = 0 WHERE id = ?1",
        params![thread_id],
    );
}

/// Deletes `thread_id` and every thread it owns, directly or
/// through further owners (`owner_thread_id`) — otherwise a sub-agent
/// would be an orphaned row the Sub-agents tab still lists with no way
/// back to the thread that spawned them. Only the owner tree is
/// followed: a branch's `branched_from_id` is provenance, and a
/// branch owns its own copied rows, so deleting the thread it was
/// forked from leaves it intact.
///
/// Also drops any stored agent-native session id (see `acp_sessions.rs`) for
/// each — otherwise the next connection's `session/load` would resume the
/// same ACP session and the agent would still remember everything. Not
/// scoped by `launch_command` since a thread may have switched agents
/// over its lifetime and all of them should be forgotten.
///
/// Shared by `delete_thread` (removed from the nav panel for good) and
/// `sub_agents::delete_sub_agent`; `clear_thread` walks the same tree
/// but keeps the root's own row.
///
/// A side thread or sub-agent deleted on its own (closing its tab, Delete in
/// the Sub-agents tab) keeps its ledger rows attached: what it spent stays
/// part of its main thread's cost (`usage_ledger::owner_usage`). So do a side
/// thread's sub-agents, whose rows pass to its main thread as the side
/// thread's own spend. Every row a deleted top-level thread owned is
/// detached, a side thread or sub-agent deleted earlier included.
pub(super) fn wipe_thread_and_sub_agents(conn: &Connection, thread_id: &str) {
    let role: Option<String> = conn
        .query_row(
            "SELECT role FROM threads WHERE id = ?1",
            params![thread_id],
            |r| r.get(0),
        )
        .unwrap_or_default();
    let is_side = role.as_deref() == Some("side");
    let is_owned = is_side || role.as_deref() == Some("sub-agent");
    if is_side {
        super::usage_ledger::pass_side_thread_ledger_up(conn, thread_id);
    }
    for id in owned_tree(conn, thread_id) {
        let keep_ledger = is_side || (is_owned && id == thread_id);
        wipe_rows_keeping_ledger(conn, &id, true, keep_ledger);
    }
    // Rows it owns whose thread is already gone (a side thread deleted
    // earlier) stop counting with it too.
    super::usage_ledger::detach_owned_ledger(conn, thread_id);
}

/// Every row keyed by one thread id; `include_row` also drops the
/// `threads` row itself.
fn wipe_rows(conn: &Connection, id: &str, include_row: bool) {
    wipe_rows_keeping_ledger(conn, id, include_row, false);
}

/// `wipe_rows`, leaving its ledger rows attached when `keep_ledger`.
fn wipe_rows_keeping_ledger(conn: &Connection, id: &str, include_row: bool, keep_ledger: bool) {
    for sql in [
        "DELETE FROM messages WHERE thread_id = ?1",
        "DELETE FROM acp_agent_sessions WHERE thread_id = ?1",
        "DELETE FROM rate_limits WHERE thread_id = ?1",
    ] {
        let _ = conn.execute(sql, params![id]);
    }
    super::thread_turns::delete_thread_turns(conn, id);
    if include_row {
        let _ = conn.execute("DELETE FROM threads WHERE id = ?1", params![id]);
        super::tasks::unlink_thread(conn, id);
        super::terminals::delete_thread_terminals(conn, id);
        super::queued_messages::delete_thread_queue(conn, id);
        super::review_comments::delete_thread_comments(conn, id);
        super::drafts::delete_thread_draft(conn, id);
    }
    // Cleared or deleted, a thread's ledger rows stay for the period and
    // project totals (Settings > Usage), but no longer count as the thread's.
    if !keep_ledger {
        super::usage_ledger::detach_thread_ledger(conn, id);
    }
}

/// The side threads `thread_id` owns, and anything they own in turn.
fn side_thread_tree(conn: &Connection, thread_id: &str) -> Vec<String> {
    let Ok(mut stmt) =
        conn.prepare("SELECT id FROM threads WHERE owner_thread_id = ?1 AND role = 'side'")
    else {
        return vec![];
    };
    let sides: Vec<String> = stmt
        .query_map(params![thread_id], |row| row.get(0))
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default();
    sides.iter().flat_map(|id| owned_tree(conn, id)).collect()
}

/// The threads deleted this run, on the writing connection only: a turn
/// stopped with its thread can still write its last message or its usage
/// once the rows are gone (nothing waits for a sub-agent's to end). Messages
/// are dropped (`upsert_thread`), so the thread doesn't come back; usage
/// keeps the links it would have had (`usage_ledger::links`).
pub(super) const DELETED_SCHEMA: &str = "
    CREATE TEMP TABLE deleted_threads (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        task_id TEXT,
        owner_thread_id TEXT,
        thread_role TEXT
    );
";

/// Marks `thread_id` and everything it owns as deleted, before their turns
/// are stopped and `delete_thread` removes them. Returns their ids.
pub fn mark_deleted(db: &Db, thread_id: &str) -> Vec<String> {
    let conn = db.0.lock().unwrap();
    let ids = owned_tree(&conn, thread_id);
    super::usage_ledger::keep_links(&conn, thread_id, &ids);
    ids
}

/// Whether `thread_id` was deleted this run (`mark_deleted`).
pub fn is_deleted(db: &Db, thread_id: &str) -> bool {
    is_marked_deleted(&db.0.lock().unwrap(), thread_id)
}

fn is_marked_deleted(conn: &Connection, thread_id: &str) -> bool {
    conn.query_row(
        "SELECT 1 FROM temp.deleted_threads WHERE id = ?1",
        params![thread_id],
        |_| Ok(()),
    )
    .is_ok()
}

/// `thread_id` plus everything it owns, transitively. `UNION` (not
/// `UNION ALL`) so a cycle in `owner_thread_id` can't loop forever.
/// `record_sub_agent_started` writes `owner_thread_id` directly (see
/// `db/sub_agents.rs`), so a sub-agent is already covered by this column —
/// no separate table to also join against.
fn owned_tree(conn: &Connection, thread_id: &str) -> Vec<String> {
    let mut ids = conn
        .prepare(
            "WITH RECURSIVE tree(id) AS (
                 SELECT ?1
                 UNION
                 SELECT c.id FROM tree JOIN threads c
                     ON c.owner_thread_id = tree.id
             )
             SELECT id FROM tree",
        )
        .and_then(|mut stmt| {
            stmt.query_map(params![thread_id], |row| row.get(0))?
                .collect::<rusqlite::Result<Vec<String>>>()
        })
        .unwrap_or_default();
    if ids.is_empty() {
        ids.push(thread_id.to_string());
    }
    ids
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{load_messages, record_sub_agent_started, save_message};
    use crate::thread::ChatMessage;

    fn temp_db() -> Db {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        Db::open(path)
    }

    fn say(db: &Db, id: &str, root: &str) {
        save_message(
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
    }

    #[test]
    fn a_handoff_thread_copies_the_history_and_hands_its_spend_back() {
        let db = temp_db();
        set_thread_backend(&db, "t", "/proj", "copilot", Some("auto"), None, None);
        say(&db, "t", "/proj");
        let end = load_messages(&db, "t").last().map(|m| m.id);
        say(&db, "t", "/proj"); // the message the switch was for: not copied
        crate::db::set_acp_agent_session_id(
            &db,
            "t",
            "claude-acp",
            &crate::db::AgentSessionId::new("s1"),
        );
        create_handoff_thread(&db, "h", "t", end, "claude", Some("opus"));
        assert_eq!(load_messages(&db, "h").len(), 1);
        assert_eq!(
            crate::db::get_acp_agent_session_id(&db, "h", "claude-acp")
                .map(|s| s.as_str().to_string()),
            Some("s1".into())
        );
        let row = get_thread(&db, "h").unwrap();
        assert_eq!(row.backend.as_deref(), Some("claude"));
        // Hidden: not one of the project's listed threads.
        assert!(list_all_threads(&db).iter().all(|t| t.id != "h"));
        crate::db::insert_ledger_row(
            &db,
            "h",
            &crate::db::LedgerRow {
                scope: "call".into(),
                source: "test".into(),
                ..Default::default()
            },
        );
        finish_handoff_thread(&db, "h", "t");
        assert!(get_thread(&db, "h").is_none());
        let conn = db.0.lock().unwrap();
        let moved: i64 = conn
            .query_row(
                "SELECT count(*) FROM usage_ledger WHERE thread_id = 't' AND turn_id IS NULL",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(moved, 1);
    }

    #[test]
    fn a_projectless_thread_has_no_project() {
        let db = temp_db();
        say(&db, "loose", "");
        set_thread_worktree(&db, "loose", "", None);
        set_thread_backend(&db, "loose", "", "{}", None, None, None);
        set_thread_permission_mode(&db, "loose", "", "ask");
        let row = get_thread(&db, "loose").unwrap();
        assert_eq!(row.project_root, "");
        assert_eq!(row.project_id, None);
        assert!(crate::db::list_projects(&db).is_empty());

        // Reopening the database doesn't backfill a project for it.
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        let db = Db::open(path.clone());
        say(&db, "loose", "");
        drop(db);
        let db = Db::open(path);
        assert_eq!(get_thread(&db, "loose").unwrap().project_id, None);
        assert!(crate::db::list_projects(&db).is_empty());
    }

    #[test]
    fn last_reply_at_is_the_latest_assistant_message_only() {
        let db = temp_db();
        say(&db, "thread", "/proj/demo");
        assert_eq!(get_thread(&db, "thread").unwrap().last_reply_at, None);

        save_message(
            &db,
            "thread",
            "/proj/demo",
            &ChatMessage {
                role: "assistant".into(),
                content: "hello".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        {
            let conn = db.0.lock().unwrap();
            conn.execute(
                "UPDATE messages SET created_at = 100 WHERE thread_id = 'thread' AND role = 'assistant'",
                [],
            )
            .unwrap();
        }
        // A later user message moves `updated_at` but not the last reply.
        say(&db, "thread", "/proj/demo");
        let row = get_thread(&db, "thread").unwrap();
        assert_eq!(row.last_reply_at, Some(100));
        assert!(row.updated_at > 100);
    }

    #[test]
    fn attaching_moves_the_thread_and_what_it_owns_into_the_project() {
        let db = temp_db();
        say(&db, "loose", "");
        record_sub_agent_started(&db, "sub", "loose", "look", "m", None);
        crate::db::ensure_side_thread(&db, "side", "loose").unwrap();

        let project_id = attach_thread_to_project(&db, "loose", "/proj/demo").unwrap();
        for id in ["loose", "sub", "side"] {
            let row = get_thread(&db, id).unwrap();
            assert_eq!(row.project_root, "/proj/demo", "{id}");
            assert_eq!(row.project_id.as_deref(), Some(project_id.as_str()), "{id}");
        }
        let projects = crate::db::list_projects(&db);
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].id, project_id);

        // Only a projectless thread can be attached, and only to a project.
        assert_eq!(attach_thread_to_project(&db, "loose", "/proj/other"), None);
        say(&db, "other", "");
        assert_eq!(attach_thread_to_project(&db, "other", ""), None);
        assert_eq!(attach_thread_to_project(&db, "missing", "/proj/demo"), None);
    }

    #[test]
    fn attaching_to_a_known_project_reuses_it() {
        let db = temp_db();
        say(&db, "in-project", "/proj/demo");
        say(&db, "loose", "");
        let known = get_thread(&db, "in-project").unwrap().project_id;
        let attached = attach_thread_to_project(&db, "loose", "/proj/demo");
        assert_eq!(attached, known);
    }

    #[test]
    fn attaching_keeps_the_thread_s_queued_messages() {
        // The queue is keyed by thread, not project, and each message
        // keeps the agent it was queued with: attaching leaves it as is, and
        // the next drain runs in the new root (`thread::reconnect_after_turn`).
        let db = temp_db();
        say(&db, "loose", "");
        crate::db::enqueue_message(
            &db,
            "loose",
            crate::db::NewQueuedMessage {
                client_id: None,
                text: "next",
                attachments: &[],
                backend_id: "claude",
                model: "m",
                effort: None,
                agent_mode: None,
                comments: &[],
            },
        )
        .unwrap();
        attach_thread_to_project(&db, "loose", "/proj/demo").unwrap();
        let queued = crate::db::list_queued_messages(&db, "loose");
        assert_eq!(queued.len(), 1);
        assert_eq!(queued[0].text, "next");
        assert_eq!(queued[0].backend_id, "claude");
    }

    #[test]
    fn clear_thread_wipes_only_the_targeted_thread() {
        let db = temp_db();
        save_message(
            &db,
            "/proj-a",
            "/proj-a",
            &ChatMessage {
                role: "user".into(),
                content: "in project a".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        save_message(
            &db,
            "/proj-b",
            "/proj-b",
            &ChatMessage {
                role: "user".into(),
                content: "in project b".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );

        clear_thread(&db, "/proj-a");

        assert_eq!(load_messages(&db, "/proj-a").len(), 0);
        assert_eq!(load_messages(&db, "/proj-b").len(), 1);
    }

    #[test]
    fn clear_thread_lets_a_fresh_message_start_a_new_thread_row() {
        let db = temp_db();
        save_message(
            &db,
            "/proj",
            "/proj",
            &ChatMessage {
                role: "user".into(),
                content: "before clear".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        clear_thread(&db, "/proj");
        save_message(
            &db,
            "/proj",
            "/proj",
            &ChatMessage {
                role: "user".into(),
                content: "after clear".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );

        let loaded = load_messages(&db, "/proj");
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].content, "after clear");
    }

    #[test]
    fn clear_thread_also_wipes_its_own_sub_agents_but_not_unrelated_ones() {
        let db = temp_db();
        record_sub_agent_started(&db, "sub-abc", "/proj", "count files", "llama3", None);
        save_message(
            &db,
            "sub-abc",
            "/proj",
            &ChatMessage {
                role: "user".into(),
                content: "sub-agent prompt".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        record_sub_agent_started(&db, "sub-xyz", "/other", "unrelated task", "llama3", None);

        clear_thread(&db, "/proj");

        assert!(crate::db::list_sub_agents_for_parent(&db, "/proj", 50).is_empty());
        assert!(load_messages(&db, "sub-abc").is_empty());
        assert_eq!(
            crate::db::list_sub_agents_for_parent(&db, "/other", 50).len(),
            1
        );
    }

    #[test]
    fn clear_thread_drops_the_stored_acp_session_so_it_cannot_be_resumed() {
        use crate::db::{get_acp_agent_session_id, set_acp_agent_session_id, AgentSessionId};

        let db = temp_db();
        set_acp_agent_session_id(
            &db,
            "/proj",
            "claude-code",
            &AgentSessionId::new("agent-sess-1"),
        );
        set_acp_agent_session_id(
            &db,
            "/other",
            "claude-code",
            &AgentSessionId::new("agent-sess-2"),
        );

        clear_thread(&db, "/proj");

        assert_eq!(get_acp_agent_session_id(&db, "/proj", "claude-code"), None);
        assert_eq!(
            get_acp_agent_session_id(&db, "/other", "claude-code"),
            Some(AgentSessionId::new("agent-sess-2"))
        );
    }

    #[test]
    fn list_all_threads_lists_only_the_project_thread_that_opens() {
        let db = temp_db();
        let first = ensure_project_thread(&db, "/proj");
        let project_id: String = {
            let conn = db.0.lock().unwrap();
            let id = conn
                .query_row(
                    "SELECT project_id FROM threads WHERE id = ?1",
                    params![first],
                    |r| r.get(0),
                )
                .unwrap();
            // A second project thread, newer, as an old race left some.
            conn.execute(
                "INSERT INTO threads (id, project_root, project_id, title, role, \
                 created_at, updated_at) \
                 VALUES ('dup', '/proj', ?1, 'Board', 'project', 9999999999, 9999999999)",
                params![id],
            )
            .unwrap();
            id
        };
        assert!(!project_id.is_empty());
        assert_eq!(ensure_project_thread(&db, "/proj"), first);
        let project_threads: Vec<String> = list_all_threads(&db)
            .into_iter()
            .filter(|c| c.role.as_deref() == Some("project"))
            .map(|c| c.id)
            .collect();
        assert_eq!(project_threads, vec![first]);
    }

    #[test]
    fn list_all_threads_excludes_sub_agents_and_sorts_by_recency() {
        let db = temp_db();
        save_message(
            &db,
            "/proj-a",
            "/proj-a",
            &ChatMessage {
                role: "user".into(),
                content: "first".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        save_message(
            &db,
            "/proj-b",
            "/proj-b",
            &ChatMessage {
                role: "user".into(),
                content: "second".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        // Both saves above land in the same wall-clock second (`now()` is
        // second-resolution) — pin distinct `updated_at` values directly so
        // the recency-sort assertion below isn't racing the clock.
        {
            let conn = db.0.lock().unwrap();
            conn.execute("UPDATE threads SET updated_at = 1 WHERE id = '/proj-a'", [])
                .unwrap();
            conn.execute("UPDATE threads SET updated_at = 2 WHERE id = '/proj-b'", [])
                .unwrap();
        }
        record_sub_agent_started(&db, "sub-abc", "/proj-a", "count files", "llama3", None);
        save_message(
            &db,
            "sub-abc",
            "/proj-a",
            &ChatMessage {
                role: "user".into(),
                content: "sub-agent prompt".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );

        let all = list_all_threads(&db);

        assert_eq!(all.len(), 2);
        assert!(all.iter().all(|c| c.id != "sub-abc"));
        assert_eq!(all[0].id, "/proj-b");
        assert_eq!(all[1].id, "/proj-a");
    }

    #[test]
    fn delete_thread_removes_it_but_not_others() {
        let db = temp_db();
        save_message(
            &db,
            "/proj-a",
            "/proj-a",
            &ChatMessage {
                role: "user".into(),
                content: "in project a".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        save_message(
            &db,
            "/proj-b",
            "/proj-b",
            &ChatMessage {
                role: "user".into(),
                content: "in project b".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );

        delete_thread(&db, "/proj-a");

        assert_eq!(load_messages(&db, "/proj-a").len(), 0);
        assert_eq!(load_messages(&db, "/proj-b").len(), 1);
        assert_eq!(
            list_all_threads(&db)
                .iter()
                .map(|c| c.id.clone())
                .collect::<Vec<_>>(),
            vec!["/proj-b".to_string()]
        );
    }

    #[test]
    fn delete_thread_also_wipes_its_own_sub_agents_but_not_unrelated_ones() {
        let db = temp_db();
        record_sub_agent_started(&db, "sub-abc", "/proj", "count files", "llama3", None);
        save_message(
            &db,
            "sub-abc",
            "/proj",
            &ChatMessage {
                role: "user".into(),
                content: "sub-agent prompt".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        record_sub_agent_started(&db, "sub-xyz", "/other", "unrelated task", "llama3", None);

        delete_thread(&db, "/proj");

        assert!(crate::db::list_sub_agents_for_parent(&db, "/proj", 50).is_empty());
        assert!(load_messages(&db, "sub-abc").is_empty());
        assert_eq!(
            crate::db::list_sub_agents_for_parent(&db, "/other", 50).len(),
            1
        );
    }
    fn user_message(text: &str) -> ChatMessage {
        ChatMessage {
            role: "user".into(),
            content: text.into(),
            tool_calls: None,
            attachments: Vec::new(),
        }
    }

    fn set_owner(db: &Db, id: &str, owner: &str) {
        db.0.lock()
            .unwrap()
            .execute(
                "UPDATE threads SET owner_thread_id = ?2 WHERE id = ?1",
                params![id, owner],
            )
            .unwrap();
    }

    #[test]
    fn delete_thread_follows_ownership_through_any_depth() {
        let db = temp_db();
        for id in ["top", "child", "grandchild", "unrelated"] {
            save_message(&db, id, "/proj", &user_message(id));
        }
        set_owner(&db, "child", "top");
        set_owner(&db, "grandchild", "child");

        delete_thread(&db, "top");

        for id in ["top", "child", "grandchild"] {
            assert!(!thread_exists(&db, id), "{id} should be gone");
            assert!(load_messages(&db, id).is_empty());
        }
        assert!(thread_exists(&db, "unrelated"));
    }

    #[test]
    fn deleting_a_thread_leaves_the_branches_forked_from_it() {
        let db = temp_db();
        save_message(&db, "original", "/proj", &user_message("hello"));
        save_message(&db, "fork", "/proj", &user_message("hello"));
        db.0.lock()
            .unwrap()
            .execute(
                "UPDATE threads SET branched_from_id = 'original',
                 branch_point_message_id = 1 WHERE id = 'fork'",
                [],
            )
            .unwrap();

        delete_thread(&db, "original");

        assert!(thread_exists(&db, "fork"));
        assert_eq!(load_messages(&db, "fork").len(), 1);
    }

    #[test]
    fn an_ownership_cycle_does_not_hang_delete() {
        let db = temp_db();
        for id in ["a", "b"] {
            save_message(&db, id, "/proj", &user_message(id));
        }
        set_owner(&db, "a", "b");
        set_owner(&db, "b", "a");

        delete_thread(&db, "a");

        assert!(!thread_exists(&db, "a"));
        assert!(!thread_exists(&db, "b"));
    }

    #[test]
    fn a_sub_agent_row_exists_before_its_first_message_and_stays_hidden_after() {
        let db = temp_db();
        save_message(&db, "parent", "/proj", &user_message("hi"));
        record_sub_agent_started(&db, "sub", "parent", "d", "m", None);
        assert!(thread_exists(&db, "sub"));
        save_message(&db, "sub", "/proj", &user_message("p"));

        let visible: Vec<_> = list_all_threads(&db).into_iter().map(|c| c.id).collect();
        assert_eq!(visible, vec!["parent".to_string()]);
    }

    #[test]
    fn agent_names_are_unique_per_owner_only() {
        let db = temp_db();
        for id in ["o1", "o2", "a", "b", "c"] {
            save_message(&db, id, "/proj", &user_message(id));
        }
        let conn = db.0.lock().unwrap();
        let name = |id: &str, owner: &str| {
            conn.execute(
                "UPDATE threads SET owner_thread_id = ?2, name = 'reviewer' WHERE id = ?1",
                params![id, owner],
            )
        };
        assert!(name("a", "o1").is_ok());
        assert!(name("b", "o2").is_ok());
        assert!(name("c", "o1").is_err());
    }

    #[test]
    fn set_thread_backend_upserts_before_the_first_message() {
        let db = temp_db();

        set_thread_backend(
            &db,
            "new",
            "/proj",
            "{\"kind\":\"acp\"}",
            Some("m"),
            Some("e"),
            Some("acceptEdits"),
        );
        assert!(thread_exists(&db, "new"));
        let row = list_all_threads(&db).into_iter().next().unwrap();
        assert_eq!(row.backend.as_deref(), Some("{\"kind\":\"acp\"}"));
        assert_eq!(row.model.as_deref(), Some("m"));
        assert_eq!(row.effort.as_deref(), Some("e"));
        assert_eq!(row.agent_mode.as_deref(), Some("acceptEdits"));

        // The thread's first real message upserts the same row
        // (`messages::save_message`) and must not clobber what was already
        // chosen for it.
        save_message(&db, "new", "/proj", &user_message("hello"));
        assert_eq!(load_messages(&db, "new").len(), 1);
        let row = list_all_threads(&db).into_iter().next().unwrap();
        assert_eq!(row.backend.as_deref(), Some("{\"kind\":\"acp\"}"));

        set_thread_backend(
            &db,
            "new",
            "/proj",
            "{\"kind\":\"builtin\"}",
            None,
            None,
            None,
        );
        let row = list_all_threads(&db).into_iter().next().unwrap();
        assert_eq!(row.backend.as_deref(), Some("{\"kind\":\"builtin\"}"));
        assert_eq!(row.model, None);
    }

    #[test]
    fn set_thread_permission_mode_upserts_independently_of_backend() {
        let db = temp_db();

        set_thread_permission_mode(&db, "c1", "/proj", "full-access");
        let row = list_all_threads(&db).into_iter().next().unwrap();
        assert_eq!(row.permission_mode.as_deref(), Some("full-access"));
        assert_eq!(row.backend, None);

        set_thread_backend(&db, "c1", "/proj", "{\"kind\":\"acp\"}", None, None, None);
        let row = list_all_threads(&db).into_iter().next().unwrap();
        assert_eq!(row.permission_mode.as_deref(), Some("full-access"));
        assert_eq!(row.backend.as_deref(), Some("{\"kind\":\"acp\"}"));
    }

    #[test]
    fn each_project_gets_one_board_thread() {
        let db = temp_db();
        let a = ensure_project_thread(&db, "/proj");
        assert_eq!(ensure_project_thread(&db, "/proj"), a);
        assert_ne!(ensure_project_thread(&db, "/other"), a);
        let row = list_all_threads(&db)
            .into_iter()
            .find(|c| c.id == a)
            .unwrap();
        assert_eq!(row.role.as_deref(), Some("project"));
        assert_eq!(row.task_number, None);
    }

    #[test]
    fn an_agent_leaves_the_users_title_alone() {
        let db = temp_db();
        save_message(&db, "c1", "/proj", &user_message("hello"));
        let title = || get_thread(&db, "c1").and_then(|t| t.title);
        assert!(set_agent_title(&db, "c1", Some("Greeting")));
        rename_thread(&db, "c1", "Mine");
        assert!(!set_agent_title(&db, "c1", Some("Greeting again")));
        assert_eq!(title().as_deref(), Some("Mine"));
        clear_thread(&db, "c1");
        assert!(set_agent_title(&db, "c1", Some("Next")));
        assert_eq!(title().as_deref(), Some("Next"));
    }

    #[test]
    fn clear_thread_keeps_the_thread_row_and_its_settings() {
        let db = temp_db();
        save_message(&db, "c1", "/proj", &user_message("hello"));
        set_thread_title(&db, "c1", Some("My thread"));
        set_thread_backend(
            &db,
            "c1",
            "/proj",
            "{\"kind\":\"acp\"}",
            Some("m"),
            None,
            None,
        );
        record_sub_agent_started(&db, "sub", "c1", "d", "m", None);

        clear_thread(&db, "c1");

        assert!(load_messages(&db, "c1").is_empty());
        assert!(!thread_exists(&db, "sub"));
        let row = list_all_threads(&db)
            .into_iter()
            .find(|c| c.id == "c1")
            .expect("cleared thread stays listed");
        assert_eq!(row.title, None, "the next message derives a new title");
        assert_eq!(row.model.as_deref(), Some("m"));
    }
}
