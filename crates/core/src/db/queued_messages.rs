//! `queued_messages` table access — the messages a user queued in a
//! thread while its turn was running, sent by
//! `thread::queue`. Each row keeps the files attached to it and the agent,
//! model, effort and mode it was queued with, so it can be sent without the
//! thread being open, and after a restart. Order is `position`, lowest first
//! (ties by id); the head is the next to go.

use super::review_comments::{take_review_comments, SavedComment};
use super::{now, Db};
use crate::attachments::Attachment;
use rusqlite::{params, Connection, OptionalExtension};

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS queued_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        thread_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        text TEXT NOT NULL,
        attachments TEXT,
        backend_id TEXT NOT NULL,
        model TEXT NOT NULL,
        effort TEXT,
        agent_mode TEXT,
        error TEXT,
        client_id TEXT,
        created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_queued_messages_thread
        ON queued_messages(thread_id, position, id);
";

/// One queued message, as stored.
#[derive(Clone, Debug, PartialEq)]
pub struct QueuedMessage {
    pub id: i64,
    /// The client's own id for it (`SendParams.client_id`).
    pub client_id: Option<String>,
    pub thread_id: String,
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
    pub client_id: Option<&'a str>,
    pub text: &'a str,
    pub attachments: &'a [Attachment],
    pub backend_id: &'a str,
    pub model: &'a str,
    pub effort: Option<&'a str>,
    pub agent_mode: Option<&'a str>,
    /// The review comments that `text` has. They go when it's stored.
    pub comments: &'a [SavedComment],
}

const COLUMNS: &str =
    "id, thread_id, text, attachments, backend_id, model, effort, agent_mode, error, \
     client_id";

fn from_row(row: &rusqlite::Row) -> rusqlite::Result<QueuedMessage> {
    let attachments: Option<String> = row.get(3)?;
    Ok(QueuedMessage {
        id: row.get(0)?,
        thread_id: row.get(1)?,
        text: row.get(2)?,
        attachments: attachments
            .and_then(|json| serde_json::from_str(&json).ok())
            .unwrap_or_default(),
        backend_id: row.get(4)?,
        model: row.get(5)?,
        effort: row.get(6)?,
        agent_mode: row.get(7)?,
        error: row.get(8)?,
        client_id: row.get(9)?,
    })
}

fn list_conn(conn: &Connection, thread_id: &str) -> Vec<QueuedMessage> {
    conn.prepare(&format!(
        "SELECT {COLUMNS} FROM queued_messages WHERE thread_id = ?1 ORDER BY position, id"
    ))
    .and_then(|mut stmt| stmt.query_map(params![thread_id], from_row)?.collect())
    .unwrap_or_default()
}

fn edge_position(conn: &Connection, thread_id: &str, max: bool) -> Option<i64> {
    let sql = if max {
        "SELECT max(position) FROM queued_messages WHERE thread_id = ?1"
    } else {
        "SELECT min(position) FROM queued_messages WHERE thread_id = ?1"
    };
    conn.query_row(sql, params![thread_id], |row| row.get(0))
        .ok()
        .flatten()
}

fn thread_of(conn: &Connection, id: i64) -> Option<String> {
    conn.query_row(
        "SELECT thread_id FROM queued_messages WHERE id = ?1",
        params![id],
        |row| row.get(0),
    )
    .optional()
    .ok()
    .flatten()
}

/// `thread_id`'s queue, head first.
pub fn list_queued_messages(db: &Db, thread_id: &str) -> Vec<QueuedMessage> {
    list_conn(&db.0.lock().unwrap(), thread_id)
}

/// Whether a client's message is in `thread_id` or its queue.
pub fn has_message_of_client(db: &Db, thread_id: &str, client_id: &str) -> bool {
    has_message_of(&db.0.lock().unwrap(), thread_id, client_id)
}

fn has_message_of(conn: &Connection, thread_id: &str, client_id: &str) -> bool {
    conn.query_row(
        "SELECT 1 FROM queued_messages WHERE thread_id = ?1 AND client_id = ?2
         UNION ALL SELECT 1 FROM messages WHERE thread_id = ?1 AND client_id = ?2
         UNION ALL SELECT 1 FROM messages, json_each(messages.joined_client_ids) AS joined
             WHERE messages.thread_id = ?1 AND joined.value = ?2",
        params![thread_id, client_id],
        |_| Ok(()),
    )
    .is_ok()
}

