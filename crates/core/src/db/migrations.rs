//! Schema migrations, tracked with SQLite's `PRAGMA user_version`.
//!
//! `Db::open` creates every table with `CREATE TABLE IF NOT EXISTS` (the
//! baseline schema) and then calls `run`, which applies every entry of
//! `MIGRATIONS` past the database's stored version, each in its own
//! transaction together with the version bump.
//!
//! The list is append-only: never edit or reorder a shipped entry, add a new
//! one at the end. `v1_legacy_columns` is the exception in style only — it
//! folds in every column probe that predates the runner, so it guards each
//! step with `has_column` because databases at version 0 could be at any
//! point in that history. Later migrations know exactly what they start from
//! and can use plain `ALTER TABLE`.

use rusqlite::Connection;
use std::path::Path;
use std::time::UNIX_EPOCH;

type Migration = fn(&Connection);

const MIGRATIONS: &[Migration] = &[
    v1_legacy_columns,
    v2_conversation_graph,
    v3_drop_sub_agents,
    v4_backend_ids,
    v5_agent_mode,
    v6_project_boards,
    v7_agent_defaults,
    v8_drop_empty_project_chats,
    v9_rate_limits,
    v10_message_attachments,
    v11_follow_events,
    v12_queued_messages,
    v13_projectless_chats,
    v14_permission_levels,
    v15_started_by_project,
    v16_usage_ledger,
    v17_ledger_links,
    v18_quota_snapshots,
    v19_ledger_roles,
    v20_sub_agent_runtime,
    v21_thread_names,
    v22_project_icons,
    v23_thread_turns,
    v24_turn_model_details,
    v25_paired_phones,
    v26_project_list,
    v27_thread_items,
    v28_queued_client_id,
    v29_review_comments,
    v30_drafts,
    v31_draft_worktrees,
    v32_phone_access,
    v33_renamed_threads,
    v34_forget_pairings,
    v35_joined_client_ids,
    v36_shared_terminals,
    v37_task_links,
    v38_needs_cleanup,
    v39_borrowed_worktrees,
    v40_own_worktrees,
];

/// The version `v21_thread_names` leaves a database at: from here on the
/// tables and columns have their thread names, so `Db::open` creates the
/// baseline schema with those instead of `legacy_baseline`.
pub(super) const THREAD_NAMES_AT_VERSION: usize = 21;

/// The version `v3_drop_sub_agents` leaves a database at — `Db::open`'s
/// baseline schema checks this before creating `sub_agents`, since v1/v2
/// still need to see it on a database that hasn't reached v3 yet, but
/// `CREATE TABLE IF NOT EXISTS` would otherwise silently bring an empty,
/// unused copy back on every launch of a database that already dropped it.
pub(super) const DROPS_SUB_AGENTS_AT_VERSION: usize = 3;

pub(super) fn user_version(conn: &Connection) -> usize {
    conn.pragma_query_value(None, "user_version", |row| row.get(0))
        .expect("failed to read schema version")
}

pub(super) fn run(conn: &Connection) {
    run_until(conn, MIGRATIONS.len());
}

/// Applies the migrations past the stored version up to `version`; `run`
/// goes all the way, the tests stop early to build an older database.
pub(super) fn run_until(conn: &Connection, version: usize) {
    let current: usize = user_version(conn);
    for (index, migration) in MIGRATIONS
        .iter()
        .enumerate()
        .skip(current)
        .take(version.saturating_sub(current))
    {
        let tx = conn
            .unchecked_transaction()
            .expect("failed to start schema migration");
        migration(&tx);
        tx.pragma_update(None, "user_version", (index + 1) as i64)
            .expect("failed to record schema version");
        tx.commit().expect("failed to commit schema migration");
    }
}

fn has_column(conn: &Connection, table: &str, column: &str) -> bool {
    conn.prepare(&format!("PRAGMA table_info({table})"))
        .and_then(|mut stmt| {
            stmt.query_map([], |row| row.get::<_, String>(1))?
                .collect::<rusqlite::Result<Vec<_>>>()
        })
        .map(|columns| columns.iter().any(|c| c == column))
        .unwrap_or_else(|e| panic!("failed to inspect {table} schema: {e}"))
}

pub(super) fn add_column_if_missing(
    conn: &Connection,
    table: &str,
    column: &str,
    definition: &str,
) {
    if !has_column(conn, table, column) {
        conn.execute(
            &format!("ALTER TABLE {table} ADD COLUMN {column} {definition}"),
            [],
        )
        .unwrap_or_else(|e| panic!("failed to add {table}.{column}: {e}"));
    }
}

/// Everything that used to be probed for on every open, before the runner
/// existed: project ownership, titles, turn durations, per-conversation
/// worktrees, the done flag, sub-agent model/effort overrides, and dropping
/// the dead `branch_name` column.
fn v1_legacy_columns(conn: &Connection) {
    add_column_if_missing(conn, "conversations", "project_id", "TEXT");
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_conversations_project
         ON conversations(project_id, updated_at)",
        [],
    )
    .expect("failed to index conversation project ownership");
    add_column_if_missing(conn, "conversations", "title", "TEXT");
    add_column_if_missing(conn, "messages", "duration_seconds", "INTEGER");
    add_column_if_missing(conn, "conversations", "worktree_path", "TEXT");
    add_column_if_missing(conn, "conversations", "done", "INTEGER NOT NULL DEFAULT 0");
    add_column_if_missing(conn, "sub_agents", "model", "TEXT");
    add_column_if_missing(conn, "sub_agents", "effort", "TEXT");
    // Some dev databases carry a `branch_name` column from an earlier schema
    // that nothing reads or writes anymore (a branch name is deliberately
    // never persisted — see `git.rs`'s module doc). Best effort: a failed
    // drop must not stop the app from starting.
    if has_column(conn, "conversations", "branch_name") {
        let _ = conn.execute("ALTER TABLE conversations DROP COLUMN branch_name", []);
    }
}

