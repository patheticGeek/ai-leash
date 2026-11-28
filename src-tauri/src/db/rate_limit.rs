//! `rate_limits` table access — see `acp/rate_limit.rs`. One row per
//! conversation holds the usage limit its last prompt failed on (recorded
//! from the ACP error, not inferred from the transcript) together with the
//! user's answer to the auto-resume banner for that limit. `armed` is `NULL`
//! until they answer; recording a new limit resets it, so a later limit is
//! asked about afresh instead of inheriting a stale answer.
//!
//! A project chat's row can also stand in for a followed task chat's limit
//! on the same agent (the limit belongs to that agent's login, so one timer
//! runs, on the project chat): `via` names that task chat. Such a row isn't
//! ended by the project chat's own messages or turns, only by firing, by
//! the task chat's limit ending, or by the project chat hitting one itself.

use super::Db;
use rusqlite::params;

pub struct PendingRateLimit {
    pub reset_at_ms: i64,
    pub kind: Option<String>,
    pub message: String,
    /// `None` = not answered yet, `Some(true)` = auto-resume armed,
    /// `Some(false)` = declined.
    pub armed: Option<bool>,
    /// The followed task chat this row stands in for; `None` when the
    /// conversation hit the limit itself.
    pub via: Option<String>,
}

pub fn get_pending_rate_limit(db: &Db, conversation_id: &str) -> Option<PendingRateLimit> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT reset_at_ms, kind, message, armed, via FROM rate_limits WHERE conversation_id = ?1",
        params![conversation_id],
        |row| {
            Ok(PendingRateLimit {
                reset_at_ms: row.get(0)?,
                kind: row.get(1)?,
                message: row.get(2)?,
                armed: row.get(3)?,
                via: row.get(4)?,
            })
        },
    )
    .ok()
}

/// Records a freshly hit limit, replacing any earlier one and its answer.
/// `via` is the followed task chat it stands in for, if any.
pub fn set_pending_rate_limit(
    db: &Db,
    conversation_id: &str,
    reset_at_ms: i64,
    kind: Option<&str>,
    message: &str,
    via: Option<&str>,
) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "INSERT INTO rate_limits (conversation_id, reset_at_ms, kind, message, armed, via)
         VALUES (?1, ?2, ?3, ?4, NULL, ?5)
         ON CONFLICT(conversation_id) DO UPDATE
         SET reset_at_ms = ?2, kind = ?3, message = ?4, armed = NULL, via = ?5",
        params![conversation_id, reset_at_ms, kind, message, via],
    );
}

pub fn set_rate_limit_choice(db: &Db, conversation_id: &str, armed: bool) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE rate_limits SET armed = ?2 WHERE conversation_id = ?1",
        params![conversation_id, armed],
    );
}

/// The limit is over: it fired, or the conversation's own one ended.
pub fn clear_pending_rate_limit(db: &Db, conversation_id: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "DELETE FROM rate_limits WHERE conversation_id = ?1",
        params![conversation_id],
    );
}

/// A new message went out or a turn completed: ends the conversation's own
/// limit, not one it holds for a followed task chat. `true` if one ended.
pub fn clear_own_rate_limit(db: &Db, conversation_id: &str) -> bool {
    let conn = db.0.lock().unwrap();
    conn.execute(
        "DELETE FROM rate_limits WHERE conversation_id = ?1 AND via IS NULL",
        params![conversation_id],
    )
    .is_ok_and(|n| n > 0)
}

/// Drops whatever row stands in for `task_conversation_id`'s limit; the
/// conversations that held one.
pub fn clear_rate_limits_via(db: &Db, task_conversation_id: &str) -> Vec<String> {
    let conn = db.0.lock().unwrap();
    conn.prepare("DELETE FROM rate_limits WHERE via = ?1 RETURNING conversation_id")
        .and_then(|mut stmt| {
            stmt.query_map(params![task_conversation_id], |row| row.get(0))?
                .collect()
        })
        .unwrap_or_default()
}

pub fn armed_rate_limit_conversations(db: &Db) -> Vec<String> {
    let conn = db.0.lock().unwrap();
    conn.prepare("SELECT conversation_id FROM rate_limits WHERE armed = 1")
        .and_then(|mut stmt| stmt.query_map([], |row| row.get(0))?.collect())
        .unwrap_or_default()
}

/// Every conversation stopped on a limit of its own, with its reset time —
/// the board's and sidebar's "blocked on a limit" marks. Rows that stand
/// in for a task chat don't count: the task chat has its own.
pub fn own_rate_limits(db: &Db) -> Vec<(String, i64)> {
    let conn = db.0.lock().unwrap();
    conn.prepare("SELECT conversation_id, reset_at_ms FROM rate_limits WHERE via IS NULL")
        .and_then(|mut stmt| {
            stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect()
        })
        .unwrap_or_default()
}
