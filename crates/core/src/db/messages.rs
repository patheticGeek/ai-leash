//! `messages` table access — save/stream/load a thread's individual
//! messages. Every write here also upserts the owning `threads` row
//! via `threads::upsert_thread`, since a message can't exist
//! without a thread row to point at.

use super::threads::upsert_thread;
use super::{now, Db};
use crate::attachments::Attachment;
use crate::thread::ChatMessage;
use crate::tools::ToolCall;
use rusqlite::params;
use serde::Serialize;
use std::time::{Duration, Instant};

pub(super) fn title_from_message(content: &str) -> Option<String> {
    let content = crate::mentions::strip_trailer(content);
    let normalized = content.split_whitespace().collect::<Vec<_>>().join(" ");
    let first_sentence = normalized
        .split_once(['.', '!', '?'])
        .map_or(normalized.as_str(), |(sentence, _)| sentence);
    let title = first_sentence.trim().trim_matches(['.', '!', '?']);
    if title.is_empty() {
        return None;
    }
    let mut title: String = title.chars().take(60).collect();
    if title.chars().count() == 60 {
        title.push('…');
    }
    Some(title)
}

/// A message as read back from disk, with its real send time attached (as
/// opposed to `ChatMessage`, which is only ever used for the live in-memory
/// history sent to Ollama and has no timestamp of its own).
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PersistedMessage {
    /// The row id: stable, unique across threads, and increasing in
    /// send order within one, so it is the message's identity for
    /// reconciling persisted history against live stream state.
    pub id: i64,
    pub role: String,
    pub content: String,
    pub tool_calls: Option<Vec<ToolCall>>,
    pub created_at: i64,
    pub duration_seconds: Option<i64>,
    /// The thread that sent this, when it came from another agent's
    /// thread rather than the user — see `board::messaging`.
    pub from_thread_id: Option<String>,
    /// Files attached to a user message, or images an ACP agent sent in an
    /// assistant one — see `crate::attachments`.
    pub attachments: Vec<Attachment>,
    /// The follow event an older board note recorded (`started`,
    /// `taken_over`, `handed_back`), shown as a compact row. Following is
    /// gone (`migrations::v14_started_by_project`); old transcripts keep
    /// these.
    pub notice: Option<String>,
    /// On a message that opened a turn (the user's, or a `turn_start`): what
    /// that turn added up to, when the agent reported it
    /// (`db::usage_ledger`).
    pub turn_report: Option<crate::thread::usage::TurnReport>,
}

/// Appends one message to `thread_id`'s history on disk. No-op for
/// `system` messages, which are rebuilt from AGENTS.md/memory every turn
/// rather than being real thread content (see `refresh_system_prompt`,
/// which never routes through here in the first place — this check just
/// guards direct callers).
pub fn save_message(db: &Db, thread_id: &str, project_root: &str, message: &ChatMessage) {
    save_message_from(db, thread_id, project_root, message, None);
}

/// `save_message`, recording which thread it came from.
pub fn save_message_from(
    db: &Db,
    thread_id: &str,
    project_root: &str,
    message: &ChatMessage,
    from_thread_id: Option<&str>,
) {
    save_message_with_notice(db, thread_id, project_root, message, from_thread_id, None);
}

/// `save_message_from`, tagged with a notice (see `PersistedMessage::notice`).
fn save_message_with_notice(
    db: &Db,
    thread_id: &str,
    project_root: &str,
    message: &ChatMessage,
    from_thread_id: Option<&str>,
    notice: Option<&str>,
) {
    if message.role == "system" {
        return;
    }
    let conn = db.0.lock().unwrap();
    let ts = now();
    if !upsert_thread(&conn, thread_id, project_root, ts) {
        return;
    }
    let tool_calls_json = message
        .tool_calls
        .as_ref()
        .map(|c| serde_json::to_string(c).unwrap_or_default());
    let attachments_json = (!message.attachments.is_empty())
        .then(|| serde_json::to_string(&message.attachments).unwrap_or_default());
    let _ = conn.execute(
        "INSERT INTO messages (thread_id, role, content, tool_calls, created_at, from_thread_id, attachments, notice) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![thread_id, message.role, message.content, tool_calls_json, ts, from_thread_id, attachments_json, notice],
    );
    if matches!(message.role.as_str(), "user" | "turn_start") {
        super::thread_turns::open_turn(&conn, thread_id, conn.last_insert_rowid());
    }
    if message.role == "user" && from_thread_id.is_none() {
        // A message that's only attachments is titled by its first one.
        let title = title_from_message(&message.content)
            .or_else(|| message.attachments.first().map(|a| a.name.clone()));
        if let Some(title) = title {
            let _ = conn.execute(
                "UPDATE threads SET title = ?1 WHERE id = ?2 AND title IS NULL",
                params![title, thread_id],
            );
        }
    }
}

