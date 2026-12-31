//! SQLite-backed persistence, split by table: `threads.rs` and
//! `messages.rs` each own the SQL for their own table (`threads.rs`
//! additionally owns titles and whole-thread deletes, which cascade
//! into `messages` too). `sub_agents.rs` no longer owns a table of its own —
//! a sub-agent is just a `threads` row (see its own module doc) — it's
//! kept as a separate file anyway, for the handful of queries shaped around
//! that. This module holds only what's genuinely shared: the `Db` handle
//! itself, connection/schema setup, and the `now()` timestamp helper the
//! other files call into.

use crate::paths::AppPaths;
use rusqlite::Connection;
use std::path::PathBuf;
use std::sync::Mutex;

mod acp_sessions;
mod action_last_run;
mod drafts;
mod epics;
mod messages;
mod migrations;
mod paired_phones;
mod projects;
mod queued_messages;
mod quota;
mod rate_limit;
mod review_comments;
mod side_threads;
mod sub_agents;
mod tasks;
mod terminals;
mod thread_tasks;
mod thread_turns;
mod threads;
mod usage_ledger;

pub use acp_sessions::{
    copy_acp_agent_sessions, delete_acp_agent_session_id, get_acp_agent_session_id,
    set_acp_agent_session_id, AgentSessionId,
};
pub use action_last_run::{clear_last_run_action, get_last_run_action, set_last_run_action};
pub use drafts::{get_draft, save_draft, SavedDraft};
pub use epics::{
    create_epic, delete_epic, find_epic, list_epics, update_epic, Epic, EpicPatch, NewEpic,
};
pub use messages::{
    call_arguments, call_item, consecutive_agent_messages, delete_after_last_user_message,
    delete_message, find_call, finish_streaming_message, latest_opener, latest_row_since_turn,
    load_message, load_messages, opens_turn, own_messages_containing, referenced_attachment_ids,
    reply_of_latest_turn, results_of, save_message, save_message_with, set_call_diff,
    set_message_attachments, set_turn_seconds, start_streaming_message, update_streaming_message,
    update_tool_call, Beside, PersistedMessage, StreamingWrite,
};
#[cfg(test)]
pub use paired_phones::{break_phones, set_last_seen};
pub use paired_phones::{
    delete_phone, list_phones, renew_phone, save_phone, saw_phone, set_phone_access, touch_phone,
};
pub use projects::{
    add_projects, ensure_project, get_project, last_opened_project, list_projects, project_at,
    project_icon_checked, project_icons, project_root_for_id, project_thread_ids, rename_project,
    reorder_projects, set_project_icon, touch_project, unlist_project, ProjectSummary,
};
pub use queued_messages::{
    edit_queued_message, enqueue_message, has_message_of_client, list_queued_messages,
    move_queued_message, remove_queued_message, requeue_at_head, take_queued_messages, Enqueued,
    NewQueuedMessage, QueuedMessage,
};
pub use quota::{quotas, save_quota};
pub use rate_limit::{
    armed_rate_limit_threads, clear_pending_rate_limit, get_pending_rate_limit, limited_threads,
    reset_rate_limit_early, set_pending_rate_limit, set_rate_limit_choice,
    waiting_rate_limit_threads,
};
pub use review_comments::{
    add_review_comment, delete_review_comments, edit_review_comment, list_review_comments,
    SavedComment,
};
pub use side_threads::{ensure_side_thread, side_thread_main, side_threads_of};
pub use sub_agents::{
    delete_sub_agent, find_sub_agent_by_handle, get_sub_agent, get_sub_agent_for_parent,
    get_sub_agent_runtime, interrupt_running_sub_agents, is_sub_agent, list_sub_agents_for_parent,
    record_sub_agent_finished, record_sub_agent_resumed, record_sub_agent_started,
    running_sub_agent_counts, save_sub_agent_runtime, set_started_by, set_sub_agent_checkout,
    started_by_calls, sub_agent_parent, unlinked_sub_agents, SubAgentSummary,
};
pub use tasks::{
    board_summaries, change_task, check_done_place, count_done_tasks, create_task,
    delete_project_board, delete_task, find_task, finish_task_records, get_task, list_tasks,
    move_task, parallel_main_checkout_tasks, parse_task_number, running_tasks,
    set_parallel_main_checkout_tasks, set_task_thread, task_by_handle, task_for_thread, task_label,
    update_task, AgentDefaults, DonePlace, NewTask, Task, TaskPatch, TASK_PRIORITIES, TASK_SIZES,
    TASK_STATUSES,
};
pub use terminals::{
    delete_terminal, drop_orphan_terminals, end_terminal, free_terminal_number, list_terminals,
    load_terminal, place_terminal, save_terminal_output, set_terminal_name, set_terminal_title,
    start_terminal, TerminalRow,
};
pub use thread_tasks::{
    link_tasks, open_tasks_of_thread, open_threads_of_task, threads_of_task, threads_on_board,
};
pub use thread_turns::{finish_turn, last_turn, TurnModels};
pub use threads::{
    attach_thread_to_project, borrows_worktree, clear_thread, count_done_threads,
    create_handoff_thread, create_thread, delete_thread, ensure_project_thread,
    finish_handoff_thread, get_listed_thread, get_thread, has_thread_in, is_deleted,
    last_picked_thread, list_active_threads, list_all_threads, list_done_threads,
    list_mention_threads, list_narrowed_threads, list_project_threads, list_sub_agent_threads,
    mark_deleted, move_thread_to_worktree, note_turn_backend, pick_for_thread, rename_thread,
    set_agent_title, set_borrows_worktree, set_needs_cleanup, set_thread_backend, set_thread_done,
    set_thread_mode, set_thread_permission_mode, set_thread_title, set_thread_worktree,
    thread_role, thread_worktree, thread_worktrees, threads_by_handle, threads_in_worktree,
    Narrowed, ThreadSummary,
};
pub use usage_ledger::{
    close_ledger_turn, insert_ledger_row, owner_usage, usage_report, LedgerRow, AI_CREDITS,
    PREMIUM_REQUESTS,
};

