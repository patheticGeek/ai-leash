//! The usage ledger, ACP side: what an agent reports about usage and cost
//! during a turn goes into `db::usage_ledger` as reported, and when the
//! turn ends its total is worked out, stored, and sent to the thread
//! (`thread://{id}/turn_report`, and `usage://changed` for the views that
//! add threads up).
//!
//! Standard ACP first, our extension only where ACP has no field:
//! - money: `usage_update.cost`, the session's cumulative cost; the turn's
//!   share is how much it grew while the turn ran (a cost that went down
//!   or changed unit started over);
//! - tokens: the idle `state_update`'s end-of-turn `usage` (unstable);
//! - compactions: the `compaction_update`s that completed;
//! - permission denials: the requests the user answered no to;
//! - our `_sh.pgd.ai-leash/ledger` records (an agent sends them when the
//!   client opts in with `ledger`): per-call and per-turn tokens, latency,
//!   an estimate in USD, premium requests and AI credits; and the idle
//!   state's `_meta` `permissionDenials`, which covers the user's no too.
//!
//! Each figure of a turn's total comes from one source: the standard one
//! when the agent sent it, else the agent's per-turn records, else its
//! per-call ones. So a figure is never counted twice, and a figure nobody
//! reported stays out (an agent without our extension gives less detail).
//! Nothing here knows any one agent.

use super::events::emit_acp_debug;
use super::extension::NAMESPACE;
use crate::db::{self, LedgerRow};
use crate::shell::AppHandleExt;
use crate::state::AppState;
use crate::thread::usage::{TokenCounts, TurnReport, UsageAmount};
use agent_client_protocol::v2::schema as v2;
use agent_client_protocol::JsonRpcNotification;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::sync::{Arc, Mutex as StdMutex};
use tauri::{AppHandle, Emitter, Manager};

/// `_sh.pgd.ai-leash/ledger`: one record, read leniently (`record_row`).
#[derive(Debug, Clone, Serialize, Deserialize, JsonRpcNotification)]
#[notification(method = "_sh.pgd.ai-leash/ledger")]
#[serde(rename_all = "camelCase")]
pub(super) struct LedgerNotification {
    pub session_id: String,
    #[serde(flatten)]
    pub record: Map<String, Value>,
}

/// Per connection: what the turn in flight has reported so far.
pub(super) type SharedTally = Arc<StdMutex<Tally>>;

/// The model that replied to a turn, as its agent's records describe it.
#[derive(Default)]
pub(crate) struct Replied {
    pub model: Option<String>,
    pub name: Option<String>,
    pub provider: Option<String>,
    pub effort: Option<String>,
    pub auto: bool,
}

#[derive(Default)]
pub(super) struct Tally {
    /// The agent's name (`initialize`'s `info`), for the rows.
    pub engine: Option<String>,
    /// The agent's registry id (`acp::quota::agent_for`), for the rows.
    pub backend_id: Option<String>,
    /// The session's cumulative cost as last reported on this connection.
    last_cost: Option<UsageAmount>,
    /// `last_cost` when the turn began.
    start_cost: Option<UsageAmount>,
    /// A cost came in while the turn ran.
    cost_seen: bool,
    /// Our extension's records this turn.
    records: Vec<LedgerRow>,
    /// Compactions that completed this turn, by id.
    compactions: HashSet<String>,
    /// Permission requests answered no this turn.
    refusals: u64,
}

impl Tally {
    pub fn begin_turn(&mut self) {
        self.start_cost = self.last_cost.clone();
        self.cost_seen = false;
        self.records.clear();
        self.compactions.clear();
        self.refusals = 0;
    }

    /// A `usage_update.cost` (`None`: cleared). The row to store, when it
    /// says something new.
    fn cost(&mut self, cost: Option<UsageAmount>) -> Option<LedgerRow> {
        self.cost_seen = true;
        if cost == self.last_cost {
            return None;
        }
        self.last_cost = cost.clone();
        Some(LedgerRow {
            scope: "session".into(),
            source: "acp:usage_update.cost".into(),
            engine: self.engine.clone(),
            backend_id: self.backend_id.clone(),
            cost: Some(cost?),
            ..Default::default()
        })
    }

