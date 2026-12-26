//! Which folder a client means (`CheckoutRef`): it names a thread, or a
//! project and maybe one of its worktrees, never just any folder.

use crate::db;
use crate::git;
use crate::host::Answer;
use crate::state::{AppState, ThreadRoot};
use ai_leash_protocol::checkouts::CheckoutRef;
use ai_leash_protocol::envelope::HostError;
use std::path::Path;

/// Where `at` is. A thread's own is what's saved of it: its worktree, or the
/// main checkout once that's gone.
pub(crate) fn resolve(state: &AppState, at: &CheckoutRef) -> Answer<ThreadRoot> {
    let root = match (&at.thread_id, &at.project_id) {
        (Some(id), _) => {
            let row = db::get_thread(&state.db, id)
                .ok_or_else(|| HostError::not_found("That thread is gone."))?;
            ThreadRoot::for_row(&row.project_root, row.worktree_path.as_deref())
        }
        (None, Some(id)) => of_project(state, id, at.worktree_path.as_deref())?,
        (None, None) => ThreadRoot::for_row("", None),
    };
    if !root.cwd.is_dir() {
        let gone = format!("There's no folder {}.", root.cwd.display());
        return Err(HostError::not_found(gone));
    }
    Ok(root)
}

/// A project's folder.
pub(crate) fn project_root(state: &AppState, id: &str) -> Answer<String> {
    db::project_root_for_id(&state.db, id)
        .ok_or_else(|| HostError::not_found("That project isn't in AI Leash."))
}

fn of_project(state: &AppState, id: &str, worktree: Option<&str>) -> Answer<ThreadRoot> {
    let root = project_root(state, id)?;
    let Some(worktree) = worktree.filter(|path| *path != root) else {
        return Ok(ThreadRoot::for_row(&root, None));
    };
    if !git::is_worktree_of(Path::new(&root), worktree) {
        let unknown = format!("{worktree} isn't a worktree of this project.");
        return Err(HostError::not_found(unknown));
    }
    Ok(ThreadRoot {
        project_root: root.into(),
        cwd: worktree.into(),
    })
}
