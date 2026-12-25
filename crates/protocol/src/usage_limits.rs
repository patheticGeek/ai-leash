//! Usage limits, as the phone has them: what the `usage.…` methods (`rpc.rs`)
//! take and give. Seeing them takes Read, doing something about one Read &
//! write. The limit a thread waits on is `ThreadsStatusResult::rate_limit`, and
//! what becomes of it `ThreadTopicEvent::RateLimit`.
//!
//! Shapes of their own, under the rules in this crate's `AGENTS.md`.
//! `packages/core/src/remote/usageLimits.ts` mirrors it.

use crate::compose::Agent;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageThreadParams {
    pub thread_id: String,
}

/// Nothing, for now: it was done.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct UsageDone {}

/// How much of its limits each agent's account has used.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct UsageQuotaResult {
    /// By name. Only those that ever said.
    #[serde(default)]
    pub agents: Vec<AgentQuota>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentQuota {
    pub agent: Agent,
    /// When the agent said so, in epoch seconds.
    pub as_of: i64,
    #[serde(default)]
    pub pools: Vec<QuotaPool>,
}

/// Limits that go together, such as a plan's.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct QuotaPool {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// `available`, `exhausted`, `unavailable`, or a word of the agent's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    #[serde(default)]
    pub meters: Vec<QuotaMeter>,
}

/// One limit. Only what the agent said of it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaMeter {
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
    /// Of the last two: a currency (`USD`), or a word (`requests`).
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
    /// The agent's main ones, to show where there's little room. False, also
    /// from a computer that's too old to say.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub primary: bool,
}
