//! Each thread's latest context usage — how many tokens it has used of
//! its model's context window — kept in `AppState::context_usage` for the
//! app's lifetime (never on disk). Both backends report it here (native:
//! `agent_loop`, ACP: `acp/events.rs`'s `UsageUpdate`), so a thread that isn't
//! on screen (a background task thread, a queued send) still has a figure when
//! it's opened: the composer reads it with `get_context_usage` on mount and
//! then follows `thread://{id}/usage`.
//!
//! Also the shapes of what the usage ledger (`db::usage_ledger`, filled by
//! `acp::ledger`) reports: a turn's figures (`TurnReport`, on
//! `thread://{id}/turn_report` and with the turn's opening message on load)
//! and what a thread and its side threads and sub-agents add up to
//! (`UsageTotals`, in `get_owner_usage`).

use crate::app_context::AppContext;
use crate::state::blocking;
use serde::{Deserialize, Serialize};
use tauri::State;

/// `thread://{id}/usage` (and `get_context_usage`).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ContextUsage {
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
    /// The context window it's measured against, when the backend reports
    /// one (ACP does; the native loop leaves it to the model list).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub context_length: Option<u64>,
    /// The session's cumulative cost so far, when an ACP agent reports one
    /// (`usage_update.cost`). An estimate from the agent, in its currency.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub cost: Option<UsageCost>,
}

/// ACP `usage_update.cost`: a cumulative amount in an ISO 4217 currency.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UsageCost {
    pub amount: f64,
    pub currency: String,
}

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

/// `thread://{id}/turn_report`: what one ACP turn added up to, from what the
/// agent reported. Only what was reported: `costs` lists the units that
/// came in, `permissionDenials` is absent when nothing counted them.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TurnReport {
    pub tokens: TokenCounts,
    pub costs: Vec<UsageAmount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub permission_denials: Option<u64>,
    pub compactions: u64,
    /// The model that replied, with what the turn picked
    /// (`db::thread_turns`): the transcript names it when it isn't the
    /// thread's current selection.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub model: Option<TurnModel>,
}

/// The model that replied to a turn, as its agent reported it, and what
/// the turn had picked.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TurnModel {
    /// Its id ("claude-sonnet-5.5").
    pub id: String,
    /// Its name, when the agent gives or lists one ("Claude Sonnet 5.5").
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub name: Option<String>,
    /// Who served it ("GitHub Copilot", "Anthropic", …).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub provider: Option<String>,
    /// The effort it ran at, after any choice of the agent's own.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub effort: Option<String>,
    /// The agent's own Auto picked it.
    pub auto: bool,
    /// The agent the turn ran on, by its name then.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub agent: Option<String>,
    /// The model the turn picked, by name when known ("Auto", "Opus").
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub picked: Option<String>,
    /// The pick's ids: its value and the concrete model it stands for.
    pub picked_ids: Vec<String>,
    /// The effort the turn picked, if any (none: the agent's default).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub picked_effort: Option<String>,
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

/// Tells the views that add up threads' usage (a thread's hover card, its
/// sub-agents, Settings > Usage) that `thread_id`'s may have changed.
pub fn emit_usage_changed(ctx: &AppContext, thread_id: &str) {
    let _ = ctx.emit("usage://changed", thread_id);
}

/// A thread's own totals with its side threads', each of its sub-agents' and
/// theirs added up (the Sub-agents tab, the nav panel's hover card), from rows
/// that aren't detached (`db::owner_usage`).
#[tauri::command]
pub async fn get_owner_usage(
    ctx: State<'_, AppContext>,
    thread_id: String,
) -> Result<crate::db::OwnerUsage, String> {
    let ctx = ctx.inner().clone();
    blocking(move || Ok(crate::db::owner_usage(ctx.db(), &thread_id))).await
}

/// Settings > Usage: every turn total recorded in `[from, to)` (Unix
/// seconds), whether or not its thread still exists (`db::usage_report`).
#[tauri::command]
pub async fn get_usage_report(
    ctx: State<'_, AppContext>,
    from: i64,
    to: i64,
) -> Result<Vec<crate::db::SpendRow>, String> {
    let ctx = ctx.inner().clone();
    blocking(move || Ok(crate::db::usage_report(ctx.db(), from, to))).await
}

fn emit(ctx: &AppContext, thread_id: &str, usage: Option<&ContextUsage>) {
    let _ = ctx.emit(&format!("thread://{thread_id}/usage"), usage);
}

/// Stores `usage` as `thread_id`'s latest figure and tells its thread.
pub fn record(ctx: &AppContext, thread_id: &str, usage: ContextUsage) {
    emit(ctx, thread_id, Some(&usage));
    ctx.state
        .context_usage
        .lock()
        .unwrap()
        .insert(thread_id.to_string(), usage);
}

/// Drops `thread_id`'s figure (cleared or deleted) and tells its thread,
/// which hides the indicator until the next turn reports one.
pub fn forget(ctx: &AppContext, thread_id: &str) {
    if ctx
        .state
        .context_usage
        .lock()
        .unwrap()
        .remove(thread_id)
        .is_some()
    {
        emit(ctx, thread_id, None);
    }
    // Its ledger rows no longer count as the thread's
    // (`db::clear_thread`).
    emit_usage_changed(ctx, thread_id);
}

/// After a model switch the used-token count still holds, but the window it
/// was measured against may not: keep the count, drop the stale size (the
/// composer falls back to the model's own) until the agent reports again.
pub fn forget_context_length(ctx: &AppContext, thread_id: &str) {
    let updated = {
        let mut all = ctx.state.context_usage.lock().unwrap();
        all.get_mut(thread_id).and_then(|u| {
            u.context_length.take()?;
            Some(u.clone())
        })
    };
    if let Some(usage) = updated {
        emit(ctx, thread_id, Some(&usage));
    }
}

/// `thread_id`'s latest context usage, if any turn has reported one since
/// the app started (and it hasn't been cleared since).
#[tauri::command]
pub fn get_context_usage(ctx: State<'_, AppContext>, thread_id: String) -> Option<ContextUsage> {
    ctx.state
        .context_usage
        .lock()
        .unwrap()
        .get(&thread_id)
        .cloned()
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