/// Inserts a new message starting from empty content and returns its row id,
/// so a streaming turn can be persisted incrementally via
/// `update_streaming_message` as chunks arrive instead of only once the whole
/// turn finishes — an app crash mid-stream then loses at most whatever
/// arrived since the last flush, not the entire reply. Mirrors
/// `save_message`'s thread upsert so the row shows up under the same
/// `threads` bookkeeping.
pub fn start_streaming_message(db: &Db, thread_id: &str, project_root: &str, role: &str) -> i64 {
    let conn = db.0.lock().unwrap();
    let ts = now();
    if !upsert_thread(&conn, thread_id, project_root, ts) {
        // No row has this id, so what streams into it goes nowhere.
        return 0;
    }
    let _ = conn.execute(
        "INSERT INTO messages (thread_id, role, content, tool_calls, created_at) VALUES (?1, ?2, '', NULL, ?3)",
        params![thread_id, role, ts],
    );
    conn.last_insert_rowid()
}

/// Overwrites a streaming message's content in place — see
/// `start_streaming_message`. Deliberately the cheapest possible write (no
/// thread-row upsert, no tool_calls touched); streams call it through
/// `StreamingWrite`, which throttles it, rather than on every chunk.
pub fn update_streaming_message(db: &Db, message_id: i64, content: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE messages SET content = ?1 WHERE id = ?2",
        params![content, message_id],
    );
    // Cleared under the connection lock, so `load_messages` never pairs
    // this newer row with the older unsaved copy.
    db.1.lock().unwrap().remove(&message_id);
}

/// Sets a streaming message's attachments — the images an ACP agent sent
/// in its reply (`acp::events`).
pub fn set_message_attachments(db: &Db, message_id: i64, attachments: &[Attachment]) {
    let json =
        (!attachments.is_empty()).then(|| serde_json::to_string(attachments).unwrap_or_default());
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE messages SET attachments = ?1 WHERE id = ?2",
        params![json, message_id],
    );
}

/// How often a streaming message's content is written while it streams.
/// Every write rewrites the whole buffer and holds the global `Db` lock, so
/// one per chunk (dozens a second) is far more than durability needs; a
/// crash mid-stream loses at most this much of the reply.
pub const STREAMING_WRITE_INTERVAL: Duration = Duration::from_millis(500);

/// Throttles `update_streaming_message` for one streaming message: `update`
/// writes at most once per `STREAMING_WRITE_INTERVAL` (the first chunk right
/// away, so the row has content early) and otherwise just remembers that the
/// row is behind; `flush` writes whatever is still unwritten — called when
/// the segment closes, the turn ends, or it fails. A `None` message id (no
/// project root to persist under) makes both no-ops.
#[derive(Debug)]
pub struct StreamingWrite {
    message_id: Option<i64>,
    last_write: Option<Instant>,
    dirty: bool,
}

impl StreamingWrite {
    pub fn new(message_id: Option<i64>) -> Self {
        Self {
            message_id,
            last_write: None,
            dirty: false,
        }
    }

    /// `content` is the message's whole content so far, not the new chunk.
    pub fn update(&mut self, db: &Db, content: &str) {
        self.update_at(db, content, Instant::now());
    }

    fn update_at(&mut self, db: &Db, content: &str, now: Instant) {
        if self.message_id.is_none() {
            return;
        }
        let due = self
            .last_write
            .is_none_or(|last| now.duration_since(last) >= STREAMING_WRITE_INTERVAL);
        if due {
            self.write(db, content, now);
        } else {
            self.dirty = true;
            // Held for `load_messages` until the next write: the row can
            // otherwise sit behind for as long as the stream is quiet (the
            // rest of a reply in one chunk, then a long wait for the turn
            // to end), and a thread opened meanwhile would show only the start.
            if let Some(id) = self.message_id {
                db.1.lock().unwrap().insert(id, content.to_string());
            }
        }
    }

