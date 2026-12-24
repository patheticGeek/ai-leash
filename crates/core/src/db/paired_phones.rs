//! `paired_phones` table access: the phones that may connect to this
//! computer (`remote/`). Either of what a phone proves itself with, its id and
//! its token, is stored only as its SHA-256: both are random, so there is
//! nothing to guess and no need for a slow, salted hash.

use super::{now, Db};
use ai_leash_protocol::remote::{AccessLevel, RemoteAccess};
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

/// What the user lets each phone do, on a table migration 25 made without it.
/// The defaults are what a phone starts with.
pub(super) const ACCESS_COLUMNS: &[(&str, &str)] = &[
    ("access", "TEXT NOT NULL DEFAULT 'notify_and_answer'"),
    ("terminal_access", "INTEGER NOT NULL DEFAULT 0"),
];

const FULL: &str = "full";

#[derive(Clone, Debug, PartialEq)]
pub struct PairedPhone {
    /// The hash of what it names itself with.
    pub id: String,
    pub name: String,
    pub paired_at: i64,
    /// When it was last connected.
    pub last_seen_at: i64,
    pub access: RemoteAccess,
}

/// Anything but full control is the least there is.
fn access(level: &str, terminal: bool) -> RemoteAccess {
    if level != FULL {
        return RemoteAccess::default();
    }
    RemoteAccess {
        level: AccessLevel::Full,
        terminal,
    }
}

fn phone(row: &rusqlite::Row) -> rusqlite::Result<PairedPhone> {
    Ok(PairedPhone {
        id: row.get(0)?,
        name: row.get(1)?,
        paired_at: row.get(2)?,
        last_seen_at: row.get(3)?,
        access: access(&row.get::<_, String>(4)?, row.get(5)?),
    })
}

/// Newest first.
pub fn list_phones(db: &Db) -> Vec<PairedPhone> {
    let conn = db.0.lock().unwrap();
    let Ok(mut stmt) = conn.prepare(
        "SELECT id, name, paired_at, last_seen_at, access, terminal_access FROM paired_phones
         ORDER BY paired_at DESC, id",
    ) else {
        return vec![];
    };
    stmt.query_map([], phone)
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

/// None: phone `id` isn't paired.
pub fn phone_access(db: &Db, id: &str) -> Option<RemoteAccess> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT access, terminal_access FROM paired_phones WHERE id = ?1",
        params![id],
        |row| Ok(access(&row.get::<_, String>(0)?, row.get(1)?)),
    )
    .ok()
}

/// What phone `id` may do from now on. Less than full control also ends its
/// terminal access, so getting the one back doesn't bring back the other.
/// What was saved; None: it isn't paired.
pub fn set_phone_access(
    db: &Db,
    id: &str,
    wanted: RemoteAccess,
) -> Result<Option<RemoteAccess>, String> {
    let (level, saved) = match wanted.level {
        AccessLevel::Full => (FULL, access(FULL, wanted.terminal)),
        _ => ("notify_and_answer", RemoteAccess::default()),
    };
    let conn = db.0.lock().unwrap();
    conn.execute(
        "UPDATE paired_phones SET access = ?2, terminal_access = ?3 WHERE id = ?1",
        params![id, level, saved.terminal],
    )
    .map(|changed| (changed > 0).then_some(saved))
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
        "UPDATE paired_phones SET name = ?2, token_hash = ?3, last_seen_at = ?4 WHERE id = ?1",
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
        assert_eq!(list_phones(&db).len(), 1);
        assert_eq!(list_phones(&db)[0].name, "Pixel 10");

        // The token says who it is, also once it goes by another id.
        assert!(touch_phone(&db, "hash-2", "p1-new", "Pixel 10"));
        assert_eq!(list_phones(&db)[0].id, "p1-new");

        delete_phone(&db, "p1-new").unwrap();
        assert!(!touch_phone(&db, "hash-2", "p1-new", "Pixel 10"));
        assert_eq!(renew_phone(&db, "p1-new", "Pixel", "hash-4"), Ok(false));
        assert!(list_phones(&db).is_empty());
    }

    #[test]
    fn a_phone_can_do_the_least_until_the_user_says_more() {
        let db = Db::open(
            crate::test_support::scratch_dir()
                .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4())),
        );
        let least = RemoteAccess::default();
        let all = access(FULL, true);
        save_phone(&db, "p1", "Pixel", "hash-1").unwrap();
        save_phone(&db, "p2", "Tablet", "hash-2").unwrap();
        assert_eq!(phone_access(&db, "p1"), Some(least));
        assert_eq!(phone_access(&db, "gone"), None);

        assert_eq!(set_phone_access(&db, "p1", all), Ok(Some(all)));
        assert_eq!(set_phone_access(&db, "gone", all), Ok(None));
        assert_eq!(phone_access(&db, "p2"), Some(least));
        // It's the phone's, whatever id and token it goes by.
        assert!(touch_phone(&db, "hash-1", "p1-new", "Pixel"));
        renew_phone(&db, "p1-new", "Pixel", "hash-3").unwrap();
        let phones = list_phones(&db);
        let phone = phones.iter().find(|p| p.id == "p1-new").unwrap();
        assert_eq!(phone.access, all);

        // No terminals without full control, also not once that's back.
        let odd = RemoteAccess {
            terminal: true,
            ..least
        };
        assert_eq!(set_phone_access(&db, "p1-new", odd), Ok(Some(least)));
        set_phone_access(&db, "p1-new", access(FULL, false)).unwrap();
        assert_eq!(phone_access(&db, "p1-new"), Some(access(FULL, false)));

        // Paired anew, it starts over.
        delete_phone(&db, "p1-new").unwrap();
        save_phone(&db, "p1-new", "Pixel", "hash-4").unwrap();
        assert_eq!(phone_access(&db, "p1-new"), Some(least));
    }
}
