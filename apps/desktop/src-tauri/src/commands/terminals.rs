//! Terminal tabs, and agents' background terminals.

use ai_leash_core::{
    app_context::AppContext,
    bg_terminals::{self, BgTerminalSummary},
    checkouts,
    pty::{self, PtySpawned},
};
use ai_leash_protocol::checkouts::CheckoutRef;
use tauri::State;

#[tauri::command]
pub fn list_bg_terminals(ctx: State<'_, AppContext>, owner_id: String) -> Vec<BgTerminalSummary> {
    bg_terminals::list_bg_terminals(&ctx.state, owner_id)
}

#[tauri::command]
pub fn stop_bg_terminal(ctx: State<'_, AppContext>, id: String) -> Result<(), String> {
    bg_terminals::stop_bg_terminal(&ctx, id)
}

/// `thread_id` is the thread the tab is in, unless that has no id yet.
#[tauri::command]
pub async fn terminal_spawn(
    ctx: State<'_, AppContext>,
    thread_id: Option<String>,
    checkout: CheckoutRef,
    cols: u16,
    rows: u16,
    terminal_id: Option<String>,
) -> Result<PtySpawned, String> {
    let folder = checkouts::folder(&ctx, checkout).await?;
    pty::terminal_spawn(&ctx, thread_id, folder, cols, rows, terminal_id)
}

#[tauri::command]
pub fn terminal_write(ctx: State<'_, AppContext>, id: String, data: String) -> Result<(), String> {
    pty::terminal_write(&ctx.state, id, data)
}

#[tauri::command]
pub fn terminal_resize(
    ctx: State<'_, AppContext>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    pty::terminal_resize(&ctx.state, id, cols, rows)
}

#[tauri::command]
pub fn terminal_kill(ctx: State<'_, AppContext>, id: String) -> Result<(), String> {
    pty::terminal_kill(&ctx.state, id)
}

#[tauri::command]
pub fn terminal_set_title(ctx: State<'_, AppContext>, terminal_id: String, title: String) {
    pty::terminal_set_title(&ctx.state, terminal_id, title)
}

#[tauri::command]
pub fn terminal_save_output(ctx: State<'_, AppContext>, terminal_id: String, output: String) {
    pty::terminal_save_output(&ctx.state, terminal_id, output)
}

#[tauri::command]
pub fn terminal_close(ctx: State<'_, AppContext>, terminal_id: String) {
    pty::terminal_close(&ctx.state, terminal_id)
}

#[tauri::command]
pub fn terminal_prune(ctx: State<'_, AppContext>, keep: Vec<String>) {
    pty::terminal_prune(&ctx.state, keep)
}