    pub fn compaction(&mut self, id: &str) {
        self.compactions.insert(id.to_string());
    }

    pub fn refused(&mut self) {
        self.refusals += 1;
    }

    /// The turn's money: the cumulative cost's growth, when one came in.
    fn cost_growth(&self) -> Option<UsageAmount> {
        if !self.cost_seen {
            return None;
        }
        let now = self.last_cost.clone()?;
        match &self.start_cost {
            Some(start) if start.unit == now.unit && now.amount >= start.amount => {
                Some(UsageAmount {
                    amount: now.amount - start.amount,
                    unit: now.unit,
                })
            }
            _ => Some(now),
        }
    }

    /// What the turn added up to (see the module doc), or `None` when it
    /// reported nothing at all.
    /// The model the agent's records name for its own calls (a sub-agent's
    /// may differ), else any record's: Settings > Usage breaks spend down by
    /// it, and the transcript shows it when it isn't the one picked. A turn
    /// whose agent sent no records has none.
    fn replied_model(&self) -> Option<String> {
        self.replied_record().and_then(|r| r.model.clone())
    }

    /// The record that names the turn's model (`replied_model`).
    fn replied_record(&self) -> Option<&LedgerRow> {
        self.records
            .iter()
            .filter(|r| r.sub_agent.is_none())
            .chain(self.records.iter())
            .find(|r| r.model.is_some())
    }

    /// What the agent said of the model that replied: its id, name, who
    /// served it, the effort it ran at and whether Auto picked it.
    pub(super) fn replied(&self) -> Replied {
        let Some(row) = self.replied_record() else {
            return Replied::default();
        };
        let detail = |key: &str| {
            row.details
                .as_ref()
                .and_then(|d| d.get(key))
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        };
        Replied {
            model: row.model.clone(),
            name: detail("modelName"),
            provider: detail("provider"),
            effort: detail("effort"),
            auto: row
                .details
                .as_ref()
                .and_then(|d| d.get("auto"))
                .and_then(Value::as_bool)
                .unwrap_or(false),
        }
    }

    fn turn_total(&self, usage: Option<&v2::Usage>, meta: Option<&v2::Meta>) -> Option<LedgerRow> {
        let tokens = match usage {
            Some(u) => standard_tokens(u),
            None => TokenCounts {
                input: pick(&self.records, |r| r.tokens.input.map(|n| n as f64)).map(|n| n as u64),
                output: pick(&self.records, |r| r.tokens.output.map(|n| n as f64))
                    .map(|n| n as u64),
                reasoning: pick(&self.records, |r| r.tokens.reasoning.map(|n| n as f64))
                    .map(|n| n as u64),
                cache_read: pick(&self.records, |r| r.tokens.cache_read.map(|n| n as f64))
                    .map(|n| n as u64),
                cache_write: pick(&self.records, |r| r.tokens.cache_write.map(|n| n as f64))
                    .map(|n| n as u64),
            },
        };
        let cost = self.cost_growth().or_else(|| record_money(&self.records));
        let premium_requests = pick(&self.records, |r| r.premium_requests);
        let ai_credits = pick(&self.records, |r| r.ai_credits);
        let reported = meta
            .and_then(|m| m.get(NAMESPACE))
            .and_then(|ours| ours.get("permissionDenials"))
            .and_then(Value::as_u64);
        let permission_denials = reported.or((self.refusals > 0).then_some(self.refusals));
        let compactions = self.compactions.len() as u64;
        if tokens.is_empty()
            && cost.is_none()
            && premium_requests.is_none()
            && ai_credits.is_none()
            && permission_denials.unwrap_or(0) == 0
            && compactions == 0
        {
            return None;
        }
        let model = self.replied_model();
        Some(LedgerRow {
            scope: "turn_total".into(),
            source: "ai-leash".into(),
            engine: self.engine.clone(),
            backend_id: self.backend_id.clone(),
            model,
            tokens,
            cost,
            premium_requests,
            ai_credits,
            permission_denials,
            compactions: Some(compactions),
            ..Default::default()
        })
    }
}

