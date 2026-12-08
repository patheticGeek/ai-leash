//! `queued_messages` table access — the messages a user queued in a
//! conversation while its turn was running, sent one per turn by
//! `chat::queue`. Each row keeps the files attached to it and the agent,
//! model, effort and mode it was queued with, so it can be sent without the
//! chat being open, and after a restart. Order is `position`, lowest first
//! (ties by id); the head is the next to go.

use super::{now, Db};
use crate::attachments::Attachment;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS queued_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        text TEXT NOT NULL,
        attachments TEXT,
        backend_id TEXT NOT NULL,
        model TEXT NOT NULL,
        effort TEXT,
        agent_mode TEXT,
        error TEXT,
        created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_queued_messages_conversation
        ON queued_messages(conversation_id, position, id);
";

/// One queued message, as stored and as the frontend gets it.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QueuedMessage {
    pub id: i64,
    pub conversation_id: String,
    pub text: String,
    pub attachments: Vec<Attachment>,
    pub backend_id: String,
    pub model: String,
    pub effort: Option<String>,
    pub agent_mode: Option<String>,
    /// Why its last send failed — set when it was put back at the head.
    pub error: Option<String>,
}

/// What `enqueue` stores.
pub struct NewQueuedMessage<'a> {
    pub text: &'a str,
    pub attachments: &'a [Attachment],
    pub backend_id: &'a str,
    pub model: &'a str,
    pub effort: Option<&'a str>,
    pub agent_mode: Option<&'a str>,
}

const COLUMNS: &str =
    "id, conversation_id, text, attachments, backend_id, model, effort, agent_mode, error";

fn from_row(row: &rusqlite::Row) -> rusqlite::Result<QueuedMessage> {
    let attachments: Option<String> = row.get(3)?;
    Ok(QueuedMessage {
        id: row.get(0)?,
        conversation_id: row.get(1)?,
        text: row.get(2)?,
        attachments: attachments
            .and_then(|json| serde_json::from_str(&json).ok())
            .unwrap_or_default(),
        backend_id: row.get(4)?,
        model: row.get(5)?,
        effort: row.get(6)?,
        agent_mode: row.get(7)?,
        error: row.get(8)?,
    })
}

fn list_conn(conn: &Connection, conversation_id: &str) -> Vec<QueuedMessage> {
    conn.prepare(&format!(
        "SELECT {COLUMNS} FROM queued_messages WHERE conversation_id = ?1 ORDER BY position, id"
    ))
    .and_then(|mut stmt| {
        stmt.query_map(params![conversation_id], from_row)?
            .collect()
    })
    .unwrap_or_default()
}

fn edge_position(conn: &Connection, conversation_id: &str, max: bool) -> Option<i64> {
    let sql = if max {
        "SELECT max(position) FROM queued_messages WHERE conversation_id = ?1"
    } else {
        "SELECT min(position) FROM queued_messages WHERE conversation_id = ?1"
    };
    conn.query_row(sql, params![conversation_id], |row| row.get(0))
        .ok()
        .flatten()
}

fn conversation_of(conn: &Connection, id: i64) -> Option<String> {
    conn.query_row(
        "SELECT conversation_id FROM queued_messages WHERE id = ?1",
        params![id],
        |row| row.get(0),
    )
    .optional()
    .ok()
    .flatten()
}

/// `conversation_id`'s queue, head first.
pub fn list_queued_messages(db: &Db, conversation_id: &str) -> Vec<QueuedMessage> {
    list_conn(&db.0.lock().unwrap(), conversation_id)
}

