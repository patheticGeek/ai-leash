//! `terminals` table access — each open interactive terminal tab's saved
//! output (an xterm snapshot its tab saves, see `lib/terminalSessions.ts`),
//! title and when its shell last ended. Keyed by the tab's own id (`terminal:<uuid>` in
//! `panelSlice.ts`), which the tab keeps across restarts, so after a restart
//! the tab finds its own row. Closing the tab deletes the row
//! (`delete_terminal`): a terminal the user closed isn't brought back. Action
//! terminals don't use this; they keep their last run's output in `run.rs`.

use super::{now, Db};
use rusqlite::{params, OptionalExtension};

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS terminals (
        id TEXT PRIMARY KEY,
        thread_id TEXT,
        title TEXT,
        scrollback BLOB NOT NULL DEFAULT x'',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        ended_at INTEGER
    );
";

/// What a terminal tab gets back when it reopens over a saved row.
pub struct SavedTerminal {
    pub scrollback: Vec<u8>,
    pub title: Option<String>,
    /// When its last shell ended (or the row was last written, if the app
    /// quit without recording an end).
    pub ended_at: i64,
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
/// one live again under the thread it's in now. The saved output and
/// title are left as they were.
pub fn start_terminal(db: &Db, id: &str, thread_id: Option<&str>) {
    let conn = db.0.lock().unwrap();
    let ts = now();
    let _ = conn.execute(
        "INSERT INTO terminals (id, thread_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?3)
         ON CONFLICT(id) DO UPDATE SET thread_id = ?2, updated_at = ?3, ended_at = NULL",
        params![id, thread_id, ts],
    );
}

/// A terminal's output as its tab's xterm serialized it (a snapshot of what
/// it shows, not the raw stream). A row already deleted (its tab was closed)
/// stays deleted.
pub fn save_terminal_output(db: &Db, id: &str, scrollback: &[u8]) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE terminals SET scrollback = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, scrollback, now()],
    );
}

/// Its shell ended (exited, killed, or the app quit).
pub fn end_terminal(db: &Db, id: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE terminals SET ended_at = ?2 WHERE id = ?1",
        params![id, now()],
    );
}

/// False: there's no such terminal.
pub fn set_terminal_title(db: &Db, id: &str, title: &str) -> bool {
    let conn = db.0.lock().unwrap();
    conn.execute(
        "UPDATE terminals SET title = ?2 WHERE id = ?1",
        params![id, title],
    )
    .is_ok_and(|changed| changed > 0)
}

/// The user closed the tab: its output is gone for good.
pub fn delete_terminal(db: &Db, id: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute("DELETE FROM terminals WHERE id = ?1", params![id]);
}

/// Drops every row except `keep` (the terminal tabs the app still has saved)
/// and `live` (shells running now) — rows whose tab can't come back, such as
/// a never-sent new thread's terminals.
pub fn prune_terminals(db: &Db, keep: &[String], live: &[String]) {
    let conn = db.0.lock().unwrap();
    let Ok(mut stmt) = conn.prepare("SELECT id FROM terminals") else {
        return;
    };
    let ids: Vec<String> = stmt
        .query_map([], |r| r.get(0))
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default();
    drop(stmt);
    for id in ids {
        if !keep.contains(&id) && !live.contains(&id) {
            let _ = conn.execute("DELETE FROM terminals WHERE id = ?1", params![id]);
        }
    }
}

/// A thread was deleted: its terminals go with it.
pub(super) fn delete_thread_terminals(conn: &rusqlite::Connection, thread_id: &str) {
    let _ = conn.execute(
        "DELETE FROM terminals WHERE thread_id = ?1",
        params![thread_id],
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db() -> Db {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        Db::open(path)
    }

    #[test]
    fn saves_and_restores_output_and_title() {
        let db = temp_db();
        assert!(load_terminal(&db, "t1").is_none());
        start_terminal(&db, "t1", Some("s1"));
        save_terminal_output(&db, "t1", b"hello\r\n");
        set_terminal_title(&db, "t1", "npm test");
        let saved = load_terminal(&db, "t1").unwrap();
        assert_eq!(saved.scrollback, b"hello\r\n");
        assert_eq!(saved.title.as_deref(), Some("npm test"));

        // Restarting keeps the output; a later write replaces it.
        start_terminal(&db, "t1", Some("s1"));
        assert_eq!(load_terminal(&db, "t1").unwrap().scrollback, b"hello\r\n");
        save_terminal_output(&db, "t1", b"more");
        end_terminal(&db, "t1");
        assert_eq!(load_terminal(&db, "t1").unwrap().scrollback, b"more");
    }

    #[test]
    fn a_closed_terminal_stays_gone() {
        let db = temp_db();
        start_terminal(&db, "t1", None);
        delete_terminal(&db, "t1");
        // The shell's last write lands after the close.
        save_terminal_output(&db, "t1", b"late");
        end_terminal(&db, "t1");
        assert!(load_terminal(&db, "t1").is_none());
    }

    #[test]
    fn prune_keeps_saved_tabs_and_live_shells() {
        let db = temp_db();
        for id in ["kept", "live", "orphan"] {
            start_terminal(&db, id, None);
        }
        prune_terminals(&db, &["kept".into()], &["live".into()]);
        assert!(load_terminal(&db, "kept").is_some());
        assert!(load_terminal(&db, "live").is_some());
        assert!(load_terminal(&db, "orphan").is_none());
    }
}
