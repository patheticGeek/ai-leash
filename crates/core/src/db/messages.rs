//! `messages` table access — save/stream/load a thread's individual
//! messages. Every write here also upserts the owning `threads` row
//! via `threads::upsert_thread`, since a message can't exist
//! without a thread row to point at.

use super::threads::upsert_thread;
use super::{now, Db};
use crate::attachments::Attachment;
use crate::thread::ChatMessage;
use crate::tools::ToolCall;
use ai_leash_protocol::transcript::{ItemId, TurnReport};
use rusqlite::{params, Connection, Row};
use std::collections::HashMap;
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
#[derive(Clone, Debug, Default)]
pub struct PersistedMessage {
    /// The row id: stable, unique across threads, and increasing in
    /// send order within one, so it is the message's identity for
    /// reconciling persisted history against live stream state.
    pub id: i64,
    pub role: String,
    pub content: String,
    pub tool_calls: Option<Vec<ToolCall>>,
    pub created_at: i64,
    /// How long the turn took that this message opened. Rows from before v27
    /// have it on the turn's last reply instead.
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
    pub turn_report: Option<TurnReport>,
    /// See `Beside`.
    pub client_id: Option<String>,
    pub answers: Option<ItemId>,
}

/// What's saved with a message that a model doesn't get.
#[derive(Clone, Copy, Default)]
pub struct Beside<'a> {
    /// The thread that sent it (`PersistedMessage::from_thread_id`).
    pub from_thread_id: Option<&'a str>,
    /// What the client that sent it calls it, having shown it already.
    pub client_id: Option<&'a str>,
    /// The ids of the other messages that went in this one (`thread::queue`),
    /// so that one that's sent again is known.
    pub joined_client_ids: &'a [String],
    /// For a `tool` message: the call it's the result of. Rows from before
    /// v27 are in the order of the calls instead.
    pub answers: Option<ItemId>,
}

/// Appends one message to `thread_id`'s history on disk, and returns its id.
/// `None` for `system` messages, which are rebuilt from AGENTS.md/memory every
/// turn rather than being real thread content (see `refresh_system_prompt`,
/// which never routes through here in the first place — this check just
/// guards direct callers), and in a thread that was deleted.
impl<'a> Beside<'a> {
    /// For what clients sent under these ids, as one message. It has the last
    /// one's: the message a client may still be showing as on its way.
    pub fn of_clients(client_ids: &'a [String]) -> Self {
        let Some((last, others)) = client_ids.split_last() else {
            return Self::default();
        };
        Self {
            client_id: Some(last),
            joined_client_ids: others,
            ..Self::default()
        }
    }
}

pub fn save_message(
    db: &Db,
    thread_id: &str,
    project_root: &str,
    message: &ChatMessage,
) -> Option<i64> {
    save_message_with(db, thread_id, project_root, message, Beside::default())
}

pub fn save_message_with(
    db: &Db,
    thread_id: &str,
    project_root: &str,
    message: &ChatMessage,
    beside: Beside,
) -> Option<i64> {
    if message.role == "system" {
        return None;
    }
    let conn = db.0.lock().unwrap();
    let ts = now();
    if !upsert_thread(&conn, thread_id, project_root, ts) {
        return None;
    }
    let tool_calls_json = message
        .tool_calls
        .as_ref()
        .map(|c| serde_json::to_string(c).unwrap_or_default());
    let attachments_json = (!message.attachments.is_empty())
        .then(|| serde_json::to_string(&message.attachments).unwrap_or_default());
    let joined_json = (!beside.joined_client_ids.is_empty())
        .then(|| serde_json::to_string(beside.joined_client_ids).unwrap_or_default());
    conn.execute(
        "INSERT INTO messages (thread_id, role, content, tool_calls, created_at, from_thread_id,
             attachments, client_id, answers_message_id, answers_part, joined_client_ids)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            thread_id,
            message.role,
            message.content,
            tool_calls_json,
            ts,
            beside.from_thread_id,
            attachments_json,
            beside.client_id,
            beside.answers.map(|call| call.message_id),
            beside.answers.map(|call| call.part),
            joined_json,
        ],
    )
    .ok()?;
    let id = conn.last_insert_rowid();
    if opens_turn(&message.role) {
        super::thread_turns::open_turn(&conn, thread_id, id);
    }
    if message.role == "user" && beside.from_thread_id.is_none() {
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
    Some(id)
}

/// Whether a message of this role is the first of a turn.
pub fn opens_turn(role: &str) -> bool {
    matches!(role, "user" | "turn_start")
}

