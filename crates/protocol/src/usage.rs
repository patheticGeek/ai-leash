//! What threads have used: what the usage ledger adds up, and an agent's
//! account quota.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Token counts by dimension, as ACP counts them: `input` includes the
/// cached tokens and `output` the reasoning ones. A dimension nobody
/// reported is left out, never zero.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TokenCounts {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub input: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub output: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub reasoning: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub cache_read: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub cache_write: Option<u64>,
}

impl TokenCounts {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

/// An amount in one unit. Amounts in different units are never added up:
/// `unit` is an ISO 4217 currency code (an agent's `usage_update.cost`, or
/// a vendor's estimate in USD), another unit an agent's cost names, or one
/// of ours: `premium_requests`, `ai_credits`.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UsageAmount {
    pub amount: f64,
    pub unit: String,
}

/// Turns added up (`get_owner_usage`), each dimension and unit on its own.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct UsageTotals {
    pub tokens: TokenCounts,
    pub costs: Vec<UsageAmount>,
    /// How many turns reported anything.
    pub turns: u64,
}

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

/// An agent's account quota as it last reported it (ACP's unstable
/// `quota/status` and `quota/status_update`, `acp::quota`), kept per agent
/// with when it came in (`db::quota`), so it shows after a restart before
/// any thread runs. `usage://quota` sends each new one; `get_quota_snapshots`
/// returns them all.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct QuotaSnapshot {
    /// The agent's registry id (`backend::registry`).
    pub agent_id: String,
    /// Its name in Settings > Agents when the snapshot came in.
    pub agent_label: String,
    /// When it came in, ms since the epoch.
    pub received_at: i64,
    /// The agent's pools, in its display order. Never empty: an empty
    /// snapshot ("no quota data") keeps the last one.
    pub pools: Vec<QuotaPoolView>,
}

/// One ACP `QuotaPool`: a limit the account shares.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct QuotaPoolView {
    pub pool_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub url: Option<String>,
    /// `available`, `exhausted`, `unavailable` or an agent's own value.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub state: Option<String>,
    pub meters: Vec<QuotaMeterView>,
}

/// One ACP `QuotaMeter`: a window or balance of a pool. Only what the agent
/// reported; nothing is filled in.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct QuotaMeterView {
    pub meter_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub label: Option<String>,
    /// 0–100, above 100 when over the limit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub used_percent: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub used: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub limit: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub remaining: Option<f64>,
    /// An ISO 4217 code, or a lowercase unit (`requests`, `credits`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub unit: Option<String>,
    /// ISO 8601 duration (`PT5H`, `P7D`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub window: Option<String>,
    /// RFC 3339.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub resets_at: Option<String>,
    /// `ok`, `warning`, `exceeded` or an agent's own value.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub status: Option<String>,
    /// One of the meters that sum the account up at a glance (our
    /// extension's `primary`, `acp::quota`): the nav panel's bars.
    #[serde(default)]
    pub primary: bool,
}
