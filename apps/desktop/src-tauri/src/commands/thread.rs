//! What threads used.

use ai_leash_core::{app_context::AppContext, thread::usage};
use tauri::State;

#[tauri::command]
pub async fn get_owner_usage(
    ctx: State<'_, AppContext>,
    thread_id: String,
) -> Result<ai_leash_core::db::OwnerUsage, String> {
    usage::get_owner_usage(&ctx, thread_id).await
}

#[tauri::command]
pub async fn get_usage_report(
    ctx: State<'_, AppContext>,
    from: i64,
    to: i64,
) -> Result<Vec<ai_leash_core::db::SpendRow>, String> {
    usage::get_usage_report(&ctx, from, to).await
}