/// Appends a message to the back of `conversation_id`'s queue.
pub fn enqueue_message(db: &Db, conversation_id: &str, message: NewQueuedMessage) -> i64 {
    let conn = db.0.lock().unwrap();
    let position = edge_position(&conn, conversation_id, true).map_or(0, |p| p + 1);
    let attachments = (!message.attachments.is_empty())
        .then(|| serde_json::to_string(message.attachments).ok())
        .flatten();
    let _ = conn.execute(
        "INSERT INTO queued_messages
         (conversation_id, position, text, attachments, backend_id, model, effort, agent_mode, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            conversation_id,
            position,
            message.text,
            attachments,
            message.backend_id,
            message.model,
            message.effort,
            message.agent_mode,
            now()
        ],
    );
    conn.last_insert_rowid()
}

/// Changes a queued message's text. Returns its conversation.
pub fn edit_queued_message(db: &Db, id: i64, text: &str) -> Option<String> {
    let conn = db.0.lock().unwrap();
    let conversation = conversation_of(&conn, id)?;
    let _ = conn.execute(
        "UPDATE queued_messages SET text = ?2 WHERE id = ?1",
        params![id, text],
    );
    Some(conversation)
}

/// Drops a queued message. Returns its conversation.
pub fn remove_queued_message(db: &Db, id: i64) -> Option<String> {
    let conn = db.0.lock().unwrap();
    let conversation = conversation_of(&conn, id)?;
    let _ = conn.execute("DELETE FROM queued_messages WHERE id = ?1", params![id]);
    Some(conversation)
}

/// Moves a queued message to `index` in its queue (0 = the head; past the
/// end = the back). Returns its conversation.
pub fn move_queued_message(db: &Db, id: i64, index: usize) -> Option<String> {
    let conn = db.0.lock().unwrap();
    let conversation = conversation_of(&conn, id)?;
    let mut ids: Vec<i64> = list_conn(&conn, &conversation)
        .into_iter()
        .map(|m| m.id)
        .filter(|&other| other != id)
        .collect();
    ids.insert(index.min(ids.len()), id);
    for (position, id) in ids.into_iter().enumerate() {
        let _ = conn.execute(
            "UPDATE queued_messages SET position = ?2 WHERE id = ?1",
            params![id, position as i64],
        );
    }
    Some(conversation)
}

/// Takes the head off `conversation_id`'s queue, in one step under the
/// connection lock — so a message can only ever be taken, and sent, once.
pub fn take_queued_message(db: &Db, conversation_id: &str) -> Option<QueuedMessage> {
    let conn = db.0.lock().unwrap();
    let head = list_conn(&conn, conversation_id).into_iter().next()?;
    let _ = conn.execute(
        "DELETE FROM queued_messages WHERE id = ?1",
        params![head.id],
    );
    Some(head)
}

/// Puts a message whose send failed back at the head of its queue, with
/// why.
pub fn requeue_at_head(db: &Db, message: &QueuedMessage, error: &str) {
    let conn = db.0.lock().unwrap();
    let position = edge_position(&conn, &message.conversation_id, false).map_or(0, |p| p - 1);
    let attachments = (!message.attachments.is_empty())
        .then(|| serde_json::to_string(&message.attachments).ok())
        .flatten();
    let _ = conn.execute(
        "INSERT INTO queued_messages
         (conversation_id, position, text, attachments, backend_id, model, effort, agent_mode, error, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            message.conversation_id,
            position,
            message.text,
            attachments,
            message.backend_id,
            message.model,
            message.effort,
            message.agent_mode,
            error,
            now()
        ],
    );
}

