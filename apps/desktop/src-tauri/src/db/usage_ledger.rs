//! `usage_ledger` table access: what agents reported about usage and cost,
//! kept as reported, linked to the thread and the turn
//! (`acp::ledger` fills it).
//!
//! Each row has a `scope`:
//! - `call`: one model call, as an agent reported it (our extension's
//!   ledger records);
//! - `turn`: one turn's figures as an agent reported them (ACP's
//!   end-of-turn `usage`, a vendor's per-model or per-turn totals);
//! - `session`: a cumulative snapshot (ACP's `usage_update.cost`), never
//!   summed;
//! - `turn_total`: ours, one per turn, what the turn added up to with each
//!   figure taken from one scope only (`acp::ledger::turn_total`), so
//!   nothing is counted twice. A thread's totals are the sum of these.
//!
//! `turn_id` is the id of the `messages` row that opened the turn (the
//! user's message or a `turn_start`); rows recorded while a turn runs keep
//! it `NULL` until the turn ends. Money (`cost_amount` in `cost_unit`),
//! premium requests and AI credits are separate columns and never added
//! together. `details` holds what else a record said (the vendor's
//! multiplier, the initiator, an estimate's pricing basis) as JSON.
//!
//! Rows outlive their thread. Each keeps its links as they were when it was
//! recorded — the project, the board task (the thread's, or the task thread
//! that owns it, for a sub-agent or side thread), the thread that owns
//! it (a sub-agent's or side thread's main thread), what it was to that owner
//! (`thread_role`: `sub-agent` or `side`) and the agent (`backend_id`,
//! the registry id) —
//! so the spend of a period or a project stays whole after its threads are
//! cleared or deleted (Settings > Usage, `usage_report`). Clearing or
//! deleting a thread only marks its rows `detached_at`: a thread's own figures
//! (`turn_reports`, `owner_usage`) count only its rows that aren't
//! detached, so a cleared thread starts again from nothing. A side thread
//! deleted on its own is the exception: its rows stay attached, so its
//! main thread's cost keeps what it spent (`delete_thread`).

use super::{now, Db};
use crate::thread::usage::{TokenCounts, TurnReport, UsageAmount, UsageTotals};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;
use std::collections::HashMap;

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS usage_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        thread_id TEXT NOT NULL,
        turn_id INTEGER,
        scope TEXT NOT NULL,
        source TEXT NOT NULL,
        engine TEXT,
        model TEXT,
        sub_agent TEXT,
        input_tokens INTEGER,
        output_tokens INTEGER,
        reasoning_tokens INTEGER,
        cache_read_tokens INTEGER,
        cache_write_tokens INTEGER,
        cost_amount REAL,
        cost_unit TEXT,
        premium_requests REAL,
        ai_credits REAL,
        duration_ms INTEGER,
        ttft_ms INTEGER,
        permission_denials INTEGER,
        compactions INTEGER,
        details TEXT,
        created_at INTEGER NOT NULL,
        project_id TEXT,
        task_id TEXT,
        owner_thread_id TEXT,
        backend_id TEXT,
        detached_at INTEGER,
        thread_role TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_usage_ledger_thread
        ON usage_ledger(thread_id, turn_id);
    CREATE INDEX IF NOT EXISTS idx_usage_ledger_time
        ON usage_ledger(scope, created_at);
";

/// The premium-request and AI-credit units in `UsageAmount`s.
pub const PREMIUM_REQUESTS: &str = "premium_requests";
pub const AI_CREDITS: &str = "ai_credits";

/// One ledger row. `scope` is one of the module doc's.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct LedgerRow {
    pub scope: String,
    pub source: String,
    pub engine: Option<String>,
    pub model: Option<String>,
    pub sub_agent: Option<String>,
    /// The agent's registry id (`backend::registry`), when the connection
    /// knows it.
    pub backend_id: Option<String>,
    pub tokens: TokenCounts,
    /// Money, or another unit an agent's cost names.
    pub cost: Option<UsageAmount>,
    pub premium_requests: Option<f64>,
    pub ai_credits: Option<f64>,
    pub duration_ms: Option<u64>,
    pub ttft_ms: Option<u64>,
    pub permission_denials: Option<u64>,
    pub compactions: Option<u64>,
    pub details: Option<serde_json::Value>,
}

