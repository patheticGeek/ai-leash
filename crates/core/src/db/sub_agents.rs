//! Sub-agent queries. A sub-agent is just a `threads` row owned by
//! whoever spawned it (`owner_thread_id`), `hidden` from the nav panel,
//! `role = 'sub-agent'` (see `record_sub_agent_started`) — its transcript
//! lives in `messages` like any other thread, its prompt is that
//! transcript's own first user message, and its result is guaranteed (by
//! `thread::run_sub_agent`/`AcpBackend::run_task`, which push a message for
//! it either way, even a synthesized "no response"/error one) to be the
//! last assistant one. There used to be a dedicated `sub_agents` table for
//! this; migration v3 retired it once every field it held had a home here
//! instead (see `db/migrations.rs`'s doc comment on `v3_drop_sub_agents`).
//! This file is only the handful of queries the Sub-agents tab and
//! `spawn_sub_agent`/`read_sub_agent` tools need shaped around that.

use super::threads::wipe_thread_and_sub_agents;
use super::{now, Db};
use ai_leash_protocol::transcript::{ItemId, StartedSubAgent};
use rusqlite::{params, Connection};

/// One row of `list_sub_agents_for_parent` — as shown in the Sub-agents
/// tab.
#[derive(Clone)]
pub struct SubAgentSummary {
    pub id: String,
    pub owner_thread_id: String,
    pub description: String,
    pub status: String,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    pub model: String,
    pub effort: Option<String>,
    /// When the usage limit it stopped on resets (epoch ms), while that
    /// limit is pending (`db::rate_limit`); `None` while it runs.
    pub rate_limit_reset_at: Option<i64>,
    /// Where it was started (`set_sub_agent_checkout`).
    pub checkout: Option<String>,
}

pub struct SubAgentMeta {
    pub prompt: String,
    pub status: String,
}

/// `threads.lifecycle` ("idle|running|waiting|stopped|failed|archived",
/// shared with every other thread) read back as the narrower
/// "running"|"done"|"error" the frontend's `SubAgentSummary`/`SubAgentMeta`
/// have always used. `"stopped"` (the normal finished case) and anything
/// unexpected both read as `"done"` rather than silently dropping the row.
fn status_from_lifecycle(lifecycle: &str) -> String {
    match lifecycle {
        "running" => "running",
        "failed" => "error",
        _ => "done",
    }
    .to_string()
}

/// Records a sub-agent starting: its thread row, owned by
/// `owner_thread_id`, hidden from the nav panel, `role = 'sub-agent'`. The
/// row is written here rather than left to the sub-agent's first message so
/// ownership never depends on write order (`messages::save_message`'s
/// upsert leaves these columns alone). `description` doubles as the row's
/// `title` — a hidden sub-agent has no other use for one.
pub fn record_sub_agent_started(
    db: &Db,
    id: &str,
    owner_thread_id: &str,
    description: &str,
    model: &str,
    effort: Option<&str>,
) {
    let conn = db.0.lock().unwrap();
    let ts = now();
    let (project_root, project_id): (String, Option<String>) = conn
        .query_row(
            "SELECT project_root, project_id FROM threads WHERE id = ?1",
            params![owner_thread_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap_or_default();
    let _ = conn.execute(
        "INSERT INTO threads
         (id, project_root, project_id, created_at, updated_at,
          owner_thread_id, hidden, role, lifecycle, title, model, effort)
         VALUES (?1, ?2, ?3, ?4, ?4, ?5, 1, 'sub-agent', 'running', ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET
             owner_thread_id = ?5, hidden = 1, role = 'sub-agent', lifecycle = 'running',
             title = ?6, model = ?7, effort = ?8",
        params![
            id,
            project_root,
            project_id,
            ts,
            owner_thread_id,
            description,
            model,
            effort
        ],
    );
}

/// Saves the folder sub-agent `id` works in, the main checkout's too: its owner
/// may move to another worktree while it runs, and it's continued where it was.
/// One without (an older one, or outside a project) works where its owner does.
pub fn set_sub_agent_checkout(db: &Db, id: &str, folder: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE threads SET worktree_path = ?2 WHERE id = ?1 AND role = 'sub-agent'",
        params![id, folder],
    );
}

/// Records the call that started sub-agent `id`: the transcript shows it there.
pub fn set_started_by(db: &Db, id: &str, call: ItemId) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE threads SET started_by_message_id = ?2, started_by_part = ?3
         WHERE id = ?1 AND role = 'sub-agent'",
        params![id, call.message_id, call.part],
    );
}