    pub fn flush(&mut self, db: &Db, content: &str) {
        if self.dirty {
            self.write(db, content, Instant::now());
        }
    }

    fn write(&mut self, db: &Db, content: &str, now: Instant) {
        if let Some(id) = self.message_id {
            update_streaming_message(db, id, content);
        }
        self.last_write = Some(now);
        self.dirty = false;
    }
}

/// Final write for a streamed message: content was already kept current by
/// `update_streaming_message` throughout, so this mainly attaches
/// `tool_calls` (never known until the turn is fully parsed) and makes sure
/// the last chunk landed even if the model's own "done" signal outraced it.
pub fn finish_streaming_message(
    db: &Db,
    message_id: i64,
    content: &str,
    tool_calls: &Option<Vec<ToolCall>>,
) {
    let conn = db.0.lock().unwrap();
    let tool_calls_json = tool_calls
        .as_ref()
        .map(|c| serde_json::to_string(c).unwrap_or_default());
    let _ = conn.execute(
        "UPDATE messages SET content = ?1, tool_calls = ?2 WHERE id = ?3",
        params![content, tool_calls_json, message_id],
    );
    db.1.lock().unwrap().remove(&message_id);
}

/// Patches a persisted tool call in place with what a later ACP
/// `tool_call_update` said about it (`thread::events::ToolCallUpdateEvent`:
/// a proper title, its input, kind or locations). `persist_tool_call` (in
/// `acp/events.rs`) writes whatever the call opened with; without this a
/// reload would rebuild the entry from that.
pub fn update_tool_call(
    db: &Db,
    thread_id: &str,
    update: &crate::thread::events::ToolCallUpdateEvent,
) {
    let call_id = update.id.as_str();
    let conn = db.0.lock().unwrap();
    let like_pattern = format!("%\"id\":\"{call_id}\"%");
    let row: Option<(i64, String)> = conn
        .prepare("SELECT id, tool_calls FROM messages WHERE thread_id = ?1 AND tool_calls LIKE ?2 ORDER BY id DESC LIMIT 1")
        .and_then(|mut stmt| stmt.query_row(params![thread_id, like_pattern], |row| Ok((row.get(0)?, row.get(1)?))))
        .ok();
    let Some((id, tool_calls_json)) = row else {
        return;
    };
    let Ok(mut calls) = serde_json::from_str::<Vec<ToolCall>>(&tool_calls_json) else {
        return;
    };
    for call in &mut calls {
        if call.id.as_deref() == Some(call_id) {
            if let Some(name) = &update.name {
                call.function.name = name.clone();
            }
            if let Some(arguments) = &update.arguments {
                call.function.arguments = arguments.clone();
            }
            if let Some(kind) = &update.kind {
                call.kind = Some(kind.clone());
            }
            if let Some(locations) = &update.locations {
                call.locations = locations.clone();
            }
        }
    }
    if let Ok(updated_json) = serde_json::to_string(&calls) {
        let _ = conn.execute(
            "UPDATE messages SET tool_calls = ?1 WHERE id = ?2",
            params![updated_json, id],
        );
    }
}

/// `thread_id`'s latest row of `role`, with its content, when it belongs
/// to the turn about to run or running now: at most one turn has opened
/// since (the user's message or a `turn_start`), and none up to `end` (a
/// message id the caller knows came before that turn) when given.
pub fn latest_row_since_turn(
    db: &Db,
    thread_id: &str,
    role: &str,
    end: Option<i64>,
) -> Option<(i64, String)> {
    let conn = db.0.lock().unwrap();
    let (id, content): (i64, String) = conn
        .query_row(
            "SELECT id, content FROM messages WHERE thread_id = ?1 AND role = ?2
             ORDER BY id DESC LIMIT 1",
            params![thread_id, role],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .ok()?;
    let openers = |until: i64| -> Option<i64> {
        conn.query_row(
            "SELECT count(*) FROM messages
             WHERE thread_id = ?1 AND id > ?2 AND id <= ?3 AND role IN ('user', 'turn_start')",
            params![thread_id, id, until],
            |r| r.get(0),
        )
        .ok()
    };
    let belongs = openers(i64::MAX)? <= 1 && end.map_or(Some(0), openers)? == 0;
    belongs.then_some((id, content))
}

/// Deletes one message row (an ACP plan the agent removed in the turn
/// that wrote it, see `acp/events.rs`'s `persist_plan`).
pub fn delete_message(db: &Db, message_id: i64) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute("DELETE FROM messages WHERE id = ?1", params![message_id]);
    db.1.lock().unwrap().remove(&message_id);
}