/// What a thread's rows link to (see the module doc).
#[derive(Debug, Default, PartialEq)]
struct Links {
    project_id: Option<String>,
    task_id: Option<String>,
    owner_thread_id: Option<String>,
    // "sub-agent" or "side" for a thread another one owns.
    thread_role: Option<String>,
}

/// `thread_id`'s links now: its project and task, or the nearest
/// owner's (a sub-agent or side thread has the task of the thread that owns
/// it), and its owner.
///
/// A thread deleted this run has the links it had then (`keep_links`): its
/// last turn may end after its row is gone.
fn links(conn: &Connection, thread_id: &str) -> Links {
    let kept = conn.query_row(
        "SELECT project_id, task_id, owner_thread_id, thread_role
         FROM temp.deleted_threads WHERE id = ?1",
        params![thread_id],
        links_row,
    );
    if let Ok(kept) = kept {
        return kept;
    }
    conn.query_row(
        "WITH RECURSIVE up(id, depth) AS (
             SELECT ?1, 0
             UNION ALL
             SELECT c.owner_thread_id, up.depth + 1
             FROM up JOIN threads c ON c.id = up.id
             WHERE c.owner_thread_id IS NOT NULL AND up.depth < 32
         )
         SELECT
             (SELECT c.project_id FROM up JOIN threads c ON c.id = up.id
              WHERE c.project_id IS NOT NULL ORDER BY up.depth LIMIT 1),
             (SELECT t.id FROM up JOIN tasks t ON t.thread_id = up.id
              ORDER BY up.depth LIMIT 1),
             (SELECT owner_thread_id FROM threads WHERE id = ?1),
             (SELECT role FROM threads WHERE id = ?1)",
        params![thread_id],
        links_row,
    )
    .unwrap_or_default()
}

fn links_row(r: &Row) -> rusqlite::Result<Links> {
    Ok(Links {
        project_id: r.get(0)?,
        task_id: r.get(1)?,
        owner_thread_id: r.get(2)?,
        thread_role: r.get(3)?,
    })
}

/// Records `ids` (`root` and everything it owns) as deleted
/// (`threads::mark_deleted`), each with its links as they are now. When
/// `root` is a side thread, its sub-agents' spend goes where
/// `pass_side_thread_ledger_up` puts it: with the side thread's own.
pub(super) fn keep_links(conn: &Connection, root: &str, ids: &[String]) {
    let root_links = links(conn, root);
    for id in ids {
        let l = links(conn, id);
        let owned_by = if root_links.thread_role.as_deref() == Some("side") {
            &root_links
        } else {
            &l
        };
        let _ = conn.execute(
            "INSERT OR IGNORE INTO temp.deleted_threads
             (id, project_id, task_id, owner_thread_id, thread_role)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                id,
                l.project_id,
                l.task_id,
                owned_by.owner_thread_id,
                owned_by.thread_role
            ],
        );
    }
}

