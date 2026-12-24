//! The Browser tab where there isn't one yet.

use super::{Bounds, BrowserState, HistoryAction};
use tauri::{ipc::Response, AppHandle};

const UNSUPPORTED: &str = "The Browser tab is only available on Linux.";

pub fn supported() -> bool {
    false
}

pub fn setup(_: &AppHandle) {}

pub fn shutdown() {}

pub fn open(_: &AppHandle, _: String, _: String, _: Bounds) -> Result<BrowserState, String> {
    Err(UNSUPPORTED.into())
}

pub fn navigate(_: &AppHandle, _: String, _: String) -> Result<BrowserState, String> {
    Err(UNSUPPORTED.into())
}

pub fn history(_: &AppHandle, _: String, _: HistoryAction) -> Result<(), String> {
    Err(UNSUPPORTED.into())
}

pub fn allow_once(_: &AppHandle, _: String, _: String) -> Result<BrowserState, String> {
    Err(UNSUPPORTED.into())
}

pub fn dismiss_blocked(_: &AppHandle, _: String) -> Result<(), String> {
    Err(UNSUPPORTED.into())
}

pub fn set_bounds(_: &AppHandle, _: String, _: Bounds) -> Result<(), String> {
    Err(UNSUPPORTED.into())
}

pub fn set_visible(_: &AppHandle, _: String, _: bool) -> Result<(), String> {
    Err(UNSUPPORTED.into())
}

pub fn focus(_: &AppHandle, _: String) -> Result<(), String> {
    Err(UNSUPPORTED.into())
}

pub fn close(_: &AppHandle, _: String) -> Result<(), String> {
    Err(UNSUPPORTED.into())
}

pub async fn snapshot(_: AppHandle, _: String) -> Result<Response, String> {
    Err(UNSUPPORTED.into())
}

pub async fn clear_data(_: AppHandle) -> Result<(), String> {
    Err(UNSUPPORTED.into())
}