/// Groundwork for owned/persistent agents and branching (see PLAN.md,
/// "Schema"): every agent context is a `conversations` row, related to others
/// by columns instead of by side tables.
///
/// - `owner_conversation_id` — who owns/supervises it (NULL = top level);
///   drives cascade delete. `parent_conversation_id` and
///   `branch_point_message_id` are branch provenance, a different tree, with
///   no foreign keys so deleting a parent never touches its forks.
/// - `hidden` keeps a row out of the sidebar independent of ownership;
///   `role` and `name` label it (`name` unique per owner); `lifecycle` and
///   `persistent` describe a long-lived agent.
/// - `backend`/`model`/`effort`/`permission_mode` are per-conversation
///   settings; NULL means "use the default".
/// - `messages.from_conversation_id` tags a message delivered by another
///   agent.
///
/// Existing sub-agents become owned, hidden conversation rows. The
/// `sub_agents` table stays for now as their prompt/result record.
fn v2_conversation_graph(conn: &Connection) {
    conn.execute_batch(
        "
        ALTER TABLE conversations ADD COLUMN owner_conversation_id TEXT;
        ALTER TABLE conversations ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE conversations ADD COLUMN role TEXT;
        ALTER TABLE conversations ADD COLUMN name TEXT;
        ALTER TABLE conversations ADD COLUMN lifecycle TEXT NOT NULL DEFAULT 'idle';
        ALTER TABLE conversations ADD COLUMN persistent INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE conversations ADD COLUMN parent_conversation_id TEXT;
        ALTER TABLE conversations ADD COLUMN branch_point_message_id INTEGER;
        ALTER TABLE conversations ADD COLUMN branch_label TEXT;
        ALTER TABLE conversations ADD COLUMN backend TEXT;
        ALTER TABLE conversations ADD COLUMN model TEXT;
        ALTER TABLE conversations ADD COLUMN effort TEXT;
        ALTER TABLE conversations ADD COLUMN permission_mode TEXT;
        ALTER TABLE messages ADD COLUMN from_conversation_id TEXT;
        CREATE INDEX idx_conversations_owner ON conversations(owner_conversation_id);
        CREATE UNIQUE INDEX idx_conversations_owner_name
            ON conversations(owner_conversation_id, name)
            WHERE owner_conversation_id IS NOT NULL AND name IS NOT NULL;

        INSERT OR IGNORE INTO conversations
            (id, project_root, project_id, created_at, updated_at)
            SELECT s.id, coalesce(p.project_root, ''), p.project_id,
                   s.started_at, coalesce(s.finished_at, s.started_at)
            FROM sub_agents s
            LEFT JOIN conversations p ON p.id = s.parent_session_id;
        UPDATE conversations
            SET owner_conversation_id = (
                    SELECT parent_session_id FROM sub_agents WHERE sub_agents.id = conversations.id),
                hidden = 1,
                role = 'sub-agent',
                lifecycle = (
                    SELECT CASE status
                               WHEN 'running' THEN 'running'
                               WHEN 'error' THEN 'failed'
                               ELSE 'stopped'
                           END
                    FROM sub_agents WHERE sub_agents.id = conversations.id)
            WHERE id IN (SELECT id FROM sub_agents);

        -- A stored agent session may back only one conversation, or two
        -- conversations could prompt (and corrupt) the same agent session.
        -- Keep the most recently written row of any duplicate pair first.
        DELETE FROM acp_agent_sessions
            WHERE EXISTS (
                SELECT 1 FROM acp_agent_sessions newer
                WHERE newer.agent_session_id = acp_agent_sessions.agent_session_id
                  AND newer.launch_command = acp_agent_sessions.launch_command
                  AND (newer.updated_at > acp_agent_sessions.updated_at
                       OR (newer.updated_at = acp_agent_sessions.updated_at
                           AND newer.rowid > acp_agent_sessions.rowid)));
        CREATE UNIQUE INDEX idx_acp_agent_sessions_agent_session
            ON acp_agent_sessions(agent_session_id, launch_command);
        ",
    )
    .expect("failed to add the conversation graph columns");
}

/// Retires the `sub_agents` table now that everything it held has a home on
/// `conversations`/`messages` directly (see PLAN.md's "Schema" section,
/// 2c) — `status` is `lifecycle` (already written there by v2), `model`/
/// `effort` are those columns, `started_at` is `created_at`, `description`
/// is `title` (unused by a hidden sub-agent row otherwise), and `prompt` is
/// the transcript's own first user message.
///
/// `result` needs one step of care: `chat::run_sub_agent`/
/// `AcpBackend::run_task` push it as a real assistant message going
/// forward (so it's always just "the last message"), but that's a Rust
/// change, not a schema one — it says nothing about sub-agents that already
/// finished before this shipped. For those, this backfills the same message
/// directly, skipping any row whose transcript already ends with it (the
/// common case: a sub-agent that returned real text).
fn v3_drop_sub_agents(conn: &Connection) {
    conn.execute_batch(
        "
        ALTER TABLE conversations ADD COLUMN finished_at INTEGER;

        INSERT INTO messages (conversation_id, role, content, tool_calls, created_at)
        SELECT s.id, 'assistant', s.result, NULL, coalesce(s.finished_at, s.started_at)
        FROM sub_agents s
        WHERE s.result IS NOT NULL
          AND NOT EXISTS (
              SELECT 1 FROM messages m
              WHERE m.conversation_id = s.id
                AND m.id = (SELECT MAX(id) FROM messages WHERE conversation_id = s.id)
                AND m.role = 'assistant'
                AND m.content = s.result
          );

        UPDATE conversations
            SET finished_at = (SELECT finished_at FROM sub_agents WHERE sub_agents.id = conversations.id)
            WHERE id IN (SELECT id FROM sub_agents WHERE finished_at IS NOT NULL);

        UPDATE conversations
            SET title = (SELECT description FROM sub_agents WHERE sub_agents.id = conversations.id)
            WHERE title IS NULL AND id IN (SELECT id FROM sub_agents);

        DROP TABLE sub_agents;
        ",
    )
    .expect("failed to retire the sub_agents table");
}

/// `conversations.backend` held a small JSON reference —
/// `{"kind":"builtin","providerId":…}` or `{"kind":"acp","acpId":…}` —
/// written by the frontend. Backends now live in one registry
/// (`backend::registry`) where every id is unique across kinds, so the
/// column holds just the id. Anything unparseable is cleared, which makes
/// that conversation start from the default backend.
/// An ACP agent's own mode (its `mode` config option — e.g. Claude Code's
/// "Accept Edits"), remembered per conversation next to `model`/`effort`.
/// Separate from `permission_mode`, AI Leash's own permission level, which still
/// applies to backends that don't advertise modes.
fn v5_agent_mode(conn: &Connection) {
    conn.execute("ALTER TABLE conversations ADD COLUMN agent_mode TEXT", [])
        .expect("failed to add conversations.agent_mode");
}

/// Project boards: `epics` and `tasks`, both owned by a `projects` row, plus
/// the per-project counter behind a task's short `#N` and the opt-in for
/// running several tasks at once in a non-git project's only checkout. See
/// `db/tasks.rs`.
///
/// `projects` is part of `Db::open`'s baseline schema, so it already exists
/// in any real database; it's only created here for databases built by hand
/// (the tests below) that predate it.
fn v6_project_boards(conn: &Connection) {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS projects (
             id TEXT PRIMARY KEY,
             root_path TEXT NOT NULL UNIQUE,
             name TEXT NOT NULL,
             created_at INTEGER NOT NULL,
             updated_at INTEGER NOT NULL,
             last_opened_at INTEGER
         )",
        [],
    )
    .expect("failed to create projects");
    conn.execute_batch(
        "
        ALTER TABLE projects ADD COLUMN next_task_number INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE projects ADD COLUMN parallel_main_checkout_tasks INTEGER NOT NULL DEFAULT 0;

        CREATE TABLE epics (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            color TEXT NOT NULL,
            position REAL NOT NULL,
            archived INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE INDEX idx_epics_project ON epics(project_id, position);

        CREATE TABLE tasks (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            epic_id TEXT,
            number INTEGER NOT NULL,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL,
            priority TEXT NOT NULL,
            effort TEXT,
            position REAL NOT NULL,
            conversation_id TEXT,
            engaged_with_project INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            started_at INTEGER,
            completed_at INTEGER,
            UNIQUE (project_id, number)
        );
        CREATE INDEX idx_tasks_project_status ON tasks(project_id, status, position);
        CREATE INDEX idx_tasks_conversation ON tasks(conversation_id);
        ",
    )
    .expect("failed to create project board tables");
}

/// Task-chat overrides. The project column is retained for existing
/// databases, but board-level agent defaults are no longer consulted.
fn v7_agent_defaults(conn: &Connection) {
    conn.execute_batch(
        "
        ALTER TABLE tasks ADD COLUMN agent_defaults TEXT;
        ALTER TABLE projects ADD COLUMN board_agent_defaults TEXT;
        ",
    )
    .expect("failed to add agent defaults");
}

/// Earlier versions created a project chat for every project, so the
/// sidebar's Project boards section treated every board as in use. Drops
/// the ones nothing was ever said in (no messages, nothing they own), along
/// with the per-conversation rows keyed by them. `ensure_project_chat`
/// recreates one the next time its board is opened.
fn v8_drop_empty_project_chats(conn: &Connection) {
    conn.execute_batch(
        "
        CREATE TEMP TABLE empty_project_chats AS
            SELECT c.id FROM conversations c
            WHERE c.role = 'project'
              AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id)
              AND NOT EXISTS (SELECT 1 FROM conversations o WHERE o.owner_conversation_id = c.id);
        ",
    )
    .expect("failed to find empty project chats");
    // Both are baseline tables in any real database, but not in the
    // hand-built ones the older migrations' tests start from.
    for table in ["acp_agent_sessions", "rate_limit_resumes"] {
        if has_table(conn, table) {
            conn.execute(
                &format!(
                    "DELETE FROM {table}
                     WHERE conversation_id IN (SELECT id FROM empty_project_chats)"
                ),
                [],
            )
            .unwrap_or_else(|e| panic!("failed to clear {table}: {e}"));
        }
    }
    conn.execute_batch(
        "
        DELETE FROM conversations WHERE id IN (SELECT id FROM empty_project_chats);
        DROP TABLE empty_project_chats;
        ",
    )
    .expect("failed to drop empty project chats");
}

