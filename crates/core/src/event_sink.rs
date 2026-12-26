//! How logic code tells the frontend something happened, without knowing
//! what carries the event. The desktop app's sink is `shell::TauriSink`
//! (Tauri's IPC); tests record events with `RecordingSink`. Code emits through
//! `AppContext::emit`, not on a sink directly.

/// Carries events to whoever is listening. Object-safe, so an `AppContext`
/// holds one as `Arc<dyn EventSink>`.
pub trait EventSink: Send + Sync + 'static {
    /// Sends `event` to every listener. `payload` is already JSON: it's
    /// serialized once however many places a sink sends it to, and it reads
    /// exactly as the payload type wrote it (field order included).
    fn emit_json(&self, event: &str, payload: String) -> Result<(), String>;
}

/// Keeps every event it's given, in order, for a test to look at.
#[cfg(test)]
#[derive(Default)]
pub struct RecordingSink(std::sync::Mutex<Vec<(String, serde_json::Value)>>);

#[cfg(test)]
impl RecordingSink {
    /// The events so far as (name, payload), oldest first; the next call
    /// returns only what came after.
    pub fn take(&self) -> Vec<(String, serde_json::Value)> {
        std::mem::take(&mut self.0.lock().unwrap())
    }
}

#[cfg(test)]
impl EventSink for RecordingSink {
    fn emit_json(&self, event: &str, payload: String) -> Result<(), String> {
        let payload = serde_json::from_str(&payload).map_err(|e| e.to_string())?;
        self.0.lock().unwrap().push((event.to_string(), payload));
        Ok(())
    }
}