/// Inserts a new message starting from empty content and returns its row id,
/// so a streaming turn can be persisted incrementally via
/// `update_streaming_message` as chunks arrive instead of only once the whole
/// turn finishes — an app crash mid-stream then loses at most whatever
/// arrived since the last flush, not the entire reply. Mirrors
/// `save_message`'s thread upsert so the row shows up under the same
/// `threads` bookkeeping, and is `None` in a thread that was deleted.
pub fn start_streaming_message(
    db: &Db,
    thread_id: &str,
    project_root: &str,
    role: &str,
) -> Option<i64> {
    let conn = db.0.lock().unwrap();
    let ts = now();
    if !upsert_thread(&conn, thread_id, project_root, ts) {
        return None;
    }
    conn.execute(
        "INSERT INTO messages (thread_id, role, content, tool_calls, created_at) VALUES (?1, ?2, '', NULL, ?3)",
        params![thread_id, role, ts],
    )
    .ok()?;
    Some(conn.last_insert_rowid())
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

/// The latest message of `thread_id` with the call `call_id`: the message's id
/// and calls, and which of them it is.
fn message_with_call(
    conn: &Connection,
    thread_id: &str,
    call_id: &str,
) -> Option<(i64, Vec<ToolCall>, usize)> {
    let (id, calls): (i64, String) = conn
        .query_row(
            "SELECT id, tool_calls FROM messages WHERE thread_id = ?1 AND tool_calls LIKE ?2
             ORDER BY id DESC LIMIT 1",
            params![thread_id, format!("%\"id\":\"{call_id}\"%")],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok()?;
    let calls: Vec<ToolCall> = serde_json::from_str(&calls).ok()?;
    let nth = calls
        .iter()
        .position(|call| call.id.as_deref() == Some(call_id))?;
    Some((id, calls, nth))
}

/// The item that a message's `nth` tool call is.
pub fn call_item(message_id: i64, nth: usize) -> ItemId {
    ItemId {
        message_id,
        // 0 is the message's text.
        part: nth as u32 + 1,
    }
}

/// The item of the call `call_id`, the latest if the agent used that id
/// before.
pub fn find_call(db: &Db, thread_id: &str, call_id: &str) -> Option<ItemId> {
    let (id, _, nth) = message_with_call(&db.reader(), thread_id, call_id)?;
    Some(call_item(id, nth))
}

/// Patches a persisted tool call in place with what a later ACP
/// `tool_call_update` said about it (a proper title, its input, kind or
/// locations), and returns its item. `None`: there's no such call.
pub fn update_tool_call(
    db: &Db,
    thread_id: &str,
    update: &crate::thread::events::ToolCallUpdateEvent,
) -> Option<ItemId> {
    let conn = db.0.lock().unwrap();
    let (id, mut calls, nth) = message_with_call(&conn, thread_id, &update.id)?;
    let call = &mut calls[nth];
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
    let calls = serde_json::to_string(&calls).ok()?;
    conn.execute(
        "UPDATE messages SET tool_calls = ?1 WHERE id = ?2",
        params![calls, id],
    )
    .ok()?;
    Some(call_item(id, nth))
}

/// The arguments of the call `item`. `None`: there's no such call.
pub fn call_arguments(db: &Db, item: ItemId) -> Option<serde_json::Value> {
    let (mut calls, nth) = calls_with(&db.reader(), item)?;
    Some(calls.swap_remove(nth).function.arguments)
}

/// Saves what the call `item` changed, as a git patch.
pub fn set_call_diff(db: &Db, item: ItemId, diff: &str) {
    let conn = db.0.lock().unwrap();
    let Some((mut calls, nth)) = calls_with(&conn, item) else {
        return;
    };
    calls[nth].diff = Some(diff.to_string());
    let Ok(calls) = serde_json::to_string(&calls) else {
        return;
    };
    let _ = conn.execute(
        "UPDATE messages SET tool_calls = ?1 WHERE id = ?2",
        params![calls, item.message_id],
    );
}

/// The calls of the message that has the call `item`, and which of them it is.
fn calls_with(conn: &Connection, item: ItemId) -> Option<(Vec<ToolCall>, usize)> {
    let calls: String = conn
        .query_row(
            "SELECT tool_calls FROM messages WHERE id = ?1",
            params![item.message_id],
            |row| row.get(0),
        )
        .ok()?;
    let calls: Vec<ToolCall> = serde_json::from_str(&calls).ok()?;
    let nth = (item.part as usize).checked_sub(1)?;
    (nth < calls.len()).then_some((calls, nth))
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

/// The last thing the agent said in `thread_id`'s latest turn. None: nothing.
pub fn reply_of_latest_turn(db: &Db, thread_id: &str) -> Option<String> {
    db.reader()
        .query_row(
            "SELECT content FROM messages
             WHERE thread_id = ?1 AND role = 'assistant'
             AND trim(content, ' ' || char(9) || char(10) || char(13)) != ''
             AND id > IFNULL((SELECT max(id) FROM messages
                 WHERE thread_id = ?1 AND role IN ('user', 'turn_start')), 0)
             ORDER BY id DESC LIMIT 1",
            params![thread_id],
            |r| r.get(0),
        )
        .ok()
}

/// Deletes one message row (what a failed attempt at a reply left, see
/// `thread::Reply`).
pub fn delete_message(db: &Db, message_id: i64) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute("DELETE FROM messages WHERE id = ?1", params![message_id]);
    db.1.lock().unwrap().remove(&message_id);
}

/// Drops everything after `thread_id`'s latest user message: its answer is
/// tried again (`thread::retry`).
pub fn delete_after_last_user_message(db: &Db, thread_id: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "DELETE FROM messages WHERE thread_id = ?1 AND id >
             (SELECT MAX(id) FROM messages WHERE thread_id = ?1 AND role = 'user')",
        params![thread_id],
    );
}

const COLUMNS: &str = "id, role, content, tool_calls, created_at, duration_seconds,
     from_thread_id, attachments, notice, client_id, answers_message_id, answers_part";

fn persisted(row: &Row) -> rusqlite::Result<PersistedMessage> {
    let tool_calls: Option<String> = row.get(3)?;
    let attachments: Option<String> = row.get(7)?;
    let answers: Option<i64> = row.get(10)?;
    Ok(PersistedMessage {
        id: row.get(0)?,
        role: row.get(1)?,
        content: row.get(2)?,
        tool_calls: tool_calls.and_then(|s| serde_json::from_str(&s).ok()),
        created_at: row.get(4)?,
        duration_seconds: row.get(5)?,
        from_thread_id: row.get(6)?,
        attachments: attachments
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default(),
        notice: row.get(8)?,
        turn_report: None,
        client_id: row.get(9)?,
        answers: match answers {
            Some(message_id) => Some(ItemId {
                message_id,
                part: row.get(11)?,
            }),
            None => None,
        },
    })
}

/// Puts what isn't in the row on each message: text that's still streaming,
/// and how its turn went. `turn` is the only one with a turn's report to look
/// up, or `None` for all of the thread's.
fn complete(
    messages: &mut [PersistedMessage],
    unsaved: &HashMap<i64, String>,
    conn: &Connection,
    thread_id: &str,
    turn: Option<i64>,
) {
    let mut reports = super::usage_ledger::turn_reports(conn, thread_id, turn);
    // The model that replied rides on the turn's report (one with only
    // that when the agent reported no usage).
    for (turn_id, model) in super::thread_turns::turn_models(conn, thread_id, turn) {
        reports.entry(turn_id).or_default().model = Some(model);
    }
    for m in messages {
        if let Some(content) = unsaved.get(&m.id).filter(|c| c.len() > m.content.len()) {
            m.content.clone_from(content);
        }
        m.turn_report = reports.remove(&m.id);
    }
}

/// The contents of the messages the user sent `thread_id` that have `needle`,
/// oldest first: not what another thread sent it.
pub fn own_messages_containing(db: &Db, thread_id: &str, needle: &str) -> Vec<String> {
    let conn = db.0.lock().unwrap();
    let Ok(mut query) = conn.prepare(
        "SELECT content FROM messages
         WHERE thread_id = ?1 AND role = 'user' AND from_thread_id IS NULL
           AND instr(content, ?2) > 0
         ORDER BY id",
    ) else {
        return Vec::new();
    };
    query
        .query_map(params![thread_id, needle], |row| row.get(0))
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
}

/// Loads a thread's full history, oldest first, timestamps attached —
/// used both to re-seed `thread_messages` (so the thread can continue)
/// and for its transcript (`thread::transcript`).
pub fn load_messages(db: &Db, thread_id: &str) -> Vec<PersistedMessage> {
    // Streaming text not yet written (see `Db`'s second field), taken
    // before the read-only connection (lock order: unsaved → reader). The
    // writer commits a row before clearing its entry here, so a row may be
    // newer than its entry but never the reverse: whichever is longer
    // (both are the whole reply so far) is current.
    let unsaved = db.1.lock().unwrap();
    let conn = db.reader();
    let rows = conn
        .prepare(&format!(
            "SELECT {COLUMNS} FROM messages WHERE thread_id = ?1 ORDER BY id ASC"
        ))
        .and_then(|mut stmt| {
            let rows = stmt.query_map(params![thread_id], persisted)?;
            Ok(rows.filter_map(Result::ok).collect::<Vec<_>>())
        });
    let mut messages = rows.unwrap_or_default();
    complete(&mut messages, &unsaved, &conn, thread_id, None);
    messages
}

/// One of `thread_id`'s messages, as `load_messages` has it.
pub fn load_message(db: &Db, thread_id: &str, id: i64) -> Option<PersistedMessage> {
    let unsaved = db.1.lock().unwrap();
    let conn = db.reader();
    let mut message = conn
        .query_row(
            &format!("SELECT {COLUMNS} FROM messages WHERE thread_id = ?1 AND id = ?2"),
            params![thread_id, id],
            persisted,
        )
        .ok()?;
    let turn = opens_turn(&message.role).then_some(id);
    if turn.is_some() || unsaved.contains_key(&id) {
        let one = std::slice::from_mut(&mut message);
        complete(one, &unsaved, &conn, thread_id, Some(id));
    }
    Some(message)
}

/// The results there are of `message_id`'s calls, each with its call. Not
/// those from before v27, which don't say.
pub fn results_of(db: &Db, thread_id: &str, message_id: i64) -> Vec<(ItemId, String)> {
    let conn = db.reader();
    conn.prepare(
        "SELECT answers_part, content FROM messages
         WHERE thread_id = ?1 AND id > ?2 AND answers_message_id = ?2",
    )
    .and_then(|mut stmt| {
        let rows = stmt.query_map(params![thread_id, message_id], |row| {
            let part = row.get(0)?;
            Ok((ItemId { message_id, part }, row.get(1)?))
        })?;
        rows.collect()
    })
    .unwrap_or_default()
}

/// Every attachment id any message, queued message or draft still references —
/// what `attachments::sweep` must keep.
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

/// The latest message in `thread_id` that opens a turn (`opens_turn`).
pub fn latest_opener(db: &Db, thread_id: &str) -> Option<i64> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT MAX(id) FROM messages WHERE thread_id = ?1 AND role IN ('user', 'turn_start')",
        params![thread_id],
        |row| row.get(0),
    )
    .ok()?
}

