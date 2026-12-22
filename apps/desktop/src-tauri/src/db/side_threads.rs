//! Side threads: throwaway threads for a side question, opened from another
//! thread (the "main thread") and shown as a tab in its side panel. Like a
//! sub-agent, one is just a `threads` row: `role = 'side'`, hidden from
//! the nav panel, owned by its main thread (`owner_thread_id`) so deleting
//! the main thread deletes it too, and in the main thread's checkout. See
//! `docs/features/threads.md`, "Side threads".

use super::projects::project_id_for;
use super::{now, Db};
use rusqlite::params;

/// Where a side thread works: its main thread's project and checkout.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SideThreadCheckout {
    pub project_root: String,
    /// The main thread's worktree, or `None` for the project's main checkout.
    pub worktree_path: Option<String>,
}

/// Makes `id` a side thread of `main_id`, or confirms it already is one.
/// Writes the row up front (before any message), so ownership and the
/// hidden flag never depend on write order, the way `record_sub_agent_started`
/// does for a sub-agent. A new one starts in Ask, whatever the main thread
/// uses; an existing one keeps its own choice. `None` when `main_id` has no
/// row, or `id` is already some other thread.
pub fn ensure_side_thread(db: &Db, id: &str, main_id: &str) -> Option<SideThreadCheckout> {
    let conn = db.0.lock().unwrap();
    let (project_root, worktree_path): (String, Option<String>) = conn
        .query_row(
            "SELECT project_root, worktree_path FROM threads WHERE id = ?1",
            params![main_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok()?;
    let existing: Option<(Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT role, owner_thread_id FROM threads WHERE id = ?1",
            params![id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok();
    match existing {
        Some((Some(role), Some(owner))) if role == "side" && owner == main_id => {}
        Some(_) => return None,
        None => {
            let project_id = project_id_for(&conn, &project_root);
            conn.execute(
                "INSERT INTO threads
                 (id, project_root, project_id, worktree_path, created_at, updated_at,
                  owner_thread_id, hidden, role, permission_mode)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6, 1, 'side', 'ask')",
                params![id, project_root, project_id, worktree_path, now(), main_id],
            )
            .ok()?;
        }
    }
    Some(SideThreadCheckout {
        project_root,
        worktree_path,
    })
}

/// The main thread side thread `id` was opened from; `None` if `id` isn't a side
/// thread.
pub fn side_thread_main(db: &Db, id: &str) -> Option<String> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT owner_thread_id FROM threads WHERE id = ?1 AND role = 'side'",
        params![id],
        |row| row.get::<_, Option<String>>(0),
    )
    .ok()
    .flatten()
}

/// The side threads opened from `main_id`.
pub fn side_threads_of(db: &Db, main_id: &str) -> Vec<String> {
    let conn = db.0.lock().unwrap();
    let Ok(mut stmt) =
        conn.prepare("SELECT id FROM threads WHERE owner_thread_id = ?1 AND role = 'side'")
    else {
        return vec![];
    };
    stmt.query_map(params![main_id], |row| row.get(0))
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{
        clear_thread, delete_thread, get_thread, list_all_threads, list_mention_threads,
        load_messages, save_message, set_thread_worktree,
    };
    use crate::thread::ChatMessage;

    fn temp_db() -> Db {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        Db::open(path)
    }

    fn say(db: &Db, id: &str, text: &str) {
        let message = ChatMessage {
            role: "user".into(),
            content: text.into(),
            tool_calls: None,
            attachments: Vec::new(),
        };
        save_message(db, id, "/proj/demo", &message);
    }

    #[test]
    fn a_side_thread_is_hidden_owned_and_in_its_main_threads_checkout() {
        let db = temp_db();
        say(&db, "main", "hello");
        set_thread_worktree(&db, "main", "/proj/demo", Some("/proj/wt"));

        let checkout = ensure_side_thread(&db, "side", "main").unwrap();
        assert_eq!(
            checkout,
            SideThreadCheckout {
                project_root: "/proj/demo".into(),
                worktree_path: Some("/proj/wt".into()),
            }
        );
        let row = get_thread(&db, "side").unwrap();
        assert_eq!(row.role.as_deref(), Some("side"));
        assert_eq!(row.permission_mode.as_deref(), Some("ask"));
        assert_eq!(side_thread_main(&db, "side").as_deref(), Some("main"));
        assert_eq!(side_threads_of(&db, "main"), ["side"]);

        // Its messages keep it hidden.
        say(&db, "side", "quick question");
        let listed: Vec<String> = list_all_threads(&db).into_iter().map(|c| c.id).collect();
        assert_eq!(listed, ["main"]);

        // Opening it again is a no-op that gives the same checkout.
        assert_eq!(ensure_side_thread(&db, "side", "main"), Some(checkout));
    }

    #[test]
    fn refuses_a_missing_main_thread_or_another_threads_id() {
        let db = temp_db();
        assert_eq!(ensure_side_thread(&db, "side", "nowhere"), None);
        say(&db, "main", "hello");
        say(&db, "other", "hello");
        assert_eq!(ensure_side_thread(&db, "other", "main"), None);
        assert_eq!(side_thread_main(&db, "other"), None);
    }

    #[test]
    fn deleting_the_main_thread_deletes_it_but_clearing_keeps_it() {
        let db = temp_db();
        say(&db, "main", "hello");
        ensure_side_thread(&db, "side", "main").unwrap();
        say(&db, "side", "quick question");

        clear_thread(&db, "main");
        assert!(load_messages(&db, "main").is_empty());
        assert_eq!(load_messages(&db, "side").len(), 1);
        assert_eq!(side_thread_main(&db, "side").as_deref(), Some("main"));

        delete_thread(&db, "main");
        assert!(get_thread(&db, "side").is_none());
        assert!(load_messages(&db, "side").is_empty());
    }

    #[test]
    fn the_mention_picker_lists_its_projects_threads_and_its_own_side_threads() {
        let db = temp_db();
        say(&db, "main", "hello");
        say(&db, "sibling", "hello");
        let elsewhere = ChatMessage {
            role: "user".into(),
            content: "hi".into(),
            tool_calls: None,
            attachments: Vec::new(),
        };
        save_message(&db, "elsewhere", "/proj/other", &elsewhere);
        ensure_side_thread(&db, "mine", "main").unwrap();
        ensure_side_thread(&db, "theirs", "sibling").unwrap();

        let ids = |id: &str| {
            let mut ids: Vec<String> = list_mention_threads(&db, id)
                .into_iter()
                .map(|c| c.id)
                .collect();
            ids.sort();
            ids
        };
        assert_eq!(ids("main"), ["mine", "sibling"]);
        // A side thread has none of its own; it sees its project's threads.
        assert_eq!(ids("mine"), ["main", "sibling"]);
        assert_eq!(ids("elsewhere"), Vec::<String>::new());
    }
}
