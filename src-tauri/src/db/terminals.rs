//! `terminals` table access — each interactive terminal tab's saved state:
//! its scrollback (capped, see `terminals.rs`'s `SCROLLBACK_CAP`), title,
//! cwd, the command it was opened with, the last program seen running in it,
//! and when its last shell ended. Keyed by the tab's own id (`terminal:<uuid>`
//! in `panelSlice.ts`), which the tab keeps across restarts, so a restored tab
//! finds its own row. Action terminals don't use this; they keep their last
//! run's output in `run.rs`.
//!
//! `closed_at` is set when the user closes the tab on purpose; those rows are
//! the "Recent terminals" list (`list_closed_terminals`), trimmed to
//! `CLOSED_KEPT` per project. A row whose tab is still open has
//! `closed_at = NULL`.

use super::{now, Db};
use rusqlite::{params, OptionalExtension};
use serde::Serialize;

/// Closed terminals kept per project for "Recent terminals"; older ones go.
pub const CLOSED_KEPT: i64 = 20;

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS terminals (
        id TEXT PRIMARY KEY,
        project_root TEXT NOT NULL,
        session_id TEXT,
        title TEXT,
        cwd TEXT,
        command TEXT,
        last_command TEXT,
        scrollback BLOB NOT NULL DEFAULT x'',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        ended_at INTEGER,
        closed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_terminals_closed
        ON terminals(project_root, closed_at);
";

/// What a terminal tab gets back when it reopens over a saved row.
pub struct SavedTerminal {
    pub scrollback: Vec<u8>,
    pub title: Option<String>,
    /// When its last shell ended (or the row was last written, if the app
    /// quit without recording an end).
    pub ended_at: i64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ClosedTerminal {
    pub id: String,
    pub title: Option<String>,
    pub cwd: Option<String>,
    pub command: Option<String>,
    pub last_command: Option<String>,
    pub ended_at: Option<i64>,
    pub closed_at: i64,
}

pub fn load_terminal(db: &Db, id: &str) -> Option<SavedTerminal> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT scrollback, title, coalesce(ended_at, updated_at) FROM terminals WHERE id = ?1",
        params![id],
        |r| {
            Ok(SavedTerminal {
                scrollback: r.get(0)?,
                title: r.get(1)?,
                ended_at: r.get(2)?,
            })
        },
    )
    .optional()
    .ok()
    .flatten()
}

/// A shell has started in this tab: creates its row, or marks an existing
/// one live again (open, not ended) under the conversation it's in now.
/// The saved scrollback and title are left as they were.
pub fn start_terminal(
    db: &Db,
    id: &str,
    project_root: &str,
    session_id: Option<&str>,
    command: Option<&str>,
) {
    let conn = db.0.lock().unwrap();
    let ts = now();
    let _ = conn.execute(
        "INSERT INTO terminals (id, project_root, session_id, command, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT(id) DO UPDATE SET
            project_root = ?2, session_id = ?3, command = coalesce(?4, command),
            updated_at = ?5, ended_at = NULL, closed_at = NULL",
        params![id, project_root, session_id, command, ts],
    );
}

/// Periodic/final write of a live terminal's output and what it's doing.
/// `ended` also stamps `ended_at`. `None` fields keep their saved value.
/// A terminal with no conversation (a still-unsent new thread, whose tabs
/// aren't remembered) counts as closed once it ends, so it lands in Recent
/// terminals instead of being kept for a tab that won't come back; if its
/// tab does come back (the thread was sent meanwhile), `start_terminal`
/// reopens it.
pub fn save_terminal_output(
    db: &Db,
    id: &str,
    scrollback: &[u8],
    cwd: Option<&str>,
    last_command: Option<&str>,
    ended: bool,
) {
    let conn = db.0.lock().unwrap();
    let ts = now();
    let _ = conn.execute(
        "UPDATE terminals SET scrollback = ?2, cwd = coalesce(?3, cwd),
            last_command = coalesce(?4, last_command), updated_at = ?5,
            ended_at = CASE WHEN ?6 THEN ?5 ELSE ended_at END,
            closed_at = CASE WHEN ?6 AND session_id IS NULL THEN coalesce(closed_at, ?5)
                        ELSE closed_at END
         WHERE id = ?1",
        params![id, scrollback, cwd, last_command, ts, ended],
    );
    if ended {
        trim_closed(&conn, id);
    }
}

pub fn set_terminal_title(db: &Db, id: &str, title: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE terminals SET title = ?2 WHERE id = ?1",
        params![id, title],
    );
}