fn insert(conn: &Connection, thread_id: &str, turn_id: Option<i64>, row: &LedgerRow) {
    let t = &row.tokens;
    let l = links(conn, thread_id);
    let _ = conn.execute(
        "INSERT INTO usage_ledger (
            thread_id, turn_id, scope, source, engine, model, sub_agent,
            input_tokens, output_tokens, reasoning_tokens, cache_read_tokens,
            cache_write_tokens, cost_amount, cost_unit, premium_requests,
            ai_credits, duration_ms, ttft_ms, permission_denials, compactions,
            details, created_at, project_id, task_id, owner_thread_id,
            backend_id, thread_role
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
                   ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26,
                   ?27)",
        params![
            thread_id,
            turn_id,
            row.scope,
            row.source,
            row.engine,
            row.model,
            row.sub_agent,
            t.input.map(|n| n as i64),
            t.output.map(|n| n as i64),
            t.reasoning.map(|n| n as i64),
            t.cache_read.map(|n| n as i64),
            t.cache_write.map(|n| n as i64),
            row.cost.as_ref().map(|c| c.amount),
            row.cost.as_ref().map(|c| c.unit.as_str()),
            row.premium_requests,
            row.ai_credits,
            row.duration_ms.map(|n| n as i64),
            row.ttft_ms.map(|n| n as i64),
            row.permission_denials.map(|n| n as i64),
            row.compactions.map(|n| n as i64),
            row.details.as_ref().map(|d| d.to_string()),
            now(),
            l.project_id,
            l.task_id,
            l.owner_thread_id,
            row.backend_id,
            l.thread_role,
        ],
    );
}

/// Records a row of the turn in flight (its `turn_id` is set when the turn
/// ends, `close_ledger_turn`).
pub fn insert_ledger_row(db: &Db, thread_id: &str, row: &LedgerRow) {
    let conn = db.0.lock().unwrap();
    insert(&conn, thread_id, None, row);
}

/// Ends the turn in the ledger: links the rows recorded while it ran to the
/// message that opened it (the latest user message or `turn_start`), and
/// records its `turn_total` when there is one. Returns that message's id.
pub fn close_ledger_turn(db: &Db, thread_id: &str, total: Option<&LedgerRow>) -> Option<i64> {
    let conn = db.0.lock().unwrap();
    let turn_id: Option<i64> = conn
        .query_row(
            "SELECT MAX(id) FROM messages
             WHERE thread_id = ?1 AND role IN ('user', 'turn_start')",
            params![thread_id],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten()
        .flatten();
    if let Some(total) = total {
        insert(&conn, thread_id, turn_id, total);
    }
    if turn_id.is_some() {
        let _ = conn.execute(
            "UPDATE usage_ledger SET turn_id = ?1
             WHERE thread_id = ?2 AND turn_id IS NULL AND detached_at IS NULL",
            params![turn_id, thread_id],
        );
    }
    turn_id
}

fn opt_u64(row: &Row, i: usize) -> rusqlite::Result<Option<u64>> {
    Ok(row.get::<_, Option<i64>>(i)?.map(|n| n.max(0) as u64))
}

fn tokens_at(row: &Row, first: usize) -> rusqlite::Result<TokenCounts> {
    Ok(TokenCounts {
        input: opt_u64(row, first)?,
        output: opt_u64(row, first + 1)?,
        reasoning: opt_u64(row, first + 2)?,
        cache_read: opt_u64(row, first + 3)?,
        cache_write: opt_u64(row, first + 4)?,
    })
}

/// Money first, then premium requests, then AI credits: each in its unit.
fn amounts(
    cost: Option<UsageAmount>,
    premium: Option<f64>,
    credits: Option<f64>,
) -> Vec<UsageAmount> {
    cost.into_iter()
        .chain(premium.map(|amount| UsageAmount {
            amount,
            unit: PREMIUM_REQUESTS.into(),
        }))
        .chain(credits.map(|amount| UsageAmount {
            amount,
            unit: AI_CREDITS.into(),
        }))
        .collect()
}

/// Every reported turn's figures in `thread_id`, by the id of the
/// message that opened it — what `load_messages` hands the transcript.
pub(super) fn turn_reports(conn: &Connection, thread_id: &str) -> HashMap<i64, TurnReport> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT turn_id, input_tokens, output_tokens, reasoning_tokens,
                cache_read_tokens, cache_write_tokens, cost_amount, cost_unit,
                premium_requests, ai_credits, permission_denials, compactions
         FROM usage_ledger
         WHERE thread_id = ?1 AND scope = 'turn_total' AND turn_id IS NOT NULL
               AND detached_at IS NULL
         ORDER BY id",
    ) else {
        return HashMap::new();
    };
    let rows = stmt.query_map(params![thread_id], |row| {
        let cost = match (
            row.get::<_, Option<f64>>(6)?,
            row.get::<_, Option<String>>(7)?,
        ) {
            (Some(amount), Some(unit)) => Some(UsageAmount { amount, unit }),
            _ => None,
        };
        Ok((
            row.get::<_, i64>(0)?,
            TurnReport {
                tokens: tokens_at(row, 1)?,
                costs: amounts(cost, row.get(8)?, row.get(9)?),
                permission_denials: opt_u64(row, 10)?,
                compactions: opt_u64(row, 11)?.unwrap_or(0),
                model: None,
            },
        ))
    });
    rows.map(|r| r.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

/// The turn totals that `filter` (a condition on `usage_ledger`, with
/// `?1`) picks, added up (`None` until one reported anything): each token
/// dimension and each unit on its own. Detached rows never count.
fn totals_where(conn: &Connection, filter: &str, param: &str) -> Option<UsageTotals> {
    let (turns, tokens, premium, credits) = conn
        .query_row(
            &format!(
                "SELECT COUNT(*), SUM(input_tokens), SUM(output_tokens),
                        SUM(reasoning_tokens), SUM(cache_read_tokens),
                        SUM(cache_write_tokens), SUM(premium_requests), SUM(ai_credits)
                 FROM usage_ledger
                 WHERE {filter} AND scope = 'turn_total' AND detached_at IS NULL"
            ),
            params![param],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    tokens_at(row, 1)?,
                    row.get::<_, Option<f64>>(6)?,
                    row.get::<_, Option<f64>>(7)?,
                ))
            },
        )
        .ok()?;
    if turns == 0 {
        return None;
    }
    let money: Vec<UsageAmount> = conn
        .prepare(&format!(
            "SELECT cost_unit, SUM(cost_amount) FROM usage_ledger
             WHERE {filter} AND scope = 'turn_total' AND cost_unit IS NOT NULL
                   AND detached_at IS NULL
             GROUP BY cost_unit ORDER BY MIN(id)"
        ))
        .and_then(|mut stmt| {
            stmt.query_map(params![param], |row| {
                Ok(UsageAmount {
                    unit: row.get(0)?,
                    amount: row.get(1)?,
                })
            })
            .map(|rows| rows.filter_map(Result::ok).collect())
        })
        .unwrap_or_default();
    let mut costs = money;
    costs.extend(amounts(None, premium, credits));
    Some(UsageTotals {
        tokens,
        costs,
        turns: turns as u64,
    })
}

