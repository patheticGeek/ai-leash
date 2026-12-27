//! Each thread's latest context usage — how many tokens it has used of
//! its model's context window — kept in `AppState::context_usage` for the
//! app's lifetime (never on disk). Both backends report it here (native:
//! `agent_loop`, ACP: `acp/events.rs`'s `UsageUpdate`), so a thread that isn't
//! on screen (a background task thread, a queued send) still has a figure when
//! it's opened. It's part of the thread's info (`live.rs`).
//!
//! Also re-exports the shapes of what the usage ledger (`db::usage_ledger`, filled by
//! `acp::ledger`) reports: what a thread and its side threads and sub-agents
//! add up to (`UsageTotals`, in `get_owner_usage`).

use crate::app_context::AppContext;
use crate::state::blocking;
use ai_leash_protocol::transcript::ContextUsage;
pub use ai_leash_protocol::usage::{
    QuotaMeterView, QuotaPoolView, QuotaSnapshot, TokenCounts, UsageAmount, UsageTotals,
};

/// Tells the views that add up threads' usage (a thread's hover card, its
/// sub-agents, Settings > Usage) that `thread_id`'s may have changed.
pub fn emit_usage_changed(ctx: &AppContext, thread_id: &str) {
    let _ = ctx.emit("usage://changed", thread_id);
}

/// A thread's own totals with its side threads', each of its sub-agents' and
/// theirs added up (the Sub-agents tab, the nav panel's hover card), from rows
/// that aren't detached (`db::owner_usage`).
pub async fn get_owner_usage(
    ctx: &AppContext,
    thread_id: String,
) -> Result<crate::db::OwnerUsage, String> {
    let ctx = ctx.clone();
    blocking(move || Ok(crate::db::owner_usage(ctx.db(), &thread_id))).await
}

/// Settings > Usage: every turn total recorded in `[from, to)` (Unix
/// seconds), whether or not its thread still exists (`db::usage_report`).
pub async fn get_usage_report(
    ctx: &AppContext,
    from: i64,
    to: i64,
) -> Result<Vec<crate::db::SpendRow>, String> {
    let ctx = ctx.clone();
    blocking(move || Ok(crate::db::usage_report(ctx.db(), from, to))).await
}

/// Stores `usage` as `thread_id`'s latest figure and tells its thread.
pub fn record(ctx: &AppContext, thread_id: &str, usage: ContextUsage) {
    let state = &ctx.state;
    let mut all = state.context_usage.lock().unwrap();
    all.insert(thread_id.to_string(), usage);
    drop(all);
    super::live::info_changed(state, thread_id);
}

/// Drops `thread_id`'s figure (cleared or deleted) and tells its thread,
/// which hides the indicator until the next turn reports one.
pub fn forget(ctx: &AppContext, thread_id: &str) {
    let state = &ctx.state;
    let had = state.context_usage.lock().unwrap().remove(thread_id);
    if had.is_some() {
        super::live::info_changed(state, thread_id);
    }
    // Its ledger rows no longer count as the thread's
    // (`db::clear_thread`).
    emit_usage_changed(ctx, thread_id);
}

/// After a model switch the used-token count still holds, but the window it
/// was measured against may not: keep the count, drop the stale size (the
/// composer falls back to the model's own) until the agent reports again.
pub fn forget_context_length(ctx: &AppContext, thread_id: &str) {
    let state = &ctx.state;
    let had = {
        let mut all = state.context_usage.lock().unwrap();
        all.get_mut(thread_id).and_then(|u| u.context_length.take())
    };
    if had.is_some() {
        super::live::info_changed(state, thread_id);
    }
}
