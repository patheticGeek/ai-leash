//! Each thread's latest context usage — how many tokens it has used of
//! its model's context window — kept in `AppState::context_usage` for the
//! app's lifetime (never on disk). Both backends report it here (native:
//! `agent_loop`, ACP: `acp/events.rs`'s `UsageUpdate`), so a thread that isn't
//! on screen (a background task thread, a queued send) still has a figure when
//! it's opened: the composer reads it with `get_context_usage` on mount and
//! then follows `thread://{id}/usage`.
//!
//! Also re-exports the shapes of what the usage ledger (`db::usage_ledger`, filled by
//! `acp::ledger`) reports: a turn's figures (`TurnReport`, on
//! `thread://{id}/turn_report` and with the turn's opening message on load)
//! and what a thread and its side threads and sub-agents add up to
//! (`UsageTotals`, in `get_owner_usage`).

use crate::app_context::AppContext;
use crate::state::blocking;
pub use ai_leash_protocol::usage::{
    ContextUsage, QuotaMeterView, QuotaPoolView, QuotaSnapshot, TokenCounts, TurnModel, TurnReport,
    UsageAmount, UsageCost, UsageTotals,
};
use tauri::State;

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