/// ACP's end-of-turn usage in our dimensions.
fn standard_tokens(u: &v2::Usage) -> TokenCounts {
    TokenCounts {
        input: Some(u.input_tokens),
        output: Some(u.output_tokens),
        reasoning: u.thought_tokens,
        cache_read: u.cached_read_tokens,
        cache_write: u.cached_write_tokens,
    }
}

/// One figure of the turn from the agent's records: the sum over its
/// per-turn records when any reports it, else over its per-call ones.
fn pick(records: &[LedgerRow], figure: impl Fn(&LedgerRow) -> Option<f64>) -> Option<f64> {
    ["turn", "call"].iter().find_map(|scope| {
        let values: Vec<f64> = records
            .iter()
            .filter(|r| r.scope == *scope)
            .filter_map(&figure)
            .collect();
        (!values.is_empty()).then(|| values.iter().sum())
    })
}

/// The money the agent's records put on the turn, in the first unit they
/// name (per-turn records first), when no standard cost came in.
fn record_money(records: &[LedgerRow]) -> Option<UsageAmount> {
    ["turn", "call"].iter().find_map(|scope| {
        let mut costs = records
            .iter()
            .filter(|r| r.scope == *scope)
            .filter_map(|r| r.cost.as_ref());
        let first = costs.next()?;
        let amount = first.amount
            + costs
                .filter(|c| c.unit == first.unit)
                .map(|c| c.amount)
                .sum::<f64>();
        Some(UsageAmount {
            amount,
            unit: first.unit.clone(),
        })
    })
}

fn number(record: &Map<String, Value>, key: &str) -> Option<f64> {
    record
        .get(key)
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite() && *n >= 0.0)
}

fn count(record: &Map<String, Value>, key: &str) -> Option<u64> {
    number(record, key).map(|n| n.round() as u64)
}

fn text(record: &Map<String, Value>, key: &str) -> Option<String> {
    record.get(key).and_then(Value::as_str).map(str::to_string)
}

/// One of our ledger records as a row. The record's `billing` is the
/// vendor's unit for it: an `estimated_usd` estimate becomes the row's
/// money (marked an estimate), a `premium_request_multiplier` (not a
/// charge) goes in `details` with anything else the record said.
fn record_row(record: &Map<String, Value>, engine: Option<String>) -> LedgerRow {
    let mut details = Map::new();
    let mut cost = None;
    if let Some(billing) = record.get("billing").and_then(Value::as_object) {
        let value = number(billing, "value");
        match billing.get("kind").and_then(Value::as_str) {
            Some("estimated_usd") => {
                cost = value.map(|amount| UsageAmount {
                    amount,
                    unit: "USD".into(),
                });
                details.insert("estimated".into(), json!(true));
                if let Some(basis) = billing.get("basis") {
                    details.insert("basis".into(), basis.clone());
                }
            }
            Some("premium_request_multiplier") => {
                if let Some(v) = value {
                    details.insert("premiumRequestMultiplier".into(), json!(v));
                }
            }
            _ => {
                details.insert("billing".into(), Value::Object(billing.clone()));
            }
        }
    }
    // What the agent says of the model besides its id: its name, who served
    // it, the effort it ran at, whether its Auto picked it.
    for key in ["initiator", "modelName", "provider", "effort", "auto"] {
        if let Some(value) = record.get(key).filter(|v| !v.is_null()) {
            details.insert(key.into(), value.clone());
        }
    }
    LedgerRow {
        scope: match record.get("scope").and_then(Value::as_str) {
            Some("turn") => "turn".into(),
            _ => "call".into(),
        },
        source: text(record, "source").unwrap_or_else(|| "acp:ledger".into()),
        engine,
        model: text(record, "model"),
        sub_agent: text(record, "subagentId"),
        tokens: TokenCounts {
            input: count(record, "inputTokens"),
            output: count(record, "outputTokens"),
            reasoning: count(record, "reasoningTokens"),
            cache_read: count(record, "cacheReadTokens"),
            cache_write: count(record, "cacheWriteTokens"),
        },
        cost,
        premium_requests: number(record, "premiumRequests"),
        ai_credits: number(record, "aiCredits"),
        duration_ms: count(record, "durationMs"),
        ttft_ms: count(record, "timeToFirstTokenMs"),
        details: (!details.is_empty()).then_some(Value::Object(details)),
        ..Default::default()
    }
}

