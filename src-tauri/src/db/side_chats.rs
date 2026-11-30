//! Side chats: throwaway chats for a side question, opened from another
//! chat (the "main chat") and shown as a tab in its side panel. Like a
//! sub-agent, one is just a `conversations` row: `role = 'side'`, hidden from
//! the sidebar, owned by its main chat (`owner_conversation_id`) so deleting
//! the main chat deletes it too, and in the main chat's checkout. See
//! `docs/features/agent-chat.md`, "Side chats".

use super::projects::ensure_project_connection;
use super::{now, Db};
use rusqlite::params;

/// Where a side chat works: its main chat's project and checkout.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SideChatCheckout {
    pub project_root: String,
    /// The main chat's worktree, or `None` for the project's main checkout.
    pub worktree_path: Option<String>,
}

/// Makes `id` a side chat of `main_id`, or confirms it already is one.
/// Writes the row up front (before any message), so ownership and the
/// hidden flag never depend on write order, the way `record_sub_agent_started`
/// does for a sub-agent. A new one starts in Ask, whatever the main chat
/// uses; an existing one keeps its own choice. `None` when `main_id` has no
/// row, or `id` is already some other conversation.
pub fn ensure_side_chat(db: &Db, id: &str, main_id: &str) -> Option<SideChatCheckout> {
    let conn = db.0.lock().unwrap();
    let (project_root, worktree_path): (String, Option<String>) = conn
        .query_row(
            "SELECT project_root, worktree_path FROM conversations WHERE id = ?1",
            params![main_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok()?;
    let existing: Option<(Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT role, owner_conversation_id FROM conversations WHERE id = ?1",
            params![id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok();
    match existing {
        Some((Some(role), Some(owner))) if role == "side" && owner == main_id => {}
        Some(_) => return None,
        None => {
            let project_id = ensure_project_connection(&conn, &project_root);
            conn.execute(
                "INSERT INTO conversations
                 (id, project_root, project_id, worktree_path, created_at, updated_at,
                  owner_conversation_id, hidden, role, permission_mode)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6, 1, 'side', 'ask')",
                params![id, project_root, project_id, worktree_path, now(), main_id],
            )
            .ok()?;
        }
    }
    Some(SideChatCheckout {
        project_root,
        worktree_path,
    })
}

/// The main chat side chat `id` was opened from; `None` if `id` isn't a side
/// chat.
pub fn side_chat_main(db: &Db, id: &str) -> Option<String> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT owner_conversation_id FROM conversations WHERE id = ?1 AND role = 'side'",
        params![id],
        |row| row.get::<_, Option<String>>(0),
    )
    .ok()
    .flatten()
}

/// The side chats opened from `main_id`.
pub fn side_chats_of(db: &Db, main_id: &str) -> Vec<String> {
    let conn = db.0.lock().unwrap();
    let Ok(mut stmt) = conn
        .prepare("SELECT id FROM conversations WHERE owner_conversation_id = ?1 AND role = 'side'")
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
    use crate::chat::ChatMessage;
    use crate::db::{
        clear_conversation, delete_conversation, get_conversation, list_all_conversations,
        load_messages, save_message, set_conversation_worktree,
    };

    fn temp_db() -> Db {
        let path = std::env::temp_dir().join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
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
    fn a_side_chat_is_hidden_owned_and_in_its_main_chats_checkout() {
        let db = temp_db();
        say(&db, "main", "hello");
        set_conversation_worktree(&db, "main", "/proj/demo", Some("/proj/wt"));

        let checkout = ensure_side_chat(&db, "side", "main").unwrap();
        assert_eq!(
            checkout,
            SideChatCheckout {
                project_root: "/proj/demo".into(),
                worktree_path: Some("/proj/wt".into()),
            }
        );
        let row = get_conversation(&db, "side").unwrap();
        assert_eq!(row.role.as_deref(), Some("side"));
        assert_eq!(row.permission_mode.as_deref(), Some("ask"));
        assert_eq!(side_chat_main(&db, "side").as_deref(), Some("main"));
        assert_eq!(side_chats_of(&db, "main"), ["side"]);

        // Its messages keep it hidden.
        say(&db, "side", "quick question");
        let listed: Vec<String> = list_all_conversations(&db)
            .into_iter()
            .map(|c| c.id)
            .collect();
        assert_eq!(listed, ["main"]);

        // Opening it again is a no-op that gives the same checkout.
        assert_eq!(ensure_side_chat(&db, "side", "main"), Some(checkout));
    }

    #[test]
    fn refuses_a_missing_main_chat_or_another_conversations_id() {
        let db = temp_db();
        assert_eq!(ensure_side_chat(&db, "side", "nowhere"), None);
        say(&db, "main", "hello");
        say(&db, "other", "hello");
        assert_eq!(ensure_side_chat(&db, "other", "main"), None);
        assert_eq!(side_chat_main(&db, "other"), None);
    }

    #[test]
    fn deleting_the_main_chat_deletes_it_but_clearing_keeps_it() {
        let db = temp_db();
        say(&db, "main", "hello");
        ensure_side_chat(&db, "side", "main").unwrap();
        say(&db, "side", "quick question");

        clear_conversation(&db, "main");
        assert!(load_messages(&db, "main").is_empty());
        assert_eq!(load_messages(&db, "side").len(), 1);
        assert_eq!(side_chat_main(&db, "side").as_deref(), Some("main"));

        delete_conversation(&db, "main");
        assert!(get_conversation(&db, "side").is_none());
        assert!(load_messages(&db, "side").is_empty());
    }
}
