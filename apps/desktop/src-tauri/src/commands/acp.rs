//! External (ACP) agents: a session's options, limits, quota and forms.

use ai_leash_core::{
    acp::{
        self,
        elicitation::{self, ElicitationAnswer},
        quota, rate_limit, AcpSessionOptions,
    },
    app_context::AppContext,
    state::AcpAgentCatalogEntry,
};
use ai_leash_protocol::usage::{QuotaSnapshot, RateLimitResume};
use tauri::State;

#[tauri::command]
pub fn respond_elicitation(
    ctx: State<'_, AppContext>,
    id: String,
    answer: ElicitationAnswer,
) -> Result<(), String> {
    elicitation::respond_elicitation(&ctx, id, answer)
}

#[tauri::command]
pub fn get_acp_session_options(ctx: State<'_, AppContext>, thread_id: String) -> AcpSessionOptions {
    acp::get_acp_session_options(&ctx, thread_id)
}

#[tauri::command]
pub async fn set_thread_model(
    ctx: State<'_, AppContext>,
    thread_id: String,
    value: String,
) -> Result<(), String> {
    acp::set_thread_model(&ctx, thread_id, value).await
}

#[tauri::command]
pub async fn set_thread_effort(
    ctx: State<'_, AppContext>,
    thread_id: String,
    value: String,
) -> Result<(), String> {
    acp::set_thread_effort(&ctx, thread_id, value).await
}

#[tauri::command]
pub async fn set_thread_mode(
    ctx: State<'_, AppContext>,
    thread_id: String,
    value: String,
) -> Result<(), String> {
    acp::set_thread_mode(&ctx, thread_id, value).await
}

#[tauri::command]
pub fn get_acp_agent_catalog(ctx: State<'_, AppContext>) -> Vec<AcpAgentCatalogEntry> {
    acp::get_acp_agent_catalog(&ctx)
}

#[tauri::command]
pub fn set_acp_debug_capture(enabled: bool) {
    acp::set_acp_debug_capture(enabled)
}

#[tauri::command]
pub fn get_quota_snapshots(ctx: State<'_, AppContext>) -> Vec<QuotaSnapshot> {
    quota::get_quota_snapshots(&ctx)
}

#[tauri::command]
pub fn get_rate_limit_resume(
    ctx: State<'_, AppContext>,
    thread_id: String,
) -> Option<RateLimitResume> {
    rate_limit::get_rate_limit_resume(&ctx, thread_id)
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