/// A `usage_update` with a `cost` (standard): kept as the session's
/// cumulative figure.
pub(super) fn on_cost(
    app: &AppHandle,
    thread_id: &str,
    tally: &SharedTally,
    cost: Option<UsageAmount>,
) {
    let row = tally.lock().unwrap().cost(cost);
    if let Some(row) = row {
        db::insert_ledger_row(&app.state::<AppState>().db, thread_id, &row);
    }
}

/// One of our ledger records.
pub(super) fn on_record(
    app: &AppHandle,
    thread_id: &str,
    tally: &SharedTally,
    n: &LedgerNotification,
) {
    emit_acp_debug(
        app,
        thread_id,
        "received",
        "_sh.pgd.ai-leash/ledger",
        json!(n),
    );
    let row = {
        let mut t = tally.lock().unwrap();
        let mut row = record_row(&n.record, t.engine.clone());
        row.backend_id = t.backend_id.clone();
        t.records.push(row.clone());
        row
    };
    db::insert_ledger_row(&app.state::<AppState>().db, thread_id, &row);
}

/// The turn ended (`idle` is its idle state, when it reached one): its
/// rows are linked to it, its total stored and sent to the thread, with the
/// thread's new totals.
pub(super) fn end_turn(
    app: &AppHandle,
    thread_id: &str,
    tally: &SharedTally,
    idle: Option<&v2::IdleStateUpdate>,
) {
    let usage = idle.and_then(|i| i.usage.as_deref());
    let meta = idle.and_then(|i| i.meta.as_ref());
    let (total, engine, backend_id, replied) = {
        let t = tally.lock().unwrap();
        (
            t.turn_total(usage, meta),
            t.engine.clone(),
            t.backend_id.clone(),
            t.replied(),
        )
    };
    let backend_for_turn = backend_id.clone();
    let state = app.state::<AppState>();
    if let Some(u) = usage {
        let row = LedgerRow {
            scope: "turn".into(),
            source: "acp:state_update.usage".into(),
            engine,
            backend_id,
            tokens: standard_tokens(u),
            ..Default::default()
        };
        db::insert_ledger_row(&state.db, thread_id, &row);
    }
    db::close_ledger_turn(&state.db, thread_id, total.as_ref());
    let models = super::process::turn_models(app, thread_id, backend_for_turn.as_deref(), replied);
    let shown = db::finish_turn(&state.db, thread_id, &models)
        .and_then(|turn_id| db::last_turn(&state.db, thread_id, Some(turn_id + 1)))
        .and_then(|turn| db::turn_model(&turn));
    let Some(total) = total else {
        // Nothing reported but the model: the report carries just that.
        if let Some(model) = shown {
            let report = TurnReport {
                model: Some(model),
                ..Default::default()
            };
            let _ = app.emit(&format!("thread://{thread_id}/turn_report"), &report);
        }
        return;
    };
    let report = TurnReport {
        tokens: total.tokens.clone(),
        costs: total
            .cost
            .iter()
            .cloned()
            .chain(total.premium_requests.map(|amount| UsageAmount {
                amount,
                unit: db::PREMIUM_REQUESTS.into(),
            }))
            .chain(total.ai_credits.map(|amount| UsageAmount {
                amount,
                unit: db::AI_CREDITS.into(),
            }))
            .collect(),
        permission_denials: total.permission_denials,
        compactions: total.compactions.unwrap_or(0),
        model: shown,
    };
    let _ = app.emit(&format!("thread://{thread_id}/turn_report"), &report);
    crate::thread::usage::emit_usage_changed(app.ctx(), thread_id);
}