/// What came of `enqueue_message`.
#[derive(Debug, PartialEq)]
pub enum Enqueued {
    /// It has this id.
    Queued(i64),
    /// That client's message is there already.
    Known,
    /// Nothing is stored: a comment in it is gone, or says something else.
    Outdated,
}

/// Appends a message to the back of `thread_id`'s queue and takes its comments
/// out, both or neither. An error: it isn't saved.
pub fn enqueue_message(
    db: &Db,
    thread_id: &str,
    message: NewQueuedMessage,
) -> Result<Enqueued, String> {
    let mut conn = db.0.lock().unwrap();
    enqueue(&mut conn, thread_id, message).map_err(|e| e.to_string())
}

fn enqueue(
    conn: &mut Connection,
    thread_id: &str,
    message: NewQueuedMessage,
) -> rusqlite::Result<Enqueued> {
    // What isn't committed didn't happen.
    let tx = conn.transaction()?;
    let client_id = message.client_id;
    if client_id.is_some_and(|id| has_message_of(&tx, thread_id, id)) {
        return Ok(Enqueued::Known);
    }
    if !take_review_comments(&tx, thread_id, message.comments)? {
        return Ok(Enqueued::Outdated);
    }
    let position = edge_position(&tx, thread_id, true).map_or(0, |p| p + 1);
    let attachments = (!message.attachments.is_empty())
        .then(|| serde_json::to_string(message.attachments).ok())
        .flatten();
    tx.execute(
        "INSERT INTO queued_messages
         (thread_id, position, text, attachments, backend_id, model, effort, agent_mode, client_id,
          created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            thread_id,
            position,
            message.text,
            attachments,
            message.backend_id,
            message.model,
            message.effort,
            message.agent_mode,
            client_id,
            now()
        ],
    )?;
    let id = tx.last_insert_rowid();
    tx.commit()?;
    Ok(Enqueued::Queued(id))
}

/// Changes the text of a message in `thread_id`'s queue. Whether it's there.
pub fn edit_queued_message(db: &Db, thread_id: &str, id: i64, text: &str) -> bool {
    let edited = db.0.lock().unwrap().execute(
        "UPDATE queued_messages SET text = ?3 WHERE id = ?1 AND thread_id = ?2",
        params![id, thread_id, text],
    );
    edited.is_ok_and(|rows| rows > 0)
}

/// Drops a message from `thread_id`'s queue. Whether it was there.
pub fn remove_queued_message(db: &Db, thread_id: &str, id: i64) -> bool {
    let removed = db.0.lock().unwrap().execute(
        "DELETE FROM queued_messages WHERE id = ?1 AND thread_id = ?2",
        params![id, thread_id],
    );
    removed.is_ok_and(|rows| rows > 0)
}

/// Moves a queued message to `index` in its queue (0 = the head; past the
/// end = the back). Returns its thread.
pub fn move_queued_message(db: &Db, id: i64, index: usize) -> Option<String> {
    let conn = db.0.lock().unwrap();
    let thread = thread_of(&conn, id)?;
    let mut ids: Vec<i64> = list_conn(&conn, &thread)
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
    Some(thread)
}

/// Takes messages off the head of `thread_id`'s queue, as many as `count` says
/// of it, in one step under the connection lock — so a message can only ever be
/// taken, and sent, once.
pub fn take_queued_messages(
    db: &Db,
    thread_id: &str,
    count: impl FnOnce(&[QueuedMessage]) -> usize,
) -> Vec<QueuedMessage> {
    let conn = db.0.lock().unwrap();
    let mut queue = list_conn(&conn, thread_id);
    queue.truncate(count(&queue));
    for message in &queue {
        let _ = conn.execute(
            "DELETE FROM queued_messages WHERE id = ?1",
            params![message.id],
        );
    }
    queue
}

/// Puts messages whose send failed back at the head of their queue, in their
/// order, each with why.
pub fn requeue_at_head(db: &Db, messages: &[QueuedMessage], error: &str) {
    let conn = db.0.lock().unwrap();
    for message in messages.iter().rev() {
        requeue(&conn, message, error);
    }
}

