//! The app itself: fonts and the crash log.

use ai_leash_core::{
    crashlog,
    fonts::{self, FontFamilyInfo},
};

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