/// Loads a thread's full history, oldest first, timestamps attached —
/// used both to re-seed `thread_messages` (so the thread can continue)
/// and, as-is, for the frontend to render.
pub fn load_messages(db: &Db, thread_id: &str) -> Vec<PersistedMessage> {
    // Streaming text not yet written (see `Db`'s second field), taken
    // before the read-only connection (lock order: unsaved → reader). The
    // writer commits a row before clearing its entry here, so a row may be
    // newer than its entry but never the reverse: whichever is longer
    // (both are the whole reply so far) is current.
    let unsaved = db.1.lock().unwrap();
    let conn = db.reader();
    let mut stmt = match conn.prepare(
        "SELECT id, role, content, tool_calls, created_at, duration_seconds, from_thread_id, attachments, notice FROM messages WHERE thread_id = ?1 ORDER BY id ASC",
    ) {
        Ok(s) => s,
        Err(_) => return vec![],
    };
    let rows = stmt.query_map(params![thread_id], |row| {
        let id: i64 = row.get(0)?;
        let role: String = row.get(1)?;
        let content: String = row.get(2)?;
        let tool_calls_json: Option<String> = row.get(3)?;
        let created_at: i64 = row.get(4)?;
        let duration_seconds: Option<i64> = row.get(5)?;
        let from_thread_id: Option<String> = row.get(6)?;
        let attachments_json: Option<String> = row.get(7)?;
        let notice: Option<String> = row.get(8)?;
        let tool_calls =
            tool_calls_json.and_then(|s| serde_json::from_str::<Vec<ToolCall>>(&s).ok());
        let attachments = attachments_json
            .and_then(|s| serde_json::from_str::<Vec<Attachment>>(&s).ok())
            .unwrap_or_default();
        Ok(PersistedMessage {
            id,
            role,
            content,
            tool_calls,
            created_at,
            duration_seconds,
            from_thread_id,
            attachments,
            notice,
            turn_report: None,
        })
    });
    let Ok(iter) = rows else { return vec![] };
    let mut reports = super::usage_ledger::turn_reports(&conn, thread_id);
    // The model that replied rides on the turn's report (one with only
    // that when the agent reported no usage).
    for (turn_id, model) in super::thread_turns::turn_models(&conn, thread_id) {
        reports.entry(turn_id).or_default().model = Some(model);
    }
    iter.filter_map(Result::ok)
        .map(|mut m| {
            if let Some(content) = unsaved.get(&m.id).filter(|c| c.len() > m.content.len()) {
                m.content.clone_from(content);
            }
            m.turn_report = reports.remove(&m.id);
            m
        })
        .collect()
}

/// Every attachment id any message (queued or a draft, too) still references — what
/// `attachments::sweep` must keep.
pub fn referenced_attachment_ids(db: &Db) -> std::collections::HashSet<String> {
    let conn = db.0.lock().unwrap();
    let Ok(mut stmt) =
        conn.prepare("SELECT attachments FROM messages WHERE attachments IS NOT NULL")
    else {
        return Default::default();
    };
    let rows: Vec<String> = stmt
        .query_map([], |row| row.get(0))
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default();
    rows.iter()
        .filter_map(|json| serde_json::from_str::<Vec<Attachment>>(json).ok())
        .flatten()
        .map(|a| a.id)
        // A queued message's files aren't on a message yet, but are still
        // wanted (#122).
        .chain(super::queued_messages::queued_attachment_ids(&conn))
        .chain(super::drafts::draft_attachment_ids(&conn))
        .collect()
}

/// How many messages in a row other agents have sent `thread_id`
/// since a person last wrote in it — the ping-pong guard in
/// `board::messaging`. Notes (`event` rows) and the agent's own replies
/// don't break the run; a typed message does.
pub fn consecutive_agent_messages(db: &Db, thread_id: &str) -> usize {
    let conn = db.0.lock().unwrap();
    let Ok(mut stmt) = conn.prepare(
        "SELECT from_thread_id FROM messages
         WHERE thread_id = ?1 AND role = 'user' ORDER BY id DESC",
    ) else {
        return 0;
    };
    let froms: Vec<Option<String>> = stmt
        .query_map(params![thread_id], |row| row.get(0))
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default();
    froms.iter().take_while(|from| from.is_some()).count()
}

