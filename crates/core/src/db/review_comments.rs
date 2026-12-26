//! `review_comments` table access: the comments left on a checkout's code that
//! wait to be sent to their thread's agent. Sending or deleting one drops its
//! row, as does deleting the thread. Its id is kept as long as the thread is, so
//! that a client that says it again, not having got the answer, doesn't bring it
//! back. `crate::review` serves them.

use super::Db;
use rusqlite::{params, Connection, ToSql, Transaction};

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
        created_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_review_comments_thread
        ON review_comments(thread_id, created_at_ms);
    CREATE TABLE IF NOT EXISTS gone_review_comments (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL
    );
";

#[derive(Clone, Debug, PartialEq)]
pub struct SavedComment {
    /// Made by the client it was written in, so saying it twice adds it once.
    pub id: String,
    /// A whole one: the thread can move to another checkout.
    pub path: String,
    /// From 1, the last one included, as they were when it was left.
    pub start_line: u32,
    pub end_line: u32,
    /// Those lines then, which it's found by once the file changes.
    pub snippet: String,
    pub body: String,
    /// On lines the change removed: the numbers are the old file's.
    pub is_removed: bool,
    pub created_at_ms: i64,
}

/// A thread's, in the order they were left.
pub fn list_review_comments(db: &Db, thread_id: &str) -> Vec<SavedComment> {
    let conn = db.reader();
    conn.prepare(
        "SELECT id, path, start_line, end_line, snippet, body, is_removed, created_at_ms
         FROM review_comments WHERE thread_id = ?1 ORDER BY created_at_ms, rowid",
    )
    .and_then(|mut stmt| {
        stmt.query_map(params![thread_id], |row| {
            Ok(SavedComment {
                id: row.get(0)?,
                path: row.get(1)?,
                start_line: row.get(2)?,
                end_line: row.get(3)?,
                snippet: row.get(4)?,
                body: row.get(5)?,
                is_removed: row.get(6)?,
                created_at_ms: row.get(7)?,
            })
        })?
        .collect()
    })
    .unwrap_or_default()
}

/// Nothing changes when there is one with its id, or was.
pub fn add_review_comment(db: &Db, thread_id: &str, comment: &SavedComment) -> Result<(), String> {
    let conn = db.0.lock().unwrap();
    conn.execute(
        "INSERT OR IGNORE INTO review_comments
         (id, thread_id, path, start_line, end_line, snippet, body, is_removed, created_at_ms)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
         WHERE NOT EXISTS (SELECT 1 FROM gone_review_comments WHERE id = ?1)",
        params![
            comment.id,
            thread_id,
            comment.path,
            comment.start_line,
            comment.end_line,
            comment.snippet,
            comment.body,
            comment.is_removed,
            comment.created_at_ms,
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

/// Deletes those of `ids` the thread has.
pub fn delete_review_comments(db: &Db, thread_id: &str, ids: &[String]) -> Result<(), String> {
    let mut conn = db.0.lock().unwrap();
    let mut delete = || {
        let tx = conn.transaction()?;
        for id in ids {
            let is_it = "thread_id = ?1 AND id = ?2";
            drop_where(&tx, is_it, params![thread_id, id])?;
        }
        tx.commit()
    };
    delete().map_err(|e: rusqlite::Error| e.to_string())
}

/// Takes `comments` out as part of a message that has them. Whether all are
/// there as they're in it; if not, `tx` mustn't be committed.
pub(super) fn take_review_comments(
    tx: &Transaction,
    thread_id: &str,
    comments: &[SavedComment],
) -> rusqlite::Result<bool> {
    for comment in comments {
        let is_it = "thread_id = ?1 AND id = ?2 AND body = ?3";
        if !drop_where(tx, is_it, params![thread_id, comment.id, comment.body])? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Whether there was one.
fn drop_where(tx: &Transaction, is_it: &str, params: &[&dyn ToSql]) -> rusqlite::Result<bool> {
    let keep = format!(
        "INSERT OR IGNORE INTO gone_review_comments (id, thread_id)
         SELECT id, thread_id FROM review_comments WHERE {is_it}"
    );
    tx.execute(&keep, params)?;
    let delete = format!("DELETE FROM review_comments WHERE {is_it}");
    Ok(tx.execute(&delete, params)? > 0)
}

pub(super) fn delete_thread_comments(conn: &Connection, thread_id: &str) {
    for table in ["review_comments", "gone_review_comments"] {
        let delete = format!("DELETE FROM {table} WHERE thread_id = ?1");
        let _ = conn.execute(&delete, params![thread_id]);
    }
}
