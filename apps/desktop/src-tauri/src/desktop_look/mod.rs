//! How the user has their computer look, for the Browser tab's browser
//! (`browser::Look`), which is told rather than left to find out: it can't on
//! Linux, and this way it's the same everywhere. A reader per system, each with
//! `watch`: what it is now, and again whenever it changes. AI Leash's own look
//! (always dark) mustn't count, which rules out asking the window.

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
pub use linux::watch;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub use macos::watch;

// What it makes of the system's answers is tested everywhere.
#[cfg(any(windows, test))]
mod windows;
#[cfg(windows)]
pub use windows::watch;

use ai_leash_core::browser::Look;
use tokio::sync::watch::{channel, Receiver};

/// What `read` gives now, and what to call for it to be read again.
fn told(read: impl Fn() -> Look) -> (impl Fn(), Receiver<Look>) {
    let (tx, rx) = channel(read());
    let again = move || {
        let look = read();
        tx.send_if_modified(|told| std::mem::replace(told, look) != look);
    };
    (again, rx)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn only_a_change_is_told() {
        let is_dark = Cell::new(true);
        let (again, mut look) = told(|| Look {
            is_dark: is_dark.get(),
            ..Look::default()
        });
        assert!(look.borrow_and_update().is_dark);
        again();
        assert!(!look.has_changed().unwrap());
        is_dark.set(false);
        again();
        assert!(look.has_changed().unwrap());
        assert!(!look.borrow().is_dark);
    }
}
