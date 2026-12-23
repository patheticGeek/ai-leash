//! `paired_phones` table access: the phones that may connect to this
//! computer (`remote/`). A phone's token itself is never stored, only its
//! SHA-256: a token is 32 random bytes, so there is nothing to guess and no
//! need for a slow, salted hash.

use super::{now, Db};
use rusqlite::{params, OptionalExtension};

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS paired_phones (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        paired_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
    );
";

#[derive(Clone, Debug, PartialEq)]
pub struct PairedPhone {
    /// The phone's own random id, made on its first start.
    pub id: String,
    pub name: String,
    pub paired_at: i64,
    /// When it was last connected.
    pub last_seen_at: i64,
}

fn phone(row: &rusqlite::Row) -> rusqlite::Result<PairedPhone> {
    Ok(PairedPhone {
        id: row.get(0)?,
        name: row.get(1)?,
        paired_at: row.get(2)?,
        last_seen_at: row.get(3)?,
    })
}

/// Newest first.
pub fn list_phones(db: &Db) -> Vec<PairedPhone> {
    let conn = db.0.lock().unwrap();
    let Ok(mut stmt) = conn.prepare(
        "SELECT id, name, paired_at, last_seen_at FROM paired_phones
         ORDER BY paired_at DESC, id",
    ) else {
        return vec![];
    };
    stmt.query_map([], phone)
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

/// Pairs phone `id`, or pairs it again: its old token stops working.
pub fn save_phone(db: &Db, id: &str, name: &str, token_hash: &str) -> Result<(), String> {
    let conn = db.0.lock().unwrap();
    conn.execute(
        "INSERT INTO paired_phones (id, name, token_hash, paired_at, last_seen_at)
         VALUES (?1, ?2, ?3, ?4, ?4)
         ON CONFLICT(id) DO UPDATE SET
             name = ?2, token_hash = ?3, paired_at = ?4, last_seen_at = ?4",
        params![id, name, token_hash, now()],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// The phone whose token hashes to `token_hash`, if it's phone `id`'s.
pub fn phone_for_token(db: &Db, id: &str, token_hash: &str) -> Option<PairedPhone> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT id, name, paired_at, last_seen_at FROM paired_phones
         WHERE id = ?1 AND token_hash = ?2",
        params![id, token_hash],
        phone,
    )
    .optional()
    .ok()
    .flatten()
}

/// Phone `id` connected, and says it's called `name`.
pub fn touch_phone(db: &Db, id: &str, name: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE paired_phones SET last_seen_at = ?2, name = ?3 WHERE id = ?1",
        params![id, now(), name],
    );
}

/// Phone `id` was connected until now.
pub fn saw_phone(db: &Db, id: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE paired_phones SET last_seen_at = ?2 WHERE id = ?1",
        params![id, now()],
    );
}

/// As if every phone was last here at `at`.
#[cfg(test)]
pub fn set_last_seen(db: &Db, at: i64) {
    let conn = db.0.lock().unwrap();
    conn.execute("UPDATE paired_phones SET last_seen_at = ?1", params![at])
        .unwrap();
}

pub fn delete_phone(db: &Db, id: &str) -> Result<(), String> {
    let conn = db.0.lock().unwrap();
    conn.execute("DELETE FROM paired_phones WHERE id = ?1", params![id])
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_phone_is_known_by_its_latest_token_until_deleted() {
        let db = Db::open(
            crate::test_support::scratch_dir()
                .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4())),
        );
        save_phone(&db, "p1", "Pixel", "hash-1").unwrap();
        assert!(phone_for_token(&db, "p1", "hash-1").is_some());
        // Another phone can't use it, nor can this one use a made-up one.
        assert!(phone_for_token(&db, "p2", "hash-1").is_none());
        assert!(phone_for_token(&db, "p1", "nope").is_none());

        save_phone(&db, "p1", "Pixel 10", "hash-2").unwrap();
        assert!(phone_for_token(&db, "p1", "hash-1").is_none());
        assert_eq!(list_phones(&db).len(), 1);
        assert_eq!(list_phones(&db)[0].name, "Pixel 10");

        delete_phone(&db, "p1").unwrap();
        assert!(phone_for_token(&db, "p1", "hash-2").is_none());
        assert!(list_phones(&db).is_empty());
    }
}