fn requeue(conn: &Connection, message: &QueuedMessage, error: &str) {
    let position = edge_position(conn, &message.thread_id, false).map_or(0, |p| p - 1);
    let attachments = (!message.attachments.is_empty())
        .then(|| serde_json::to_string(&message.attachments).ok())
        .flatten();
    let _ = conn.execute(
        "INSERT INTO queued_messages
         (thread_id, position, text, attachments, backend_id, model, effort, agent_mode, error,
          client_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            message.thread_id,
            position,
            message.text,
            attachments,
            message.backend_id,
            message.model,
            message.effort,
            message.agent_mode,
            error,
            message.client_id,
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

pub(super) fn delete_thread_queue(conn: &Connection, thread_id: &str) {
    let _ = conn.execute(
        "DELETE FROM queued_messages WHERE thread_id = ?1",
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

    fn queue(db: &Db, thread: &str, text: &str) -> i64 {
        let queued = enqueue_message(
            db,
            thread,
            NewQueuedMessage {
                client_id: None,
                text,
                attachments: &[],
                backend_id: "claude",
                model: "opus",
                effort: Some("high"),
                agent_mode: None,
                comments: &[],
            },
        );
        match queued.unwrap() {
            Enqueued::Queued(id) => id,
            other => panic!("{other:?}"),
        }
    }

    fn take_head(db: &Db, thread: &str) -> Option<QueuedMessage> {
        take_queued_messages(db, thread, |queue| queue.len().min(1)).pop()
    }

    fn texts(db: &Db, thread: &str) -> Vec<String> {
        list_queued_messages(db, thread)
            .into_iter()
            .map(|m| m.text)
            .collect()
    }

    #[test]
    fn queues_per_thread_in_order_with_the_agent_it_was_queued_with() {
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
        assert_eq!(take_head(&db, "a").unwrap().text, "one");
        assert_eq!(take_head(&db, "a").unwrap().text, "two");
        assert!(take_head(&db, "a").is_none());
    }

    #[test]
    fn edits_removes_and_moves() {
        let db = temp_db();
        let one = queue(&db, "a", "one");
        let two = queue(&db, "a", "two");
        let three = queue(&db, "a", "three");
        assert!(edit_queued_message(&db, "a", two, "TWO"));
        assert!(!edit_queued_message(&db, "b", two, "not its thread"));
        assert_eq!(move_queued_message(&db, three, 0).as_deref(), Some("a"));
        assert_eq!(texts(&db, "a"), ["three", "one", "TWO"]);
        move_queued_message(&db, three, 99);
        assert_eq!(texts(&db, "a"), ["one", "TWO", "three"]);
        assert!(!remove_queued_message(&db, "b", one));
        assert!(remove_queued_message(&db, "a", one));
        assert_eq!(texts(&db, "a"), ["TWO", "three"]);
        assert!(!remove_queued_message(&db, "a", one));
    }

    #[test]
    fn a_failed_send_goes_back_to_the_head_with_its_error() {
        let db = temp_db();
        for text in ["one", "two", "three"] {
            queue(&db, "a", text);
        }
        let taken = take_queued_messages(&db, "a", |_| 2);
        assert_eq!(texts(&db, "a"), ["three"]);
        requeue_at_head(&db, &taken, "agent is off");
        assert_eq!(texts(&db, "a"), ["one", "two", "three"]);
        let queue = list_queued_messages(&db, "a");
        let errors = queue.iter().map(|m| m.error.as_deref());
        let off = Some("agent is off");
        assert_eq!(errors.collect::<Vec<_>>(), [off, off, None]);
    }

    #[test]
    fn one_that_cant_be_saved_is_an_error() {
        let db = temp_db();
        let comment = SavedComment {
            id: "r1".into(),
            path: "/code/a.ts".into(),
            start_line: 1,
            end_line: 1,
            snippet: "one".into(),
            body: "Why?".into(),
            is_removed: false,
            created_at_ms: 1,
        };
        crate::db::add_review_comment(&db, "a", &comment).unwrap();
        let drop = "DROP TABLE queued_messages";
        db.0.lock().unwrap().execute_batch(drop).unwrap();
        let message = NewQueuedMessage {
            client_id: Some("c1"),
            text: "one",
            attachments: &[],
            backend_id: "claude",
            model: "",
            effort: None,
            agent_mode: None,
            comments: std::slice::from_ref(&comment),
        };
        assert!(enqueue_message(&db, "a", message).is_err());
        // Its comments are still to be sent.
        assert_eq!(crate::db::list_review_comments(&db, "a"), [comment]);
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
                client_id: None,
                text: "see file",
                attachments: std::slice::from_ref(&attachment),
                backend_id: "claude",
                model: "",
                effort: None,
                agent_mode: None,
                comments: &[],
            },
        )
        .unwrap();
        assert_eq!(
            list_queued_messages(&db, "a")[0].attachments,
            std::slice::from_ref(&attachment)
        );
        assert!(crate::db::referenced_attachment_ids(&db).contains(&attachment.id));
    }
}
