//! A checkout's files, where only this computer will do: opening them in other
//! apps, as pages, and as raw bytes. The rest is the host API's (`files.…`).

use super::{open, reveal};
use ai_leash_core::{
    app_context::AppContext,
    checkouts, commands, files,
    project_pages::{self, ProjectPage},
};
use ai_leash_protocol::checkouts::CheckoutRef;
use std::path::PathBuf;
use tauri::{ipc::Response, AppHandle, State};

#[tauri::command]
pub async fn open_project_page(
    ctx: State<'_, AppContext>,
    checkout: CheckoutRef,
    path: String,
) -> Result<ProjectPage, String> {
    project_pages::open_project_page(&ctx, checkout, path).await
}

#[tauri::command]
pub async fn find_project_page_file(
    ctx: State<'_, AppContext>,
    origin: String,
    path: String,
) -> Result<String, String> {
    project_pages::find_project_page_file(&ctx, origin, path).await
}

#[tauri::command]
pub async fn save_text_file_as(path: String, contents: String) -> Result<(), String> {
    commands::save_text_file_as(path, contents).await
}

#[tauri::command]
pub async fn open_in_ide(command: String, path: String) -> Result<(), String> {
    commands::open_in_ide(command, path).await
}

/// Opens a local file with the OS's default app: a Markdown link to a file
/// outside the thread's checkout, after the user confirmed it
/// (`MarkdownLinkProvider`). Only an existing absolute path; nothing is read
/// into the app.
#[tauri::command]
pub fn open_path_externally(app: AppHandle, path: String) -> Result<(), String> {
    let requested = PathBuf::from(&path);
    if !requested.is_absolute() {
        return Err("not an absolute path".into());
    }
    if !requested.exists() {
        return Err("no such file".into());
    }
    open(&app, &requested)
}

/// A file for the side panel's image and PDF viewers, as a raw IPC body: in
/// `files.bytes` it would be base64.
#[tauri::command]
pub async fn read_file_bytes(
    ctx: State<'_, AppContext>,
    checkout: CheckoutRef,
    path: String,
) -> Result<Response, String> {
    let bytes = files::read_bytes(&ctx, checkout, path).await?;
    Ok(Response::new(bytes))
}

/// Opens a checkout file in the OS's default app for its type — the side
/// panel's fallback for a PDF or binary file it can't show well.
#[tauri::command]
pub async fn open_file_externally(
    app: AppHandle,
    ctx: State<'_, AppContext>,
    checkout: CheckoutRef,
    path: String,
) -> Result<(), String> {
    let file = files::path_of(&ctx, checkout, path).await?;
    open(&app, &file)
}

/// Opens the checkout root in the OS file manager.
#[tauri::command]
pub async fn open_checkout_folder(
    app: AppHandle,
    ctx: State<'_, AppContext>,
    checkout: CheckoutRef,
) -> Result<(), String> {
    let folder = checkouts::folder(&ctx, checkout).await?;
    open(&app, &folder)
}

/// Shows a checkout entry in its containing folder in the OS file manager.
#[tauri::command]
pub async fn reveal_checkout_entry(
    app: AppHandle,
    ctx: State<'_, AppContext>,
    checkout: CheckoutRef,
    path: String,
) -> Result<(), String> {
    let entry = files::path_of(&ctx, checkout, path).await?;
    reveal(&app, &entry)
}