/// The rows of `owner_id`'s sub-agents: recorded with it as their owner, by
/// a thread that was a sub-agent; then its side threads', likewise, with
/// those of the sub-agents they started. The role is the row's own, so a
/// side thread deleted since still counts (`pass_side_thread_ledger_up`).
const SUB_AGENT_ROWS: &str = "owner_thread_id = ?1 AND thread_role = 'sub-agent'";
const SIDE_THREAD_ROWS: &str = "((owner_thread_id = ?1 AND thread_role = 'side')
     OR owner_thread_id IN
         (SELECT id FROM threads WHERE owner_thread_id = ?1 AND role = 'side'))";

/// A thread's usage with its side threads' and sub-agents' (`get_owner_usage`):
/// its own totals, its side threads' added up, each sub-agent's, and theirs
/// added up, per unit; three parts that don't overlap.
/// Only rows that aren't detached, as for the thread's own figures.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct OwnerUsage {
    /// The thread's own rows alone.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub own: Option<UsageTotals>,
    /// Its side threads' rows and their sub-agents', added up.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub side_threads: Option<UsageTotals>,
    /// By the sub-agent's thread id; only those that reported usage.
    pub sub_agents: HashMap<String, UsageTotals>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub sub_agent_total: Option<UsageTotals>,
}