/// Records how long a turn took to produce its final assistant reply —
/// called once a turn finishes, from the frontend's own timer (`ThreadView`'s
/// "Worked for" clock starts at the agent's first visible output, which the
/// backend has no notion of), so this can't just be folded into
/// `finish_streaming_message`. Targets the thread's most recent
/// assistant row rather than a specific message id since that's all the
/// frontend's timer is keyed to as well (see `messagesToEntries`/`ThreadView`
/// scanning `entries` backward for the latest assistant text entry).
///
/// Only a row after the latest `turn_start` (a turn the agent started on its
/// own, `acp::events::push_turn_start`): such a turn that wrote no reply
/// mustn't overwrite the time of the turn before it.
pub fn set_message_duration(db: &Db, thread_id: &str, seconds: i64) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE messages SET duration_seconds = ?1 WHERE id = (
            SELECT id FROM messages WHERE thread_id = ?2 AND role = 'assistant'
              AND id > COALESCE((SELECT MAX(id) FROM messages
                                 WHERE thread_id = ?2 AND role = 'turn_start'), 0)
            ORDER BY id DESC LIMIT 1
        )",
        params![seconds, thread_id],
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::ToolCallFunction;

    fn temp_db() -> Db {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        Db::open(path)
    }

    fn message(role: &str, content: &str) -> ChatMessage {
        ChatMessage {
            role: role.into(),
            content: content.into(),
            tool_calls: None,
            attachments: Vec::new(),
        }
    }

    fn content_of(db: &Db, id: i64) -> String {
        db.0.lock()
            .unwrap()
            .query_row("SELECT content FROM messages WHERE id = ?1", [id], |r| {
                r.get(0)
            })
            .unwrap()
    }

    #[test]
    fn load_messages_shows_streaming_text_the_throttle_has_not_written() {
        let db = temp_db();
        let id = start_streaming_message(&db, "c", "/p", "assistant");
        let mut write = StreamingWrite::new(Some(id));
        let t0 = Instant::now();
        let loaded = |db: &Db| load_messages(db, "c")[0].content.clone();

        write.update_at(&db, "Both", t0);
        write.update_at(&db, "Both parts are done.", t0 + Duration::from_millis(50));
        // The row is still behind, but a load sees the whole reply so far.
        assert_eq!(content_of(&db, id), "Both");
        assert_eq!(loaded(&db), "Both parts are done.");

        // Once written, the row is the source again.
        write.flush(&db, "Both parts are done.");
        update_streaming_message(&db, id, "rewritten");
        assert_eq!(loaded(&db), "rewritten");
    }

    #[test]
    fn streaming_write_throttles_to_the_interval_and_flushes_the_rest() {
        let db = temp_db();
        let id = start_streaming_message(&db, "c", "/p", "assistant");
        let mut write = StreamingWrite::new(Some(id));
        let t0 = Instant::now();

        // The first chunk lands right away; the next ones inside the
        // interval only mark the row behind.
        write.update_at(&db, "a", t0);
        assert_eq!(content_of(&db, id), "a");
        write.update_at(&db, "ab", t0 + Duration::from_millis(100));
        write.update_at(&db, "abc", t0 + Duration::from_millis(400));
        assert_eq!(content_of(&db, id), "a");

        // Once the interval has passed, the next chunk writes everything.
        write.update_at(&db, "abcd", t0 + STREAMING_WRITE_INTERVAL);
        assert_eq!(content_of(&db, id), "abcd");

        // The tail that arrived since is written by `flush`, and a second
        // `flush` with nothing new doesn't write again.
        write.update_at(
            &db,
            "abcde",
            t0 + STREAMING_WRITE_INTERVAL + Duration::from_millis(10),
        );
        assert_eq!(content_of(&db, id), "abcd");
        write.flush(&db, "abcde");
        assert_eq!(content_of(&db, id), "abcde");
        update_streaming_message(&db, id, "overwritten");
        write.flush(&db, "abcde");
        assert_eq!(content_of(&db, id), "overwritten");
    }

    #[test]
    fn counts_agent_messages_since_a_person_last_wrote() {
        let db = temp_db();
        save_message(&db, "c", "/p", &message("user", "typed"));
        assert_eq!(consecutive_agent_messages(&db, "c"), 0);

        save_message_from(&db, "c", "/p", &message("user", "from a"), Some("a"));
        save_message(&db, "c", "/p", &message("assistant", "reply"));
        save_message_from(&db, "c", "/p", &message("event", "a note"), Some("a"));
        save_message_from(&db, "c", "/p", &message("user", "from b"), Some("b"));
        assert_eq!(consecutive_agent_messages(&db, "c"), 2);

        save_message(&db, "c", "/p", &message("user", "typed again"));
        assert_eq!(consecutive_agent_messages(&db, "c"), 0);
        let loaded = load_messages(&db, "c");
        assert_eq!(loaded[1].from_thread_id.as_deref(), Some("a"));
        assert_eq!(loaded[0].from_thread_id, None);
    }

    #[test]
    fn an_agent_message_does_not_title_the_thread() {
        let db = temp_db();
        save_message_from(
            &db,
            "c",
            "/p",
            &message("user", "Message from x"),
            Some("x"),
        );
        assert_eq!(crate::db::get_thread_title(&db, "c"), None);
    }

    #[test]
    fn round_trips_plain_messages_in_order() {
        let db = temp_db();
        save_message(
            &db,
            "/proj",
            "/proj",
            &ChatMessage {
                role: "user".into(),
                content: "hello".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        save_message(
            &db,
            "/proj",
            "/proj",
            &ChatMessage {
                role: "assistant".into(),
                content: "hi there".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );

        let loaded = load_messages(&db, "/proj");
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded[0].role, "user");
        assert_eq!(loaded[0].content, "hello");
        assert_eq!(loaded[1].role, "assistant");
        assert_eq!(loaded[1].content, "hi there");
    }

    #[test]
    fn round_trips_attachments_and_titles_by_them() {
        let db = temp_db();
        let root = crate::test_support::scratch_dir()
            .join(format!("al-msg-attach-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let attachment =
            crate::attachments::stage_bytes(&root, "notes.md", b"# hi".to_vec()).unwrap();
        let mut sent = message("user", "");
        sent.attachments = vec![attachment.clone()];
        save_message(&db, "c", "/p", &sent);
        let loaded = load_messages(&db, "c");
        assert_eq!(loaded[0].attachments, vec![attachment.clone()]);
        assert_eq!(
            crate::db::get_thread_title(&db, "c").as_deref(),
            Some("notes.md")
        );
        assert!(referenced_attachment_ids(&db).contains(&attachment.id));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn round_trips_tool_calls() {
        let db = temp_db();
        save_message(
            &db,
            "/proj",
            "/proj",
            &ChatMessage {
                role: "assistant".into(),
                content: String::new(),
                tool_calls: Some(vec![ToolCall {
                    id: Some("call-1".into()),
                    function: ToolCallFunction {
                        name: "read_file".into(),
                        arguments: serde_json::json!({ "path": "a.rs" }),
                    },
                    ..Default::default()
                }]),
                attachments: Vec::new(),
            },
        );

        let loaded = load_messages(&db, "/proj");
        let calls = loaded[0]
            .tool_calls
            .as_ref()
            .expect("tool_calls survived round trip");
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].id.as_deref(), Some("call-1"));
        assert_eq!(calls[0].function.name, "read_file");
    }

    #[test]
    fn skips_only_system_messages() {
        let db = temp_db();
        save_message(
            &db,
            "/proj",
            "/proj",
            &ChatMessage {
                role: "system".into(),
                content: "AGENTS.md content".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );

        assert!(load_messages(&db, "/proj").is_empty());
    }

    #[test]
    fn round_trips_sub_agent_session_messages() {
        let db = temp_db();
        save_message(
            &db,
            "sub-abc",
            "/proj",
            &ChatMessage {
                role: "user".into(),
                content: "sub-agent prompt".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );

        let loaded = load_messages(&db, "sub-abc");
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].content, "sub-agent prompt");
    }

    // Mirrors how `acp/events.rs`'s `TurnSegment` persists one ACP turn that
    // says something, calls a tool, then says something else: each run gets
    // its own row (`start_streaming_message` + `update_streaming_message`),
    // rather than the whole turn's reply text sharing one row that a later
    // tool call's row would land *after* even though the row itself started
    // *before* it. Regression test for that bug — the earlier design left a
    // reload showing all of a turn's text before any of its tool calls,
    // regardless of which actually came first live.
    #[test]
    fn interleaved_streaming_runs_and_tool_calls_stay_in_order() {
        let db = temp_db();

        let first_reply_id = start_streaming_message(&db, "/proj", "/proj", "assistant");
        update_streaming_message(&db, first_reply_id, "Let me check that file.");

        save_message(
            &db,
            "/proj",
            "/proj",
            &ChatMessage {
                role: "assistant".into(),
                content: String::new(),
                tool_calls: Some(vec![ToolCall {
                    id: Some("call-1".into()),
                    function: ToolCallFunction {
                        name: "read_file".into(),
                        arguments: serde_json::json!({ "path": "a.rs" }),
                    },
                    ..Default::default()
                }]),
                attachments: Vec::new(),
            },
        );
        save_message(
            &db,
            "/proj",
            "/proj",
            &ChatMessage {
                role: "tool".into(),
                content: "fn main() {}".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );

        let second_reply_id = start_streaming_message(&db, "/proj", "/proj", "assistant");
        update_streaming_message(&db, second_reply_id, "It's empty.");

        let loaded = load_messages(&db, "/proj");
        assert_eq!(loaded.len(), 4);
        assert_eq!(loaded[0].content, "Let me check that file.");
        assert!(loaded[0].tool_calls.is_none());
        assert_eq!(
            loaded[1].tool_calls.as_ref().unwrap()[0].function.name,
            "read_file"
        );
        assert_eq!(loaded[2].role, "tool");
        assert_eq!(loaded[3].content, "It's empty.");
    }

    // Regression test: an ACP agent that omits `raw_input` on the initial
    // `ToolCall` and only supplies it later via a `ToolCallUpdate` used to
    // have that patched input live only in the frontend's in-memory state
    // (see `emit_tool_call_update` in `acp/events.rs`) — a restart would
    // reload from the empty arguments `persist_tool_call` originally wrote.
    #[test]
    fn update_tool_call_patches_persisted_row() {
        let db = temp_db();
        save_message(
            &db,
            "/proj",
            "/proj",
            &ChatMessage {
                role: "assistant".into(),
                content: String::new(),
                tool_calls: Some(vec![ToolCall {
                    id: Some("call-1".into()),
                    function: ToolCallFunction {
                        name: "read_file".into(),
                        arguments: serde_json::Value::Null,
                    },
                    ..Default::default()
                }]),
                attachments: Vec::new(),
            },
        );

        use crate::thread::events::ToolCallUpdateEvent;
        update_tool_call(
            &db,
            "/proj",
            &ToolCallUpdateEvent {
                id: "call-1".into(),
                arguments: Some(serde_json::json!({ "path": "a.rs" })),
                ..Default::default()
            },
        );
        update_tool_call(
            &db,
            "/proj",
            &ToolCallUpdateEvent {
                id: "call-1".into(),
                name: Some("Read a.rs".into()),
                kind: Some("read".into()),
                locations: Some(vec!["/proj/a.rs".into()]),
                ..Default::default()
            },
        );

        let loaded = load_messages(&db, "/proj");
        let calls = loaded[0].tool_calls.as_ref().unwrap();
        assert_eq!(
            calls[0].function.arguments,
            serde_json::json!({ "path": "a.rs" })
        );
        assert_eq!(calls[0].function.name, "Read a.rs");
        assert_eq!(calls[0].kind.as_deref(), Some("read"));
        assert_eq!(calls[0].locations, ["/proj/a.rs"]);
    }

    #[test]
    fn set_message_duration_targets_latest_assistant_row() {
        let db = temp_db();
        save_message(
            &db,
            "/proj",
            "/proj",
            &ChatMessage {
                role: "user".into(),
                content: "hi".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        save_message(
            &db,
            "/proj",
            "/proj",
            &ChatMessage {
                role: "assistant".into(),
                content: "first reply".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        save_message(
            &db,
            "/proj",
            "/proj",
            &ChatMessage {
                role: "user".into(),
                content: "again".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        save_message(
            &db,
            "/proj",
            "/proj",
            &ChatMessage {
                role: "assistant".into(),
                content: "second reply".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );

        set_message_duration(&db, "/proj", 42);

        let loaded = load_messages(&db, "/proj");
        assert_eq!(loaded[1].content, "first reply");
        assert_eq!(loaded[1].duration_seconds, None);
        assert_eq!(loaded[3].content, "second reply");
        assert_eq!(loaded[3].duration_seconds, Some(42));
    }

    #[test]
    fn set_message_duration_skips_a_turn_before_the_latest_turn_start() {
        let db = temp_db();
        let row = |role: &str, content: &str| ChatMessage {
            role: role.into(),
            content: content.into(),
            tool_calls: None,
            attachments: Vec::new(),
        };
        save_message(&db, "/proj", "/proj", &row("user", "go"));
        save_message(&db, "/proj", "/proj", &row("assistant", "started"));
        set_message_duration(&db, "/proj", 2);
        // A turn the agent started on its own that wrote no reply: its time
        // has no row of its own to go on, and mustn't land on "started".
        save_message(&db, "/proj", "/proj", &row("turn_start", ""));
        set_message_duration(&db, "/proj", 9);
        assert_eq!(load_messages(&db, "/proj")[1].duration_seconds, Some(2));
        // One that did reply gets it on that reply.
        save_message(&db, "/proj", "/proj", &row("assistant", "it finished"));
        set_message_duration(&db, "/proj", 1);
        let loaded = load_messages(&db, "/proj");
        assert_eq!(loaded[1].duration_seconds, Some(2));
        assert_eq!(loaded[3].duration_seconds, Some(1));
    }

    #[test]
    fn a_turn_records_its_agent_and_the_model_that_replied() {
        let db = temp_db();
        let row = |role: &str| ChatMessage {
            role: role.into(),
            content: "go".into(),
            tool_calls: None,
            attachments: Vec::new(),
        };
        crate::db::set_thread_backend(&db, "t", "/proj", "copilot", Some("auto"), None, None);
        save_message(&db, "t", "/proj", &row("user"));
        let turn = crate::db::last_turn(&db, "t", None).unwrap();
        assert_eq!(turn.backend_id.as_deref(), Some("copilot"));
        assert_eq!(turn.model.as_deref(), Some("auto"));
        crate::db::finish_turn(
            &db,
            "t",
            &crate::db::TurnModels {
                model_label: Some("Auto".into()),
                replied_model: Some("gpt-5.3-codex".into()),
                replied_label: Some("GPT-5.3-Codex".into()),
                replied_provider: Some("GitHub Copilot".into()),
                replied_effort: Some("medium".into()),
                replied_auto: true,
                ..Default::default()
            },
        );
        save_message(&db, "t", "/proj", &row("assistant"));
        let loaded = load_messages(&db, "t");
        let model = loaded[0]
            .turn_report
            .as_ref()
            .and_then(|r| r.model.clone())
            .unwrap();
        assert_eq!(model.id, "gpt-5.3-codex");
        assert_eq!(model.name.as_deref(), Some("GPT-5.3-Codex"));
        assert_eq!(model.provider.as_deref(), Some("GitHub Copilot"));
        assert_eq!(model.effort.as_deref(), Some("medium"));
        assert!(model.auto);
        assert_eq!(model.picked.as_deref(), Some("Auto"));
        assert_eq!(model.picked_ids, vec!["auto".to_string()]);
        assert!(loaded[1].turn_report.is_none());
        // A turn whose agent named no model carries none.
        save_message(&db, "t", "/proj", &row("user"));
        crate::db::finish_turn(&db, "t", &crate::db::TurnModels::default());
        assert!(load_messages(&db, "t")[2].turn_report.is_none());
    }

    #[test]
    fn separate_threads_stay_separate() {
        let db = temp_db();
        save_message(
            &db,
            "/proj-a",
            "/proj-a",
            &ChatMessage {
                role: "user".into(),
                content: "in project a".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
        save_message(
            &db,
            "/proj-b",
            "/proj-b",
            &ChatMessage {
                role: "user".into(),
                content: "in project b".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );

        assert_eq!(load_messages(&db, "/proj-a").len(), 1);
        assert_eq!(load_messages(&db, "/proj-b").len(), 1);
        assert_eq!(load_messages(&db, "/proj-a")[0].content, "in project a");
    }
}
