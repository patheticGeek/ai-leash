//! `thread_turns` table access: which agent, model and effort each turn ran
//! on, and which model actually replied.
//!
//! One row per turn, keyed by `turn_id`, the id of the `messages` row that
//! opened it (the user's message or a `turn_start`, the same id the usage
//! ledger links a turn's rows to). The row is written when that message is
//! saved (`open_turn`, from the thread's `backend_id`, `model` and
//! `effort` at that moment) and completed when the turn ends
//! (`finish_turn`), with:
//! - `agent_label`: the agent's name in Settings > Agents then;
//! - `model_label`: the picked model's name, when the agent listed it;
//! - `selected_model`: the concrete model the pick stands for, when the
//!   agent said (an alias such as Claude's `opus` resolved);
//! - `replied_*`: the model that answered the turn (the main agent's own
//!   calls, not its sub-agents'), as the agent reported it: its id, its
//!   name, who served it (`replied_provider`: "GitHub Copilot",
//!   "Anthropic", …), the effort it ran at after any choice of the
//!   agent's own (`replied_effort`), and whether the agent's Auto picked
//!   it (`replied_auto`).
//!
//! The transcript shows the replied model under a turn when it isn't the
//! model the thread has selected now (`TurnModel`, compared in the
//! frontend), with the rest on hover.

use super::{now, Db};
use crate::thread::usage::TurnModel;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashMap;

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS thread_turns (
        turn_id INTEGER PRIMARY KEY,
        thread_id TEXT NOT NULL,
        backend_id TEXT,
        model TEXT,
        model_label TEXT,
        selected_model TEXT,
        replied_model TEXT,
        replied_label TEXT,
        created_at INTEGER NOT NULL,
        effort TEXT,
        agent_label TEXT,
        replied_provider TEXT,
        replied_effort TEXT,
        replied_auto INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_thread_turns_thread
        ON thread_turns(thread_id, turn_id);
";

/// Columns added after the table first shipped (migration 24), for a
/// database that has the older table.
pub(super) const LATER_COLUMNS: [(&str, &str); 5] = [
    ("effort", "TEXT"),
    ("agent_label", "TEXT"),
    ("replied_provider", "TEXT"),
    ("replied_effort", "TEXT"),
    ("replied_auto", "INTEGER"),
];

/// One turn's record.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TurnRecord {
    pub turn_id: i64,
    pub backend_id: Option<String>,
    pub model: Option<String>,
    pub model_label: Option<String>,
    pub selected_model: Option<String>,
    pub replied_model: Option<String>,
    pub replied_label: Option<String>,
    pub effort: Option<String>,
    pub agent_label: Option<String>,
    pub replied_provider: Option<String>,
    pub replied_effort: Option<String>,
    pub replied_auto: bool,
}

/// What the end of a turn knows about its model.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TurnModels {
    pub agent_label: Option<String>,
    pub model_label: Option<String>,
    pub selected_model: Option<String>,
    pub replied_model: Option<String>,
    pub replied_label: Option<String>,
    pub replied_provider: Option<String>,
    pub replied_effort: Option<String>,
    pub replied_auto: bool,
}

/// Records the turn `turn_id` opens, with the thread's agent, model and
/// effort now.
pub(super) fn open_turn(conn: &Connection, thread_id: &str, turn_id: i64) {
    let _ = conn.execute(
        "INSERT OR IGNORE INTO thread_turns
             (turn_id, thread_id, backend_id, model, effort, created_at)
         SELECT ?1, ?2, t.backend_id, t.model, t.effort, ?3 FROM threads t WHERE t.id = ?2",
        params![turn_id, thread_id, now()],
    );
}

