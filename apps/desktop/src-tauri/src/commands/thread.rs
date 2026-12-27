//! Threads: sending, the queue, usage, permissions.

use ai_leash_core::{
    app_context::AppContext,
    backend::thread_commands,
    db::QueuedMessage,
    thread::{self, queue, usage},
    tools::{permissions, shell_tools},
};
use tauri::State;

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn send_prompt(
    ctx: State<'_, AppContext>,
    thread_id: String,
    backend_id: String,
    model: String,
    effort: Option<String>,
    agent_mode: Option<String>,
    message: String,
    attachments: Option<Vec<String>>,
    client_id: Option<String>,
) -> Result<(), String> {
    thread_commands::send_prompt(
        &ctx,
        thread_id,
        backend_id,
        model,
        effort,
        agent_mode,
        message,
        attachments,
        client_id,
    )
    .await
}

#[tauri::command]
pub async fn retry_last(
    ctx: State<'_, AppContext>,
    thread_id: String,
    backend_id: String,
    model: String,
    effort: Option<String>,
) -> Result<(), String> {
    thread_commands::retry_last(&ctx, thread_id, backend_id, model, effort).await
}

#[tauri::command]
pub async fn compact_thread(
    ctx: State<'_, AppContext>,
    thread_id: String,
    backend_id: String,
    model: String,
) -> Result<(), String> {
    thread_commands::compact_thread(&ctx, thread_id, backend_id, model).await
}

#[tauri::command]
pub async fn warm_thread(
    ctx: State<'_, AppContext>,
    thread_id: String,
    backend_id: String,
) -> Result<(), String> {
    thread_commands::warm_thread(&ctx, thread_id, backend_id).await
}

#[tauri::command]
pub fn cancel_prompt(ctx: State<'_, AppContext>, thread_id: String) -> Result<(), String> {
    thread::cancel_prompt(&ctx, thread_id)
}

#[tauri::command]
pub async fn clear_thread(ctx: State<'_, AppContext>, thread_id: String) -> Result<(), String> {
    thread::clear_thread(&ctx, thread_id).await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn queue_message(
    ctx: State<'_, AppContext>,
    thread_id: String,
    text: String,
    attachments: Vec<String>,
    backend_id: String,
    model: String,
    effort: Option<String>,
    agent_mode: Option<String>,
) -> Result<(), String> {
    queue::queue_message(
        &ctx,
        thread_id,
        text,
        attachments,
        backend_id,
        model,
        effort,
        agent_mode,
    )
}

#[tauri::command]
pub fn list_queued_messages(ctx: State<'_, AppContext>, thread_id: String) -> Vec<QueuedMessage> {
    queue::list_queued_messages(&ctx, thread_id)
}

#[tauri::command]
pub fn edit_queued_message(ctx: State<'_, AppContext>, id: i64, text: String) {
    queue::edit_queued_message(&ctx, id, text)
}

#[tauri::command]
pub fn remove_queued_message(ctx: State<'_, AppContext>, id: i64) {
    queue::remove_queued_message(&ctx, id)
}

#[tauri::command]
pub fn move_queued_message(ctx: State<'_, AppContext>, id: i64, index: usize) {
    queue::move_queued_message(&ctx, id, index)
}

#[tauri::command]
pub fn send_queued_message_now(ctx: State<'_, AppContext>, id: i64) {
    queue::send_queued_message_now(&ctx, id)
}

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

#[tauri::command]
pub fn respond_permission(
    ctx: State<'_, AppContext>,
    id: String,
    approved: bool,
    feedback: Option<String>,
) -> Result<(), String> {
    permissions::respond_permission(&ctx, id, approved, feedback)
}

#[tauri::command]
pub fn set_permission_mode(
    ctx: State<'_, AppContext>,
    thread_id: String,
    level: String,
) -> Result<(), String> {
    permissions::set_permission_mode(&ctx, thread_id, level)
}

#[tauri::command]
pub async fn run_shell_command(
    ctx: State<'_, AppContext>,
    thread_id: String,
    command: String,
) -> Result<String, String> {
    shell_tools::run_shell_command(&ctx, thread_id, command).await
}
