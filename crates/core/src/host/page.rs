//! The window's connection, which is the page's that's loaded in it.

use super::Connection;
use std::sync::Mutex;

/// The loaded page, by the name it gave itself, and its connection. Another
/// name means that the window was reloaded, and nothing says so but that: what
/// the old page followed ends when the new one first asks for something. Until
/// then little was sent to nobody, as nobody took it (`Connection::ack`).
#[derive(Default)]
pub struct Page(Mutex<Option<(String, Connection)>>);

impl Page {
    /// The page's connection does `work`. `connect` makes it, for a new page.
    pub fn with(
        &self,
        page: String,
        connect: impl FnOnce() -> Connection,
        work: impl FnOnce(&Connection),
    ) {
        let mut loaded = self.0.lock().unwrap();
        if loaded.as_ref().is_none_or(|(name, _)| *name != page) {
            *loaded = Some((page, connect()));
        }
        if let Some((_, connection)) = &*loaded {
            work(connection);
        }
    }

    /// The same, for what only matters if the page is still there.
    pub fn with_loaded(&self, page: &str, work: impl FnOnce(&Connection)) {
        match &*self.0.lock().unwrap() {
            Some((name, connection)) if name == page => work(connection),
            _ => {}
        }
    }
}