/// The pending usage limit is now recorded from the ACP prompt error
/// (`rate_limits`) instead of being inferred from the newest transcript
/// message, so the old per-notice answers in `rate_limit_resumes` refer to
/// nothing and are dropped. The baseline schema creates `rate_limits`.
fn v9_rate_limits(conn: &Connection) {
    conn.execute_batch(
        "
        DROP TABLE IF EXISTS rate_limit_resumes;
        CREATE TABLE IF NOT EXISTS rate_limits (
            conversation_id TEXT PRIMARY KEY,
            reset_at_ms INTEGER NOT NULL,
            kind TEXT,
            message TEXT NOT NULL,
            armed INTEGER
        );
        ",
    )
    .expect("failed to create rate_limits");
}

/// The files a user message carries (#73), as a JSON `Attachment` list —
/// see `crate::attachments`.
fn v10_message_attachments(conn: &Connection) {
    conn.execute("ALTER TABLE messages ADD COLUMN attachments TEXT", [])
        .expect("failed to add messages.attachments");
}

/// Follow events (#85). `messages.notice`: which one a project chat's note
/// records (`started`, `taken_over` or `handed_back` — see
/// `board::messaging::FollowEvent`), which the UI shows as a compact row
/// instead of the note's text. `projects.handback_summaries`: whether a
/// handed-back task chat is asked to summarise its work, on by default.
fn v11_follow_events(conn: &Connection) {
    conn.execute_batch(
        "ALTER TABLE messages ADD COLUMN notice TEXT;
         ALTER TABLE projects ADD COLUMN handback_summaries INTEGER NOT NULL DEFAULT 1;",
    )
    .expect("failed to add the follow-event columns");
}

/// Messages queued while a turn runs (#122), kept per conversation in the
/// backend — see `db::queued_messages`. The baseline schema creates the
/// table too; this covers a database that was opened before it existed.
fn v12_queued_messages(conn: &Connection) {
    conn.execute_batch(LEGACY_QUEUED_MESSAGES_SCHEMA)
        .expect("failed to create queued_messages");
}

/// Projectless chats (#118): a conversation with an empty `project_root`
/// has no project. Before them, `Db::open`'s backfill gave such rows (only
/// ever written by mistake) a project with an empty root; drop it so the
/// sidebar doesn't list a nameless project.
fn v13_projectless_chats(conn: &Connection) {
    if has_column(conn, "conversations", "project_id") {
        conn.execute(
            "UPDATE conversations SET project_id = NULL WHERE project_root = ''",
            [],
        )
        .expect("failed to clear projectless chats' project");
    }
    if has_column(conn, "projects", "root_path")
        && has_table(conn, "tasks")
        && has_table(conn, "epics")
    {
        conn.execute(
            "DELETE FROM projects WHERE root_path = ''
                 AND id NOT IN (SELECT project_id FROM tasks)
                 AND id NOT IN (SELECT project_id FROM epics)",
            [],
        )
        .expect("failed to drop the project with an empty root");
    }
}

/// AI Leash's own Ask/Bypass became the three permission levels our ACP
/// adapters use (`tools::permissions::PermissionLevel`): `ask` is
/// `ask-first` and `bypass` is `full-access`, in a conversation's
/// `permission_mode` and in task and board agent defaults' `permissionMode`.
fn v14_permission_levels(conn: &Connection) {
    if has_column(conn, "conversations", "permission_mode") {
        conn.execute(
            "UPDATE conversations SET permission_mode = CASE permission_mode
                 WHEN 'bypass' THEN 'full-access' ELSE 'ask-first' END
             WHERE permission_mode IN ('ask', 'bypass')",
            [],
        )
        .expect("failed to rename conversations' permission levels");
    }
    for (table, column) in [
        ("tasks", "agent_defaults"),
        ("projects", "board_agent_defaults"),
    ] {
        if !has_column(conn, table, column) {
            continue;
        }
        conn.execute(
            &format!(
                "UPDATE {table} SET {column} = json_set({column}, '$.permissionMode',
                     CASE json_extract({column}, '$.permissionMode')
                         WHEN 'bypass' THEN 'full-access' ELSE 'ask-first' END)
                 WHERE json_valid({column})
                   AND json_extract({column}, '$.permissionMode') IN ('ask', 'bypass')"
            ),
            [],
        )
        .expect("failed to rename agent defaults' permission levels");
    }
}

/// No more following: the project chat no longer hears from a task chat
/// unless it sends a message. What's left of `tasks.engaged_with_project`
/// is who started the task — the project chat, which the task chat then
/// reports to when it's done — so it's renamed to say so. A followed task
/// was, until the user took it over, one the project chat started or
/// handed back; either way it reports to the project chat.
fn v15_started_by_project(conn: &Connection) {
    if has_column(conn, "tasks", "engaged_with_project") {
        conn.execute_batch(
            "ALTER TABLE tasks RENAME COLUMN engaged_with_project TO started_by_project;",
        )
        .expect("failed to rename tasks.engaged_with_project");
    }
}

/// The usage ledger (Wave 9): what agents report about usage and cost, per
/// call, turn and session, and each turn's total — see `db::usage_ledger`.
/// The baseline schema creates the table too; this covers a database that
/// was opened before it existed.
fn v16_usage_ledger(conn: &Connection) {
    conn.execute_batch(LEGACY_USAGE_LEDGER_SCHEMA)
        .expect("failed to create usage_ledger");
}

/// Ledger rows outlive their chat (Wave 10): each keeps its project, task,
/// owner and agent, and a cleared or deleted chat's rows are marked
/// `detached_at` instead of deleted — see `db::usage_ledger`. Rows from
/// before get their conversation's links as they are now. Idempotent, so it
/// can run on a database another branch's migration already touched.
fn v17_ledger_links(conn: &Connection) {
    for column in LEGACY_LINK_COLUMNS {
        let (name, definition) = column.split_once(' ').expect("column and type");
        add_column_if_missing(conn, "usage_ledger", name, definition);
    }
    conn.execute_batch(LEGACY_USAGE_LEDGER_SCHEMA)
        .expect("failed to index usage_ledger");
    legacy_backfill_links(conn);
}

/// Each agent's last account-quota snapshot (Wave 10), see `db::quota`.
/// The baseline schema creates it too; this covers a database opened
/// before it existed.
fn v18_quota_snapshots(conn: &Connection) {
    conn.execute_batch(super::quota::SCHEMA)
        .expect("failed to create quota_snapshots");
}

/// What each ledger row's conversation was to its owner (sub-agent or side
/// chat), kept on the row so a side chat's spend still counts for its main
/// chat after the side chat is deleted, see `db::usage_ledger`.
fn v19_ledger_roles(conn: &Connection) {
    add_column_if_missing(conn, "usage_ledger", "conversation_role", "TEXT");
    legacy_backfill_roles(conn);
}

/// What a sub-agent runs on (its agent, model, effort, mode and permission
/// level), saved as JSON on its conversation row so `message_sub_agent` can
/// continue it after the app restarts (`tools::sub_agent_tools::SavedRuntime`).
/// Guarded by `add_column_if_missing` so it stays safe to renumber.
fn v20_sub_agent_runtime(conn: &Connection) {
    add_column_if_missing(conn, "conversations", "sub_agent_runtime", "TEXT");
}