pub fn owner_usage(db: &Db, owner_id: &str) -> OwnerUsage {
    let conn = db.reader();
    let ids: Vec<String> = conn
        .prepare(&format!(
            "SELECT DISTINCT thread_id FROM usage_ledger
             WHERE {SUB_AGENT_ROWS} AND scope = 'turn_total' AND detached_at IS NULL
               AND thread_id IN (SELECT id FROM threads)"
        ))
        .and_then(|mut stmt| {
            stmt.query_map(params![owner_id], |r| r.get(0))?
                .collect::<rusqlite::Result<Vec<_>>>()
        })
        .unwrap_or_default();
    OwnerUsage {
        own: totals_where(&conn, "thread_id = ?1", owner_id),
        side_threads: totals_where(&conn, SIDE_THREAD_ROWS, owner_id),
        sub_agents: ids
            .into_iter()
            .filter_map(|id| {
                let totals = totals_where(&conn, "thread_id = ?1", &id)?;
                Some((id, totals))
            })
            .collect(),
        sub_agent_total: totals_where(&conn, SUB_AGENT_ROWS, owner_id),
    }
}

/// The thread was cleared or deleted: its rows stay for the period
/// and project totals, but no longer count as the thread's.
pub(super) fn detach_thread_ledger(conn: &Connection, thread_id: &str) {
    let _ = conn.execute(
        "UPDATE usage_ledger SET detached_at = ?2
         WHERE thread_id = ?1 AND detached_at IS NULL",
        params![thread_id, now()],
    );
}

/// Side thread `side_id` is about to be deleted on its own: what its
/// sub-agents spent stays in its main thread's **Side threads** figure, so
/// their rows become the main thread's, as a side thread's own rows are.
pub(super) fn pass_side_thread_ledger_up(conn: &Connection, side_id: &str) {
    let _ = conn.execute(
        "UPDATE usage_ledger
         SET thread_role = 'side',
             owner_thread_id = (SELECT owner_thread_id FROM threads WHERE id = ?1)
         WHERE owner_thread_id = ?1 AND detached_at IS NULL",
        params![side_id],
    );
}

/// The owner was deleted: rows recorded with it as their owner stop
/// counting as its too (they stay for the period and project totals).
pub(super) fn detach_owned_ledger(conn: &Connection, owner_id: &str) {
    let _ = conn.execute(
        "UPDATE usage_ledger SET detached_at = ?2
         WHERE owner_thread_id = ?1 AND detached_at IS NULL",
        params![owner_id, now()],
    );
}

/// One turn's total for Settings > Usage (`usage_report`), with its links.
/// Every amount in its own unit; a unit nobody reported is absent.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SpendRow {
    /// When the turn ended, Unix seconds.
    pub at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub project_id: Option<String>,
    /// The project's name, when it still has a row.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub project_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub task_id: Option<String>,
    /// The agent's registry id, when the connection knew it.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub backend_id: Option<String>,
    /// The agent's own name (ACP `initialize`'s `info.name`).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub engine: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub model: Option<String>,
    pub costs: Vec<UsageAmount>,
}

