//! The app itself: preferences, fonts, the crash log, which threads are on
//! screen.

use ai_leash_core::{
    app_context::AppContext,
    character::{self, CharacterSnapshot},
    crashlog,
    fonts::{self, FontFamilyInfo},
    notifications,
    preferences::{self, Preferences, PreferencesSnapshot},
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
pub fn get_preferences(ctx: State<'_, AppContext>) -> PreferencesSnapshot {
    preferences::get_preferences(&ctx)
}

#[tauri::command]
pub fn set_preferences(
    ctx: State<'_, AppContext>,
    patch: serde_json::Value,
) -> Result<Preferences, String> {
    preferences::set_preferences(&ctx, patch)
}

#[tauri::command]
pub fn get_character_theme(ctx: State<'_, AppContext>) -> CharacterSnapshot {
    character::get_character_theme(&ctx)
}

#[tauri::command]
pub fn set_character_theme(ctx: State<'_, AppContext>, id: String) -> Result<(), String> {
    character::set_character_theme(&ctx, id)
}