/// A project's icon (`project_icon.rs`): `icon_path`, the image found in its
/// folder (relative to the root), and `icon_checked_at`, when the folder was
/// last looked in. `NULL` there means never; `project_icon::refresh_all`
/// looks at every project once per start, existing ones included.
fn v22_project_icons(conn: &Connection) {
    add_column_if_missing(conn, "projects", "icon_path", "TEXT");
    add_column_if_missing(conn, "projects", "icon_checked_at", "INTEGER");
}

/// Which agent and model each turn ran on and which model replied
/// (`db::thread_turns`). Turns from before have no row: they show no
/// replied model and never count as an agent switch.
fn v23_thread_turns(conn: &Connection) {
    conn.execute_batch(super::thread_turns::SCHEMA)
        .expect("failed to create thread_turns");
}

/// Who served each turn's model, the effort it ran at, whether Auto picked
/// it, and the effort and agent name the turn had picked
/// (`db::thread_turns`), on a table migration 23 made without them.
fn v24_turn_model_details(conn: &Connection) {
    for (name, kind) in super::thread_turns::LATER_COLUMNS {
        add_column_if_missing(conn, "thread_turns", name, kind);
    }
}

/// The phones paired with this computer (`paired_phones.rs`).
fn v25_paired_phones(conn: &Connection) {
    conn.execute_batch(super::paired_phones::SCHEMA)
        .expect("failed to create paired_phones");
}

/// The projects the user added, in their order (`db::add_projects`). Before,
/// the window kept that list itself; it hands it over once
/// (`data/projects.ts`). Guarded, so it stays safe to renumber.
fn v26_project_list(conn: &Connection) {
    add_column_if_missing(conn, "projects", "list_position", "INTEGER");
}

/// What a thread's items need saved (`thread::transcript`): the call a result
/// answers, what its sender calls a message (`db::Beside`), and the call that
/// started a sub-agent. Guarded, so it stays safe to renumber.
fn v27_thread_items(conn: &Connection) {
    add_column_if_missing(conn, "messages", "client_id", "TEXT");
    add_column_if_missing(conn, "messages", "answers_message_id", "INTEGER");
    add_column_if_missing(conn, "messages", "answers_part", "INTEGER");
    add_column_if_missing(conn, "threads", "started_by_message_id", "INTEGER");
    add_column_if_missing(conn, "threads", "started_by_part", "INTEGER");
}

/// A queued message keeps the id its client gave it, so that one that's sent
/// twice, as an answer can get lost, is still one.
fn v28_queued_client_id(conn: &Connection) {
    add_column_if_missing(conn, "queued_messages", "client_id", "TEXT");
}

/// The comments of a review, which the window kept itself before.
fn v29_review_comments(conn: &Connection) {
    conn.execute_batch(super::review_comments::SCHEMA)
        .expect("failed to add review comments");
}

/// What's in the message boxes, which the window kept itself before.
fn v30_drafts(conn: &Connection) {
    conn.execute_batch(super::drafts::SCHEMA)
        .expect("failed to add drafts");
}

/// The worktree a new thread's draft is to have.
fn v31_draft_worktrees(conn: &Connection) {
    add_column_if_missing(conn, "drafts", "new_worktree", "TEXT");
}

/// What the user lets each phone do (`paired_phones.rs`): those already
/// paired go on as they were.
fn v32_phone_access(conn: &Connection) {
    let (name, kind) = super::paired_phones::ACCESS_COLUMN;
    add_column_if_missing(conn, "paired_phones", name, kind);
}

/// The user named the thread (`db::rename_thread`): its agent no longer does.
fn v33_renamed_threads(conn: &Connection) {
    if has_table(conn, "threads") {
        add_column_if_missing(conn, "threads", "is_renamed", "INTEGER NOT NULL DEFAULT 0");
    }
}

/// Every phone paired until now said its token unencrypted, for anyone on the
/// network to read. So none of them counts, and each asks again.
fn v34_forget_pairings(conn: &Connection) {
    conn.execute("DELETE FROM paired_phones", [])
        .expect("failed to forget the paired phones");
}

/// Queued messages that go as one keep all their clients' ids
/// (`db::Beside`).
fn v35_joined_client_ids(conn: &Connection) {
    add_column_if_missing(conn, "messages", "joined_client_ids", "TEXT");
}

/// What every device is told of a shell (`db::terminals`).
fn v36_shared_terminals(conn: &Connection) {
    if has_table(conn, "terminals") {
        for (name, kind) in super::terminals::SHARED_COLUMNS {
            add_column_if_missing(conn, "terminals", name, kind);
        }
    }
}

/// Whether a thread only works in its worktree, which isn't its own to remove
/// (`thread::worktree`).
fn v39_borrowed_worktrees(conn: &Connection) {
    if has_table(conn, "threads") {
        let column = "INTEGER NOT NULL DEFAULT 0";
        add_column_if_missing(conn, "threads", "borrows_worktree", column);
    }
}

/// A thread without a task takes its worktree along too once it's done. Which
/// of them had it made for them wasn't kept, so the others borrow theirs: all
/// but those that started right after it was made.
fn v40_own_worktrees(conn: &Connection) {
    if !has_table(conn, "threads") || !has_table(conn, "tasks") {
        return;
    }
    let mut query = conn
        .prepare(
            "SELECT id, worktree_path, created_at FROM threads
             WHERE worktree_path IS NOT NULL AND borrows_worktree = 0
             AND id NOT IN (SELECT thread_id FROM tasks WHERE thread_id IS NOT NULL)",
        )
        .expect("failed to read the threads' worktrees");
    let rows = query
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .expect("failed to read the threads' worktrees");
    let rows: Vec<(String, String, i64)> = rows.flatten().collect();
    for (id, path, created_at) in rows {
        // Git writes it as it makes the worktree, and leaves it alone after.
        let made = std::fs::metadata(Path::new(&path).join(".git")).and_then(|m| m.modified());
        let made = made.ok().and_then(|at| at.duration_since(UNIX_EPOCH).ok());
        let is_own = made.is_some_and(|at| (0..=120).contains(&(created_at - at.as_secs() as i64)));
        if !is_own {
            conn.execute(
                "UPDATE threads SET borrows_worktree = 1 WHERE id = ?1",
                [&id],
            )
            .expect("failed to keep a thread's worktree");
        }
    }
}

/// Whether a thread left something to clean up (`thread::cleanup`).
fn v38_needs_cleanup(conn: &Connection) {
    if has_table(conn, "threads") {
        let column = "INTEGER NOT NULL DEFAULT 0";
        add_column_if_missing(conn, "threads", "needs_cleanup", column);
    }
}

/// What a task is called and linked to elsewhere, whether it was dropped, and
/// the tasks that a thread works on (`db::thread_tasks`): so far one at most,
/// the one it was started for.
fn v37_task_links(conn: &Connection) {
    if !has_table(conn, "tasks") {
        return;
    }
    add_column_if_missing(conn, "tasks", "label", "TEXT");
    add_column_if_missing(conn, "tasks", "issue_url", "TEXT");
    add_column_if_missing(conn, "tasks", "pull_request_url", "TEXT");
    add_column_if_missing(conn, "tasks", "dropped", "INTEGER NOT NULL DEFAULT 0");
    conn.execute_batch(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_label
             ON tasks(project_id, label COLLATE NOCASE) WHERE label IS NOT NULL;
         CREATE TABLE IF NOT EXISTS thread_tasks (
             thread_id TEXT NOT NULL,
             task_id TEXT NOT NULL,
             position INTEGER NOT NULL,
             PRIMARY KEY (thread_id, task_id)
         );
         CREATE INDEX IF NOT EXISTS idx_thread_tasks_task ON thread_tasks(task_id);
         INSERT OR IGNORE INTO thread_tasks (thread_id, task_id, position)
             SELECT thread_id, id, 0 FROM tasks WHERE thread_id IS NOT NULL;",
    )
    .expect("failed to link tasks and threads");
}