/// The ids of `owner_thread_id`'s sub-agents of which it isn't known what call
/// started them.
pub fn unlinked_sub_agents(db: &Db, owner_thread_id: &str) -> Vec<String> {
    let conn = db.reader();
    conn.prepare(
        "SELECT id FROM threads WHERE owner_thread_id = ?1 AND role = 'sub-agent'
         AND started_by_message_id IS NULL",
    )
    .and_then(|mut stmt| {
        let ids = stmt.query_map(params![owner_thread_id], |row| row.get(0))?;
        ids.collect()
    })
    .unwrap_or_default()
}

/// The sub-agents that `owner_thread_id`'s calls started, in that order, each
/// with its call: all of them, or those of one message. Not those from before
/// v27, or whose agent doesn't say what the call returned.
pub fn started_by_calls(
    db: &Db,
    owner_thread_id: &str,
    message_id: Option<i64>,
) -> Vec<(ItemId, StartedSubAgent)> {
    let conn = db.reader();
    conn.prepare(
        "SELECT started_by_message_id, started_by_part, id, title FROM threads
         WHERE owner_thread_id = ?1 AND role = 'sub-agent'
               AND started_by_message_id IS NOT NULL
               AND (?2 IS NULL OR started_by_message_id = ?2)
         ORDER BY created_at, rowid",
    )
    .and_then(|mut stmt| {
        let rows = stmt.query_map(params![owner_thread_id, message_id], |row| {
            let call = ItemId {
                message_id: row.get(0)?,
                part: row.get(1)?,
            };
            let started = StartedSubAgent {
                thread_id: row.get(2)?,
                description: row.get::<_, Option<String>>(3)?.unwrap_or_default(),
            };
            Ok((call, started))
        })?;
        rows.collect()
    })
    .unwrap_or_default()
}

/// Records a sub-agent finishing. Callers (`thread::run_sub_agent`,
/// `AcpBackend::run_task`) already guarantee the transcript's own last
/// message is whatever result they're about to hand back to their caller —
/// this only needs to flip `lifecycle` and stamp `finished_at`.
pub fn record_sub_agent_finished(db: &Db, id: &str, status: &str) {
    let conn = db.0.lock().unwrap();
    let lifecycle = if status == "error" {
        "failed"
    } else {
        "stopped"
    };
    let _ = conn.execute(
        "UPDATE threads SET lifecycle = ?1, finished_at = ?2 WHERE id = ?3",
        params![lifecycle, now(), id],
    );
}

/// Records a finished sub-agent running again, continued by its parent
/// (`message_sub_agent`).
pub fn record_sub_agent_resumed(db: &Db, id: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE threads SET lifecycle = 'running', finished_at = NULL WHERE id = ?1",
        params![id],
    );
}

/// Saves what sub-agent `id` runs on (`tools::sub_agent_tools::SavedRuntime`,
/// as JSON), so `message_sub_agent` can continue it after the app restarts.
pub fn save_sub_agent_runtime(db: &Db, id: &str, runtime: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE threads SET sub_agent_runtime = ?2 WHERE id = ?1 AND role = 'sub-agent'",
        params![id, runtime],
    );
}

/// `save_sub_agent_runtime`'s JSON for sub-agent `id`; `None` for one spawned
/// before AI Leash saved it.
pub fn get_sub_agent_runtime(db: &Db, id: &str) -> Option<String> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT sub_agent_runtime FROM threads WHERE id = ?1 AND role = 'sub-agent'",
        params![id],
        |row| row.get::<_, Option<String>>(0),
    )
    .ok()
    .flatten()
}

/// A sub-agent `interrupt_running_sub_agents` stopped.
#[derive(Debug, PartialEq)]
pub struct InterruptedSubAgent {
    pub id: String,
    pub owner_thread_id: String,
    pub description: String,
}

