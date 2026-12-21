//! SQLite-backed persistence, split by table: `conversations.rs` and
//! `messages.rs` each own the SQL for their own table (`conversations.rs`
//! additionally owns titles and whole-conversation deletes, which cascade
//! into `messages` too). `sub_agents.rs` no longer owns a table of its own —
//! a sub-agent is just a `conversations` row (see its own module doc) — it's
//! kept as a separate file anyway, for the handful of queries shaped around
//! that. This module holds only what's genuinely shared: the `Db` handle
//! itself, connection/schema setup, and the `now()` timestamp helper the
//! other files call into.

use rusqlite::Connection;
use std::path::PathBuf;
use std::sync::Mutex;

mod acp_sessions;
mod action_last_run;
mod conversations;
mod epics;
mod messages;
mod migrations;
mod projects;
mod queued_messages;
mod quota;
mod rate_limit;
mod side_chats;
mod sub_agents;
mod tasks;
mod terminals;
mod usage_ledger;

pub use acp_sessions::{
    copy_acp_agent_sessions, delete_acp_agent_session_id, get_acp_agent_session_id,
    set_acp_agent_session_id, AgentSessionId,
};
pub use action_last_run::{clear_last_run_action, get_last_run_action, set_last_run_action};
pub use conversations::{
    attach_conversation_to_project, clear_conversation, conversation_worktree, delete_conversation,
    ensure_project_chat, get_conversation, get_conversation_title, list_all_conversations,
    list_sub_agent_conversations, set_conversation_backend, set_conversation_done,
    set_conversation_permission_mode, set_conversation_title, set_conversation_worktree,
    ConversationSummary,
};
pub use epics::{
    create_epic, delete_epic, find_epic, list_epics, update_epic, Epic, EpicPatch, NewEpic,
};
pub use messages::{
    consecutive_agent_messages, delete_message, finish_streaming_message, load_messages,
    referenced_attachment_ids, save_message, save_message_from, set_message_attachments,
    set_message_duration, start_streaming_message, update_streaming_message, update_tool_call,
    PersistedMessage, StreamingWrite,
};
pub use projects::{
    ensure_project, list_projects, project_root_for_id, touch_project, ProjectSummary,
};
pub use queued_messages::{
    edit_queued_message, enqueue_message, list_queued_messages, move_queued_message,
    remove_queued_message, requeue_at_head, take_queued_message, NewQueuedMessage, QueuedMessage,
};
pub use quota::{quota_snapshots, save_quota_snapshot};
pub use rate_limit::{
    armed_rate_limit_conversations, clear_pending_rate_limit, get_pending_rate_limit,
    set_pending_rate_limit, set_rate_limit_choice,
};
pub use side_chats::{ensure_side_chat, side_chat_main, side_chats_of};
pub use sub_agents::{
    delete_sub_agent, find_sub_agent_by_handle, get_sub_agent, get_sub_agent_for_parent,
    get_sub_agent_runtime, interrupt_running_sub_agents, is_sub_agent, list_sub_agents_for_parent,
    record_sub_agent_finished, record_sub_agent_resumed, record_sub_agent_started,
    running_sub_agent_counts, save_sub_agent_runtime, sub_agent_parent, SubAgentSummary,
};
pub use tasks::{
    board_summaries, count_done_tasks, create_task, delete_project_board, delete_task, find_task,
    finish_task_records, get_task, list_tasks, move_task, parallel_main_checkout_tasks,
    parse_task_number, running_tasks, set_parallel_main_checkout_tasks, set_task_conversation,
    task_for_conversation, task_label, update_task, AgentDefaults, BoardSummary, NewTask, Task,
    TaskPatch, TASK_EFFORTS, TASK_PRIORITIES, TASK_STATUSES,
};
pub use terminals::{
    delete_terminal, end_terminal, load_terminal, prune_terminals, save_terminal_output,
    set_terminal_title, start_terminal,
};
pub use usage_ledger::{
    close_ledger_turn, insert_ledger_row, owner_usage, usage_report, LedgerRow, OwnerUsage,
    SpendRow, AI_CREDITS, PREMIUM_REQUESTS,
};

/// The connection, plus the streaming messages' text that `StreamingWrite`'s
/// throttle hasn't written to their rows yet (message id → whole content so
/// far). `load_messages` reads through it, so a transcript opened mid-stream
/// shows the reply as it stands, not as of its last throttled write.
///
/// The third field is a second, read-only connection to the same file (see
/// `Db::reader`): WAL lets it read while the first one writes, so the UI's
/// hot reads (a transcript, the sidebar, a board) don't queue behind a
/// streaming turn's writes.
pub struct Db(
    Mutex<Connection>,
    Mutex<std::collections::HashMap<i64, String>>,
    Mutex<Connection>,
);

