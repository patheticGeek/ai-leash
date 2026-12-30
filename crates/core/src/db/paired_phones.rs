//! `paired_phones` table access: the phones that may connect to this
//! computer (`remote/`). Either of what a phone proves itself with, its id and
//! its token, is stored only as its SHA-256: both are random, so there is
//! nothing to guess and no need for a slow, salted hash.

use super::{now, Db};
use ai_leash_protocol::remote::AccessLevel;
use rusqlite::params;

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS paired_phones (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        paired_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
    );
";

/// The column with what the user lets each phone do, on a table migration 25
/// made without it. The default is what a phone starts with.
pub(super) const ACCESS_COLUMN: (&str, &str) = ("access", "TEXT NOT NULL DEFAULT 'read'");

const READ: &str = "read";
const READ_WRITE: &str = "read_write";

#[derive(Clone, Debug, PartialEq)]
pub struct PairedPhone {
    /// The hash of what it names itself with.
    pub id: String,
    pub name: String,
    pub paired_at: i64,
    /// When it was last connected.
    pub last_seen_at: i64,
    pub access: AccessLevel,
}

fn phone(row: &rusqlite::Row) -> rusqlite::Result<PairedPhone> {
    Ok(PairedPhone {
        id: row.get(0)?,
        name: row.get(1)?,
        paired_at: row.get(2)?,
        last_seen_at: row.get(3)?,
        // Anything it doesn't know is the least there is.
        access: match row.get::<_, String>(4)?.as_str() {
            READ_WRITE => AccessLevel::ReadWrite,
            _ => AccessLevel::Read,
        },
    })
}

/// Newest first.
pub fn list_phones(db: &Db) -> Result<Vec<PairedPhone>, String> {
    let conn = db.0.lock().unwrap();
    let mut stmt = conn
        .prepare(
            "SELECT id, name, paired_at, last_seen_at, access
             FROM paired_phones ORDER BY paired_at DESC, id",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], phone).map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<_>>()
        .map_err(|e| e.to_string())
}

/// What phone `id` may do from now on. False: it isn't paired.
pub fn set_phone_access(db: &Db, id: &str, access: AccessLevel) -> Result<bool, String> {
    let access = match access {
        AccessLevel::ReadWrite => READ_WRITE,
        AccessLevel::Read | AccessLevel::Unknown => READ,
    };
    let conn = db.0.lock().unwrap();
    conn.execute(
        "UPDATE paired_phones SET access = ?2 WHERE id = ?1",
        params![id, access],
    )
    .map(|changed| changed > 0)
    .map_err(|e| e.to_string())
}

/// Pairs phone `id`, whom the user just allowed.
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

/// The phone with this token connected, and goes by `id` and `name` now.
/// False: there's no such phone.
pub fn touch_phone(db: &Db, token_hash: &str, id: &str, name: &str) -> bool {
    let conn = db.0.lock().unwrap();
    conn.execute(
        "UPDATE OR REPLACE paired_phones SET id = ?2, name = ?3, last_seen_at = ?4
         WHERE token_hash = ?1",
        params![token_hash, id, name, now()],
    )
    .is_ok_and(|changed| changed > 0)
}

/// Phone `id` gets a new token, and its old one stops working. False: it isn't
/// paired.
pub fn renew_phone(db: &Db, id: &str, name: &str, token_hash: &str) -> Result<bool, String> {
    let conn = db.0.lock().unwrap();
    conn.execute(
        "UPDATE paired_phones SET name = ?2, token_hash = ?3, last_seen_at = ?4
         WHERE id = ?1",
        params![id, name, token_hash, now()],
    )
    .map(|changed| changed > 0)
    .map_err(|e| e.to_string())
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

/// As if the database couldn't say which phones there are.
#[cfg(test)]
pub fn break_phones(db: &Db) {
    let conn = db.0.lock().unwrap();
    conn.execute_batch("ALTER TABLE paired_phones RENAME TO elsewhere")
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
        assert!(touch_phone(&db, "hash-1", "p1", "Pixel"));
        assert!(!touch_phone(&db, "nope", "p1", "Pixel"));

        assert_eq!(renew_phone(&db, "p1", "Pixel 10", "hash-2"), Ok(true));
        assert_eq!(renew_phone(&db, "p2", "Other", "hash-3"), Ok(false));
        assert!(!touch_phone(&db, "hash-1", "p1", "Pixel"));
        assert_eq!(list_phones(&db).unwrap().len(), 1);
        assert_eq!(list_phones(&db).unwrap()[0].name, "Pixel 10");

        // The token says who it is, also once it goes by another id.
        assert!(touch_phone(&db, "hash-2", "p1-new", "Pixel 10"));
        assert_eq!(list_phones(&db).unwrap()[0].id, "p1-new");

        delete_phone(&db, "p1-new").unwrap();
        assert!(!touch_phone(&db, "hash-2", "p1-new", "Pixel 10"));
        assert_eq!(renew_phone(&db, "p1-new", "Pixel", "hash-4"), Ok(false));
        assert!(list_phones(&db).unwrap().is_empty());
    }

    #[test]
    fn a_phone_can_do_the_least_until_the_user_says_more() {
        let db = Db::open(
            crate::test_support::scratch_dir()
                .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4())),
        );
        let access = |id: &str| {
            let mut phones = list_phones(&db).unwrap().into_iter();
            phones.find(|phone| phone.id == id).map(|p| p.access)
        };
        let (least, all) = (Some(AccessLevel::Read), Some(AccessLevel::ReadWrite));
        save_phone(&db, "p1", "Pixel", "hash-1").unwrap();
        save_phone(&db, "p2", "Tablet", "hash-2").unwrap();
        assert_eq!(access("p1"), least);

        let set = |id: &str, to| set_phone_access(&db, id, to);
        assert_eq!(set("p1", AccessLevel::ReadWrite), Ok(true));
        assert_eq!(set("gone", AccessLevel::ReadWrite), Ok(false));
        assert_eq!((access("p1"), access("p2")), (all, least));
        // It's the phone's, whatever id and token it goes by.
        assert!(touch_phone(&db, "hash-1", "p1-new", "Pixel"));
        renew_phone(&db, "p1-new", "Pixel", "hash-3").unwrap();
        assert_eq!(access("p1-new"), all);

        // A level this build doesn't know is the least.
        assert_eq!(set("p1-new", AccessLevel::Unknown), Ok(true));
        assert_eq!(access("p1-new"), least);

        // Paired anew, it starts over.
        set("p1-new", AccessLevel::ReadWrite).unwrap();
        delete_phone(&db, "p1-new").unwrap();
        save_phone(&db, "p1-new", "Pixel", "hash-4").unwrap();
        assert_eq!(access("p1-new"), least);
    }
}