/// At startup: a sub-agent still `running` was cut off when the app quit
/// (no run outlives the process). Each is marked failed (`error`), finished
/// when it last wrote a message rather than now, with `result(id)` as its
/// last message, as a run that ends on an error leaves it. Returns them, so
/// their parents can be told.
pub fn interrupt_running_sub_agents(
    db: &Db,
    result: impl Fn(&str) -> String,
) -> Vec<InterruptedSubAgent> {
    let interrupted: Vec<(InterruptedSubAgent, String)> = {
        let conn = db.0.lock().unwrap();
        let rows = conn
            .prepare(
                "SELECT id, owner_thread_id, title, project_root FROM threads \
                 WHERE role = 'sub-agent' AND lifecycle = 'running' AND owner_thread_id IS NOT NULL",
            )
            .and_then(|mut stmt| {
                stmt.query_map([], |row| {
                    Ok((
                        InterruptedSubAgent {
                            id: row.get(0)?,
                            owner_thread_id: row.get(1)?,
                            description: row
                                .get::<_, Option<String>>(2)?
                                .unwrap_or_else(|| "Sub-agent".into()),
                        },
                        row.get::<_, String>(3)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()
            })
            .unwrap_or_default();
        let _ = conn.execute(
            "UPDATE threads SET lifecycle = 'failed', finished_at = COALESCE(
                 (SELECT MAX(m.created_at) FROM messages m WHERE m.thread_id = threads.id),
                 created_at)
             WHERE role = 'sub-agent' AND lifecycle = 'running' AND owner_thread_id IS NOT NULL",
            [],
        );
        rows
    };
    interrupted
        .into_iter()
        .map(|(sub, project_root)| {
            super::save_message(
                db,
                &sub.id,
                &project_root,
                &crate::thread::ChatMessage {
                    role: "assistant".into(),
                    content: result(&sub.id),
                    tool_calls: None,
                    attachments: Vec::new(),
                },
            );
            sub
        })
        .collect()
}

fn query_sub_agents(
    conn: &Connection,
    where_clause: &str,
    params: &[&dyn rusqlite::ToSql],
) -> Vec<SubAgentSummary> {
    let sql = format!(
        "SELECT c.id, c.owner_thread_id, c.title, c.lifecycle, c.created_at, c.finished_at, \
         c.model, c.effort, r.reset_at_ms, c.worktree_path \
         FROM threads c LEFT JOIN rate_limits r ON r.thread_id = c.id \
         {where_clause} ORDER BY c.created_at DESC"
    );
    let Ok(mut stmt) = conn.prepare(&sql) else {
        return vec![];
    };
    let rows = stmt.query_map(params, |row| {
        let lifecycle: String = row.get(3)?;
        Ok(SubAgentSummary {
            id: row.get(0)?,
            owner_thread_id: row.get::<_, Option<String>>(1)?.unwrap_or_default(),
            description: row.get::<_, Option<String>>(2)?.unwrap_or_default(),
            status: status_from_lifecycle(&lifecycle),
            started_at: row.get(4)?,
            finished_at: row.get(5)?,
            model: row.get::<_, Option<String>>(6)?.unwrap_or_default(),
            effort: row.get(7)?,
            // A limit left from before it was continued is cleared once its
            // next prompt goes out; until then it runs, not limited.
            rate_limit_reset_at: if lifecycle == "running" {
                None
            } else {
                row.get(8)?
            },
            checkout: row.get(9)?,
        })
    });
    match rows {
        Ok(iter) => iter.filter_map(Result::ok).collect(),
        Err(_) => vec![],
    }
}

pub fn list_sub_agents_for_parent(
    db: &Db,
    owner_thread_id: &str,
    limit: usize,
) -> Vec<SubAgentSummary> {
    let conn = db.reader();
    let mut items = query_sub_agents(
        &conn,
        "WHERE c.owner_thread_id = ?1 AND c.role = 'sub-agent'",
        params![owner_thread_id],
    );
    items.truncate(limit);
    items
}

/// One sub-agent by its own id, whoever spawned it: a thread mention's chip
/// names it and opens it in its parent (`get_sub_agent`). `None` if `id`
/// isn't a sub-agent.
pub fn get_sub_agent(db: &Db, id: &str) -> Option<SubAgentSummary> {
    let conn = db.reader();
    query_sub_agents(
        &conn,
        "WHERE c.id = ?1 AND c.role = 'sub-agent'",
        params![id],
    )
    .into_iter()
    .next()
}

/// `given` as the start of a thread's id: hex digits and dashes, at least six
/// of them. `None`: it isn't one.
pub(super) fn handle(given: &str) -> Option<String> {
    let is_handle = given.len() >= 6 && given.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    is_handle.then(|| given.to_ascii_lowercase())
}

/// The one sub-agent whose id starts with `handle` (hex digits and dashes,
/// at least six, as `@thread:` tokens and `list_threads` handles are), whoever
/// spawned it: an agent reply's `@thread:<handle>` chip names it
/// (`find_sub_agent`). `None` for anything else, no match, or a handle more
/// than one sub-agent's id starts with.
pub fn find_sub_agent_by_handle(db: &Db, given: &str) -> Option<SubAgentSummary> {
    let handle = handle(given)?;
    let conn = db.reader();
    let mut found = query_sub_agents(
        &conn,
        "WHERE substr(c.id, 1, length(?1)) = ?1 AND c.role = 'sub-agent'",
        params![handle],
    );
    (found.len() == 1).then(|| found.remove(0))
}

/// How many sub-agents are running under each thread that has any,
/// for the nav panel's "still working" status (`list_running_under_threads`).
pub fn running_sub_agent_counts(db: &Db) -> Vec<(String, usize)> {
    let conn = db.reader();
    let Ok(mut stmt) = conn.prepare(
        "SELECT owner_thread_id, COUNT(*) FROM threads \
         WHERE role = 'sub-agent' AND lifecycle = 'running' AND owner_thread_id IS NOT NULL \
         GROUP BY owner_thread_id",
    ) else {
        return vec![];
    };
    stmt.query_map([], |row| Ok((row.get(0)?, row.get::<_, i64>(1)? as usize)))
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

/// The thread that spawned sub-agent `id` — `None` if `id` isn't a
/// sub-agent.
pub fn sub_agent_parent(db: &Db, id: &str) -> Option<String> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT owner_thread_id FROM threads WHERE id = ?1 AND role = 'sub-agent'",
        params![id],
        |row| row.get::<_, Option<String>>(0),
    )
    .ok()
    .flatten()
}

/// Whether `id` is a sub-agent's thread.
pub fn is_sub_agent(db: &Db, id: &str) -> bool {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT 1 FROM threads WHERE id = ?1 AND role = 'sub-agent'",
        params![id],
        |_| Ok(()),
    )
    .is_ok()
}

/// Deletes one sub-agent and everything it owns (see
/// `threads::wipe_thread_and_sub_agents`). Intended for finished
/// (`done`/`error`) sub-agents only — the frontend's delete button only
/// offers this once a sub-agent is no longer `running`, since a still-running
/// one may still be writing messages for this id and would otherwise
/// resurrect a row right after this deletes it.
pub fn delete_sub_agent(db: &Db, id: &str) {
    let conn = db.0.lock().unwrap();
    wipe_thread_and_sub_agents(&conn, id);
}

/// Looks up `id` only if it was spawned by `owner_thread_id` — a
/// thread can never read another's sub-agent, even given its exact id.
/// `prompt` is the transcript's own first user message (empty in the brief
/// window between `record_sub_agent_started` and that message actually
/// landing — self-healing, nothing reads it that fast in practice).
pub fn get_sub_agent_for_parent(db: &Db, owner_thread_id: &str, id: &str) -> Option<SubAgentMeta> {
    let conn = db.0.lock().unwrap();
    let lifecycle: String = conn
        .query_row(
            "SELECT lifecycle FROM threads
             WHERE id = ?1 AND owner_thread_id = ?2 AND role = 'sub-agent'",
            params![id, owner_thread_id],
            |row| row.get(0),
        )
        .ok()?;
    let prompt: String = conn
        .query_row(
            "SELECT content FROM messages WHERE thread_id = ?1 AND role = 'user' \
             ORDER BY id ASC LIMIT 1",
            params![id],
            |row| row.get(0),
        )
        .unwrap_or_default();
    Some(SubAgentMeta {
        prompt,
        status: status_from_lifecycle(&lifecycle),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::save_message;
    use crate::thread::ChatMessage;

    fn temp_db() -> Db {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        Db::open(path)
    }

    fn push(db: &Db, thread_id: &str, role: &str, content: &str) {
        save_message(
            db,
            thread_id,
            "/proj",
            &ChatMessage {
                role: role.into(),
                content: content.into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
    }

    #[test]
    fn delete_sub_agent_drops_its_stored_acp_session() {
        use crate::db::{get_acp_agent_session_id, set_acp_agent_session_id, AgentSessionId};

        let db = temp_db();
        let sub = "sub-abc";
        record_sub_agent_started(&db, sub, "/proj", "d", "m", None);
        set_acp_agent_session_id(&db, sub, "claude-code", &AgentSessionId::new("sub-sess"));
        set_acp_agent_session_id(
            &db,
            "/proj",
            "claude-code",
            &AgentSessionId::new("parent-sess"),
        );

        delete_sub_agent(&db, sub);

        assert_eq!(get_acp_agent_session_id(&db, sub, "claude-code"), None);
        assert_eq!(
            get_acp_agent_session_id(&db, "/proj", "claude-code"),
            Some(AgentSessionId::new("parent-sess"))
        );
    }

    #[test]
    fn get_sub_agent_for_parent_never_returns_another_parents_sub_agent() {
        let db = temp_db();
        record_sub_agent_started(&db, "sub-1", "/proj-a", "d", "m", None);
        push(&db, "sub-1", "user", "the prompt");

        let meta = get_sub_agent_for_parent(&db, "/proj-a", "sub-1").expect("owned sub-agent");
        assert_eq!(meta.prompt, "the prompt");
        assert!(get_sub_agent_for_parent(&db, "/proj-b", "sub-1").is_none());
        assert!(get_sub_agent_for_parent(&db, "/proj-a", "sub-").is_none());
    }

    #[test]
    fn get_sub_agent_finds_one_by_its_own_id_only() {
        let db = temp_db();
        record_sub_agent_started(&db, "sub-1", "parent", "Check the tests", "m", None);
        push(&db, "parent", "user", "hi");

        let sub = get_sub_agent(&db, "sub-1").expect("a sub-agent");
        assert_eq!(
            (sub.owner_thread_id.as_str(), sub.description.as_str()),
            ("parent", "Check the tests")
        );
        assert_eq!(sub.status, "running");
        // Not a top-level thread, and not by a prefix.
        assert!(get_sub_agent(&db, "parent").is_none());
        assert!(get_sub_agent(&db, "sub-").is_none());
    }

    #[test]
    fn find_sub_agent_by_handle_takes_a_unique_prefix_only() {
        let db = temp_db();
        let a = "5ab5ab5a-6666-4000-8000-000000000000";
        let b = "5ab5ab5b-7777-4000-8000-000000000000";
        record_sub_agent_started(&db, a, "parent", "Check the tests", "m", None);
        record_sub_agent_started(&db, b, "parent", "Read the docs", "m", None);
        push(&db, "parent", "user", "hi");

        let found = |h: &str| find_sub_agent_by_handle(&db, h).map(|s| s.id);
        assert_eq!(found("5ab5ab5a").as_deref(), Some(a));
        assert_eq!(found("5AB5AB5B").as_deref(), Some(b));
        assert_eq!(found(a).as_deref(), Some(a));
        // Both start with it, it's too short, not a handle, or not a sub-agent.
        assert_eq!(found("5ab5ab5"), None);
        assert_eq!(found("5ab5a"), None);
        assert_eq!(found("5ab5ab%"), None);
        assert_eq!(found("parent"), None);
    }

    #[test]
    fn records_and_finishes_sub_agent_lifecycle() {
        let db = temp_db();
        record_sub_agent_started(
            &db,
            "sub-abc",
            "/proj",
            "count files",
            "llama3",
            Some("high"),
        );
        push(&db, "sub-abc", "user", "count the files");

        let running = list_sub_agents_for_parent(&db, "/proj", 50);
        assert_eq!(running.len(), 1);
        assert_eq!(running[0].status, "running");
        assert_eq!(running[0].description, "count files");
        assert!(running[0].finished_at.is_none());
        assert_eq!(running[0].model, "llama3");
        assert_eq!(running[0].effort.as_deref(), Some("high"));

        push(&db, "sub-abc", "assistant", "there are 3 files");
        record_sub_agent_finished(&db, "sub-abc", "done");

        let meta = get_sub_agent_for_parent(&db, "/proj", "sub-abc").expect("sub-agent exists");
        assert_eq!(meta.status, "done");
        assert_eq!(meta.prompt, "count the files");

        let finished = list_sub_agents_for_parent(&db, "/proj", 50);
        assert_eq!(finished[0].status, "done");
        assert!(finished[0].finished_at.is_some());
    }

    #[test]
    fn an_errored_sub_agent_reads_as_error() {
        let db = temp_db();
        record_sub_agent_started(&db, "sub-1", "/proj", "d", "m", None);
        record_sub_agent_finished(&db, "sub-1", "error");

        assert_eq!(
            list_sub_agents_for_parent(&db, "/proj", 50)[0].status,
            "error"
        );
        assert_eq!(
            get_sub_agent_for_parent(&db, "/proj", "sub-1")
                .unwrap()
                .status,
            "error"
        );
    }

    #[test]
    fn list_sub_agents_for_parent_stays_isolated_per_parent() {
        let db = temp_db();
        record_sub_agent_started(&db, "sub-1", "/proj-a", "task a", "llama3", None);
        record_sub_agent_started(&db, "sub-2", "/proj-b", "task b", "llama3", None);

        assert_eq!(list_sub_agents_for_parent(&db, "/proj-a", 50).len(), 1);
        assert_eq!(list_sub_agents_for_parent(&db, "/proj-b", 50).len(), 1);
    }

    #[test]
    fn running_sub_agents_are_counted_per_owner() {
        let db = temp_db();
        record_sub_agent_started(&db, "a1", "thread-a", "t", "m", None);
        record_sub_agent_started(&db, "a2", "thread-a", "t", "m", None);
        record_sub_agent_started(&db, "b1", "thread-b", "t", "m", None);
        record_sub_agent_finished(&db, "b1", "done");
        assert_eq!(
            running_sub_agent_counts(&db),
            vec![("thread-a".to_string(), 2)]
        );
    }

    #[test]
    fn saves_and_reads_back_a_sub_agents_runtime() {
        let db = temp_db();
        record_sub_agent_started(&db, "sub", "thread", "task", "m", None);
        assert_eq!(get_sub_agent_runtime(&db, "sub"), None);
        save_sub_agent_runtime(&db, "sub", r#"{"backendId":"claude-code"}"#);
        assert_eq!(
            get_sub_agent_runtime(&db, "sub").as_deref(),
            Some(r#"{"backendId":"claude-code"}"#)
        );
        // Only sub-agents carry one.
        save_sub_agent_runtime(&db, "thread", "{}");
        assert_eq!(get_sub_agent_runtime(&db, "thread"), None);
    }

    #[test]
    fn startup_marks_sub_agents_left_running_as_failed() {
        let db = temp_db();
        record_sub_agent_started(&db, "cut-off", "thread", "count files", "m", None);
        push(&db, "cut-off", "user", "count the files");
        record_sub_agent_started(&db, "finished", "thread", "other", "m", None);
        push(&db, "finished", "assistant", "3 files");
        record_sub_agent_finished(&db, "finished", "done");

        let interrupted =
            interrupt_running_sub_agents(&db, |id| format!("Error: {id} interrupted"));
        assert_eq!(
            interrupted,
            vec![InterruptedSubAgent {
                id: "cut-off".into(),
                owner_thread_id: "thread".into(),
                description: "count files".into(),
            }]
        );
        let meta = get_sub_agent_for_parent(&db, "thread", "cut-off").unwrap();
        assert_eq!(meta.status, "error");
        let messages = crate::db::load_messages(&db, "cut-off");
        let last = messages.last().unwrap();
        assert_eq!(
            (last.role.as_str(), last.content.as_str()),
            ("assistant", "Error: cut-off interrupted")
        );
        assert!(list_sub_agents_for_parent(&db, "thread", 50)
            .iter()
            .all(|s| s.finished_at.is_some()));
        assert_eq!(running_sub_agent_counts(&db), vec![]);
        // The finished one is left alone, and a second start finds nothing.
        assert_eq!(crate::db::load_messages(&db, "finished").len(), 1);
        assert_eq!(interrupt_running_sub_agents(&db, |_| String::new()), vec![]);
    }

    #[test]
    fn a_stopped_sub_agent_reports_its_pending_limit() {
        let db = temp_db();
        record_sub_agent_started(&db, "sub", "thread", "task", "llama3", None);
        let reset_at =
            |db: &Db| list_sub_agents_for_parent(db, "thread", 50)[0].rate_limit_reset_at;
        assert_eq!(reset_at(&db), None);

        crate::db::set_pending_rate_limit(&db, "sub", 1_000, "limit");
        // Still running: its turn hasn't ended on the limit yet.
        assert_eq!(reset_at(&db), None);
        record_sub_agent_finished(&db, "sub", "error");
        assert_eq!(reset_at(&db), Some(1_000));

        // Continued by its parent: running again, not limited.
        record_sub_agent_resumed(&db, "sub");
        assert_eq!(reset_at(&db), None);
        record_sub_agent_finished(&db, "sub", "done");
        crate::db::clear_pending_rate_limit(&db, "sub");
        assert_eq!(reset_at(&db), None);
    }
}
