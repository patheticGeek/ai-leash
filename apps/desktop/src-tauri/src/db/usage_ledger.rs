//! `usage_ledger` table access: what agents reported about usage and cost,
//! kept as reported, linked to the conversation and the turn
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
//!   nothing is counted twice. A chat's totals are the sum of these.
//!
//! `turn_id` is the id of the `messages` row that opened the turn (the
//! user's message or a `turn_start`); rows recorded while a turn runs keep
//! it `NULL` until the turn ends. Money (`cost_amount` in `cost_unit`),
//! premium requests and AI credits are separate columns and never added
//! together. `details` holds what else a record said (the vendor's
//! multiplier, the initiator, an estimate's pricing basis) as JSON.

use super::{now, Db};
use crate::chat::usage::{TokenCounts, TurnReport, UsageAmount, UsageTotals};
use rusqlite::{params, Connection, OptionalExtension, Row};
use std::collections::HashMap;

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS usage_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT NOT NULL,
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
        created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_usage_ledger_conversation
        ON usage_ledger(conversation_id, turn_id);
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

fn insert(conn: &Connection, conversation_id: &str, turn_id: Option<i64>, row: &LedgerRow) {
    let t = &row.tokens;
    let _ = conn.execute(
        "INSERT INTO usage_ledger (
            conversation_id, turn_id, scope, source, engine, model, sub_agent,
            input_tokens, output_tokens, reasoning_tokens, cache_read_tokens,
            cache_write_tokens, cost_amount, cost_unit, premium_requests,
            ai_credits, duration_ms, ttft_ms, permission_denials, compactions,
            details, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
                   ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)",
        params![
            conversation_id,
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
        ],
    );
}

/// Records a row of the turn in flight (its `turn_id` is set when the turn
/// ends, `close_ledger_turn`).
pub fn insert_ledger_row(db: &Db, conversation_id: &str, row: &LedgerRow) {
    let conn = db.0.lock().unwrap();
    insert(&conn, conversation_id, None, row);
}

/// Ends the turn in the ledger: links the rows recorded while it ran to the
/// message that opened it (the latest user message or `turn_start`), and
/// records its `turn_total` when there is one. Returns that message's id.
pub fn close_ledger_turn(db: &Db, conversation_id: &str, total: Option<&LedgerRow>) -> Option<i64> {
    let conn = db.0.lock().unwrap();
    let turn_id: Option<i64> = conn
        .query_row(
            "SELECT MAX(id) FROM messages
             WHERE conversation_id = ?1 AND role IN ('user', 'turn_start')",
            params![conversation_id],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten()
        .flatten();
    if let Some(total) = total {
        insert(&conn, conversation_id, turn_id, total);
    }
    if turn_id.is_some() {
        let _ = conn.execute(
            "UPDATE usage_ledger SET turn_id = ?1 WHERE conversation_id = ?2 AND turn_id IS NULL",
            params![turn_id, conversation_id],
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

/// Every reported turn's figures in `conversation_id`, by the id of the
/// message that opened it — what `load_messages` hands the transcript.
pub(super) fn turn_reports(conn: &Connection, conversation_id: &str) -> HashMap<i64, TurnReport> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT turn_id, input_tokens, output_tokens, reasoning_tokens,
                cache_read_tokens, cache_write_tokens, cost_amount, cost_unit,
                premium_requests, ai_credits, permission_denials, compactions
         FROM usage_ledger
         WHERE conversation_id = ?1 AND scope = 'turn_total' AND turn_id IS NOT NULL
         ORDER BY id",
    ) else {
        return HashMap::new();
    };
    let rows = stmt.query_map(params![conversation_id], |row| {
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
            },
        ))
    });
    rows.map(|r| r.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

/// `conversation_id`'s turns added up (`None` until one reported anything):
/// each token dimension and each unit on its own.
pub fn usage_totals(db: &Db, conversation_id: &str) -> Option<UsageTotals> {
    let conn = db.reader();
    let (turns, tokens, premium, credits) = conn
        .query_row(
            "SELECT COUNT(*), SUM(input_tokens), SUM(output_tokens),
                    SUM(reasoning_tokens), SUM(cache_read_tokens),
                    SUM(cache_write_tokens), SUM(premium_requests), SUM(ai_credits)
             FROM usage_ledger WHERE conversation_id = ?1 AND scope = 'turn_total'",
            params![conversation_id],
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
        .prepare(
            "SELECT cost_unit, SUM(cost_amount) FROM usage_ledger
             WHERE conversation_id = ?1 AND scope = 'turn_total' AND cost_unit IS NOT NULL
             GROUP BY cost_unit ORDER BY MIN(id)",
        )
        .and_then(|mut stmt| {
            stmt.query_map(params![conversation_id], |row| {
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

/// Drops a conversation's rows (it was cleared or deleted).
pub(super) fn delete_conversation_ledger(conn: &Connection, conversation_id: &str) {
    let _ = conn.execute(
        "DELETE FROM usage_ledger WHERE conversation_id = ?1",
        params![conversation_id],
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat::ChatMessage;

    fn temp_db() -> Db {
        let path = std::env::temp_dir().join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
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