/// The user closed the tab: it moves to "Recent terminals", and the oldest
/// closed ones beyond `CLOSED_KEPT` in its project are dropped.
pub fn close_terminal(db: &Db, id: &str) {
    let conn = db.0.lock().unwrap();
    let ts = now();
    let _ = conn.execute(
        "UPDATE terminals SET closed_at = ?2, ended_at = coalesce(ended_at, ?2) WHERE id = ?1",
        params![id, ts],
    );
    trim_closed(&conn, id);
}

/// Drops the oldest closed terminals in `id`'s project beyond `CLOSED_KEPT`.
fn trim_closed(conn: &rusqlite::Connection, id: &str) {
    let _ = conn.execute(
        "DELETE FROM terminals WHERE closed_at IS NOT NULL
           AND project_root = (SELECT project_root FROM terminals WHERE id = ?1)
           AND id NOT IN (
             SELECT id FROM terminals WHERE closed_at IS NOT NULL
               AND project_root = (SELECT project_root FROM terminals WHERE id = ?1)
             ORDER BY closed_at DESC, updated_at DESC LIMIT ?2
           )",
        params![id, CLOSED_KEPT],
    );
}

pub fn list_closed_terminals(db: &Db, project_root: &str) -> Vec<ClosedTerminal> {
    let conn = db.0.lock().unwrap();
    let Ok(mut stmt) = conn.prepare(
        "SELECT id, title, cwd, command, last_command, ended_at, closed_at FROM terminals
         WHERE project_root = ?1 AND closed_at IS NOT NULL
         ORDER BY closed_at DESC, updated_at DESC",
    ) else {
        return Vec::new();
    };
    stmt.query_map(params![project_root], |r| {
        Ok(ClosedTerminal {
            id: r.get(0)?,
            title: r.get(1)?,
            cwd: r.get(2)?,
            command: r.get(3)?,
            last_command: r.get(4)?,
            ended_at: r.get(5)?,
            closed_at: r.get(6)?,
        })
    })
    .map(|rows| rows.filter_map(Result::ok).collect())
    .unwrap_or_default()
}

/// A conversation was deleted: its terminals go with it.
pub(super) fn delete_conversation_terminals(conn: &rusqlite::Connection, session_id: &str) {
    let _ = conn.execute(
        "DELETE FROM terminals WHERE session_id = ?1",
        params![session_id],
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db() -> Db {
        let path = std::env::temp_dir().join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        Db::open(path)
    }

    #[test]
    fn saves_and_restores_output_and_title() {
        let db = temp_db();
        assert!(load_terminal(&db, "t1").is_none());
        start_terminal(&db, "t1", "/proj", Some("s1"), Some("npm test"));
        save_terminal_output(
            &db,
            "t1",
            b"hello\r\n",
            Some("~/proj"),
            Some("npm test"),
            false,
        );
        set_terminal_title(&db, "t1", "npm test");
        let saved = load_terminal(&db, "t1").unwrap();
        assert_eq!(saved.scrollback, b"hello\r\n");
        assert_eq!(saved.title.as_deref(), Some("npm test"));

        // Restarting keeps the output; a later write replaces it.
        start_terminal(&db, "t1", "/proj", Some("s1"), None);
        assert_eq!(load_terminal(&db, "t1").unwrap().scrollback, b"hello\r\n");
        save_terminal_output(&db, "t1", b"more", None, None, true);
        assert_eq!(load_terminal(&db, "t1").unwrap().scrollback, b"more");
    }

    #[test]
    fn closed_terminals_are_listed_newest_first_and_trimmed() {
        let db = temp_db();
        for i in 0..(CLOSED_KEPT + 3) {
            let id = format!("t{i}");
            start_terminal(&db, &id, "/proj", None, None);
            {
                // Distinct close times without sleeping.
                let conn = db.0.lock().unwrap();
                conn.execute(
                    "UPDATE terminals SET updated_at = ?2 WHERE id = ?1",
                    params![id, i],
                )
                .unwrap();
            }
            close_terminal(&db, &id);
        }
        start_terminal(&db, "open", "/proj", None, None);
        start_terminal(&db, "other", "/elsewhere", None, None);
        close_terminal(&db, "other");

        let closed = list_closed_terminals(&db, "/proj");
        assert_eq!(closed.len() as i64, CLOSED_KEPT);
        assert_eq!(closed[0].id, format!("t{}", CLOSED_KEPT + 2));
        assert!(closed.iter().all(|t| t.id != "open"));

        // Reopening takes it out of the list.
        start_terminal(&db, &closed[0].id, "/proj", None, None);
        assert_eq!(
            list_closed_terminals(&db, "/proj").len() as i64,
            CLOSED_KEPT - 1
        );
    }
}
