//! Settings > Connectivity: the server phones connect to.

use ai_leash_core::{
    app_context::AppContext,
    remote::{self, AccessLevel, NavProject, RemoteSettingsPatch, RemoteStatus},
};
use tauri::State;

#[tauri::command]
pub async fn get_remote_status(ctx: State<'_, AppContext>) -> Result<RemoteStatus, String> {
    remote::get_remote_status(&ctx).await
}

#[tauri::command]
pub async fn set_remote_settings(
    ctx: State<'_, AppContext>,
    patch: RemoteSettingsPatch,
) -> Result<RemoteStatus, String> {
    remote::set_remote_settings(&ctx, patch).await
}

#[tauri::command]
pub fn set_nav_projects(ctx: State<'_, AppContext>, projects: Vec<NavProject>) {
    remote::set_nav_projects(&ctx.state, projects)
}

#[tauri::command]
pub fn answer_pair_request(
    ctx: State<'_, AppContext>,
    id: String,
    is_allowed: bool,
) -> Result<(), String> {
    remote::answer_pair_request(&ctx, id, is_allowed)
}

#[tauri::command]
pub async fn revoke_phone(ctx: State<'_, AppContext>, id: String) -> Result<RemoteStatus, String> {
    remote::revoke_phone(&ctx, id).await
}

#[tauri::command]
pub async fn set_phone_access(
    ctx: State<'_, AppContext>,
    id: String,
    access: AccessLevel,
    terminal_access: bool,
) -> Result<RemoteStatus, String> {
    remote::set_phone_access(&ctx, id, access, terminal_access).await
}