/// The connection, plus the streaming messages' text that `StreamingWrite`'s
/// throttle hasn't written to their rows yet (message id → whole content so
/// far). `load_messages` reads through it, so a transcript opened mid-stream
/// shows the reply as it stands, not as of its last throttled write.
///
/// The third field is a second, read-only connection to the same file (see
/// `Db::reader`): WAL lets it read while the first one writes, so the UI's
/// hot reads (a transcript, the nav panel, a board) don't queue behind a
/// streaming turn's writes.
pub struct Db(
    Mutex<Connection>,
    Mutex<std::collections::HashMap<i64, String>>,
    Mutex<Connection>,
);

/// The app's database file.
pub fn db_path(paths: &AppPaths) -> PathBuf {
    paths.versioned_file("history", "db")
}

pub(crate) fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub(crate) fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// The baseline tables of a database at `migrations::THREAD_NAMES_AT_VERSION`
/// or later, with their current names (the other modules' `SCHEMA`s add
/// theirs). Below that version `migrations::legacy_baseline` runs instead.
const BASELINE: &str = "
    CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        root_path TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_opened_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_projects_last_opened
        ON projects(last_opened_at, updated_at);
    CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY,
        project_root TEXT NOT NULL,
        project_id TEXT,
        title TEXT,
        done INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        thread_id TEXT NOT NULL REFERENCES threads(id),
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        tool_calls TEXT,
        created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, id);
    CREATE TABLE IF NOT EXISTS acp_agent_sessions (
        thread_id TEXT NOT NULL,
        launch_command TEXT NOT NULL,
        agent_session_id TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (thread_id, launch_command)
    );
    CREATE TABLE IF NOT EXISTS rate_limits (
        thread_id TEXT PRIMARY KEY,
        reset_at_ms INTEGER NOT NULL,
        kind TEXT,
        message TEXT NOT NULL,
        armed INTEGER
    );
    CREATE TABLE IF NOT EXISTS action_last_run (
        checkout_path TEXT PRIMARY KEY,
        action_id TEXT NOT NULL,
        ran_at INTEGER NOT NULL
    );
";

