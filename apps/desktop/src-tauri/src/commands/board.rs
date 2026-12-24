//! A project's board: tasks, epics, starting and finishing them.

use ai_leash_core::{
    app_context::AppContext,
    board::{
        self,
        lifecycle::{self, FinishOutcome, StartOptions},
        Board,
    },
    db::{BoardSummary, Epic, EpicPatch, NewEpic, NewTask, Task, TaskPatch},
};
use tauri::State;

#[tauri::command]
pub async fn start_task(
    ctx: State<'_, AppContext>,
    task_id: String,
    options: StartOptions,
) -> Result<String, String> {
    lifecycle::start_task(&ctx, task_id, options).await
}

#[tauri::command]
pub async fn finish_task(
    ctx: State<'_, AppContext>,
    task_id: String,
    before_task_id: Option<String>,
    force: bool,
) -> Result<FinishOutcome, String> {
    lifecycle::finish_task(&ctx, task_id, before_task_id, force).await
}

#[tauri::command]
pub async fn get_board(
    ctx: State<'_, AppContext>,
    project_root: String,
    include_older_done: bool,
) -> Result<Board, String> {
    board::get_board(&ctx, project_root, include_older_done).await
}

#[tauri::command]
pub async fn list_board_summaries(ctx: State<'_, AppContext>) -> Result<Vec<BoardSummary>, String> {
    board::list_board_summaries(&ctx).await
}

#[tauri::command]
pub async fn open_project_thread(
    ctx: State<'_, AppContext>,
    project_root: String,
) -> Result<String, String> {
    board::open_project_thread(&ctx, project_root).await
}

#[tauri::command]
pub async fn create_task(
    ctx: State<'_, AppContext>,
    project_root: String,
    task: NewTask,
) -> Result<Task, String> {
    board::create_task(&ctx, project_root, task).await
}

#[tauri::command]
pub async fn update_task(
    ctx: State<'_, AppContext>,
    task_id: String,
    patch: TaskPatch,
) -> Result<Task, String> {
    board::update_task(&ctx, task_id, patch).await
}

#[tauri::command]
pub async fn move_task(
    ctx: State<'_, AppContext>,
    task_id: String,
    status: String,
    before_task_id: Option<String>,
) -> Result<Task, String> {
    board::move_task(&ctx, task_id, status, before_task_id).await
}

#[tauri::command]
pub async fn delete_task(ctx: State<'_, AppContext>, task_id: String) -> Result<(), String> {
    board::delete_task(&ctx, task_id).await
}

#[tauri::command]
pub async fn create_epic(
    ctx: State<'_, AppContext>,
    project_root: String,
    epic: NewEpic,
) -> Result<Epic, String> {
    board::create_epic(&ctx, project_root, epic).await
}

#[tauri::command]
pub async fn update_epic(
    ctx: State<'_, AppContext>,
    epic_id: String,
    patch: EpicPatch,
) -> Result<Epic, String> {
    board::update_epic(&ctx, epic_id, patch).await
}

#[tauri::command]
pub async fn delete_epic(ctx: State<'_, AppContext>, epic_id: String) -> Result<(), String> {
    board::delete_epic(&ctx, epic_id).await
}

#[tauri::command]
pub async fn set_parallel_main_checkout_tasks(
    ctx: State<'_, AppContext>,
    project_root: String,
    allowed: bool,
) -> Result<(), String> {
    board::set_parallel_main_checkout_tasks(&ctx, project_root, allowed).await
}

#[tauri::command]
pub async fn delete_project_board(
    ctx: State<'_, AppContext>,
    project_root: String,
) -> Result<(), String> {
    board::delete_project_board(&ctx, project_root).await
}
