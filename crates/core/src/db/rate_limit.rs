//! `rate_limits` table access — see `acp/rate_limit.rs`. One row per
//! thread holds the usage limit its last prompt failed on (recorded
//! from the ACP error, not inferred from the transcript) together with the
//! user's answer to the auto-resume banner for that limit. `armed` is `NULL`
//! until they answer; recording a new limit resets it, so a later limit is
//! asked about afresh instead of inheriting a stale answer.

use super::Db;
use rusqlite::params;

pub struct PendingRateLimit {
    pub reset_at_ms: i64,
    pub message: String,
    /// `None` = not answered yet, `Some(true)` = auto-resume armed,
    /// `Some(false)` = declined.
    pub armed: Option<bool>,
}

pub fn get_pending_rate_limit(db: &Db, thread_id: &str) -> Option<PendingRateLimit> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT reset_at_ms, message, armed FROM rate_limits WHERE thread_id = ?1",
        params![thread_id],
        |row| {
            Ok(PendingRateLimit {
                reset_at_ms: row.get(0)?,
                message: row.get(1)?,
                armed: row.get(2)?,
            })
        },
    )
    .ok()
}

/// Records a freshly hit limit, replacing any earlier one and its answer.
/// (The table's `kind` column, the agent's name for the limit's window, is
/// no longer read: the agent's `message` names the limit.)
pub fn set_pending_rate_limit(db: &Db, thread_id: &str, reset_at_ms: i64, message: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "INSERT INTO rate_limits (thread_id, reset_at_ms, kind, message, armed)
         VALUES (?1, ?2, NULL, ?3, NULL)
         ON CONFLICT(thread_id) DO UPDATE
         SET reset_at_ms = ?2, kind = NULL, message = ?3, armed = NULL",
        params![thread_id, reset_at_ms, message],
    );
}

pub fn set_rate_limit_choice(db: &Db, thread_id: &str, armed: bool) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE rate_limits SET armed = ?2 WHERE thread_id = ?1",
        params![thread_id, armed],
    );
}

/// The limit reset at `reset_at_ms` after all; the user's answer stays.
/// `false` when none is pending.
pub fn reset_rate_limit_early(db: &Db, thread_id: &str, reset_at_ms: i64) -> bool {
    let conn = db.0.lock().unwrap();
    conn.execute(
        "UPDATE rate_limits SET reset_at_ms = ?2 WHERE thread_id = ?1",
        params![thread_id, reset_at_ms],
    )
    .is_ok_and(|rows| rows > 0)
}

/// The threads with a pending limit, but for those the user declined to
/// resume.
pub fn limited_threads(db: &Db) -> Vec<String> {
    let conn = db.reader();
    conn.prepare("SELECT thread_id FROM rate_limits WHERE armed IS NOT 0")
        .and_then(|mut stmt| stmt.query_map([], |row| row.get(0))?.collect())
        .unwrap_or_default()
}

/// The threads whose limit resets after `now_ms`, but for those the user
/// declined to resume.
pub fn waiting_rate_limit_threads(db: &Db, now_ms: i64) -> Vec<String> {
    let conn = db.0.lock().unwrap();
    conn.prepare(
        "SELECT thread_id FROM rate_limits
         WHERE reset_at_ms > ?1 AND armed IS NOT 0 ORDER BY thread_id",
    )
    .and_then(|mut stmt| stmt.query_map(params![now_ms], |row| row.get(0))?.collect())
    .unwrap_or_default()
}

/// The limit is over: a new message went out or a turn completed.
pub fn clear_pending_rate_limit(db: &Db, thread_id: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "DELETE FROM rate_limits WHERE thread_id = ?1",
        params![thread_id],
    );
}

pub fn armed_rate_limit_threads(db: &Db) -> Vec<String> {
    let conn = db.0.lock().unwrap();
    conn.prepare("SELECT thread_id FROM rate_limits WHERE armed = 1")
        .and_then(|mut stmt| stmt.query_map([], |row| row.get(0))?.collect())
        .unwrap_or_default()
}
