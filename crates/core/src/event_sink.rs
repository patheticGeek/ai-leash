//! How logic code tells the frontend something happened, without knowing
//! what carries the event. The desktop app's sink is `shell::TauriSink`
//! (Tauri's IPC); tests record events with `RecordingSink`. Code emits through
//! `AppContext::emit`, not on a sink directly.

use std::sync::Arc;

/// Carries events to whoever is listening. Object-safe, so an `AppContext`
/// holds one as `Arc<dyn EventSink>`.
pub trait EventSink: Send + Sync + 'static {
    /// Sends `event` to every listener. `payload` is already JSON: it's
    /// serialized once however many places a sink sends it to, and it reads
    /// exactly as the payload type wrote it (field order included).
    fn emit_json(&self, event: &str, payload: String) -> Result<(), String>;
}

/// Sends every event to each of its sinks, in order, whether or not one before
/// it failed. A host with more than one listener makes its sink of this: the
/// app's window, and the phones (`remote::PhoneSink`).
pub struct FanOut(pub Vec<Arc<dyn EventSink>>);

impl EventSink for FanOut {
    fn emit_json(&self, event: &str, payload: String) -> Result<(), String> {
        let Some((last, others)) = self.0.split_last() else {
            return Ok(());
        };
        let mut sent = Ok(());
        for sink in others {
            sent = sent.and(sink.emit_json(event, payload.clone()));
        }
        sent.and(last.emit_json(event, payload))
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    struct Broken;

    impl EventSink for Broken {
        fn emit_json(&self, _event: &str, _payload: String) -> Result<(), String> {
            Err("broken".into())
        }
    }

    #[test]
    fn a_fan_out_reaches_every_sink_even_past_a_broken_one() {
        let (first, last) = (
            Arc::new(RecordingSink::default()),
            Arc::new(RecordingSink::default()),
        );
        let all = FanOut(vec![first.clone(), Arc::new(Broken), last.clone()]);
        assert_eq!(all.emit_json("x", "1".into()), Err("broken".into()));
        assert_eq!(first.take(), [("x".into(), 1.into())]);
        assert_eq!(last.take(), [("x".into(), 1.into())]);
    }
}