/// The thread rename: the chat unit is a *thread* everywhere now (see
/// `docs/features/threads.md`), so the schema says so too. `conversations`
/// becomes `threads`; every `conversation_id` (and `owner_`/`from_`
/// variant) becomes `thread_id`; `parent_conversation_id`, which records
/// where a branch was forked from, becomes `branched_from_id`;
/// `terminals.session_id` (a thread id) becomes `thread_id`; the
/// conversation's `backend` (a registry id since v4) becomes `backend_id`;
/// a task's size estimate `effort` becomes `size` (a thread's and a queued
/// message's `effort` stay: that is the reasoning effort); task and board
/// agent defaults' JSON `thinking` (their reasoning effort) becomes
/// `effort`; and the ledger's `conversation_role` becomes `thread_role`. Indexes named after the old
/// tables or columns are rebuilt under new names.
///
/// `Db::open` creates the baseline schema with these names only for a
/// database already at this version (`THREAD_NAMES_AT_VERSION`); older
/// ones get the old names first (`legacy_baseline`), which every earlier
/// migration expects, so an old `conversations` table never comes back.
/// Each step checks its table and column first, so a database missing a
/// table (one built by hand in a test) still migrates.
fn v21_thread_names(conn: &Connection) {
    if has_table(conn, "conversations") {
        conn.execute("ALTER TABLE conversations RENAME TO threads", [])
            .expect("failed to rename conversations to threads");
    }
    for (table, old, new) in [
        ("threads", "owner_conversation_id", "owner_thread_id"),
        ("threads", "parent_conversation_id", "branched_from_id"),
        ("threads", "backend", "backend_id"),
        ("messages", "conversation_id", "thread_id"),
        ("messages", "from_conversation_id", "from_thread_id"),
        ("acp_agent_sessions", "conversation_id", "thread_id"),
        ("rate_limits", "conversation_id", "thread_id"),
        ("tasks", "conversation_id", "thread_id"),
        ("tasks", "effort", "size"),
        ("queued_messages", "conversation_id", "thread_id"),
        ("usage_ledger", "conversation_id", "thread_id"),
        ("usage_ledger", "owner_conversation_id", "owner_thread_id"),
        ("usage_ledger", "conversation_role", "thread_role"),
        ("terminals", "session_id", "thread_id"),
    ] {
        if has_table(conn, table) && has_column(conn, table, old) {
            conn.execute(
                &format!("ALTER TABLE {table} RENAME COLUMN {old} TO {new}"),
                [],
            )
            .unwrap_or_else(|e| panic!("failed to rename {table}.{old}: {e}"));
        }
    }
    for (table, column) in [
        ("tasks", "agent_defaults"),
        ("projects", "board_agent_defaults"),
    ] {
        if has_table(conn, table) && has_column(conn, table, column) {
            conn.execute(
                &format!(
                    "UPDATE {table} SET {column} = json_remove(
                         json_set({column}, '$.effort', json_extract({column}, '$.thinking')),
                         '$.thinking')
                     WHERE json_valid({column}) AND json_type({column}, '$.thinking') IS NOT NULL"
                ),
                [],
            )
            .unwrap_or_else(|e| panic!("failed to rename {table}.{column}'s thinking: {e}"));
        }
    }
    conn.execute_batch(
        "
        DROP INDEX IF EXISTS idx_conversations_project;
        DROP INDEX IF EXISTS idx_conversations_owner;
        DROP INDEX IF EXISTS idx_conversations_owner_name;
        DROP INDEX IF EXISTS idx_messages_conversation;
        DROP INDEX IF EXISTS idx_tasks_conversation;
        DROP INDEX IF EXISTS idx_queued_messages_conversation;
        DROP INDEX IF EXISTS idx_usage_ledger_conversation;
        ",
    )
    .expect("failed to drop the old thread indexes");
    for (table, columns, sql) in [
        (
            "threads",
            &["project_id", "updated_at"][..],
            "CREATE INDEX IF NOT EXISTS idx_threads_project ON threads(project_id, updated_at)",
        ),
        (
            "threads",
            &["owner_thread_id"][..],
            "CREATE INDEX IF NOT EXISTS idx_threads_owner ON threads(owner_thread_id)",
        ),
        (
            "threads",
            &["owner_thread_id", "name"][..],
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_threads_owner_name
                 ON threads(owner_thread_id, name)
                 WHERE owner_thread_id IS NOT NULL AND name IS NOT NULL",
        ),
        (
            "messages",
            &["thread_id"][..],
            "CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, id)",
        ),
        (
            "tasks",
            &["thread_id"][..],
            "CREATE INDEX IF NOT EXISTS idx_tasks_thread ON tasks(thread_id)",
        ),
        (
            "queued_messages",
            &["thread_id", "position"][..],
            "CREATE INDEX IF NOT EXISTS idx_queued_messages_thread
                 ON queued_messages(thread_id, position, id)",
        ),
        (
            "usage_ledger",
            &["thread_id", "turn_id"][..],
            "CREATE INDEX IF NOT EXISTS idx_usage_ledger_thread
                 ON usage_ledger(thread_id, turn_id)",
        ),
    ] {
        if has_table(conn, table) && columns.iter().all(|c| has_column(conn, table, c)) {
            conn.execute(sql, [])
                .unwrap_or_else(|e| panic!("failed to index {table}: {e}"));
        }
    }
}

/// The baseline schema as it was before `v21_thread_names`, with the old
/// table and column names every earlier migration expects. Frozen: never
/// change it. `Db::open` runs it (and nothing with the new names) on a
/// database below `THREAD_NAMES_AT_VERSION`, a brand-new one included.
pub(super) fn legacy_baseline(conn: &Connection) {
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
        CREATE TABLE IF NOT EXISTS terminals (
            id TEXT PRIMARY KEY,
            session_id TEXT,
            title TEXT,
            scrollback BLOB NOT NULL DEFAULT x'',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            ended_at INTEGER
        );
        ",
    )
    .expect("failed to initialize history database schema");
    conn.execute_batch(LEGACY_QUEUED_MESSAGES_SCHEMA)
        .expect("failed to initialize queued_messages table");
    conn.execute_batch(LEGACY_USAGE_LEDGER_SCHEMA)
        .expect("failed to initialize usage_ledger table");
    conn.execute_batch(super::quota::SCHEMA)
        .expect("failed to initialize quota_snapshots table");
    // Legacy table `v1_legacy_columns`/`v2_conversation_graph` still need
    // to see — only created for a database that hasn't reached v3 yet
    // (which drops it for good); see `DROPS_SUB_AGENTS_AT_VERSION`.
    if user_version(conn) < DROPS_SUB_AGENTS_AT_VERSION {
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
}

/// `queued_messages` before `v21_thread_names` (v12 and the legacy
/// baseline). Frozen.
const LEGACY_QUEUED_MESSAGES_SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS queued_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        text TEXT NOT NULL,
        attachments TEXT,
        backend_id TEXT NOT NULL,
        model TEXT NOT NULL,
        effort TEXT,
        agent_mode TEXT,
        error TEXT,
        created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_queued_messages_conversation
        ON queued_messages(conversation_id, position, id);
";

/// `usage_ledger` before `v21_thread_names` (v16, v17 and the legacy
/// baseline). Frozen.
const LEGACY_USAGE_LEDGER_SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS usage_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT NOT NULL,
        turn_id INTEGER,
        scope TEXT NOT NULL,
        source TEXT NOT NULL,
        engine TEXT,
        model TEXT,
        sub_agent TEXT,
        input_tokens INTEGER,
        output_tokens INTEGER,
        reasoning_tokens INTEGER,
        cache_read_tokens INTEGER,
        cache_write_tokens INTEGER,
        cost_amount REAL,
        cost_unit TEXT,
        premium_requests REAL,
        ai_credits REAL,
        duration_ms INTEGER,
        ttft_ms INTEGER,
        permission_denials INTEGER,
        compactions INTEGER,
        details TEXT,
        created_at INTEGER NOT NULL,
        project_id TEXT,
        task_id TEXT,
        owner_conversation_id TEXT,
        backend_id TEXT,
        detached_at INTEGER,
        conversation_role TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_usage_ledger_conversation
        ON usage_ledger(conversation_id, turn_id);
    CREATE INDEX IF NOT EXISTS idx_usage_ledger_time
        ON usage_ledger(scope, created_at);
