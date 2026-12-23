//! Settings > Connectivity: the server phones connect to.

use ai_leash_core::{
    app_context::AppContext,
    remote::{self, RemoteSettingsPatch, RemoteStatus},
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
pub async fn start_pairing(ctx: State<'_, AppContext>) -> Result<RemoteStatus, String> {
    remote::start_pairing(&ctx).await
}

#[tauri::command]
pub fn cancel_pairing(ctx: State<'_, AppContext>) {
    remote::cancel_pairing(&ctx)
}

#[tauri::command]
pub async fn revoke_phone(ctx: State<'_, AppContext>, id: String) -> Result<RemoteStatus, String> {
    remote::revoke_phone(&ctx, id).await
}
