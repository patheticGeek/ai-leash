//! The Browser tab (`ai_leash_core::browser`). Where the order matters (what's
//! typed, a tab hidden and shown again) the window waits for one before it
//! calls the next (`src/lib/browserPages.ts`).

use ai_leash_core::browser::{
    self, BrowserState, Browsers, Device, HistoryAction, InputEvent, Owner, Program, View,
};
use tauri::{ipc::Response, State};

/// The browser that pages open in, if one was found.
#[tauri::command]
pub async fn browser_program(browsers: State<'_, Browsers>) -> Result<Option<Program>, String> {
    Ok(browsers.user.program().await)
}

/// The devices a page can be shown as on.
#[tauri::command]
pub fn browser_devices() -> &'static [Device] {
    browser::devices()
}

#[tauri::command]
pub async fn browser_open(
    browsers: State<'_, Browsers>,
    tab_id: String,
    url: String,
) -> Result<BrowserState, String> {
    browsers.of(&tab_id).open(&tab_id, &url).await
}

#[tauri::command]
pub async fn browser_navigate(
    browsers: State<'_, Browsers>,
    tab_id: String,
    url: String,
) -> Result<BrowserState, String> {
    browsers.of(&tab_id).navigate(&tab_id, &url).await
}

#[tauri::command]
pub async fn browser_history(
    browsers: State<'_, Browsers>,
    tab_id: String,
    action: HistoryAction,
) -> Result<(), String> {
    browsers.of(&tab_id).history(&tab_id, action).await
}

#[tauri::command]
pub fn browser_allow_once(
    browsers: State<Browsers>,
    tab_id: String,
    host: String,
) -> Result<BrowserState, String> {
    browsers.of(&tab_id).allow_once(&tab_id, &host)
}

#[tauri::command]
pub fn browser_dismiss_blocked(browsers: State<Browsers>, tab_id: String) {
    browsers.of(&tab_id).dismiss_blocked(&tab_id);
}

#[tauri::command]
pub fn browser_show(browsers: State<Browsers>, tab_id: String, view: View) {
    browsers.of(&tab_id).show(&tab_id, view);
}

#[tauri::command]
pub fn browser_hide(browsers: State<Browsers>, tab_id: String) {
    browsers.of(&tab_id).hide(&tab_id);
}

/// The tab's newest picture, once there's one after number `seen`: the bytes of
/// `Frame::to_bytes`, or none when the tab is no longer on screen.
#[tauri::command]
pub async fn browser_next_frame(
    browsers: State<'_, Browsers>,
    tab_id: String,
    seen: u32,
) -> Result<Response, String> {
    let frame = browsers.of(&tab_id).next_frame(&tab_id, seen).await;
    let bytes = frame.map(|frame| frame.to_bytes());
    Ok(Response::new(bytes.unwrap_or_default()))
}

#[tauri::command]
pub fn browser_input(browsers: State<Browsers>, tab_id: String, events: Vec<InputEvent>) {
    for event in events {
        browsers.of(&tab_id).input(&tab_id, event);
    }
}

#[tauri::command]
pub fn browser_answer_dialog(
    browsers: State<Browsers>,
    tab_id: String,
    is_accepted: bool,
    text: Option<String>,
) {
    browsers
        .of(&tab_id)
        .answer_dialog(&tab_id, is_accepted, text);
}

#[tauri::command]
pub fn browser_close(browsers: State<Browsers>, tab_id: String) {
    browsers.of(&tab_id).close(&tab_id);
}

#[tauri::command]
pub async fn browser_clear_data(browsers: State<'_, Browsers>, owner: Owner) -> Result<(), String> {
    browsers.owned_by(owner).clear_data().await
}
