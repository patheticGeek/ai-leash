//! Project boards: a Kanban board of tasks per project (see `db/tasks.rs`
//! and `db/epics.rs` for storage). This module is what the board UI reads
//! and changes, each with its Tauri command, plus `emit_board_changed`,
//! which every write — from the UI or from an agent's tool call — goes
//! through so open boards refresh.

pub mod lifecycle;
pub mod messaging;
pub mod read_thread;
pub mod thread_mentions;

use crate::app_context::AppContext;
use crate::db::{self, BoardSummary, Epic, EpicPatch, NewEpic, NewTask, Task, TaskPatch};
use crate::state::blocking;
use serde::Serialize;
use serde_json::json;
use tauri::State;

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

/// `project_root`'s board, with only the recently done tasks unless
/// `include_older_done`.
pub(crate) fn load(ctx: &AppContext, project_root: &str, include_older_done: bool) -> Board {
    let db = ctx.db();
    let done_since = (!include_older_done).then(|| now() - RECENT_DONE_WINDOW_SECS);
    Board {
        tasks: db::list_tasks(db, project_root, done_since),
        epics: db::list_epics(db, project_root),
        done_count: db::count_done_tasks(db, project_root),
        parallel_main_checkout_tasks: db::parallel_main_checkout_tasks(db, project_root),
    }
}

#[tauri::command]
pub async fn get_board(
    ctx: State<'_, AppContext>,
    project_root: String,
    include_older_done: bool,
) -> Result<Board, String> {
    let ctx = ctx.inner().clone();
    blocking(move || Ok(load(&ctx, &project_root, include_older_done))).await
}

/// Per-column counts for every project with a board — see
/// `db::board_summaries`.
#[tauri::command]
pub async fn list_board_summaries(ctx: State<'_, AppContext>) -> Result<Vec<BoardSummary>, String> {
    let ctx = ctx.inner().clone();
    blocking(move || Ok(db::board_summaries(ctx.db()))).await
}

/// The id of `project_root`'s board thread, created on first use — opening a
/// project's board is opening this thread.
pub(crate) fn open_thread(ctx: &AppContext, project_root: &str) -> String {
    let id = db::ensure_project_thread(ctx.db(), project_root);
    crate::thread::history::emit_thread_changed(ctx, &id, "created");
    id
}

#[tauri::command]
pub async fn open_project_thread(
    ctx: State<'_, AppContext>,
    project_root: String,
) -> Result<String, String> {
    let ctx = ctx.inner().clone();
    blocking(move || Ok(open_thread(&ctx, &project_root))).await
}

pub(crate) fn add_task(
    ctx: &AppContext,
    project_root: &str,
    task: NewTask,
) -> Result<Task, String> {
    let task = db::create_task(ctx.db(), project_root, task)?;
    emit_board_changed(ctx, project_root, Some(&task.id), "created");
    Ok(task)
}

#[tauri::command]
pub async fn create_task(
    ctx: State<'_, AppContext>,
    project_root: String,
    task: NewTask,
) -> Result<Task, String> {
    let ctx = ctx.inner().clone();
    blocking(move || add_task(&ctx, &project_root, task)).await
}

pub(crate) fn edit_task(ctx: &AppContext, task_id: &str, patch: TaskPatch) -> Result<Task, String> {
    let task = db::update_task(ctx.db(), task_id, patch)?;
    emit_board_changed_for(ctx, &task.project_id, Some(&task.id), "updated");
    Ok(task)
}

#[tauri::command]
pub async fn update_task(
    ctx: State<'_, AppContext>,
    task_id: String,
    patch: TaskPatch,
) -> Result<Task, String> {
    let ctx = ctx.inner().clone();
    blocking(move || edit_task(&ctx, &task_id, patch)).await
}

/// Drag and drop: `task_id` goes into `status`, just before
/// `before_task_id` (or at the end of the column).
pub(crate) fn place_task(
    ctx: &AppContext,
    task_id: &str,
    status: &str,
    before_task_id: Option<&str>,
) -> Result<Task, String> {
    let task = db::move_task(ctx.db(), task_id, status, before_task_id)?;
    emit_board_changed_for(ctx, &task.project_id, Some(&task.id), "moved");
    Ok(task)
}

#[tauri::command]
pub async fn move_task(
    ctx: State<'_, AppContext>,
    task_id: String,
    status: String,
    before_task_id: Option<String>,
) -> Result<Task, String> {
    let ctx = ctx.inner().clone();
    blocking(move || place_task(&ctx, &task_id, &status, before_task_id.as_deref())).await
}

/// Removes a task from the board. Its thread, if it was started, stays as an
/// ordinary thread.
pub(crate) fn remove_task(ctx: &AppContext, task_id: &str) {
    if let Some(task) = db::delete_task(ctx.db(), task_id) {
        emit_board_changed_for(ctx, &task.project_id, Some(&task.id), "deleted");
    }
}

