//! What threads have used: what the usage ledger adds up, and how much each
//! agent's account has left of its limits. The limit a thread waits on is with
//! the thread (`ThreadInfo::rate_limit`).

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::ops::Not;

/// What the agents' accounts have used of their limits.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UsageState {
    /// By the agent's name. Only of those that ever said.
    pub quotas: Vec<AgentQuota>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum UsageEvent {
    /// Instead of what that agent said before.
    Quota { quota: AgentQuota },
    /// A turn of the thread was counted, or what it spent isn't the thread's
    /// any more: `usage.of_thread` and `usage.report` have it. A side thread's
    /// and a sub-agent's count for the thread they belong to, too.
    Spent { thread_id: String },
    #[serde(other)]
    Unknown,
}

/// An agent's account, as the agent last said.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AgentQuota {
    pub agent: QuotaAgent,
    /// When it said so, in epoch seconds.
    pub as_of: i64,
    /// In the agent's order. Never empty: an agent that has nothing to say
    /// right now doesn't take back what it said.
    pub pools: Vec<QuotaPool>,
}

/// Its name as it was then: the agent may be gone.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct QuotaAgent {
    pub id: String,
    pub name: String,
}

/// Limits that go together, such as a plan's.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct QuotaPool {
    // The aliases are what the database has from before.
    #[serde(alias = "poolId")]
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Where to read more of it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// `available`, `exhausted`, `unavailable`, or a word of the agent's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    pub meters: Vec<QuotaMeter>,
}

/// One limit. Only what the agent said of it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct QuotaMeter {
    #[serde(alias = "meterId")]
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Above 100 when it's over the limit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub used_percent: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub used: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remaining: Option<f64>,
    /// Of the last three: a currency (`USD`), or a word (`requests`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    /// What it's counted over, as ISO 8601 has it (`PT5H`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window: Option<String>,
    /// Epoch seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resets_at: Option<i64>,
    /// `ok`, `warning`, `exceeded`, or a word of the agent's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    /// One of the agent's main ones, to show where there's little room.
    #[serde(default, skip_serializing_if = "Not::not", alias = "primary")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_primary: bool,
}

/// Token counts by dimension, as ACP counts them: `input` includes the
/// cached tokens and `output` the reasoning ones. A dimension nobody
/// reported is left out, never zero.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct TokenCounts {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_read: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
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
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UsageAmount {
    pub amount: f64,
    pub unit: String,
}

/// Turns added up, each dimension and unit on its own.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UsageTotals {
    pub tokens: TokenCounts,
    pub costs: Vec<UsageAmount>,
    /// How many turns reported anything.
    pub turns: u64,
}

/// What a thread spent, what its side threads did and what its sub-agents did:
/// three parts that don't overlap. Not what it spent before it was cleared.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct OwnerUsage {
    /// Only its own turns.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub own: Option<UsageTotals>,
    /// Its side threads' and their sub-agents'.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub side_threads: Option<UsageTotals>,
    /// By the sub-agent's thread id. Only those that reported any, and that
    /// are still there.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<BTreeMap<String, UsageTotals>>"))]
    pub sub_agents: BTreeMap<String, UsageTotals>,
    /// All of its sub-agents', those that are gone too.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sub_agent_total: Option<UsageTotals>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct UsageReportParams {
    /// Epoch seconds.
    pub from: i64,
    /// Epoch seconds: what's from then on isn't in it.
    pub to: i64,
    /// The `nextCursor` of the page before this one. Left out: from the start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct UsageReport {
    /// Every turn that ended in that time, the oldest first, whether or not its
    /// thread is still there.
    pub turns: Vec<SpendRow>,
    /// Left out: there are no more.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
}

/// One turn's total. A unit nobody reported isn't there.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct SpendRow {
    /// When the turn ended, in epoch seconds.
    pub at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// Left out, too, once the project is gone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    /// The agent's id, if that was known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    /// What the agent calls itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub costs: Vec<UsageAmount>,
}
