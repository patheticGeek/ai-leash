//! The Browser tab (`ai_leash_core::browser`). Where the order matters (what's
//! typed, a tab hidden and shown again) the window waits for one before it
//! calls the next (`src/lib/browserPages.ts`).

use ai_leash_core::{
    app_context::AppContext,
    browser::{
        self, Browser, BrowserState, Device, HistoryAction, InputEvent, Program, Trail, View,
        WindowTab,
    },
    checkouts,
};
use ai_leash_protocol::checkouts::CheckoutRef;
use tauri::{ipc::Response, State};

/// The browser that pages open in, if one was found.
#[tauri::command]
pub async fn browser_program(browser: State<'_, Browser>) -> Result<Option<Program>, String> {
    Ok(browser.program().await)
}

/// The devices a page can be shown as on.
#[tauri::command]
pub fn browser_devices() -> &'static [Device] {
    browser::devices()
}

#[tauri::command]
pub async fn browser_open(
    browser: State<'_, Browser>,
    tab_id: String,
    url: String,
) -> Result<BrowserState, String> {
    browser.open(&tab_id, &url).await
}

/// Opens an HTML file of a checkout. A tab that has its page keeps it, unless
/// it's opened `again`.
#[tauri::command]
pub async fn browser_open_file(
    ctx: State<'_, AppContext>,
    browser: State<'_, Browser>,
    tab_id: String,
    checkout: CheckoutRef,
    path: String,
    trail: Option<Trail>,
    again: bool,
) -> Result<BrowserState, String> {
    let root = checkouts::folder(&ctx, checkout).await?;
    let browser = match again {
        true => browser.for_user(&tab_id)?,
        false => &browser,
    };
    browser.open_file(&tab_id, &root, &path, trail, again).await
}

#[tauri::command]
pub async fn browser_navigate(
    browser: State<'_, Browser>,
    tab_id: String,
    url: String,
) -> Result<BrowserState, String> {
    browser.for_user(&tab_id)?.navigate(&tab_id, &url).await
}

#[tauri::command]
pub async fn browser_history(
    browser: State<'_, Browser>,
    tab_id: String,
    action: HistoryAction,
) -> Result<(), String> {
    browser.for_user(&tab_id)?.history(&tab_id, action).await
}

#[tauri::command]
pub fn browser_allow_once(
    browser: State<Browser>,
    tab_id: String,
    host: String,
) -> Result<BrowserState, String> {
    browser.for_user(&tab_id)?.allow_once(&tab_id, &host)
}

#[tauri::command]
pub fn browser_dismiss_blocked(browser: State<Browser>, tab_id: String) -> Result<(), String> {
    browser.for_user(&tab_id)?.dismiss_blocked(&tab_id);
    Ok(())
}

#[tauri::command]
pub fn browser_show(browser: State<Browser>, tab_id: String, view: View) {
    browser.show(&tab_id, view);
}

#[tauri::command]
pub fn browser_hide(browser: State<Browser>, tab_id: String) {
    browser.hide(&tab_id);
}

/// The tab's newest picture, once there's one after number `seen`: the bytes of
/// `Frame::to_bytes`, or none when the tab is no longer on screen.
#[tauri::command]
pub async fn browser_next_frame(
    browser: State<'_, Browser>,
    tab_id: String,
    seen: u32,
) -> Result<Response, String> {
    let frame = browser.next_frame(&tab_id, seen).await;
    let bytes = frame.map(|frame| frame.to_bytes());
    Ok(Response::new(bytes.unwrap_or_default()))
}

#[tauri::command]
pub fn browser_input(browser: State<Browser>, tab_id: String, events: Vec<InputEvent>) {
    for event in events {
        browser.input(&tab_id, event);
    }
}

#[tauri::command]
pub fn browser_answer_dialog(
    browser: State<Browser>,
    tab_id: String,
    is_accepted: bool,
    text: Option<String>,
) {
    browser.answer_dialog(&tab_id, is_accepted, text);
}

#[tauri::command]
pub fn browser_close(browser: State<Browser>, tab_id: String) {
    browser.close(&tab_id);
}

#[tauri::command]
pub async fn browser_clear_data(browser: State<'_, Browser>) -> Result<(), String> {
    browser.clear_data().await
}

/// The Browser tabs there are now, for the agents to use.
#[tauri::command]
pub fn browser_set_tabs(browser: State<Browser>, tabs: Vec<WindowTab>) {
    browser.set_tabs(tabs);
}

/// Gives the user a tab an agent uses, once that has finished what it had begun.
#[tauri::command]
pub async fn browser_take_over(browser: State<'_, Browser>, tab_id: String) -> Result<(), String> {
    browser.take_over(&tab_id).await;
    Ok(())
}

#[tauri::command]
pub fn browser_hand_back(browser: State<Browser>, tab_id: String) {
    browser.hand_back(&tab_id);
}