impl Db {
    pub fn open(path: PathBuf) -> Self {
        let conn = Connection::open(&path).expect("failed to open thread database");
        let _ = conn.pragma_update(None, "journal_mode", "WAL");
        // WAL makes NORMAL safe: a power cut can lose the last few commits,
        // never corrupt the file — and it skips the fsync on every commit
        // that FULL does, which the streaming writes would otherwise pay.
        let _ = conn.pragma_update(None, "synchronous", "NORMAL");
        // Wait out another connection's write lock (a second app instance,
        // a `sqlite3` shell) instead of failing with SQLITE_BUSY at once.
        let _ = conn.busy_timeout(std::time::Duration::from_secs(5));
        let _ = conn.pragma_update(None, "foreign_keys", "ON");
        // The baseline schema: every table `CREATE TABLE IF NOT EXISTS`,
        // before the migrations run. A database below v21 (a brand-new one
        // included) gets it with the old names, which the migrations up to
        // v21 expect and v21 renames; one at v21 or later gets the current
        // names, so an old `conversations` table never comes back.
        if migrations::user_version(&conn) < migrations::THREAD_NAMES_AT_VERSION {
            migrations::legacy_baseline(&conn);
        } else {
            conn.execute_batch(BASELINE)
                .expect("failed to initialize thread database schema");
            conn.execute_batch(terminals::SCHEMA)
                .expect("failed to initialize terminals table");
            conn.execute_batch(queued_messages::SCHEMA)
                .expect("failed to initialize queued_messages table");
            conn.execute_batch(review_comments::SCHEMA)
                .expect("failed to initialize review_comments table");
            conn.execute_batch(usage_ledger::SCHEMA)
                .expect("failed to initialize usage_ledger table");
            conn.execute_batch(quota::SCHEMA)
                .expect("failed to initialize quota_snapshots table");
            conn.execute_batch(thread_turns::SCHEMA)
                .expect("failed to initialize thread_turns table");
            for (name, kind) in thread_turns::LATER_COLUMNS {
                migrations::add_column_if_missing(&conn, "thread_turns", name, kind);
            }
        }
        migrations::run(&conn);
        conn.execute_batch(threads::DELETED_SCHEMA)
            .expect("failed to initialize deleted_threads table");
        // Not a migration: reconciles rows the app itself may have written
        // without a project since (a thread created before its project
        // row existed), so it runs on every open. Projectless threads (an
        // empty `project_root`) are left without one on purpose.
        conn.execute(
            "INSERT OR IGNORE INTO projects
             (id, root_path, name, created_at, updated_at, last_opened_at)
             SELECT lower(hex(randomblob(16))), project_root, project_root,
                    min(created_at), max(updated_at), max(updated_at)
             FROM threads WHERE project_root <> '' GROUP BY project_root",
            [],
        )
        .expect("failed to backfill projects");
        projects::name_after_folder(&conn).expect("failed to name projects");
        conn.execute(
            "UPDATE threads
             SET project_id = (SELECT id FROM projects WHERE projects.root_path = threads.project_root)
             WHERE project_id IS NULL AND project_root <> ''",
            [],
        )
        .expect("failed to backfill thread project ownership");
        let reader = open_reader(&path).unwrap_or_else(|e| {
            // Never expected; reading through the writer is only slower.
            eprintln!("read-only thread database connection: {e}; sharing the writer's");
            Connection::open(&path).expect("failed to open thread database")
        });
        Db(Mutex::new(conn), Mutex::default(), Mutex::new(reader))
    }

    /// The read-only connection, for queries that never write. Lock order
    /// where both are needed: `Db.1` (the unsaved map) → this, never the
    /// writer while holding it.
    pub(crate) fn reader(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.2.lock().unwrap()
    }
}

