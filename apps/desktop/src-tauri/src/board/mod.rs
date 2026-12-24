//! Project boards: a Kanban board of tasks per project (see `db/tasks.rs`
//! and `db/epics.rs` for storage). This module is the Tauri command surface
//! the board UI calls, plus `emit_board_changed`, which every write — from
//! the UI or from an agent's tool call — goes through so open boards
//! refresh.

pub mod lifecycle;
pub mod messaging;
pub mod read_thread;
pub mod thread_mentions;

use crate::app_context::AppContext;
use crate::db::{self, BoardSummary, Epic, EpicPatch, NewEpic, NewTask, Task, TaskPatch};
use crate::shell::{off_main, AppHandleExt};
use serde::Serialize;
use serde_json::json;
use tauri::AppHandle;

/// How far back the Done column reaches by default, in seconds — the
/// rest is behind "load older".
const RECENT_DONE_WINDOW_SECS: i64 = 30 * 24 * 60 * 60;

/// Tells the frontend one project's board changed. Global with the project
/// in the payload, like `thread://changed`; the payload only names
/// what changed, so listeners refetch rather than patch.
pub fn emit_board_changed(
    ctx: &AppContext,
    project_root: &str,
    task_id: Option<&str>,
    reason: &str,
) {
    let _ = ctx.emit(
        "board://changed",
        json!({ "projectRoot": project_root, "taskId": task_id, "reason": reason }),
    );
}

/// `emit_board_changed` for a project known only by id (a task or epic row).
pub fn emit_board_changed_for(
    ctx: &AppContext,
    project_id: &str,
    task_id: Option<&str>,
    reason: &str,
) {
    let state = &ctx.state;
    if let Some(root) = db::project_root_for_id(&state.db, project_id) {
        emit_board_changed(ctx, &root, task_id, reason);
    }
}

/// Everything one board renders, in one round trip.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Board {
    pub tasks: Vec<Task>,
    pub epics: Vec<Epic>,
    /// Every done task, including those `tasks` leaves out.
    pub done_count: i64,
    /// Whether several tasks may run at once in a non-git project's main
    /// checkout — see `db::parallel_main_checkout_tasks`.
    pub parallel_main_checkout_tasks: bool,
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[tauri::command]
pub async fn get_board(
    app: AppHandle,
    project_root: String,
    include_older_done: bool,
) -> Result<Board, String> {
    let done_since = (!include_older_done).then(|| now() - RECENT_DONE_WINDOW_SECS);
    off_main(&app, move |_, state| {
        Ok(Board {
            tasks: db::list_tasks(&state.db, &project_root, done_since),
            epics: db::list_epics(&state.db, &project_root),
            done_count: db::count_done_tasks(&state.db, &project_root),
            parallel_main_checkout_tasks: db::parallel_main_checkout_tasks(
                &state.db,
                &project_root,
            ),
        })
    })
    .await
}

/// Per-column counts for every project with a board — see
/// `db::board_summaries`.
#[tauri::command]
pub async fn list_board_summaries(app: AppHandle) -> Result<Vec<BoardSummary>, String> {
    off_main(&app, |_, state| Ok(db::board_summaries(&state.db))).await
}

/// The id of `project_root`'s board thread, created on first use — opening a
/// project's board is opening this thread.
#[tauri::command]
pub async fn open_project_thread(app: AppHandle, project_root: String) -> Result<String, String> {
    off_main(&app, move |app, state| {
        let id = db::ensure_project_thread(&state.db, &project_root);
        crate::thread::history::emit_thread_changed(app.ctx(), &id, "created");
        Ok(id)
    })
    .await
}

#[tauri::command]
pub async fn create_task(
    app: AppHandle,
    project_root: String,
    task: NewTask,
) -> Result<Task, String> {
    off_main(&app, move |app, state| {
        let task = db::create_task(&state.db, &project_root, task)?;
        emit_board_changed(app.ctx(), &project_root, Some(&task.id), "created");
        Ok(task)
    })
    .await
}

#[tauri::command]
pub async fn update_task(
    app: AppHandle,
    task_id: String,
    patch: TaskPatch,
) -> Result<Task, String> {
    off_main(&app, move |app, state| {
        let task = db::update_task(&state.db, &task_id, patch)?;
        emit_board_changed_for(app.ctx(), &task.project_id, Some(&task.id), "updated");
        Ok(task)
    })
    .await
}

/// Drag and drop: `task_id` goes into `status`, just before
/// `before_task_id` (or at the end of the column).
#[tauri::command]
pub async fn move_task(
    app: AppHandle,
    task_id: String,
    status: String,
    before_task_id: Option<String>,
) -> Result<Task, String> {
    off_main(&app, move |app, state| {
        let task = db::move_task(&state.db, &task_id, &status, before_task_id.as_deref())?;
        emit_board_changed_for(app.ctx(), &task.project_id, Some(&task.id), "moved");
        Ok(task)
    })
    .await
}

/// Removes a task from the board. Its thread, if it was started, stays as an
/// ordinary thread.
#[tauri::command]
pub async fn delete_task(app: AppHandle, task_id: String) -> Result<(), String> {
    off_main(&app, move |app, state| {
        if let Some(task) = db::delete_task(&state.db, &task_id) {
            emit_board_changed_for(app.ctx(), &task.project_id, Some(&task.id), "deleted");
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn create_epic(
    app: AppHandle,
    project_root: String,
    epic: NewEpic,
) -> Result<Epic, String> {
    off_main(&app, move |app, state| {
        let epic = db::create_epic(&state.db, &project_root, epic)?;
        emit_board_changed(app.ctx(), &project_root, None, "epic");
        Ok(epic)
    })
    .await
}

#[tauri::command]
pub async fn update_epic(
    app: AppHandle,
    epic_id: String,
    patch: EpicPatch,
) -> Result<Epic, String> {
    off_main(&app, move |app, state| {
        let epic = db::update_epic(&state.db, &epic_id, patch)?;
        emit_board_changed_for(app.ctx(), &epic.project_id, None, "epic");
        Ok(epic)
    })
    .await
}

#[tauri::command]
pub async fn delete_epic(app: AppHandle, epic_id: String) -> Result<(), String> {
    off_main(&app, move |app, state| {
        if let Some(epic) = db::delete_epic(&state.db, &epic_id) {
            emit_board_changed_for(app.ctx(), &epic.project_id, None, "epic");
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn set_parallel_main_checkout_tasks(
    app: AppHandle,
    project_root: String,
    allowed: bool,
) -> Result<(), String> {
    off_main(&app, move |app, state| {
        db::set_parallel_main_checkout_tasks(&state.db, &project_root, allowed);
        emit_board_changed(app.ctx(), &project_root, None, "settings");
        Ok(())
    })
    .await
}

/// Forgets a project's whole board, for when the project itself is removed
/// from the app.
#[tauri::command]
pub async fn delete_project_board(app: AppHandle, project_root: String) -> Result<(), String> {
    off_main(&app, move |app, state| {
        db::delete_project_board(&state.db, &project_root);
        emit_board_changed(app.ctx(), &project_root, None, "deleted");
        Ok(())
    })
    .await
}
