//! Threads: sending, the queue, history, usage, permissions.

use ai_leash_core::{
    app_context::AppContext,
    backend::thread_commands,
    db::{self, PersistedMessage, QueuedMessage},
    thread::{
        self,
        history::{self, BackendSelection, RunningUnder, ThreadDoneOutcome},
        queue, usage,
    },
    tools::{permissions, shell_tools},
};
use ai_leash_protocol::usage::ContextUsage;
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
) -> Result<String, String> {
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
pub async fn load_thread_history(
    ctx: State<'_, AppContext>,
    thread_id: String,
) -> Result<Vec<PersistedMessage>, String> {
    history::load_thread_history(&ctx, thread_id).await
}

#[tauri::command]
pub async fn set_message_duration(
    ctx: State<'_, AppContext>,
    thread_id: String,
    seconds: i64,
) -> Result<(), String> {
    history::set_message_duration(&ctx, thread_id, seconds).await
}

#[tauri::command]
pub async fn get_thread_title(
    ctx: State<'_, AppContext>,
    thread_id: String,
) -> Result<Option<String>, String> {
    history::get_thread_title(&ctx, thread_id).await
}

#[tauri::command]
pub async fn set_thread_title(
    ctx: State<'_, AppContext>,
    thread_id: String,
    title: Option<String>,
) -> Result<(), String> {
    history::set_thread_title(&ctx, thread_id, title).await
}

#[tauri::command]
pub async fn set_thread_backend(
    ctx: State<'_, AppContext>,
    thread_id: String,
    project_root: String,
    selection: BackendSelection,
) -> Result<(), String> {
    history::set_thread_backend(&ctx, thread_id, project_root, selection).await
}

#[tauri::command]
pub async fn set_thread_done(
    ctx: State<'_, AppContext>,
    thread_id: String,
    done: bool,
    confirmed_task_id: Option<String>,
) -> Result<ThreadDoneOutcome, String> {
    history::set_thread_done(&ctx, thread_id, done, confirmed_task_id).await
}

#[tauri::command]
pub async fn list_threads(ctx: State<'_, AppContext>) -> Result<Vec<db::ThreadSummary>, String> {
    history::list_threads(&ctx).await
}

#[tauri::command]
pub async fn get_thread(
    ctx: State<'_, AppContext>,
    thread_id: String,
) -> Result<Option<db::ThreadSummary>, String> {
    history::get_thread(&ctx, thread_id).await
}

#[tauri::command]
pub async fn list_mention_threads(
    ctx: State<'_, AppContext>,
    thread_id: String,
) -> Result<Vec<db::ThreadSummary>, String> {
    history::list_mention_threads(&ctx, thread_id).await
}

#[tauri::command]
pub async fn list_projects(ctx: State<'_, AppContext>) -> Result<Vec<db::ProjectSummary>, String> {
    history::list_projects(&ctx).await
}

#[tauri::command]
pub async fn add_projects(ctx: State<'_, AppContext>, roots: Vec<String>) -> Result<(), String> {
    history::add_projects(&ctx, roots).await
}

#[tauri::command]
pub async fn project_icon(
    ctx: State<'_, AppContext>,
    project_root: String,
) -> Result<Option<String>, String> {
    history::project_icon(&ctx, project_root).await
}

#[tauri::command]
pub async fn delete_thread(ctx: State<'_, AppContext>, thread_id: String) -> Result<(), String> {
    history::delete_thread(&ctx, thread_id).await
}

#[tauri::command]
pub async fn open_side_thread(
    ctx: State<'_, AppContext>,
    main_thread_id: String,
    side_thread_id: String,
) -> Result<db::ThreadSummary, String> {
    history::open_side_thread(&ctx, main_thread_id, side_thread_id).await
}

#[tauri::command]
pub async fn list_sub_agents(
    ctx: State<'_, AppContext>,
    thread_id: String,
) -> Result<Vec<db::SubAgentSummary>, String> {
    history::list_sub_agents(&ctx, thread_id).await
}

#[tauri::command]
pub async fn get_sub_agent(
    ctx: State<'_, AppContext>,
    sub_thread_id: String,
) -> Result<Option<db::SubAgentSummary>, String> {
    history::get_sub_agent(&ctx, sub_thread_id).await
}

#[tauri::command]
pub async fn find_sub_agent(
    ctx: State<'_, AppContext>,
    handle: String,
) -> Result<Option<db::SubAgentSummary>, String> {
    history::find_sub_agent(&ctx, handle).await
}

#[tauri::command]
pub async fn list_running_under_threads(
    ctx: State<'_, AppContext>,
) -> Result<std::collections::HashMap<String, RunningUnder>, String> {
    history::list_running_under_threads(&ctx).await
}

#[tauri::command]
pub async fn delete_sub_agent(
    ctx: State<'_, AppContext>,
    sub_thread_id: String,
) -> Result<(), String> {
    history::delete_sub_agent(&ctx, sub_thread_id).await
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
pub fn get_context_usage(ctx: State<'_, AppContext>, thread_id: String) -> Option<ContextUsage> {
    usage::get_context_usage(&ctx, thread_id)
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
    project_root: String,
    level: String,
    persist: bool,
) -> Result<(), String> {
    permissions::set_permission_mode(&ctx, thread_id, project_root, level, persist)
}

#[tauri::command]
pub async fn run_shell_command(
    ctx: State<'_, AppContext>,
    thread_id: String,
    command: String,
) -> Result<String, String> {
    shell_tools::run_shell_command(&ctx, thread_id, command).await
}
