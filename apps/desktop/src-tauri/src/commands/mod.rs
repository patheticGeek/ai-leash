//! What the frontend calls. A command unpacks what Tauri hands it and calls
//! the function of the same name in `ai-leash-core`, which is where it's
//! documented; only what the desktop does itself (opening files in other
//! apps, raw IPC bodies) is here.
//!
//! A sync command runs on the main (UI) thread, so one that reads files,
//! runs git or waits on the `Db` lock is `async`, and its core function hands
//! that work to `state::blocking`.

pub mod acp;
pub mod actions;
pub mod app;
pub mod attachments;
pub mod backend;
pub mod board;
pub mod browser;
pub mod drafts;
pub mod files;
pub mod git;
pub mod remote;
pub mod review;
pub mod terminals;
pub mod thread;

use std::path::Path;
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

/// Opens `path` in the OS's default app for it.
fn open(app: &AppHandle, path: &Path) -> Result<(), String> {
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// Shows `path` in its folder in the OS file manager.
fn reveal(app: &AppHandle, path: &Path) -> Result<(), String> {
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|e| e.to_string())
}