/// What our `initialize` says under `capabilities._meta`: we take ledger
/// records.
pub(super) fn client_meta() -> v2::Meta {
    let mut meta = v2::Meta::new();
    meta.insert(NAMESPACE.into(), json!({ "ledger": true }));
    meta
}

#[cfg(test)]
mod tests {
    use super::*;

    fn usd(amount: f64) -> Option<UsageAmount> {
        Some(UsageAmount {
            amount,
            unit: "USD".into(),
        })
    }

    fn record(value: Value) -> LedgerRow {
        record_row(value.as_object().unwrap(), None)
    }

    #[test]
    fn a_turns_cost_is_how_much_the_cumulative_cost_grew() {
        let mut t = Tally::default();
        t.cost(usd(1.0));
        t.begin_turn();
        t.cost(usd(1.25));
        t.cost(usd(1.5));
        let total = t.turn_total(None, None).unwrap();
        assert_eq!(total.cost, usd(0.5));
        // a turn that reported no cost has none, even with one on record
        t.begin_turn();
        assert_eq!(t.turn_total(None, None), None);
        // a cost that went down started over
        t.begin_turn();
        t.cost(usd(0.2));
        assert_eq!(t.turn_total(None, None).unwrap().cost, usd(0.2));
    }

    #[test]
    fn the_standard_cost_wins_over_an_estimate_on_record() {
        let mut t = Tally::default();
        t.begin_turn();
        t.records.push(record(json!({
            "scope": "turn", "model": "m", "inputTokens": 10, "outputTokens": 2,
            "billing": { "kind": "estimated_usd", "value": 0.3, "basis": "list" },
        })));
        assert_eq!(t.turn_total(None, None).unwrap().cost, usd(0.3));
        t.cost(usd(0.31));
        assert_eq!(t.turn_total(None, None).unwrap().cost, usd(0.31));
    }

    #[test]
    fn records_count_per_turn_or_per_call_never_both() {
        let mut t = Tally::default();
        t.begin_turn();
        for scope in ["call", "call", "turn"] {
            t.records.push(record(json!({
                "scope": scope, "inputTokens": 10, "outputTokens": 2, "aiCredits": 0.5,
            })));
        }
        // a charge with no tokens: premium requests from the turn record
        t.records
            .push(record(json!({ "scope": "turn", "premiumRequests": 1.5 })));
        let total = t.turn_total(None, None).unwrap();
        assert_eq!(total.tokens.input, Some(10));
        assert_eq!(total.ai_credits, Some(0.5));
        assert_eq!(total.premium_requests, Some(1.5));
        // the multiplier is no charge
        let call = record(json!({
            "inputTokens": 1, "outputTokens": 1,
            "billing": { "kind": "premium_request_multiplier", "value": 3 },
        }));
        assert_eq!(call.premium_requests, None);
        assert_eq!(
            call.details,
            Some(json!({ "premiumRequestMultiplier": 3.0 }))
        );
    }

    #[test]
    fn the_standard_end_of_turn_usage_wins_over_records() {
        let mut t = Tally::default();
        t.begin_turn();
        t.records
            .push(record(json!({ "inputTokens": 999, "outputTokens": 1 })));
        let usage: v2::Usage = serde_json::from_value(
            json!({ "totalTokens": 30, "inputTokens": 20, "outputTokens": 10 }),
        )
        .unwrap();
        let total = t.turn_total(Some(&usage), None).unwrap();
        assert_eq!(total.tokens.input, Some(20));
        assert_eq!(total.tokens.reasoning, None);
    }

    #[test]
    fn the_agents_denial_count_replaces_the_clients() {
        let mut t = Tally::default();
        t.begin_turn();
        t.refused();
        assert_eq!(
            t.turn_total(None, None).unwrap().permission_denials,
            Some(1)
        );
        let meta = json!({ NAMESPACE: { "permissionDenials": 3 } });
        let meta = meta.as_object().unwrap();
        assert_eq!(
            t.turn_total(None, Some(meta)).unwrap().permission_denials,
            Some(3)
        );
        t.compaction("c1");
        t.compaction("c1");
        assert_eq!(t.turn_total(None, None).unwrap().compactions, Some(1));
    }
}