";

/// The ledger's link columns added after the table first shipped, for
/// `v17_ledger_links`. Frozen.
const LEGACY_LINK_COLUMNS: [&str; 5] = [
    "project_id TEXT",
    "task_id TEXT",
    "owner_conversation_id TEXT",
    "backend_id TEXT",
    "detached_at INTEGER",
];

/// Fills in the links of ledger rows recorded before they were kept (v17):
/// each conversation's project, task (or its nearest owner's) and owner as
/// they are now. Frozen, with the pre-v21 names.
fn legacy_backfill_links(conn: &Connection) {
    let ids: Vec<String> = conn
        .prepare("SELECT DISTINCT conversation_id FROM usage_ledger WHERE project_id IS NULL")
        .and_then(|mut stmt| {
            stmt.query_map([], |r| r.get(0))?
                .collect::<rusqlite::Result<Vec<_>>>()
        })
        .unwrap_or_default();
    for id in ids {
        let links: (Option<String>, Option<String>, Option<String>) = conn
            .query_row(
                "WITH RECURSIVE up(id, depth) AS (
                     SELECT ?1, 0
                     UNION ALL
                     SELECT c.owner_conversation_id, up.depth + 1
                     FROM up JOIN conversations c ON c.id = up.id
                     WHERE c.owner_conversation_id IS NOT NULL AND up.depth < 32
                 )
                 SELECT
                     (SELECT c.project_id FROM up JOIN conversations c ON c.id = up.id
                      WHERE c.project_id IS NOT NULL ORDER BY up.depth LIMIT 1),
                     (SELECT t.id FROM up JOIN tasks t ON t.conversation_id = up.id
                      ORDER BY up.depth LIMIT 1),
                     (SELECT owner_conversation_id FROM conversations WHERE id = ?1)",
                [&id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap_or_default();
        let _ = conn.execute(
            "UPDATE usage_ledger SET project_id = ?2, task_id = ?3, owner_conversation_id = ?4
             WHERE conversation_id = ?1 AND project_id IS NULL",
            rusqlite::params![id, links.0, links.1, links.2],
        );
    }
}

/// Fills `conversation_role` on ledger rows recorded before it existed
/// (v19), from the conversations still there. Frozen, with the pre-v21
/// names.
fn legacy_backfill_roles(conn: &Connection) {
    let _ = conn.execute(
        "UPDATE usage_ledger SET conversation_role =
             (SELECT role FROM conversations c WHERE c.id = usage_ledger.conversation_id)
         WHERE conversation_role IS NULL",
        [],
    );
}

fn has_table(conn: &Connection, table: &str) -> bool {
    conn.query_row(
        "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
        [table],
        |r| r.get::<_, i64>(0),
    )
    .map(|n| n > 0)
    .unwrap_or_else(|e| panic!("failed to look up table {table}: {e}"))
}

fn v4_backend_ids(conn: &Connection) {
    let rows: Vec<(String, String)> = conn
        .prepare("SELECT id, backend FROM conversations WHERE backend IS NOT NULL")
        .and_then(|mut stmt| {
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect()
        })
        .expect("failed to read conversation backends");
    for (id, backend) in rows {
        let value: Option<serde_json::Value> = serde_json::from_str(&backend).ok();
        let backend_id = value.as_ref().and_then(|v| {
            v.get("providerId")
                .or_else(|| v.get("acpId"))
                .and_then(serde_json::Value::as_str)
                .filter(|id| !id.is_empty())
        });
        conn.execute(
            "UPDATE conversations SET backend = ?2 WHERE id = ?1",
            rusqlite::params![id, backend_id],
        )
        .expect("failed to rewrite a conversation backend");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upgrades_a_pre_runner_database_and_records_the_version() {
        let conn = Connection::open_in_memory().unwrap();
        // The oldest shape v1 has to cope with: no project_id/title/done/
        // worktree_path, no duration_seconds, no sub-agent model/effort, and
        // the legacy branch_name column.
        conn.execute_batch(
            "CREATE TABLE conversations (
                 id TEXT PRIMARY KEY, project_root TEXT NOT NULL,
                 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
                 branch_name TEXT);
             CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT,
                 conversation_id TEXT NOT NULL, role TEXT NOT NULL,
                 content TEXT NOT NULL, tool_calls TEXT, created_at INTEGER NOT NULL);
             CREATE TABLE sub_agents (id TEXT PRIMARY KEY, parent_session_id TEXT NOT NULL,
                 description TEXT NOT NULL, prompt TEXT NOT NULL, status TEXT NOT NULL,
                 result TEXT, started_at INTEGER NOT NULL, finished_at INTEGER);
             CREATE TABLE acp_agent_sessions (conversation_id TEXT NOT NULL,
                 launch_command TEXT NOT NULL, agent_session_id TEXT NOT NULL,
                 updated_at INTEGER NOT NULL, PRIMARY KEY (conversation_id, launch_command));
             INSERT INTO conversations (id, project_root, created_at, updated_at, branch_name)
                 VALUES ('c1', '/proj', 1, 2, 'main');",
        )
        .unwrap();
        assert_eq!(user_version(&conn), 0);

        run(&conn);

        assert_eq!(user_version(&conn), MIGRATIONS.len());
        for (table, column) in [
            ("threads", "project_id"),
            ("threads", "title"),
            ("threads", "worktree_path"),
            ("threads", "done"),
            ("threads", "owner_thread_id"),
            ("threads", "finished_at"),
            ("messages", "duration_seconds"),
            ("messages", "thread_id"),
        ] {
            assert!(has_column(&conn, table, column), "{table}.{column}");
        }
        assert!(!has_column(&conn, "threads", "branch_name"));
        assert!(!has_table(&conn, "conversations"));
        // v1 adds sub_agents.model/effort (needed by v2's backfill) and v3
        // drops the table outright once nothing reads it anymore — by the
        // time every migration's run, it should simply be gone.
        let table_exists: bool = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'sub_agents'",
                [],
                |r| r.get::<_, i64>(0),
            )
            .map(|n| n > 0)
            .unwrap();
        assert!(!table_exists);
        let kept: i64 = conn
            .query_row("SELECT count(*) FROM threads", [], |r| r.get(0))
            .unwrap();
        assert_eq!(kept, 1);
    }

    #[test]
    fn v16_adds_the_sub_agent_runtime_column_once() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE conversations (id TEXT PRIMARY KEY, project_root TEXT NOT NULL);",
        )
        .unwrap();
        v20_sub_agent_runtime(&conn);
        // Already there (a renumbered migration running again): no error.
        v20_sub_agent_runtime(&conn);
        assert!(has_column(&conn, "conversations", "sub_agent_runtime"));
    }

    #[test]
    fn v32_leaves_paired_phones_with_the_access_they_had() {
        let conn = Connection::open_in_memory().unwrap();
        v25_paired_phones(&conn);
        conn.execute_batch(
            "INSERT INTO paired_phones (id, name, token_hash, paired_at, last_seen_at)
                 VALUES ('p1', 'Pixel', 'hash', 1, 2);",
        )
        .unwrap();
        v32_phone_access(&conn);
        // Already there (a renumbered migration running again): no error.
        v32_phone_access(&conn);
        let phone: (String, i64) = conn
            .query_row(
                "SELECT access, last_seen_at FROM paired_phones WHERE id = 'p1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(phone, ("read".into(), 2));
    }

    #[test]
    fn v40_only_leaves_threads_the_worktrees_made_for_them() {
        let folder = crate::test_support::scratch_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join(".git"), "gitdir: x").unwrap();
        let path = folder.to_str().unwrap();
        let now = std::time::SystemTime::now().duration_since(UNIX_EPOCH);
        let now = now.unwrap().as_secs() as i64;
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE tasks (id TEXT, thread_id TEXT);
             INSERT INTO tasks VALUES ('a', 'task'), ('b', NULL);
             CREATE TABLE threads (id TEXT, worktree_path TEXT, created_at INTEGER,
                 borrows_worktree INTEGER NOT NULL DEFAULT 0);",
        )
        .unwrap();
        for (id, worktree, created_at) in [
            ("made", Some(path), now + 20),
            ("later", Some(path), now + 5000),
            ("before", Some(path), now - 5000),
            ("gone", Some("/nowhere/wt"), now),
            ("task", Some(path), now + 5000),
            ("main", None, now),
        ] {
            let insert = "INSERT INTO threads (id, worktree_path, created_at) VALUES (?1, ?2, ?3)";
            conn.execute(insert, (id, worktree, created_at)).unwrap();
        }
        v40_own_worktrees(&conn);
        let mut borrows = conn
            .prepare("SELECT id FROM threads WHERE borrows_worktree = 1 ORDER BY id")
            .unwrap();
        let borrows = borrows.query_map([], |row| row.get(0)).unwrap();
        let borrows: Vec<String> = borrows.flatten().collect();
        assert_eq!(borrows, ["before", "gone", "later"]);
    }

    #[test]
    fn v37_links_each_thread_to_the_task_it_was_started_for() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE tasks (id TEXT PRIMARY KEY, project_id TEXT, thread_id TEXT);
             INSERT INTO tasks VALUES ('a', 'p', 't1'), ('b', 'p', NULL);",
        )
        .unwrap();
        v37_task_links(&conn);
        v37_task_links(&conn);
        let links: (String, String, i64) = conn
            .query_row(
                "SELECT min(thread_id), min(task_id), count(*) FROM thread_tasks",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(links, ("t1".into(), "a".into(), 1));
    }

    #[test]
    fn v34_forgets_every_pairing() {
        let conn = Connection::open_in_memory().unwrap();
        v25_paired_phones(&conn);
        conn.execute_batch(
            "INSERT INTO paired_phones (id, name, token_hash, paired_at, last_seen_at)
                 VALUES ('p1', 'Pixel', 'hash', 1, 2);",
        )
        .unwrap();
        v34_forget_pairings(&conn);
        let phones: i64 = conn
            .query_row("SELECT count(*) FROM paired_phones", [], |r| r.get(0))
            .unwrap();
        assert_eq!(phones, 0);
    }

    #[test]
    fn running_twice_is_a_no_op() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE conversations (id TEXT PRIMARY KEY, project_root TEXT NOT NULL,
                 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
             CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT,
                 conversation_id TEXT NOT NULL, role TEXT NOT NULL,
                 content TEXT NOT NULL, tool_calls TEXT, created_at INTEGER NOT NULL);
             CREATE TABLE sub_agents (id TEXT PRIMARY KEY, parent_session_id TEXT NOT NULL,
                 description TEXT NOT NULL, prompt TEXT NOT NULL, status TEXT NOT NULL,
                 result TEXT, started_at INTEGER NOT NULL, finished_at INTEGER);
             CREATE TABLE acp_agent_sessions (conversation_id TEXT NOT NULL,
                 launch_command TEXT NOT NULL, agent_session_id TEXT NOT NULL,
                 updated_at INTEGER NOT NULL, PRIMARY KEY (conversation_id, launch_command));",
        )
        .unwrap();
        run(&conn);
        run(&conn);
        assert_eq!(user_version(&conn), MIGRATIONS.len());
    }
    #[test]
    fn v13_drops_the_project_with_an_empty_root() {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        let conn = Connection::open(&path).unwrap();
        legacy_baseline(&conn);
        run_until(&conn, 12);
        conn.execute_batch(
            "INSERT INTO projects (id, root_path, name, created_at, updated_at)
                 VALUES ('nameless', '', '', 1, 1), ('real', '/a', 'a', 1, 1);
             INSERT INTO conversations (id, project_root, project_id, created_at, updated_at)
                 VALUES ('loose', '', 'nameless', 1, 1), ('kept', '/a', 'real', 1, 1);",
        )
        .unwrap();
        drop(conn);

        let db = super::super::Db::open(path);
        let projects = super::super::list_projects(&db);
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].id, "real");
        assert_eq!(
            super::super::get_thread(&db, "loose").unwrap().project_id,
            None
        );
        assert_eq!(
            super::super::get_thread(&db, "kept")
                .unwrap()
                .project_id
                .as_deref(),
            Some("real")
        );
    }

    #[test]
    fn v14_renames_ask_and_bypass_to_levels() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE conversations (id TEXT, permission_mode TEXT);
             INSERT INTO conversations VALUES ('a', 'ask'), ('b', 'bypass'), ('c', NULL);
             CREATE TABLE tasks (id TEXT, agent_defaults TEXT);
             INSERT INTO tasks VALUES ('t', '{\"model\":\"m\",\"permissionMode\":\"bypass\"}'), ('u', NULL);",
        )
        .unwrap();
        v14_permission_levels(&conn);
        let modes: Vec<Option<String>> = conn
            .prepare("SELECT permission_mode FROM conversations ORDER BY id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(
            modes,
            [Some("ask-first".into()), Some("full-access".into()), None]
        );
        let task: String = conn
            .query_row("SELECT agent_defaults FROM tasks WHERE id = 't'", [], |r| {
                r.get(0)
            })
            .unwrap();
        let task: serde_json::Value = serde_json::from_str(&task).unwrap();
        assert_eq!(task["permissionMode"], "full-access");
        assert_eq!(task["model"], "m");
    }

    #[test]
    fn v8_drops_only_empty_project_chats() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE conversations (id TEXT PRIMARY KEY, project_root TEXT NOT NULL,
                 role TEXT, owner_conversation_id TEXT,
                 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
             CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT,
                 conversation_id TEXT NOT NULL, role TEXT NOT NULL,
                 content TEXT NOT NULL, created_at INTEGER NOT NULL);
             CREATE TABLE acp_agent_sessions (conversation_id TEXT NOT NULL,
                 launch_command TEXT NOT NULL, agent_session_id TEXT NOT NULL,
                 updated_at INTEGER NOT NULL, PRIMARY KEY (conversation_id, launch_command));
             CREATE TABLE rate_limit_resumes (conversation_id TEXT PRIMARY KEY);
             CREATE TABLE projects (id TEXT PRIMARY KEY);
             INSERT INTO conversations (id, project_root, role, owner_conversation_id, created_at, updated_at)
                 VALUES ('empty', '/a', 'project', NULL, 1, 1),
                        ('used', '/b', 'project', NULL, 1, 1),
                        ('owner', '/c', 'project', NULL, 1, 1),
                        ('sub', '/c', NULL, 'owner', 1, 1),
                        ('plain', '/a', NULL, NULL, 1, 1);
             INSERT INTO messages (conversation_id, role, content, created_at)
                 VALUES ('used', 'user', 'hi', 1);
             INSERT INTO acp_agent_sessions VALUES ('empty', 'claude', 's', 1);
             INSERT INTO rate_limit_resumes VALUES ('empty');",
        )
        .unwrap();
        conn.pragma_update(None, "user_version", 7).unwrap();

        // Up to just before the thread rename, which these old names predate.
        run_until(&conn, 20);

        let ids: Vec<String> = conn
            .prepare("SELECT id FROM conversations ORDER BY id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(ids, ["owner", "plain", "sub", "used"]);
        // v9 then drops `rate_limit_resumes` altogether.
        assert!(!has_table(&conn, "rate_limit_resumes"));
        let n: i64 = conn
            .query_row("SELECT count(*) FROM acp_agent_sessions", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn v2_turns_existing_sub_agents_into_owned_hidden_conversations() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE conversations (id TEXT PRIMARY KEY, project_root TEXT NOT NULL,
                 project_id TEXT, title TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
             CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT,
                 conversation_id TEXT NOT NULL, role TEXT NOT NULL,
                 content TEXT NOT NULL, tool_calls TEXT, created_at INTEGER NOT NULL);
             CREATE TABLE sub_agents (id TEXT PRIMARY KEY, parent_session_id TEXT NOT NULL,
                 description TEXT NOT NULL, prompt TEXT NOT NULL, status TEXT NOT NULL,
                 result TEXT, started_at INTEGER NOT NULL, finished_at INTEGER);
             CREATE TABLE acp_agent_sessions (conversation_id TEXT NOT NULL,
                 launch_command TEXT NOT NULL, agent_session_id TEXT NOT NULL,
                 updated_at INTEGER NOT NULL, PRIMARY KEY (conversation_id, launch_command));
             INSERT INTO conversations (id, project_root, project_id, created_at, updated_at)
                 VALUES ('parent', '/proj', 'p1', 1, 2), ('sub-done', '/proj', 'p1', 3, 4);
             INSERT INTO sub_agents VALUES
                 ('sub-done', 'parent', 'd', 'p', 'done', 'r', 3, 4),
                 ('sub-failed', 'parent', 'd', 'p', 'error', 'r', 5, 6),
                 ('sub-running', 'parent', 'd', 'p', 'running', NULL, 7, NULL);
             INSERT INTO acp_agent_sessions VALUES
                 ('parent', 'claude', 'shared', 10),
                 ('sub-done', 'claude', 'shared', 20);",
        )
        .unwrap();
        // Land on v1's shape first: v2 is the migration under test.
        conn.pragma_update(None, "user_version", 1).unwrap();

        // Up to just before the thread rename, which these old names predate.
        run_until(&conn, 20);

        let row = |id: &str| -> (Option<String>, i64, Option<String>, String, String) {
            conn.query_row(
                "SELECT owner_conversation_id, hidden, role, lifecycle, project_root
                 FROM conversations WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .unwrap()
        };
        assert_eq!(
            row("parent"),
            (None, 0, None, "idle".into(), "/proj".into())
        );
        let (owner, hidden, role, lifecycle, _) = row("sub-done");
        assert_eq!(owner.as_deref(), Some("parent"));
        assert_eq!((hidden, role.as_deref()), (1, Some("sub-agent")));
        assert_eq!(lifecycle, "stopped");
        assert_eq!(row("sub-failed").3, "failed");
        assert_eq!(row("sub-running").3, "running");
        // A sub-agent that never wrote a message still gets a row, in its
        // parent's project.
        assert_eq!(row("sub-failed").4, "/proj");

        let sessions: i64 = conn
            .query_row("SELECT count(*) FROM acp_agent_sessions", [], |r| r.get(0))
            .unwrap();
        assert_eq!(sessions, 1, "the duplicate agent session id is deduped");
        let kept: String = conn
            .query_row("SELECT conversation_id FROM acp_agent_sessions", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(kept, "sub-done", "the most recently written row wins");
        assert!(conn
            .execute(
                "INSERT INTO acp_agent_sessions VALUES ('other', 'claude', 'shared', 30)",
                []
            )
            .is_err());
    }

    #[test]
    fn v4_turns_backend_references_into_ids() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE conversations (id TEXT PRIMARY KEY, project_root TEXT NOT NULL,
                 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, backend TEXT);
             INSERT INTO conversations VALUES
                 ('native', '/p', 1, 1, '{\"kind\":\"builtin\",\"providerId\":\"ollama-default\"}'),
                 ('agent', '/p', 1, 1, '{\"kind\":\"acp\",\"acpId\":\"acp-preset-claude-code\"}'),
                 ('junk', '/p', 1, 1, 'not json'),
                 ('unset', '/p', 1, 1, NULL);",
        )
        .unwrap();
        v4_backend_ids(&conn);
        let backend = |id: &str| -> Option<String> {
            conn.query_row(
                "SELECT backend FROM conversations WHERE id = ?1",
                [id],
                |r| r.get(0),
            )
            .unwrap()
        };
        assert_eq!(backend("native").as_deref(), Some("ollama-default"));
        assert_eq!(backend("agent").as_deref(), Some("acp-preset-claude-code"));
        assert_eq!(backend("junk"), None);
        assert_eq!(backend("unset"), None);
    }

    #[test]
    fn v3_backfills_a_missing_final_message_and_drops_sub_agents() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE conversations (id TEXT PRIMARY KEY, project_root TEXT NOT NULL,
                 project_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
             CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT,
                 conversation_id TEXT NOT NULL, role TEXT NOT NULL,
                 content TEXT NOT NULL, tool_calls TEXT, created_at INTEGER NOT NULL);
             CREATE TABLE sub_agents (id TEXT PRIMARY KEY, parent_session_id TEXT NOT NULL,
                 description TEXT NOT NULL, prompt TEXT NOT NULL, status TEXT NOT NULL,
                 result TEXT, started_at INTEGER NOT NULL, finished_at INTEGER);
             CREATE TABLE acp_agent_sessions (conversation_id TEXT NOT NULL,
                 launch_command TEXT NOT NULL, agent_session_id TEXT NOT NULL,
                 updated_at INTEGER NOT NULL, PRIMARY KEY (conversation_id, launch_command));
             INSERT INTO conversations (id, project_root, created_at, updated_at)
                 VALUES ('parent', '/proj', 1, 2);
             INSERT INTO sub_agents VALUES
                 ('answered', 'parent', 'count files', 'count the files', 'done', 'there are 3 files', 10, 20),
                 ('silent', 'parent', 'explain', 'explain the moon landing', 'done',
                  'Subtask finished without a final response.', 30, 40),
                 ('errored', 'parent', 'break', 'break something', 'error', 'Error: boom', 50, 60);
             INSERT INTO messages (conversation_id, role, content, created_at) VALUES
                 ('answered', 'user', 'count the files', 10),
                 ('answered', 'assistant', 'there are 3 files', 15),
                 ('silent', 'user', 'explain the moon landing', 30),
                 ('errored', 'user', 'break something', 50);",
        )
        .unwrap();

        // Up to just before the thread rename, which these old names predate.
        run_until(&conn, 20);

        let messages = |id: &str| -> Vec<(String, String)> {
            conn.prepare(
                "SELECT role, content FROM messages WHERE conversation_id = ?1 ORDER BY id",
            )
            .unwrap()
            .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
        };
        // Already ends with its real answer — nothing added.
        assert_eq!(
            messages("answered"),
            vec![
                ("user".into(), "count the files".into()),
                ("assistant".into(), "there are 3 files".into()),
            ]
        );
        // Its stored result wasn't a real message — backfilled as one.
        assert_eq!(
            messages("silent"),
            vec![
                ("user".into(), "explain the moon landing".into()),
                (
                    "assistant".into(),
                    "Subtask finished without a final response.".into()
                ),
            ]
        );
        assert_eq!(
            messages("errored"),
            vec![
                ("user".into(), "break something".into()),
                ("assistant".into(), "Error: boom".into()),
            ]
        );

        let row = |id: &str| -> (Option<i64>, Option<String>) {
            conn.query_row(
                "SELECT finished_at, title FROM conversations WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        assert_eq!(row("answered"), (Some(20), Some("count files".into())));
        assert_eq!(row("silent"), (Some(40), Some("explain".into())));
        assert_eq!(row("errored"), (Some(60), Some("break".into())));

        let table_exists: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'sub_agents'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(table_exists, 0);
    }
}
