//! What the backend works with, whatever it runs in: the app's state (with
//! the database), its paths, and where its notifications go. The
//! host builds one and passes it to what it calls: the desktop app has one
//! for its whole run (`lib.rs` there), and each test has its own.

use crate::db::Db;
use crate::notifications::Notifier;
use crate::paths::AppPaths;
use crate::state::AppState;
use std::future::Future;
use std::sync::Arc;
use tokio::runtime::Handle;
use tokio::task::JoinHandle;

/// Cheap to clone (every clone shares the same state), so a
/// spawned task or thread takes its own.
#[derive(Clone)]
pub struct AppContext {
    pub state: AppState,
    pub paths: AppPaths,
    notifier: Arc<dyn Notifier>,
    runtime: Handle,
}

impl AppContext {
    /// `runtime` is where `spawn` and `spawn_blocking` run their work.
    pub fn new(
        state: AppState,
        paths: AppPaths,
        notifier: Arc<dyn Notifier>,
        runtime: Handle,
    ) -> Self {
        AppContext {
            state,
            paths,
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
    use crate::notifications::Notification;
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
    /// with its notifications recorded in `notifications`.
    pub(crate) struct TestContext {
        pub ctx: AppContext,
        pub notifications: Arc<RecordingNotifier>,
        /// Removes the config folder when the test ends.
        _config_dir: tempfile::TempDir,
    }

    pub(crate) fn test_context() -> TestContext {
        let config_dir = tempfile::tempdir().unwrap();
        let notifications = Arc::new(RecordingNotifier::default());
        let state = crate::thread::tests::test_state();
        let ctx = AppContext::new(
            state,
            AppPaths::at(config_dir.path()),
            notifications.clone(),
            Handle::try_current().unwrap_or_else(|_| RUNTIME.handle().clone()),
        );
        TestContext {
            ctx,
            notifications,
            _config_dir: config_dir,
        }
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
    fn clones_share_their_state() {
        let t = test_context();
        let clone = t.ctx.clone();
        clone.state.generating.lock().unwrap().insert("t1".into());
        assert!(t.ctx.state.generating.lock().unwrap().contains("t1"));
    }
}
