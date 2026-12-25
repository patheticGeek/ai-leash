//! Projects and checkouts: which one is shown, its files, opening them in
//! other apps.

use super::{open, reveal};
use ai_leash_core::{
    app_context::AppContext,
    commands::{self, DetectedAgentCli, DirEntryInfo},
    context::StartingContext,
    fs_ops,
    mentions::{self, MentionCandidate},
    project_pages::{self, ProjectPage},
};
use std::path::PathBuf;
use tauri::{ipc::Response, AppHandle, State};

#[tauri::command]
pub fn detect_agent_clis() -> Vec<DetectedAgentCli> {
    commands::detect_agent_clis()
}

#[tauri::command]
pub fn get_threads_root() -> String {
    commands::get_threads_root()
}

#[tauri::command]
pub fn set_view_root(ctx: State<'_, AppContext>, cwd: String) -> Result<(), String> {
    commands::set_view_root(&ctx, cwd)
}

#[tauri::command]
pub async fn set_thread_root(
    ctx: State<'_, AppContext>,
    thread_id: String,
    project_root: String,
    cwd: String,
) -> Result<(), String> {
    commands::set_thread_root(&ctx, thread_id, project_root, cwd).await
}

#[tauri::command]
pub async fn set_project_root(ctx: State<'_, AppContext>, path: String) -> Result<String, String> {
    commands::set_project_root(&ctx, path).await
}

#[tauri::command]
pub fn get_project_root(ctx: State<'_, AppContext>) -> Option<String> {
    commands::get_project_root(&ctx.state)
}

#[tauri::command]
pub async fn list_dir(
    checkout_path: String,
    path: Option<String>,
) -> Result<Vec<DirEntryInfo>, String> {
    commands::list_dir(checkout_path, path).await
}

#[tauri::command]
pub async fn search_files(
    checkout_path: String,
    query: String,
) -> Result<Vec<DirEntryInfo>, String> {
    commands::search_files(checkout_path, query).await
}

#[tauri::command]
pub async fn read_file_text(
    ctx: State<'_, AppContext>,
    thread_id: Option<String>,
    path: String,
) -> Result<String, String> {
    commands::read_file_text(&ctx, thread_id, path).await
}

#[tauri::command]
pub async fn open_project_page(
    ctx: State<'_, AppContext>,
    thread_id: Option<String>,
    path: String,
) -> Result<ProjectPage, String> {
    project_pages::open_project_page(&ctx, thread_id, path).await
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
pub async fn write_file_text(
    ctx: State<'_, AppContext>,
    thread_id: Option<String>,
    path: String,
    contents: String,
) -> Result<(), String> {
    commands::write_file_text(&ctx, thread_id, path, contents).await
}

#[tauri::command]
pub async fn save_text_file_as(path: String, contents: String) -> Result<(), String> {
    commands::save_text_file_as(path, contents).await
}

#[tauri::command]
pub async fn open_in_ide(command: String, path: String) -> Result<(), String> {
    commands::open_in_ide(command, path).await
}

#[tauri::command]
pub async fn get_starting_context(
    ctx: State<'_, AppContext>,
    checkout_path: Option<String>,
) -> Result<StartingContext, String> {
    commands::get_starting_context(&ctx, checkout_path).await
}

#[tauri::command]
pub async fn create_file(
    checkout_path: String,
    parent: String,
    name: String,
) -> Result<String, String> {
    fs_ops::create_file(checkout_path, parent, name).await
}

#[tauri::command]
pub async fn create_dir(
    checkout_path: String,
    parent: String,
    name: String,
) -> Result<String, String> {
    fs_ops::create_dir(checkout_path, parent, name).await
}

#[tauri::command]
pub async fn rename_path(
    checkout_path: String,
    path: String,
    new_name: String,
    replace: bool,
) -> Result<String, String> {
    fs_ops::rename_path(checkout_path, path, new_name, replace).await
}

#[tauri::command]
pub async fn move_path(
    checkout_path: String,
    path: String,
    dest_dir: String,
    replace: bool,
) -> Result<String, String> {
    fs_ops::move_path(checkout_path, path, dest_dir, replace).await
}

#[tauri::command]
pub async fn delete_paths(checkout_path: String, paths: Vec<String>) -> Result<(), String> {
    fs_ops::delete_paths(checkout_path, paths).await
}

#[tauri::command]
pub async fn search_mentions(
    checkout_path: String,
    query: String,
) -> Result<Vec<MentionCandidate>, String> {
    mentions::search_mentions(checkout_path, query).await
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

/// `commands::read_file_bytes`, sent as a raw IPC body rather than a JSON
/// number array.
#[tauri::command]
pub async fn read_file_bytes(
    ctx: State<'_, AppContext>,
    thread_id: Option<String>,
    path: String,
) -> Result<Response, String> {
    commands::read_file_bytes(&ctx, thread_id, path)
        .await
        .map(Response::new)
}

/// Opens a checkout file in the OS's default app for its type — the side
/// panel's fallback for a PDF or binary file it can't show well.
#[tauri::command]
pub async fn open_file_externally(
    app: AppHandle,
    ctx: State<'_, AppContext>,
    thread_id: Option<String>,
    path: String,
) -> Result<(), String> {
    let file = commands::checkout_file(&ctx, thread_id, path).await?;
    open(&app, &file)
}

/// Opens the checkout root in the OS file manager.
#[tauri::command]
pub async fn open_checkout_folder(app: AppHandle, checkout_path: String) -> Result<(), String> {
    let folder = fs_ops::checkout_folder(checkout_path).await?;
    open(&app, &folder)
}

/// Shows a checkout entry in its containing folder in the OS file manager.
#[tauri::command]
pub async fn reveal_checkout_entry(
    app: AppHandle,
    checkout_path: String,
    path: String,
) -> Result<(), String> {
    let entry = fs_ops::checkout_entry(checkout_path, path).await?;
    reveal(&app, &entry)
}
