//! Each conversation's latest context usage — how many tokens it has used of
//! its model's context window — kept in `AppState::context_usage` for the
//! app's lifetime (never on disk). Both backends report it here (native:
//! `agent_loop`, ACP: `acp/events.rs`'s `UsageUpdate`), so a chat that isn't
//! on screen (a background task chat, a queued send) still has a figure when
//! it's opened: the composer reads it with `get_context_usage` on mount and
//! then follows `chat://{id}/usage`.
//!
//! Also the shapes of what the usage ledger (`db::usage_ledger`, filled by
//! `acp::ledger`) reports: a turn's figures (`TurnReport`, on
//! `chat://{id}/turn_report` and with the turn's opening message on load)
//! and a chat's totals (`UsageTotals`, `get_usage_totals` and
//! `chat://{id}/usage_totals`).

use crate::state::AppState;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

/// `chat://{id}/usage` (and `get_context_usage`).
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

/// `chat://{id}/turn_report`: what one ACP turn added up to, from what the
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
}

/// `chat://{id}/usage_totals` (and `get_usage_totals`): a chat's turns
/// added up, each dimension and unit on its own.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct UsageTotals {
    pub tokens: TokenCounts,
    pub costs: Vec<UsageAmount>,
    /// How many turns reported anything.
    pub turns: u64,
}

/// Tells `session_id`'s chat its totals changed (`None`: it has none now).
pub fn emit_totals(app: &AppHandle, session_id: &str, totals: Option<&UsageTotals>) {
    let _ = app.emit(&format!("chat://{session_id}/usage_totals"), totals);
    // For views that add up more than one chat (a chat's sub-agents,
    // Settings > Usage): something they count may have changed.
    let _ = app.emit("usage://changed", session_id);
}

/// `session_id`'s totals, if any turn reported usage.
#[tauri::command]
pub async fn get_usage_totals(
    app: AppHandle,
    session_id: String,
) -> Result<Option<UsageTotals>, String> {
    crate::state::off_main(&app, move |_, state| {
        Ok(crate::db::usage_totals(&state.db, &session_id))
    })
    .await
}

/// A chat's own totals with its side chats', each of its sub-agents' and
/// theirs added up (the Sub agents tab, the sidebar's hover card), from rows
/// that aren't detached (`db::owner_usage`).
#[tauri::command]
pub async fn get_owner_usage(
    app: AppHandle,
    session_id: String,
) -> Result<crate::db::OwnerUsage, String> {
    crate::state::off_main(&app, move |_, state| {
        Ok(crate::db::owner_usage(&state.db, &session_id))
    })
    .await
}

/// Settings > Usage: every turn total recorded in `[from, to)` (Unix
/// seconds), whether or not its chat still exists (`db::usage_report`).
#[tauri::command]
pub async fn get_usage_report(
    app: AppHandle,
    from: i64,
    to: i64,
) -> Result<Vec<crate::db::SpendRow>, String> {
    crate::state::off_main(&app, move |_, state| {
        Ok(crate::db::usage_report(&state.db, from, to))
    })
    .await
}

fn emit(app: &AppHandle, session_id: &str, usage: Option<&ContextUsage>) {
    let _ = app.emit(&format!("chat://{session_id}/usage"), usage);
}

/// Stores `usage` as `session_id`'s latest figure and tells its chat.
pub fn record(app: &AppHandle, state: &AppState, session_id: &str, usage: ContextUsage) {
    emit(app, session_id, Some(&usage));
    state
        .context_usage
        .lock()
        .unwrap()
        .insert(session_id.to_string(), usage);
}

/// Drops `session_id`'s figure (cleared or deleted) and tells its chat,
/// which hides the indicator until the next turn reports one.
pub fn forget(app: &AppHandle, state: &AppState, session_id: &str) {
    if state
        .context_usage
        .lock()
        .unwrap()
        .remove(session_id)
        .is_some()
    {
        emit(app, session_id, None);
    }
    // Its ledger rows no longer count as the chat's
    // (`db::clear_conversation`).
    emit_totals(app, session_id, None);
}

/// After a model switch the used-token count still holds, but the window it
/// was measured against may not: keep the count, drop the stale size (the
/// composer falls back to the model's own) until the agent reports again.
pub fn forget_context_length(app: &AppHandle, state: &AppState, session_id: &str) {
    let updated = {
        let mut all = state.context_usage.lock().unwrap();
        all.get_mut(session_id).and_then(|u| {
            u.context_length.take()?;
            Some(u.clone())
        })
    };
    if let Some(usage) = updated {
        emit(app, session_id, Some(&usage));
    }
}

/// `session_id`'s latest context usage, if any turn has reported one since
/// the app started (and it hasn't been cleared since).
#[tauri::command]
pub fn get_context_usage(state: State<AppState>, session_id: String) -> Option<ContextUsage> {
    state
        .context_usage
        .lock()
        .unwrap()
        .get(&session_id)
        .cloned()
}

/// An agent's account quota as it last reported it (ACP's unstable
/// `quota/status` and `quota/status_update`, `acp::quota`), kept per agent
/// with when it came in (`db::quota`), so it shows after a restart before
/// any session runs. `usage://quota` sends each new one; `get_quota_snapshots`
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
    /// extension's `primary`, `acp::quota`): the sidebar's bars.
    #[serde(default)]
    pub primary: bool,
}