/// Records how long a turn took, on the message that opened it.
pub fn set_turn_seconds(db: &Db, opener: i64, seconds: i64) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE messages SET duration_seconds = ?1 WHERE id = ?2",
        params![seconds, opener],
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

    fn from(thread_id: &str) -> Beside<'_> {
        Beside {
            from_thread_id: Some(thread_id),
            ..Default::default()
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
        let id = start_streaming_message(&db, "c", "/p", "assistant").unwrap();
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
        let id = start_streaming_message(&db, "c", "/p", "assistant").unwrap();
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

        save_message_with(&db, "c", "/p", &message("user", "from a"), from("a"));
        save_message(&db, "c", "/p", &message("assistant", "reply"));
        save_message_with(&db, "c", "/p", &message("event", "a note"), from("a"));
        save_message_with(&db, "c", "/p", &message("user", "from b"), from("b"));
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
        save_message_with(
            &db,
            "c",
            "/p",
            &message("user", "Message from x"),
            from("x"),
        );
        assert_eq!(crate::db::get_thread(&db, "c").unwrap().title, None);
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
            crate::db::get_thread(&db, "c").unwrap().title.as_deref(),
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

        let first_reply_id = start_streaming_message(&db, "/proj", "/proj", "assistant").unwrap();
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

        let second_reply_id = start_streaming_message(&db, "/proj", "/proj", "assistant").unwrap();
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

    /// Every turn has the message that opened it, whether or not it got a
    /// reply: its time goes there.
    #[test]
    fn a_turns_time_is_on_the_message_that_opened_it() {
        let db = temp_db();
        let save = |role: &str| save_message(&db, "/proj", "/proj", &message(role, "x"));
        assert_eq!(latest_opener(&db, "/proj"), None);
        let asked = save("user");
        save("assistant");
        assert_eq!(latest_opener(&db, "/proj"), asked);
        let started = save("turn_start");
        assert_eq!(latest_opener(&db, "/proj"), started);
        set_turn_seconds(&db, asked.unwrap(), 2);
        let seconds: Vec<_> = load_messages(&db, "/proj")
            .iter()
            .map(|m| m.duration_seconds)
            .collect();
        assert_eq!(seconds, [Some(2), None, None]);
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
            None,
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
        assert!(model.is_auto);
        assert!(loaded[1].turn_report.is_none());
        // A turn whose agent named no model carries none.
        save_message(&db, "t", "/proj", &row("user"));
        crate::db::finish_turn(&db, "t", None, &crate::db::TurnModels::default());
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