fn db_path() -> PathBuf {
    crate::paths::versioned_file("history", "db")
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

impl Db {
    pub(crate) fn open(path: PathBuf) -> Self {
        let conn = Connection::open(&path).expect("failed to open history database");
        let _ = conn.pragma_update(None, "journal_mode", "WAL");
        // WAL makes NORMAL safe: a power cut can lose the last few commits,
        // never corrupt the file — and it skips the fsync on every commit
        // that FULL does, which the streaming writes would otherwise pay.
        let _ = conn.pragma_update(None, "synchronous", "NORMAL");
        // Wait out another connection's write lock (a second app instance,
        // a `sqlite3` shell) instead of failing with SQLITE_BUSY at once.
        let _ = conn.busy_timeout(std::time::Duration::from_secs(5));
        let _ = conn.pragma_update(None, "foreign_keys", "ON");
        conn.execute_batch(
            "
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
            CREATE TABLE IF NOT EXISTS conversations (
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
                conversation_id TEXT NOT NULL REFERENCES conversations(id),
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                tool_calls TEXT,
                created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, id);
            CREATE TABLE IF NOT EXISTS acp_agent_sessions (
                conversation_id TEXT NOT NULL,
                launch_command TEXT NOT NULL,
                agent_session_id TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (conversation_id, launch_command)
            );
            CREATE TABLE IF NOT EXISTS rate_limits (
                conversation_id TEXT PRIMARY KEY,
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
            ",
        )
        .expect("failed to initialize history database schema");
        conn.execute_batch(terminals::SCHEMA)
            .expect("failed to initialize terminals table");
        conn.execute_batch(queued_messages::SCHEMA)
            .expect("failed to initialize queued_messages table");
        conn.execute_batch(usage_ledger::SCHEMA)
            .expect("failed to initialize usage_ledger table");
        conn.execute_batch(quota::SCHEMA)
            .expect("failed to initialize quota_snapshots table");
        // Legacy table `v1_legacy_columns`/`v2_conversation_graph` still
        // need to see — only created for a database that hasn't reached v3
        // yet (which drops it for good); see `DROPS_SUB_AGENTS_AT_VERSION`.
        if migrations::user_version(&conn) < migrations::DROPS_SUB_AGENTS_AT_VERSION {
            conn.execute_batch(
                "
                CREATE TABLE IF NOT EXISTS sub_agents (
                    id TEXT PRIMARY KEY,
                    parent_session_id TEXT NOT NULL,
                    description TEXT NOT NULL,
                    prompt TEXT NOT NULL,
                    status TEXT NOT NULL,
                    result TEXT,
                    started_at INTEGER NOT NULL,
                    finished_at INTEGER
                );
                CREATE INDEX IF NOT EXISTS idx_sub_agents_parent
                    ON sub_agents(parent_session_id, started_at);
                ",
            )
            .expect("failed to initialize legacy sub_agents table");
        }
        migrations::run(&conn);
        // Not a migration: reconciles rows the app itself may have written
        // without a project since (a conversation created before its project
        // row existed), so it runs on every open. Projectless chats (an
        // empty `project_root`) are left without one on purpose.
        conn.execute(
            "INSERT OR IGNORE INTO projects
             (id, root_path, name, created_at, updated_at, last_opened_at)
             SELECT lower(hex(randomblob(16))), project_root,
                    coalesce(nullif(rtrim(project_root, '/'), ''), project_root),
                    min(created_at), max(updated_at), max(updated_at)
             FROM conversations WHERE project_root <> '' GROUP BY project_root",
            [],
        )
        .expect("failed to backfill projects");
        conn.execute(
            "UPDATE conversations
             SET project_id = (SELECT id FROM projects WHERE projects.root_path = conversations.project_root)
             WHERE project_id IS NULL AND project_root <> ''",
            [],
        )
        .expect("failed to backfill conversation project ownership");
        let reader = open_reader(&path).unwrap_or_else(|e| {
            // Never expected; reading through the writer is only slower.
            eprintln!("read-only history connection: {e}; sharing the writer's");
            Connection::open(&path).expect("failed to open history database")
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

impl Default for Db {
    fn default() -> Self {
        Self::open(db_path())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conversation_columns(db: &Db) -> Vec<String> {
        let conn = db.0.lock().unwrap();
        let mut stmt = conn.prepare("PRAGMA table_info(conversations)").unwrap();
        stmt.query_map([], |row| row.get::<_, String>(1))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    #[test]
    fn open_drops_the_legacy_branch_name_column_and_keeps_the_data() {
        let path = std::env::temp_dir().join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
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
        assert!(!conversation_columns(&db).contains(&"branch_name".to_string()));
        drop(db);
        let reopened = Db::open(path);
        assert!(!conversation_columns(&reopened).contains(&"branch_name".to_string()));
        let count: i64 = reopened
            .0
            .lock()
            .unwrap()
            .query_row(
                "SELECT count(*) FROM conversations WHERE id = 'c1'",
                [],
                |r| r.get(0),
            )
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
        let path = std::env::temp_dir().join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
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
}
