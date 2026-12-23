//! The desktop side of `AppContext`: the glue between Tauri and logic code
//! that doesn't know about it.

use ai_leash_core::event_sink::EventSink;
use tauri::{AppHandle, Emitter};

/// Sends events to the app's webviews.
pub struct TauriSink(pub AppHandle);

impl EventSink for TauriSink {
    fn emit_json(&self, event: &str, payload: String) -> Result<(), String> {
        self.0.emit_str(event, payload).map_err(|e| e.to_string())
    }
}
