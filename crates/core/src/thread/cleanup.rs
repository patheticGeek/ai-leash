//! Whether a thread left something behind that has to be reverted or removed
//! before it's done (`ThreadSummary::needs_cleanup`): one flag, that its agent
//! sets and clears (`tools/cleanup.rs`). What asks the user about it is
//! `board/lifecycle.rs`.

use super::list;
use crate::app_context::AppContext;
use crate::db::{self, Db, ThreadSummary};

/// The thread whose flag `thread_id` sets: the one that's marked as done in the
/// end, so not a sub-agent or a side thread, but what it belongs to.
pub(crate) fn keeper(db: &Db, thread_id: &str) -> Option<ThreadSummary> {
    let mut row = db::get_thread(db, thread_id)?;
    while let Some(owner) = row.owner_thread_id.take() {
        row = db::get_thread(db, &owner)?;
    }
    Some(row)
}

pub(crate) fn set(ctx: &AppContext, thread_id: &str, needs_cleanup: bool) {
    db::set_needs_cleanup(ctx.db(), thread_id, needs_cleanup);
    list::changed(ctx, thread_id);
}
