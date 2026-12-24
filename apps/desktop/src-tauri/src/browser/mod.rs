//! The Browser tab: a page in a native webview of its own, laid over a
//! placeholder in the main webview. Linux only for now; elsewhere the commands
//! exist and say so. What may load is `ai_leash_core::browser_sites`.
//!
//! The page is untrusted, and what keeps it from the app is, in order:
//! - it never gets Tauri's scripts, so neither the IPC's key nor its message
//!   handler (`linux::isolate`);
//! - commands are refused for any webview but `main`: the app's by
//!   `ipc_guard`, the plugins' by the capability (`capabilities/default.json`);
//! - `asset://` answers `main` only (`asset_protocol`), and pages can't even
//!   ask for it (`linux::isolate`);
//! - its cookies and storage live in a folder of their own, and it can't
//!   download, get a permission or open a window.

use serde::{Deserialize, Serialize};

#[cfg(target_os = "linux")]
mod keys;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
mod tab;
#[cfg(not(target_os = "linux"))]
mod unsupported;

#[cfg(target_os = "linux")]
pub use linux::*;
#[cfg(not(target_os = "linux"))]
pub use unsupported::*;

/// Where the page goes, in CSS pixels of the main webview's viewport.
#[derive(Debug, Clone, Copy, Default, PartialEq, Deserialize)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// What the frontend shows around the page.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserState {
    pub tab_id: String,
    /// The page shown now; empty before anything has loaded.
    pub url: String,
    pub title: String,
    pub is_loading: bool,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    /// Why the page itself couldn't load.
    pub error: Option<String>,
    pub blocked: Option<Blocked>,
}

/// An address that was refused.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Blocked {
    pub url: String,
    /// The host to allow; empty when allowing one wouldn't help.
    pub host: String,
    /// Something the open page tried, rather than where the user went.
    pub is_in_page: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HistoryAction {
    Back,
    Forward,
    Reload,
    Stop,
}