/// Every attachment a queued message still refers to — kept by the
/// attachment sweep (`crate::attachments::sweep`).
pub(super) fn queued_attachment_ids(conn: &Connection) -> Vec<String> {
    conn.prepare("SELECT attachments FROM queued_messages WHERE attachments IS NOT NULL")
        .and_then(|mut stmt| {
            stmt.query_map([], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()
        })
        .unwrap_or_default()
        .iter()
        .filter_map(|json| serde_json::from_str::<Vec<Attachment>>(json).ok())
        .flatten()
        .map(|a| a.id)
        .collect()
}

pub(super) fn delete_conversation_queue(conn: &Connection, conversation_id: &str) {
    let _ = conn.execute(
        "DELETE FROM queued_messages WHERE conversation_id = ?1",
        params![conversation_id],
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db() -> Db {
        let path = std::env::temp_dir().join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        Db::open(path)
    }

    fn queue(db: &Db, conversation: &str, text: &str) -> i64 {
        enqueue_message(
            db,
            conversation,
            NewQueuedMessage {
                text,
                attachments: &[],
                backend_id: "claude",
                model: "opus",
                effort: Some("high"),
                agent_mode: None,
            },
        )
    }

    fn texts(db: &Db, conversation: &str) -> Vec<String> {
        list_queued_messages(db, conversation)
            .into_iter()
            .map(|m| m.text)
            .collect()
    }

    #[test]
    fn queues_per_conversation_in_order_with_the_agent_it_was_queued_with() {
        let db = temp_db();
        queue(&db, "a", "one");
        queue(&db, "b", "other");
        queue(&db, "a", "two");
        assert_eq!(texts(&db, "a"), ["one", "two"]);
        assert_eq!(texts(&db, "b"), ["other"]);
        let head = &list_queued_messages(&db, "a")[0];
        assert_eq!(head.backend_id, "claude");
        assert_eq!(head.model, "opus");
        assert_eq!(head.effort.as_deref(), Some("high"));
    }

    #[test]
    fn takes_each_message_once_head_first() {
        let db = temp_db();
        queue(&db, "a", "one");
        queue(&db, "a", "two");
        assert_eq!(take_queued_message(&db, "a").unwrap().text, "one");
        assert_eq!(take_queued_message(&db, "a").unwrap().text, "two");
        assert!(take_queued_message(&db, "a").is_none());
    }

    #[test]
    fn edits_removes_and_moves() {
        let db = temp_db();
        let one = queue(&db, "a", "one");
        let two = queue(&db, "a", "two");
        let three = queue(&db, "a", "three");
        assert_eq!(edit_queued_message(&db, two, "TWO").as_deref(), Some("a"));
        assert_eq!(move_queued_message(&db, three, 0).as_deref(), Some("a"));
        assert_eq!(texts(&db, "a"), ["three", "one", "TWO"]);
        move_queued_message(&db, three, 99);
        assert_eq!(texts(&db, "a"), ["one", "TWO", "three"]);
        assert_eq!(remove_queued_message(&db, one).as_deref(), Some("a"));
        assert_eq!(texts(&db, "a"), ["TWO", "three"]);
        assert!(remove_queued_message(&db, one).is_none());
    }

    #[test]
    fn a_failed_send_goes_back_to_the_head_with_its_error() {
        let db = temp_db();
        queue(&db, "a", "one");
        queue(&db, "a", "two");
        let taken = take_queued_message(&db, "a").unwrap();
        requeue_at_head(&db, &taken, "agent is off");
        let queue = list_queued_messages(&db, "a");
        assert_eq!(queue[0].text, "one");
        assert_eq!(queue[0].error.as_deref(), Some("agent is off"));
        assert_eq!(queue[1].text, "two");
    }

    #[test]
    fn queued_attachments_count_as_referenced() {
        let db = temp_db();
        let attachment: Attachment = serde_json::from_value(serde_json::json!({
            "id": "11111111-1111-1111-1111-111111111111",
            "kind": "text",
            "name": "notes.txt",
            "mime": "text/plain",
            "size": 3,
            "originalPath": null,
            "storedPath": null,
        }))
        .unwrap();
        enqueue_message(
            &db,
            "a",
            NewQueuedMessage {
                text: "see file",
                attachments: std::slice::from_ref(&attachment),
                backend_id: "claude",
                model: "",
                effort: None,
                agent_mode: None,
            },
        );
        assert_eq!(
            list_queued_messages(&db, "a")[0].attachments,
            std::slice::from_ref(&attachment)
        );
        assert!(crate::db::referenced_attachment_ids(&db).contains(&attachment.id));
    }
}
