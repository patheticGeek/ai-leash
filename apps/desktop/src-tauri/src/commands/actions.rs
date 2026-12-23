//! Actions and their runs.

use ai_leash_core::{
    actions::{self, ActionDef, ActionWithStatus},
    app_context::AppContext,
    run::RunSnapshot,
};
use tauri::State;

#[tauri::command]
pub fn list_actions(
    ctx: State<'_, AppContext>,
    checkout_path: String,
) -> Result<Vec<ActionWithStatus>, String> {
    actions::list_actions(&ctx.state, checkout_path)
}

#[tauri::command]
pub fn create_action(
    ctx: State<'_, AppContext>,
    checkout_path: String,
    name: String,
    command: String,
) -> Result<ActionDef, String> {
    actions::create_action(&ctx, checkout_path, name, command)
}

#[tauri::command]
pub fn update_action(
    ctx: State<'_, AppContext>,
    checkout_path: String,
    id: String,
    name: String,
    command: String,
) -> Result<(), String> {
    actions::update_action(&ctx, checkout_path, id, name, command)
}

#[tauri::command]
pub fn delete_action(
    ctx: State<'_, AppContext>,
    checkout_path: String,
    id: String,
) -> Result<(), String> {
    actions::delete_action(&ctx, checkout_path, id)
}

#[tauri::command]
pub fn run_action_cmd(
    ctx: State<'_, AppContext>,
    checkout_path: String,
    id: String,
) -> Result<String, String> {
    actions::run_action_cmd(&ctx, checkout_path, id)
}

#[tauri::command]
pub fn stop_action_cmd(
    ctx: State<'_, AppContext>,
    checkout_path: String,
    id: String,
) -> Result<String, String> {
    actions::stop_action_cmd(&ctx, checkout_path, id)
}

#[tauri::command]
pub fn run_snapshot(ctx: State<'_, AppContext>, run_id: String) -> Result<RunSnapshot, String> {
    actions::run_snapshot(&ctx.state, run_id)
}
