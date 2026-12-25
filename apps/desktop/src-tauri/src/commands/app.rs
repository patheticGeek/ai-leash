//! The app itself: preferences, fonts, the crash log, which threads are on
//! screen.

use ai_leash_core::{
    app_context::AppContext,
    crashlog,
    fonts::{self, FontFamilyInfo},
    notifications,
    preferences::{self, DevicePreferences, HostPreferences},
};
use tauri::State;

#[tauri::command]
pub fn report_frontend_crash(kind: String, message: String, stack: Option<String>) {
    crashlog::report_frontend_crash(kind, message, stack)
}

#[tauri::command]
pub fn get_crash_log() -> String {
    crashlog::get_crash_log()
}

#[tauri::command]
pub fn clear_crash_log() {
    crashlog::clear_crash_log()
}

#[tauri::command]
pub async fn list_system_fonts() -> Result<Vec<FontFamilyInfo>, String> {
    fonts::list_system_fonts().await
}

#[tauri::command]
pub fn set_visible_threads(ctx: State<'_, AppContext>, ids: Vec<String>) {
    notifications::set_visible_threads(&ctx.state, ids)
}

#[tauri::command]
pub fn get_host_preferences(ctx: State<'_, AppContext>) -> HostPreferences {
    preferences::get_host_preferences(&ctx)
}

#[tauri::command]
pub fn set_host_preferences(
    ctx: State<'_, AppContext>,
    patch: serde_json::Value,
) -> Result<HostPreferences, String> {
    preferences::set_host_preferences(&ctx, patch)
}

#[tauri::command]
pub fn get_device_preferences(ctx: State<'_, AppContext>) -> DevicePreferences {
    preferences::get_device_preferences(&ctx)
}

#[tauri::command]
pub fn set_device_preferences(
    ctx: State<'_, AppContext>,
    patch: serde_json::Value,
) -> Result<DevicePreferences, String> {
    preferences::set_device_preferences(&ctx, patch)
}