/// Every turn total recorded in `[from, to)` (Unix seconds), oldest first,
/// whether or not its thread still exists.
pub fn usage_report(db: &Db, from: i64, to: i64) -> Vec<SpendRow> {
    let conn = db.reader();
    let Ok(mut stmt) = conn.prepare(
        "SELECT l.created_at, l.project_id, p.name, l.task_id, l.backend_id,
                l.engine, l.model, l.cost_amount, l.cost_unit,
                l.premium_requests, l.ai_credits
         FROM usage_ledger l LEFT JOIN projects p ON p.id = l.project_id
         WHERE l.scope = 'turn_total' AND l.created_at >= ?1 AND l.created_at < ?2
         ORDER BY l.created_at, l.id",
    ) else {
        return Vec::new();
    };
    let rows = stmt.query_map(params![from, to], |row| {
        let cost = match (
            row.get::<_, Option<f64>>(7)?,
            row.get::<_, Option<String>>(8)?,
        ) {
            (Some(amount), Some(unit)) => Some(UsageAmount { amount, unit }),
            _ => None,
        };
        Ok(SpendRow {
            at: row.get(0)?,
            project_id: row.get(1)?,
            project_name: row.get(2)?,
            task_id: row.get(3)?,
            backend_id: row.get(4)?,
            engine: row.get(5)?,
            model: row.get(6)?,
            costs: amounts(cost, row.get(9)?, row.get(10)?),
        })
    });
    rows.map(|r| r.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::thread::ChatMessage;

    /// `thread_id`'s own turns added up.
    fn usage_totals(db: &Db, thread_id: &str) -> Option<UsageTotals> {
        totals_where(&db.reader(), "thread_id = ?1", thread_id)
    }

    fn temp_db() -> Db {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        Db::open(path)
    }

    fn say(db: &Db, role: &str) {
        super::super::save_message(
            db,
            "c",
            "/proj",
            &ChatMessage {
                role: role.into(),
                content: "x".into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
    }

    fn total(input: u64, cost: Option<(f64, &str)>, premium: Option<f64>) -> LedgerRow {
        LedgerRow {
            scope: "turn_total".into(),
            source: "ai-leash".into(),
            tokens: TokenCounts {
                input: Some(input),
                output: Some(1),
                ..Default::default()
            },
            cost: cost.map(|(amount, unit)| UsageAmount {
                amount,
                unit: unit.into(),
            }),
            premium_requests: premium,
            ..Default::default()
        }
    }

    #[test]
    fn a_turn_links_its_rows_to_the_message_that_opened_it() {
        let db = temp_db();
        say(&db, "user");
        let call = LedgerRow {
            scope: "call".into(),
            source: "x".into(),
            ..Default::default()
        };
        insert_ledger_row(&db, "c", &call);
        let turn = close_ledger_turn(&db, "c", Some(&total(10, Some((0.5, "USD")), None)));
        assert!(turn.is_some());
        let conn = db.0.lock().unwrap();
        let unlinked: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM usage_ledger WHERE turn_id IS NULL",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(unlinked, 0);
        let reports = turn_reports(&conn, "c");
        assert_eq!(
            reports[&turn.unwrap()].costs,
            vec![UsageAmount {
                amount: 0.5,
                unit: "USD".into()
            }]
        );
    }

    #[test]
    fn cleared_and_deleted_threads_keep_their_rows_for_the_report() {
        let db = temp_db();
        say(&db, "user");
        close_ledger_turn(&db, "c", Some(&total(10, Some((0.5, "USD")), None)));
        // a turn in flight when the thread is cleared
        insert_ledger_row(
            &db,
            "c",
            &LedgerRow {
                scope: "call".into(),
                source: "x".into(),
                ..Default::default()
            },
        );
        crate::db::clear_thread(&db, "c");
        assert_eq!(usage_totals(&db, "c"), None);
        say(&db, "user");
        let turn = close_ledger_turn(&db, "c", Some(&total(5, Some((0.25, "USD")), None)));
        let totals = usage_totals(&db, "c").unwrap();
        assert_eq!((totals.turns, totals.tokens.input), (1, Some(5)));
        {
            let conn = db.0.lock().unwrap();
            // the cleared thread's row in flight isn't the new turn's
            let linked: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM usage_ledger WHERE turn_id = ?1",
                    params![turn],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(linked, 1);
            assert_eq!(turn_reports(&conn, "c").len(), 1);
        }
        crate::db::delete_thread(&db, "c");
        assert_eq!(usage_totals(&db, "c"), None);
        let report = usage_report(&db, 0, i64::MAX);
        let usd: Vec<f64> = report.iter().map(|r| r.costs[0].amount).collect();
        assert_eq!(usd, vec![0.5, 0.25]);
        assert!(report.iter().all(|r| r.project_id.is_some()));
    }

    #[test]
    fn an_owner_sees_its_side_threads_and_each_sub_agents_spend() {
        let db = temp_db();
        say(&db, "user");
        close_ledger_turn(&db, "c", Some(&total(10, Some((0.5, "USD")), None)));
        let conn_add = |id: &str, role: &str| {
            db.0.lock()
                .unwrap()
                .execute(
                    "INSERT INTO threads
                     (id, project_root, created_at, updated_at, owner_thread_id, role)
                     VALUES (?1, '/proj', 0, 0, 'c', ?2)",
                    params![id, role],
                )
                .unwrap();
        };
        conn_add("s1", "sub-agent");
        conn_add("s2", "sub-agent");
        conn_add("side", "side");
        for (id, cost, premium) in [
            ("s1", Some((0.25, "USD")), None),
            ("s2", None, Some(2.0)),
            ("side", Some((9.0, "USD")), None),
        ] {
            close_ledger_turn(&db, id, Some(&total(1, cost, premium)));
        }
        let usage = owner_usage(&db, "c");
        // the side thread counts apart from the thread's own
        let own = usage.own.as_ref().unwrap();
        assert_eq!(own.turns, 1);
        assert_eq!(
            own.costs,
            vec![UsageAmount {
                amount: 0.5,
                unit: "USD".into()
            }]
        );
        assert_eq!(usage.side_threads.as_ref().unwrap().turns, 1);
        assert_eq!(usage.sub_agents.len(), 2);
        assert_eq!(
            usage.sub_agent_total.unwrap().costs,
            vec![
                UsageAmount {
                    amount: 0.25,
                    unit: "USD".into()
                },
                UsageAmount {
                    amount: 2.0,
                    unit: PREMIUM_REQUESTS.into()
                },
            ]
        );
        // a deleted sub-agent leaves the per-sub-agent list, but what it
        // spent stays in the total
        crate::db::delete_sub_agent(&db, "s1");
        let usage = owner_usage(&db, "c");
        assert!(!usage.sub_agents.contains_key("s1"));
        assert_eq!(usage.sub_agent_total.unwrap().turns, 2);
        // a side thread deleted on its own still counts for its main thread
        crate::db::delete_thread(&db, "side");
        let usage = owner_usage(&db, "c");
        assert_eq!(usage.side_threads.unwrap().turns, 1);
        assert_eq!(usage.own.unwrap().turns, 1);
        // deleting the main thread detaches everything it owned
        crate::db::delete_thread(&db, "c");
        assert_eq!(owner_usage(&db, "c"), OwnerUsage::default());
    }

    #[test]
    fn a_side_threads_sub_agents_count_with_it_even_once_its_closed() {
        let db = temp_db();
        say(&db, "user");
        crate::db::ensure_side_thread(&db, "side", "c").unwrap();
        crate::db::record_sub_agent_started(&db, "sub", "side", "look", "m", None);
        close_ledger_turn(&db, "side", Some(&total(1, Some((1.0, "USD")), None)));
        close_ledger_turn(&db, "sub", Some(&total(1, Some((0.25, "USD")), None)));

        // The side thread sees its own sub-agent; the main thread, one figure.
        assert_eq!(owner_usage(&db, "side").sub_agents.len(), 1);
        let check = |db: &Db| {
            let usage = owner_usage(db, "c");
            assert!(usage.sub_agents.is_empty() && usage.sub_agent_total.is_none());
            let side = usage.side_threads.unwrap();
            assert_eq!(side.turns, 2);
            assert_eq!(side.costs[0].amount, 1.25);
        };
        check(&db);
        crate::db::delete_thread(&db, "side");
        assert!(crate::db::get_thread(&db, "sub").is_none());
        check(&db);
        crate::db::delete_thread(&db, "c");
        assert_eq!(owner_usage(&db, "c"), OwnerUsage::default());
    }

    #[test]
    fn a_sub_agent_stopped_with_its_side_thread_keeps_its_cost_but_not_its_row() {
        let db = temp_db();
        say(&db, "user");
        crate::db::ensure_side_thread(&db, "side", "c").unwrap();
        crate::db::record_sub_agent_started(&db, "sub", "side", "look", "m", None);
        assert_eq!(crate::db::mark_deleted(&db, "side"), ["side", "sub"]);
        crate::db::delete_thread(&db, "side");

        // Its turn ends only now.
        let message = ChatMessage {
            role: "assistant".into(),
            content: "Error: stopped".into(),
            tool_calls: None,
            attachments: Vec::new(),
        };
        crate::db::save_message(&db, "sub", "/proj", &message);
        crate::db::start_streaming_message(&db, "sub", "/proj", "assistant");
        close_ledger_turn(&db, "sub", Some(&total(1, Some((0.25, "USD")), None)));

        assert!(crate::db::get_thread(&db, "sub").is_none());
        assert!(crate::db::load_messages(&db, "sub").is_empty());
        assert!(crate::db::is_deleted(&db, "sub") && !crate::db::is_deleted(&db, "c"));
        let side = owner_usage(&db, "c").side_threads.unwrap();
        assert_eq!(side.costs[0].amount, 0.25);
        assert!(usage_report(&db, 0, i64::MAX)[0].project_id.is_some());
    }

    #[test]
    fn a_side_threads_premium_requests_count_apart_from_its_owners() {
        // The dev app's Copilot thread: its own turns in dollars and premium
        // requests, a side thread's turn of one premium request, a sub-agent's
        // in dollars.
        let db = temp_db();
        say(&db, "user");
        close_ledger_turn(&db, "c", Some(&total(10, Some((0.5, "USD")), None)));
        say(&db, "user");
        close_ledger_turn(&db, "c", Some(&total(10, None, Some(1.0))));
        for (id, role) in [("side", "side"), ("sub", "sub-agent")] {
            db.0.lock()
                .unwrap()
                .execute(
                    "INSERT INTO threads
                     (id, project_root, created_at, updated_at, owner_thread_id, role)
                     VALUES (?1, '/proj', 0, 0, 'c', ?2)",
                    params![id, role],
                )
                .unwrap();
        }
        close_ledger_turn(&db, "side", Some(&total(1, None, Some(1.0))));
        close_ledger_turn(&db, "sub", Some(&total(1, Some((0.25, "USD")), None)));

        let usage = owner_usage(&db, "c");
        let usd = |amount| UsageAmount {
            amount,
            unit: "USD".into(),
        };
        let premium = |amount| UsageAmount {
            amount,
            unit: PREMIUM_REQUESTS.into(),
        };
        let own = usage.own.unwrap();
        assert_eq!(own.turns, 2);
        assert_eq!(own.costs, vec![usd(0.5), premium(1.0)]);
        assert_eq!(usage.side_threads.unwrap().costs, vec![premium(1.0)]);
        assert_eq!(usage.sub_agent_total.unwrap().costs, vec![usd(0.25)]);
        assert!(!usage.sub_agents.contains_key("side"));
    }

    #[test]
    fn totals_add_up_turns_and_keep_units_apart() {
        let db = temp_db();
        assert_eq!(usage_totals(&db, "c"), None);
        say(&db, "user");
        close_ledger_turn(&db, "c", Some(&total(10, Some((0.5, "USD")), None)));
        say(&db, "user");
        close_ledger_turn(&db, "c", Some(&total(5, Some((0.25, "USD")), Some(2.0))));
        // reported rows never count, only turn totals
        insert_ledger_row(
            &db,
            "c",
            &LedgerRow {
                scope: "call".into(),
                source: "x".into(),
                tokens: TokenCounts {
                    input: Some(1000),
                    ..Default::default()
                },
                ..Default::default()
            },
        );
        let totals = usage_totals(&db, "c").unwrap();
        assert_eq!(totals.turns, 2);
        assert_eq!(totals.tokens.input, Some(15));
        assert_eq!(totals.tokens.reasoning, None);
        assert_eq!(
            totals.costs,
            vec![
                UsageAmount {
                    amount: 0.75,
                    unit: "USD".into()
                },
                UsageAmount {
                    amount: 2.0,
                    unit: PREMIUM_REQUESTS.into()
                },
            ]
        );
    }
}
