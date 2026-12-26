//! What the backend works with, whatever it runs in: the app's state (with
//! the database), its paths, and where its events and notifications go. The
//! host builds one and passes it to what it calls: the desktop app has one
//! for its whole run (`lib.rs` there), and each test has its own.

use crate::db::Db;
use crate::event_sink::EventSink;
use crate::notifications::Notifier;
use crate::paths::AppPaths;
use crate::state::AppState;
use serde::Serialize;
use std::future::Future;
use std::sync::Arc;
use tokio::runtime::Handle;
use tokio::task::JoinHandle;

/// Cheap to clone (every clone shares the same state and sink), so a
/// spawned task or thread takes its own.
#[derive(Clone)]
pub struct AppContext {
    pub state: AppState,
    pub paths: AppPaths,
    sink: Arc<dyn EventSink>,
    notifier: Arc<dyn Notifier>,
    runtime: Handle,
}

impl AppContext {
    /// `runtime` is where `spawn` and `spawn_blocking` run their work.
    pub fn new(
        state: AppState,
        paths: AppPaths,
        sink: Arc<dyn EventSink>,
        notifier: Arc<dyn Notifier>,
        runtime: Handle,
    ) -> Self {
        AppContext {
            state,
            paths,
            sink,
            notifier,
            runtime,
        }
    }

    pub fn db(&self) -> &Db {
        &self.state.db
    }

    /// Shows desktop notifications. `notifications.rs` decides which.
    pub fn notifier(&self) -> &dyn Notifier {
        &*self.notifier
    }

    /// Sends `event` to the frontend. Used like Tauri's `Emitter::emit`;
    /// callers with nothing to do about a failure ignore the result.
    pub fn emit(&self, event: &str, payload: impl Serialize) -> Result<(), String> {
        let payload = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
        self.sink.emit_json(event, payload)
    }

    /// Runs `task` in the background. Unlike `tokio::spawn` it works from
    /// any thread, so also from sync code that isn't on the runtime (a sync
    /// command, a pty's reader thread), where that panics.
    pub fn spawn<F>(&self, task: F) -> JoinHandle<F::Output>
    where
        F: Future + Send + 'static,
        F::Output: Send + 'static,
    {
        self.runtime.spawn(task)
    }

    /// `spawn` for work that blocks (files, git, the `Db` lock). Async code
    /// that waits for the result can use `state::blocking`.
    pub fn spawn_blocking<F, T>(&self, work: F) -> JoinHandle<T>
    where
        F: FnOnce() -> T + Send + 'static,
        T: Send + 'static,
    {
        self.runtime.spawn_blocking(work)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::event_sink::{FanOut, RecordingSink};
    use crate::notifications::Notification;
    use serde_json::json;
    use std::sync::LazyLock;

    /// Runs what a test's context spawns, for tests with no runtime of
    /// their own.
    static RUNTIME: LazyLock<tokio::runtime::Runtime> =
        LazyLock::new(|| tokio::runtime::Runtime::new().unwrap());

    /// Keeps what would have been shown.
    #[derive(Default)]
    pub(crate) struct RecordingNotifier(std::sync::Mutex<Vec<Notification>>);

    impl RecordingNotifier {
        pub(crate) fn take(&self) -> Vec<Notification> {
            std::mem::take(&mut self.0.lock().unwrap())
        }
    }

    impl Notifier for RecordingNotifier {
        fn show(&self, notification: Notification) {
            self.0.lock().unwrap().push(notification);
        }
    }

    /// An `AppContext` on an empty database and config folder of its own,
    /// with the events it emits recorded in `events`, and its notifications in
    /// `notifications`. The phones' side hears them too, as in the app.
    pub(crate) struct TestContext {
        pub ctx: AppContext,
        pub events: Arc<RecordingSink>,
        pub notifications: Arc<RecordingNotifier>,
        /// Removes the config folder when the test ends.
        _config_dir: tempfile::TempDir,
    }

    pub(crate) fn test_context() -> TestContext {
        let config_dir = tempfile::tempdir().unwrap();
        let events = Arc::new(RecordingSink::default());
        let notifications = Arc::new(RecordingNotifier::default());
        let state = crate::thread::tests::test_state();
        let phones = Arc::new(crate::remote::PhoneSink(state.clone()));
        let ctx = AppContext::new(
            state,
            AppPaths::at(config_dir.path()),
            Arc::new(FanOut(vec![phones, events.clone()])),
            notifications.clone(),
            Handle::try_current().unwrap_or_else(|_| RUNTIME.handle().clone()),
        );
        TestContext {
            ctx,
            events,
            notifications,
            _config_dir: config_dir,
        }
    }

    #[test]
    fn emits_payloads_as_json_in_order() {
        let t = test_context();
        t.ctx
            .emit("board://changed", json!({ "projectRoot": "/p" }))
            .unwrap();
        t.ctx.emit("backends://changed", ()).unwrap();
        assert_eq!(
            t.events.take(),
            [
                ("board://changed".into(), json!({ "projectRoot": "/p" })),
                ("backends://changed".into(), json!(null)),
            ]
        );
        assert!(t.events.take().is_empty());
    }

    #[test]
    fn spawns_from_code_that_is_not_on_the_runtime() {
        let t = test_context();
        let (tx, rx) = std::sync::mpsc::channel();
        let blocking_tx = tx.clone();
        t.ctx.spawn(async move { tx.send("task").unwrap() });
        t.ctx
            .spawn_blocking(move || blocking_tx.send("blocking").unwrap());
        let mut ran = [rx.recv().unwrap(), rx.recv().unwrap()];
        ran.sort_unstable();
        assert_eq!(ran, ["blocking", "task"]);
    }

    #[test]
    fn clones_share_state_and_sink() {
        let t = test_context();
        let clone = t.ctx.clone();
        clone.state.generating.lock().unwrap().insert("t1".into());
        clone.emit("x", 1).unwrap();
        assert!(t.ctx.state.generating.lock().unwrap().contains("t1"));
        assert_eq!(t.events.take().len(), 1);
    }
}
