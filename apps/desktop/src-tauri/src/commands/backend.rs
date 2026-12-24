//! The agent registry.

use ai_leash_core::{
    app_context::AppContext,
    backend::registry::{self, BackendConfig, BackendsSnapshot, Registry, RegistryView},
};
use tauri::State;

#[tauri::command]
pub async fn refresh_builtin_agents(ctx: State<'_, AppContext>) -> Result<RegistryView, String> {
    registry::refresh_builtin_agents(&ctx).await
}

#[tauri::command]
pub fn get_backends(ctx: State<'_, AppContext>) -> BackendsSnapshot {
    registry::get_backends(&ctx)
}

#[tauri::command]
pub fn import_backends(
    ctx: State<'_, AppContext>,
    registry: Registry,
) -> Result<RegistryView, String> {
    registry::import_backends(&ctx, registry)
}

#[tauri::command]
pub fn save_backend(
    ctx: State<'_, AppContext>,
    config: BackendConfig,
) -> Result<RegistryView, String> {
    registry::save_backend(&ctx, config)
}

#[tauri::command]
pub fn delete_backend(ctx: State<'_, AppContext>, id: String) -> Result<RegistryView, String> {
    registry::delete_backend(&ctx, id)
}

#[tauri::command]
pub fn set_default_backend(ctx: State<'_, AppContext>, id: String) -> Result<RegistryView, String> {
    registry::set_default_backend(&ctx, id)
}

#[tauri::command]
pub async fn list_backend_models(
    ctx: State<'_, AppContext>,
    backend_id: String,
) -> Result<Vec<ai_leash_core::provider::ModelSummary>, String> {
    registry::list_backend_models(&ctx, backend_id).await
}

#[tauri::command]
pub async fn model_supports_vision(
    ctx: State<'_, AppContext>,
    backend_id: String,
    model: String,
) -> Result<Option<bool>, String> {
    registry::model_supports_vision(&ctx, backend_id, model).await
}

#[tauri::command]
pub async fn check_backend_connection(
    ctx: State<'_, AppContext>,
    backend_id: String,
) -> Result<bool, String> {
    registry::check_backend_connection(&ctx, backend_id).await
}