fn open_reader(path: &std::path::Path) -> rusqlite::Result<Connection> {
    use rusqlite::OpenFlags;
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY
            | OpenFlags::SQLITE_OPEN_URI
            | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    Ok(conn)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn thread_columns(db: &Db) -> Vec<String> {
        let conn = db.0.lock().unwrap();
        let mut stmt = conn.prepare("PRAGMA table_info(threads)").unwrap();
        stmt.query_map([], |row| row.get::<_, String>(1))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    #[test]
    fn open_drops_the_legacy_branch_name_column_and_keeps_the_data() {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        // A pre-runner database (user_version 0) whose conversations table
        // still has the legacy column; `Db::open` fills in the other tables.
        Connection::open(&path)
            .unwrap()
            .execute_batch(
                "CREATE TABLE conversations (
                     id TEXT PRIMARY KEY, project_root TEXT NOT NULL,
                     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
                     branch_name TEXT);
                 INSERT INTO conversations (id, project_root, created_at, updated_at, branch_name)
                 VALUES ('c1', '/proj', 1, 2, 'main');",
            )
            .unwrap();
        let db = Db::open(path.clone());
        assert!(!thread_columns(&db).contains(&"branch_name".to_string()));
        drop(db);
        let reopened = Db::open(path);
        assert!(!thread_columns(&reopened).contains(&"branch_name".to_string()));
        let count: i64 = reopened
            .0
            .lock()
            .unwrap()
            .query_row("SELECT count(*) FROM threads WHERE id = 'c1'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(count, 1);
    }

    fn table_exists(db: &Db, name: &str) -> bool {
        db.0.lock()
            .unwrap()
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                [name],
                |r| r.get::<_, i64>(0),
            )
            .map(|n| n > 0)
            .unwrap()
    }

    #[test]
    fn reopening_a_fully_migrated_database_does_not_recreate_sub_agents() {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        let db = Db::open(path.clone());
        assert!(
            !table_exists(&db, "sub_agents"),
            "v3 should have dropped it on a brand-new database"
        );
        drop(db);

        // The bug this guards: a naive `CREATE TABLE IF NOT EXISTS sub_agents`
        // on every open would silently bring an empty copy back here.
        let reopened = Db::open(path);
        assert!(!table_exists(&reopened, "sub_agents"));
    }

    fn temp_db_path() -> PathBuf {
        crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()))
    }

    fn user_version(db: &Db) -> usize {
        migrations::user_version(&db.0.lock().unwrap())
    }

    fn columns(db: &Db, table: &str) -> Vec<String> {
        let conn = db.0.lock().unwrap();
        let mut stmt = conn
            .prepare(&format!("PRAGMA table_info({table})"))
            .unwrap();
        stmt.query_map([], |row| row.get::<_, String>(1))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    fn index_names(db: &Db) -> Vec<String> {
        let conn = db.0.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'")
            .unwrap();
        stmt.query_map([], |row| row.get::<_, String>(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    /// No table, column or index is left with a pre-thread name.
    fn assert_thread_names(db: &Db) {
        assert!(user_version(db) >= migrations::THREAD_NAMES_AT_VERSION);
        assert!(!table_exists(db, "conversations"));
        assert!(table_exists(db, "threads"));
        for table in [
            "threads",
            "messages",
            "acp_agent_sessions",
            "rate_limits",
            "tasks",
            "queued_messages",
            "usage_ledger",
            "terminals",
        ] {
            for column in columns(db, table) {
                assert!(
                    !column.contains("conversation") && column != "session_id",
                    "{table}.{column} kept its old name"
                );
            }
        }
        for column in [
            "owner_thread_id",
            "branched_from_id",
            "backend_id",
            "effort",
        ] {
            assert!(
                columns(db, "threads").contains(&column.to_string()),
                "{column}"
            );
        }
        assert!(columns(db, "tasks").contains(&"size".to_string()));
        assert!(!columns(db, "tasks").contains(&"effort".to_string()));
        assert!(columns(db, "queued_messages").contains(&"effort".to_string()));
        for index in index_names(db) {
            assert!(!index.contains("conversation"), "{index} kept its old name");
        }
        for index in [
            "idx_threads_project",
            "idx_threads_owner",
            "idx_threads_owner_name",
            "idx_messages_thread",
            "idx_tasks_thread",
            "idx_queued_messages_thread",
            "idx_usage_ledger_thread",
        ] {
            assert!(index_names(db).contains(&index.to_string()), "{index}");
        }
    }

    #[test]
    fn a_fresh_database_has_the_thread_names() {
        let db = Db::open(temp_db_path());
        assert_thread_names(&db);
    }

    /// Also one that an older build left named by its whole path.
    #[test]
    fn a_project_made_for_its_threads_is_named_after_its_folder() {
        let path = temp_db_path();
        let db = Db::open(path.clone());
        db.0.lock()
            .unwrap()
            .execute_batch(
                "INSERT INTO threads (id, project_root, created_at, updated_at)
                 VALUES ('t1', '/code/blog', 1, 1), ('t2', '/', 1, 1);
                 INSERT INTO projects (id, root_path, name, created_at, updated_at)
                 VALUES ('p1', '/code/studio/', '/code/studio', 1, 1),
                        ('p2', '/code/shop', 'My shop', 1, 1);",
            )
            .unwrap();
        drop(db);
        let mut names: Vec<_> = list_projects(&Db::open(path))
            .into_iter()
            .map(|p| p.name)
            .collect();
        names.sort_unstable();
        assert_eq!(names, ["/", "My shop", "blog", "studio"]);
    }

    #[test]
    fn opening_a_database_twice_keeps_the_thread_names() {
        let path = temp_db_path();
        drop(Db::open(path.clone()));
        // The second open takes the current-names baseline; it must not
        // bring a `conversations` table (or any other old name) back.
        let db = Db::open(path);
        assert_thread_names(&db);
    }

    #[test]
    fn a_v20_database_is_renamed_and_keeps_its_data() {
        let path = temp_db_path();
        {
            let conn = Connection::open(&path).unwrap();
            migrations::legacy_baseline(&conn);
            migrations::run_until(&conn, 20);
            assert_eq!(migrations::user_version(&conn), 20);
            conn.execute_batch(
                r#"INSERT INTO projects (id, root_path, name, created_at, updated_at)
                     VALUES ('p1', '/proj', 'proj', 1, 1);
                 INSERT INTO conversations
                     (id, project_root, project_id, title, created_at, updated_at,
                      backend, model, effort, permission_mode)
                     VALUES ('main', '/proj', 'p1', 'Main', 1, 2, 'claude-code', 'opus', 'high', 'ask-first');
                 INSERT INTO conversations
                     (id, project_root, project_id, created_at, updated_at,
                      owner_conversation_id, hidden, role, name)
                     VALUES ('side', '/proj', 'p1', 1, 3, 'main', 1, 'side', 'side-1');
                 INSERT INTO conversations
                     (id, project_root, project_id, created_at, updated_at, parent_conversation_id)
                     VALUES ('fork', '/proj', 'p1', 1, 4, 'main');
                 INSERT INTO messages (conversation_id, role, content, created_at, from_conversation_id)
                     VALUES ('main', 'user', 'hello', 1, 'side');
                 INSERT INTO acp_agent_sessions VALUES ('main', 'claude', 'acp-1', 1);
                 INSERT INTO rate_limits (conversation_id, reset_at_ms, message)
                     VALUES ('main', 5, 'limit');
                 INSERT INTO tasks
                     (id, project_id, number, title, status, priority, effort, position,
                      conversation_id, created_at, updated_at, agent_defaults)
                     VALUES ('t1', 'p1', 1, 'Task', 'todo', 'high', 'm', 1, 'main', 1, 1,
                             '{"model":"opus","thinking":"high"}');
                 UPDATE projects SET board_agent_defaults = '{"thinking":"low"}' WHERE id = 'p1';
                 INSERT INTO queued_messages
                     (conversation_id, position, text, backend_id, model, effort, created_at)
                     VALUES ('main', 0, 'next', 'claude-code', 'opus', 'low', 1);
                 INSERT INTO usage_ledger
                     (conversation_id, scope, source, created_at, owner_conversation_id, conversation_role)
                     VALUES ('side', 'turn_total', 'ours', 1, 'main', 'side');
                 INSERT INTO terminals (id, session_id, created_at, updated_at)
                     VALUES ('term', 'main', 1, 1);"#,
            )
            .unwrap();
        }

        let db = Db::open(path.clone());
        assert_thread_names(&db);
        let main = get_thread(&db, "main").expect("the thread survives");
        assert_eq!(main.title.as_deref(), Some("Main"));
        assert_eq!(main.backend.as_deref(), Some("claude-code"));
        assert_eq!(main.effort.as_deref(), Some("high"));
        assert_eq!(main.task_number, Some(1));
        assert_eq!(side_thread_main(&db, "side").as_deref(), Some("main"));
        let messages = load_messages(&db, "main");
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0].content, "hello");
        let task = get_task(&db, "t1").unwrap();
        assert_eq!(task.size.as_deref(), Some("m"));
        assert_eq!(task.thread_id.as_deref(), Some("main"));
        assert_eq!(task.agent.effort.as_deref(), Some("high"));
        assert_eq!(task.agent.model.as_deref(), Some("opus"));
        let queued = list_queued_messages(&db, "main");
        assert_eq!(queued.len(), 1);
        assert_eq!(queued[0].effort.as_deref(), Some("low"));
        {
            let conn = db.0.lock().unwrap();
            let one = |sql: &str| -> String { conn.query_row(sql, [], |r| r.get(0)).unwrap() };
            assert_eq!(one("SELECT from_thread_id FROM messages"), "side");
            assert_eq!(
                one("SELECT board_agent_defaults FROM projects"),
                r#"{"effort":"low"}"#
            );
            assert_eq!(
                one("SELECT agent_defaults FROM tasks"),
                r#"{"model":"opus","effort":"high"}"#
            );
            assert_eq!(one("SELECT thread_id FROM acp_agent_sessions"), "main");
            assert_eq!(one("SELECT thread_id FROM rate_limits"), "main");
            assert_eq!(
                one("SELECT branched_from_id FROM threads WHERE id = 'fork'"),
                "main"
            );
            assert_eq!(one("SELECT owner_thread_id FROM usage_ledger"), "main");
            assert_eq!(one("SELECT thread_role FROM usage_ledger"), "side");
            assert_eq!(one("SELECT thread_id FROM terminals"), "main");
        }
        drop(db);

        let reopened = Db::open(path);
        assert_thread_names(&reopened);
        assert!(get_thread(&reopened, "main").is_some());
    }
}