/// Completes `thread_id`'s latest turn with what its end knows; fields
/// left `None` keep what the row had. Returns the turn's id.
pub fn finish_turn(db: &Db, thread_id: &str, models: &TurnModels) -> Option<i64> {
    let conn = db.0.lock().unwrap();
    let turn_id = latest_turn_id(&conn, thread_id)?;
    let _ = conn.execute(
        "UPDATE thread_turns SET
             agent_label = coalesce(?2, agent_label),
             model_label = coalesce(?3, model_label),
             selected_model = coalesce(?4, selected_model),
             replied_model = coalesce(?5, replied_model),
             replied_label = coalesce(?6, replied_label),
             replied_provider = coalesce(?7, replied_provider),
             replied_effort = coalesce(?8, replied_effort),
             replied_auto = CASE WHEN ?9 THEN 1 ELSE replied_auto END
         WHERE turn_id = ?1",
        params![
            turn_id,
            models.agent_label,
            models.model_label,
            models.selected_model,
            models.replied_model,
            models.replied_label,
            models.replied_provider,
            models.replied_effort,
            models.replied_auto,
        ],
    );
    Some(turn_id)
}

fn latest_turn_id(conn: &Connection, thread_id: &str) -> Option<i64> {
    conn.query_row(
        "SELECT MAX(turn_id) FROM thread_turns WHERE thread_id = ?1",
        params![thread_id],
        |r| r.get(0),
    )
    .optional()
    .ok()
    .flatten()
    .flatten()
}

const COLUMNS: &str = "turn_id, backend_id, model, model_label, selected_model, replied_model,
     replied_label, effort, agent_label, replied_provider, replied_effort, replied_auto";

fn record(row: &rusqlite::Row) -> rusqlite::Result<TurnRecord> {
    Ok(TurnRecord {
        turn_id: row.get(0)?,
        backend_id: row.get(1)?,
        model: row.get(2)?,
        model_label: row.get(3)?,
        selected_model: row.get(4)?,
        replied_model: row.get(5)?,
        replied_label: row.get(6)?,
        effort: row.get(7)?,
        agent_label: row.get(8)?,
        replied_provider: row.get(9)?,
        replied_effort: row.get(10)?,
        replied_auto: row.get::<_, Option<i64>>(11)?.unwrap_or(0) != 0,
    })
}

/// `thread_id`'s latest turn before the message `before` (all of them when
/// `None`).
pub fn last_turn(db: &Db, thread_id: &str, before: Option<i64>) -> Option<TurnRecord> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        &format!(
            "SELECT {COLUMNS} FROM thread_turns
             WHERE thread_id = ?1 AND turn_id < ?2
             ORDER BY turn_id DESC LIMIT 1"
        ),
        params![thread_id, before.unwrap_or(i64::MAX)],
        record,
    )
    .optional()
    .ok()
    .flatten()
}

/// What the transcript gets of a turn's model: the model that replied
/// (when the agent said) with what the turn picked, for the frontend to
/// show when it isn't the thread's current selection.
pub fn turn_model(turn: &TurnRecord) -> Option<TurnModel> {
    let id = turn.replied_model.clone()?;
    Some(TurnModel {
        name: turn.replied_label.clone(),
        provider: turn.replied_provider.clone(),
        effort: turn.replied_effort.clone(),
        auto: turn.replied_auto,
        agent: turn.agent_label.clone(),
        picked: turn.model_label.clone().or(turn.model.clone()),
        picked_ids: [turn.model.clone(), turn.selected_model.clone()]
            .into_iter()
            .flatten()
            .collect(),
        picked_effort: turn.effort.clone(),
        id,
    })
}

/// Each turn's model of `thread_id` that has one, by turn id.
pub(super) fn turn_models(conn: &Connection, thread_id: &str) -> HashMap<i64, TurnModel> {
    let Ok(mut stmt) = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM thread_turns
         WHERE thread_id = ?1 AND replied_model IS NOT NULL"
    )) else {
        return HashMap::new();
    };
    stmt.query_map(params![thread_id], record)
        .map(|rows| {
            rows.filter_map(Result::ok)
                .filter_map(|t| turn_model(&t).map(|m| (t.turn_id, m)))
                .collect()
        })
        .unwrap_or_default()
}

/// Drops `thread_id`'s turns (the thread was cleared or deleted).
pub(super) fn delete_thread_turns(conn: &Connection, thread_id: &str) {
    let _ = conn.execute(
        "DELETE FROM thread_turns WHERE thread_id = ?1",
        params![thread_id],
    );
}