#[tauri::command]
pub async fn delete_task(ctx: State<'_, AppContext>, task_id: String) -> Result<(), String> {
    let ctx = ctx.inner().clone();
    blocking(move || {
        remove_task(&ctx, &task_id);
        Ok(())
    })
    .await
}

pub(crate) fn add_epic(
    ctx: &AppContext,
    project_root: &str,
    epic: NewEpic,
) -> Result<Epic, String> {
    let epic = db::create_epic(ctx.db(), project_root, epic)?;
    emit_board_changed(ctx, project_root, None, "epic");
    Ok(epic)
}

#[tauri::command]
pub async fn create_epic(
    ctx: State<'_, AppContext>,
    project_root: String,
    epic: NewEpic,
) -> Result<Epic, String> {
    let ctx = ctx.inner().clone();
    blocking(move || add_epic(&ctx, &project_root, epic)).await
}

pub(crate) fn edit_epic(ctx: &AppContext, epic_id: &str, patch: EpicPatch) -> Result<Epic, String> {
    let epic = db::update_epic(ctx.db(), epic_id, patch)?;
    emit_board_changed_for(ctx, &epic.project_id, None, "epic");
    Ok(epic)
}

#[tauri::command]
pub async fn update_epic(
    ctx: State<'_, AppContext>,
    epic_id: String,
    patch: EpicPatch,
) -> Result<Epic, String> {
    let ctx = ctx.inner().clone();
    blocking(move || edit_epic(&ctx, &epic_id, patch)).await
}

pub(crate) fn remove_epic(ctx: &AppContext, epic_id: &str) {
    if let Some(epic) = db::delete_epic(ctx.db(), epic_id) {
        emit_board_changed_for(ctx, &epic.project_id, None, "epic");
    }
}

#[tauri::command]
pub async fn delete_epic(ctx: State<'_, AppContext>, epic_id: String) -> Result<(), String> {
    let ctx = ctx.inner().clone();
    blocking(move || {
        remove_epic(&ctx, &epic_id);
        Ok(())
    })
    .await
}

/// Whether several of the project's tasks may run at once in its main
/// checkout — see `db::parallel_main_checkout_tasks`.
pub(crate) fn allow_parallel_tasks(ctx: &AppContext, project_root: &str, allowed: bool) {
    db::set_parallel_main_checkout_tasks(ctx.db(), project_root, allowed);
    emit_board_changed(ctx, project_root, None, "settings");
}

#[tauri::command]
pub async fn set_parallel_main_checkout_tasks(
    ctx: State<'_, AppContext>,
    project_root: String,
    allowed: bool,
) -> Result<(), String> {
    let ctx = ctx.inner().clone();
    blocking(move || {
        allow_parallel_tasks(&ctx, &project_root, allowed);
        Ok(())
    })
    .await
}

/// Forgets a project's whole board, for when the project itself is removed
/// from the app.
pub(crate) fn forget_project(ctx: &AppContext, project_root: &str) {
    db::delete_project_board(ctx.db(), project_root);
    emit_board_changed(ctx, project_root, None, "deleted");
}

#[tauri::command]
pub async fn delete_project_board(
    ctx: State<'_, AppContext>,
    project_root: String,
) -> Result<(), String> {
    let ctx = ctx.inner().clone();
    blocking(move || {
        forget_project(&ctx, &project_root);
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use serde_json::Value;

    fn changed(task_id: Option<&str>, reason: &str) -> (String, Value) {
        (
            "board://changed".into(),
            json!({ "projectRoot": "/proj", "taskId": task_id, "reason": reason }),
        )
    }

    #[test]
    fn every_task_change_tells_open_boards() {
        let t = test_context();
        let new = NewTask {
            title: "a".into(),
            ..Default::default()
        };
        let task = add_task(&t.ctx, "/proj", new).unwrap();
        edit_task(&t.ctx, &task.id, TaskPatch::default()).unwrap();
        place_task(&t.ctx, &task.id, "review", None).unwrap();
        assert_eq!(load(&t.ctx, "/proj", false).tasks[0].status, "review");
        remove_task(&t.ctx, &task.id);
        assert!(load(&t.ctx, "/proj", true).tasks.is_empty());

        let id = Some(task.id.as_str());
        assert_eq!(
            t.events.take(),
            [
                changed(id, "created"),
                changed(id, "updated"),
                changed(id, "moved"),
                changed(id, "deleted"),
            ]
        );
    }

    #[test]
    fn a_change_that_does_nothing_is_silent() {
        let t = test_context();
        remove_task(&t.ctx, "gone");
        remove_epic(&t.ctx, "gone");
        assert!(place_task(&t.ctx, "gone", "todo", None).is_err());
        assert!(t.events.take().is_empty());
    }
}
