//! The Browser tab (`crate::browser`). All but the two that wait on WebKit are
//! sync, so they run on the main thread in the order the frontend made them: a
//! tab hidden and shown again ends up shown.

use crate::browser::{self, Bounds, BrowserState, HistoryAction};
use tauri::{ipc::Response, AppHandle};

#[tauri::command]
pub fn browser_supported() -> bool {
    browser::supported()
}

#[tauri::command]
pub fn browser_open(
    app: AppHandle,
    tab_id: String,
    url: String,
    bounds: Bounds,
) -> Result<BrowserState, String> {
    browser::open(&app, tab_id, url, bounds)
}

#[tauri::command]
pub fn browser_navigate(
    app: AppHandle,
    tab_id: String,
    url: String,
) -> Result<BrowserState, String> {
    browser::navigate(&app, tab_id, url)
}

#[tauri::command]
pub fn browser_history(
    app: AppHandle,
    tab_id: String,
    action: HistoryAction,
) -> Result<(), String> {
    browser::history(&app, tab_id, action)
}

#[tauri::command]
pub fn browser_allow_once(
    app: AppHandle,
    tab_id: String,
    host: String,
) -> Result<BrowserState, String> {
    browser::allow_once(&app, tab_id, host)
}

#[tauri::command]
pub fn browser_dismiss_blocked(app: AppHandle, tab_id: String) -> Result<(), String> {
    browser::dismiss_blocked(&app, tab_id)
}

#[tauri::command]
pub fn browser_set_bounds(app: AppHandle, tab_id: String, bounds: Bounds) -> Result<(), String> {
    browser::set_bounds(&app, tab_id, bounds)
}

#[tauri::command]
pub fn browser_set_visible(app: AppHandle, tab_id: String, visible: bool) -> Result<(), String> {
    browser::set_visible(&app, tab_id, visible)
}

#[tauri::command]
pub fn browser_focus(app: AppHandle, tab_id: String) -> Result<(), String> {
    browser::focus(&app, tab_id)
}

#[tauri::command]
pub async fn browser_snapshot(app: AppHandle, tab_id: String) -> Result<Response, String> {
    browser::snapshot(app, tab_id).await
}

#[tauri::command]
pub fn browser_close(app: AppHandle, tab_id: String) -> Result<(), String> {
    browser::close(&app, tab_id)
}

#[tauri::command]
pub async fn browser_clear_data(app: AppHandle) -> Result<(), String> {
    browser::clear_data(app).await
}
