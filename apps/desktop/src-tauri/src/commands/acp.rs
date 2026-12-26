//! External (ACP) agents: limits and quota.

use ai_leash_core::{
    acp::{self, quota, rate_limit},
    app_context::AppContext,
};
use ai_leash_protocol::usage::QuotaSnapshot;
use tauri::State;

#[tauri::command]
pub fn set_acp_debug_capture(enabled: bool) {
    acp::set_acp_debug_capture(enabled)
}

#[tauri::command]
pub fn get_quota_snapshots(ctx: State<'_, AppContext>) -> Vec<QuotaSnapshot> {
    quota::get_quota_snapshots(&ctx)
}

#[tauri::command]
pub fn arm_rate_limit_resume(ctx: State<'_, AppContext>, thread_id: String) -> Result<(), String> {
    rate_limit::arm_rate_limit_resume(&ctx, thread_id)
}

#[tauri::command]
pub fn resume_rate_limit_now(ctx: State<'_, AppContext>, thread_id: String) -> Result<(), String> {
    rate_limit::resume_rate_limit_now(&ctx, thread_id)
}

#[tauri::command]
pub fn dismiss_rate_limit_resume(ctx: State<'_, AppContext>, thread_id: String) {
    rate_limit::dismiss_rate_limit_resume(&ctx, thread_id)
}

#[tauri::command]
pub fn clear_rate_limit(ctx: State<'_, AppContext>, thread_id: String) {
    rate_limit::clear_rate_limit(&ctx, thread_id)
}
