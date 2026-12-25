//! `review_comments` table access: the comments left on a checkout's code
//! (the Diff tab, an open file, the phone's Diff) that wait to be sent to
//! their thread's agent. Sending or deleting one drops its row, as does
//! deleting the thread. `crate::review` is what the apps call.

use super::Db;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS review_comments (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        path TEXT NOT NULL,
        start_line INTEGER NOT NULL,
        end_line INTEGER NOT NULL,
        snippet TEXT NOT NULL,
        body TEXT NOT NULL,
        is_removed INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_review_comments_thread
        ON review_comments(thread_id, created_at);
";

/// `ReviewComment` in `packages/core/src/workspace/reviewComments.ts`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewComment {
    /// Made by the app it was written in, so saying it twice adds it once.
    pub id: String,
    /// Absolute.
    pub path: String,
    /// 1-based and inclusive, as they were when it was left.
    pub start_line: u32,
    pub end_line: u32,
    /// Those lines then, which it's found by once the file changes.
    pub snippet: String,
    pub body: String,
    /// On lines the change removed: the numbers are the old file's.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_removed: bool,
    /// Epoch milliseconds.
    pub created_at: i64,
}

/// A thread's, in the order they were left.
pub fn list_review_comments(db: &Db, thread_id: &str) -> Vec<ReviewComment> {
    let conn = db.reader();
    conn.prepare(
        "SELECT id, path, start_line, end_line, snippet, body, is_removed, created_at
         FROM review_comments WHERE thread_id = ?1 ORDER BY created_at, rowid",
    )
    .and_then(|mut stmt| {
        stmt.query_map(params![thread_id], |row| {
            Ok(ReviewComment {
                id: row.get(0)?,
                path: row.get(1)?,
                start_line: row.get(2)?,
                end_line: row.get(3)?,
                snippet: row.get(4)?,
                body: row.get(5)?,
                is_removed: row.get(6)?,
                created_at: row.get(7)?,
            })
        })?
        .collect()
    })
    .unwrap_or_default()
}

/// Nothing changes when there is one with its id.
pub fn add_review_comment(db: &Db, thread_id: &str, comment: &ReviewComment) -> Result<(), String> {
    let conn = db.0.lock().unwrap();
    conn.execute(
        "INSERT OR IGNORE INTO review_comments
         (id, thread_id, path, start_line, end_line, snippet, body, is_removed, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            comment.id,
            thread_id,
            comment.path,
            comment.start_line,
            comment.end_line,
            comment.snippet,
            comment.body,
            comment.is_removed,
            comment.created_at,
        ],
    )
    .map(drop)
    .map_err(|e| e.to_string())
}

/// Whether the thread (still) has it.
pub fn edit_review_comment(db: &Db, thread_id: &str, id: &str, body: &str) -> Result<bool, String> {
    let conn = db.0.lock().unwrap();
    conn.execute(
        "UPDATE review_comments SET body = ?3 WHERE thread_id = ?1 AND id = ?2",
        params![thread_id, id, body],
    )
    .map(|changed| changed > 0)
    .map_err(|e| e.to_string())
}

/// Those of `ids` the thread has.
pub fn delete_review_comments(db: &Db, thread_id: &str, ids: &[String]) -> Result<(), String> {
    let mut conn = db.0.lock().unwrap();
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    for id in ids {
        tx.execute(
            "DELETE FROM review_comments WHERE thread_id = ?1 AND id = ?2",
            params![thread_id, id],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

pub(super) fn delete_thread_comments(conn: &Connection, thread_id: &str) {
    let _ = conn.execute(
        "DELETE FROM review_comments WHERE thread_id = ?1",
        params![thread_id],
    );
}
