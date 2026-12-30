//! `terminals` table access: the user's shells (`terminals.rs`), whoever opened
//! them. A row holds what a shell's screen showed, for after a restart, its
//! title, the name the user gave it, the folder it started in and the phone that
//! opened it. Keyed by the id its opener gave it, which a tab keeps across
//! restarts. Closing a shell deletes the row (`delete_terminal`). Action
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
        ended_at INTEGER,
        folder TEXT,
        name TEXT,
        number INTEGER,
        device_id TEXT
    );
";

/// What migration 36 adds to a table made before it.
pub(super) const SHARED_COLUMNS: [(&str, &str); 4] = [
    ("folder", "TEXT"),
    ("name", "TEXT"),
    ("number", "INTEGER"),
    ("device_id", "TEXT"),
];

/// What a shell gets back when it starts again over a saved row.
pub struct SavedTerminal {
    pub scrollback: Vec<u8>,
    pub title: Option<String>,
    pub name: Option<String>,
    pub number: Option<u32>,
    /// When its last shell ended (or the row was last written, if the app
    /// quit without recording an end).
    pub ended_at: i64,
}

pub fn load_terminal(db: &Db, id: &str) -> Option<SavedTerminal> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT scrollback, title, coalesce(ended_at, updated_at), name, number
         FROM terminals WHERE id = ?1",
        params![id],
        |r| {
            Ok(SavedTerminal {
                scrollback: r.get(0)?,
                title: r.get(1)?,
                ended_at: r.get(2)?,
                name: r.get(3)?,
                number: r.get(4)?,
            })
        },
    )
    .optional()
    .ok()
    .flatten()
}

/// A row without what it shows, to list it.
pub struct TerminalRow {
    pub id: String,
    pub thread_id: Option<String>,
    pub folder: Option<String>,
    pub title: Option<String>,
    pub name: Option<String>,
    pub number: Option<u32>,
    /// The phone it was opened on.
    pub device_id: Option<String>,
}

/// All of them, the first opened first.
pub fn list_terminals(db: &Db) -> Vec<TerminalRow> {
    let conn = db.0.lock().unwrap();
    let Ok(mut stmt) = conn.prepare(
        "SELECT id, thread_id, folder, title, name, number, device_id
         FROM terminals ORDER BY created_at, rowid",
    ) else {
        return Vec::new();
    };
    stmt.query_map([], |r| {
        Ok(TerminalRow {
            id: r.get(0)?,
            thread_id: r.get(1)?,
            folder: r.get(2)?,
            title: r.get(3)?,
            name: r.get(4)?,
            number: r.get(5)?,
            device_id: r.get(6)?,
        })
    })
    .map(|rows| rows.filter_map(Result::ok).collect())
    .unwrap_or_default()
}

/// The lowest number no terminal of `folder` has, but for `id`.
pub fn free_terminal_number(db: &Db, folder: &str, id: &str) -> u32 {
    let rows = list_terminals(db);
    let taken = |number: &u32| {
        rows.iter().any(|row| {
            row.id != id && row.number == Some(*number) && row.folder.as_deref() == Some(folder)
        })
    };
    (1..).find(|number| !taken(number)).unwrap_or(1)
}

/// The shell is in `folder` now and is number `number` there. Where it was
/// first opened, `device_id` is kept.
pub fn place_terminal(db: &Db, id: &str, folder: &str, number: u32, device_id: Option<&str>) {
    let conn = db.0.lock().unwrap();
    // `folder` is empty until the first time: who opens it then is who it's from.
    let _ = conn.execute(
        "UPDATE terminals SET device_id = CASE WHEN folder IS NULL THEN ?4 ELSE device_id END,
             folder = ?2, number = ?3
         WHERE id = ?1",
        params![id, folder, number, device_id],
    );
}

/// False: there's no such terminal.
pub fn set_terminal_name(db: &Db, id: &str, name: Option<&str>) -> bool {
    let conn = db.0.lock().unwrap();
    conn.execute(
        "UPDATE terminals SET name = ?2 WHERE id = ?1",
        params![id, name],
    )
    .is_ok_and(|changed| changed > 0)
}

/// A shell has started: creates its row, or marks an existing one live again
/// under the thread it's in now (`None`: the one it was in). The saved output
/// and title are left as they were.
pub fn start_terminal(db: &Db, id: &str, thread_id: Option<&str>) {
    let conn = db.0.lock().unwrap();
    let ts = now();
    let _ = conn.execute(
        "INSERT INTO terminals (id, thread_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?3)
         ON CONFLICT(id) DO UPDATE SET
             thread_id = coalesce(?2, thread_id), updated_at = ?3, ended_at = NULL",
        params![id, thread_id, ts],
    );
}

/// What a shell's screen shows (lines, not the raw stream). A row already
/// deleted (the shell was closed) stays deleted.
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

/// The user closed the shell: what's saved of it is gone for good.
/// False: there was no such terminal.
pub fn delete_terminal(db: &Db, id: &str) -> bool {
    let conn = db.0.lock().unwrap();
    conn.execute("DELETE FROM terminals WHERE id = ?1", params![id])
        .is_ok_and(|deleted| deleted > 0)
}

/// Drops the shells that can't come back, when the app starts: those of a
/// thread that isn't there, and those this computer opened for a new thread that
/// was never sent.
pub fn drop_orphan_terminals(db: &Db) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "DELETE FROM terminals
         WHERE (thread_id IS NOT NULL AND thread_id NOT IN (SELECT id FROM threads))
            OR (thread_id IS NULL AND device_id IS NULL AND folder IS NOT NULL)",
        [],
    );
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
    fn a_shell_keeps_who_opened_it_and_takes_a_free_number() {
        let db = temp_db();
        for (id, device) in [("a", None), ("b", Some("phone")), ("c", None)] {
            start_terminal(&db, id, None);
            let number = free_terminal_number(&db, "/p", id);
            place_terminal(&db, id, "/p", number, device);
        }
        // Started again by somebody else.
        place_terminal(&db, "b", "/p", 2, None);
        place_terminal(&db, "a", "/p", 1, Some("phone"));
        let rows = list_terminals(&db);
        let of = |row: &TerminalRow| (row.number, row.device_id.clone());
        assert_eq!(of(&rows[0]), (Some(1), None));
        assert_eq!(of(&rows[1]), (Some(2), Some("phone".into())));
        assert_eq!(of(&rows[2]), (Some(3), None));
        delete_terminal(&db, "b");
        assert_eq!(free_terminal_number(&db, "/p", "d"), 2);
        assert_eq!(free_terminal_number(&db, "/other", "d"), 1);
    }

    #[test]
    fn shells_that_cannot_come_back_are_dropped() {
        let db = temp_db();
        assert!(crate::db::create_thread(&db, "th", "", None));
        let rows = [
            ("of-thread", Some("th"), None),
            ("of-gone", Some("gone"), None),
            ("draft", None, None),
            ("phones", None, Some("phone")),
        ];
        for (id, thread, device) in rows {
            start_terminal(&db, id, thread);
            place_terminal(&db, id, "/p", 1, device);
        }
        // From before shells had a folder: its tab may still be there.
        start_terminal(&db, "old", None);
        drop_orphan_terminals(&db);
        let left: Vec<String> = list_terminals(&db).into_iter().map(|row| row.id).collect();
        assert_eq!(left, ["of-thread", "phones", "old"]);
    }
}
