//! The desktop side of `AppContext`: the glue between Tauri and logic code
//! that doesn't know about it. This file may name Tauri; what it hands
//! over (`AppContext`, `EventSink`) doesn't.

use crate::app_context::AppContext;
use crate::event_sink::EventSink;
use crate::state::{blocking, AppState};
use tauri::{AppHandle, Emitter, Manager};

/// Sends events to the app's webviews.
pub struct TauriSink(pub AppHandle);

impl EventSink for TauriSink {
    fn emit_json(&self, event: &str, payload: String) -> Result<(), String> {
        self.0.emit_str(event, payload).map_err(|e| e.to_string())
    }
}

/// The way from code that still takes an `AppHandle` to code that takes an
/// `&AppContext`: `project_icon::refresh_all(app.ctx())`.
pub trait AppHandleExt {
    fn ctx(&self) -> &AppContext;
}

impl AppHandleExt for AppHandle {
    fn ctx(&self) -> &AppContext {
        self.state::<AppContext>().inner()
    }
}

/// Runs `f` on the async runtime's blocking pool, with the app's state.
/// Sync `#[tauri::command]`s run on the main (UI) thread, so one that does
/// IO, runs git or waits on the `Db` lock freezes the window meanwhile; an
/// `async` command that hands its work to this doesn't.
pub async fn off_main<T, F>(app: &AppHandle, f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&AppHandle, &AppState) -> Result<T, String> + Send + 'static,
{
    let app = app.clone();
    blocking(move || {
        let state = app.state::<AppState>();
        f(&app, &state)
    })
    .await
}
