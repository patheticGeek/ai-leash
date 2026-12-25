//! A checkout's branches and its project's worktrees on a phone
//! (`ai_leash_protocol::git`): the `git.…` methods, by the commands of the
//! window's own pickers (`crate::git`).
//!
//! A phone names only what's listed here: git would also take a path or an
//! option for a branch.

use super::compose::{failed, Outcome};
use super::files::root_of;
use super::review::page;
use super::rpc::{error, read, write, Access, Answer};
use crate::app_context::AppContext;
use crate::commands;
use crate::git::{self, WorktreeInfo};
use crate::state::blocking;
use ai_leash_protocol::git::{
    Branch, GitBranchesParams, GitBranchesResult, GitCreateWorktreeParams, GitCreateWorktreeResult,
    GitDeleteBranchParams, GitDeleteWorktreeParams, GitDone, GitSwitchParams, GitWorktree,
    GitWorktreesParams, GitWorktreesResult,
};
use ai_leash_protocol::rpc::{method, ErrorCode};
use futures_util::future::BoxFuture;
use serde_json::Value;
use std::path::{Path, PathBuf};

/// What a method needs, and its work. None: there's no such method.
pub fn route(
    ctx: &AppContext,
    name: &str,
    params: Value,
) -> Option<(Access, BoxFuture<'static, Answer>)> {
    let ctx = ctx.clone();
    let needs = match name {
        method::GIT_BRANCHES | method::GIT_WORKTREES => Access::Read,
        _ => Access::ReadWrite,
    };
    let work: BoxFuture<'static, Answer> = match name {
        method::GIT_BRANCHES => Box::pin(branches(ctx, params)),
        method::GIT_WORKTREES => Box::pin(worktrees(ctx, params)),
        method::GIT_SWITCH => Box::pin(switch(ctx, params)),
        method::GIT_CREATE_WORKTREE => Box::pin(create_worktree(ctx, params)),
        method::GIT_DELETE_WORKTREE => Box::pin(delete_worktree(ctx, params)),
        method::GIT_DELETE_BRANCH => Box::pin(delete_branch(ctx, params)),
        _ => return None,
    };
    Some((needs, work))
}

const DONE: GitDone = GitDone {};

const GONE: &str = "That worktree isn't there any more.";

// ---- Where ------------------------------------------------------------------

struct Place {
    /// What's checked out here is what a switch changes.
    checkout: PathBuf,
    /// Worktrees are the project's, and made beside its folder.
    project: String,
    is_repository: bool,
}

impl Place {
    fn checkout(&self) -> String {
        self.checkout.to_string_lossy().into_owned()
    }
}

async fn place_of(
    ctx: &AppContext,
    thread_id: Option<String>,
    project_id: Option<String>,
) -> Outcome<Place> {
    let checkout = root_of(ctx, thread_id.clone(), project_id).await?;
    let state = ctx.state.clone();
    let place = blocking(move || {
        let project = match thread_id {
            Some(id) => commands::get_thread_root(&state, &id)?.project_root,
            None => checkout.clone(),
        };
        Ok(Place {
            is_repository: git::is_git_repo(&checkout),
            project: project.to_string_lossy().into_owned(),
            checkout,
        })
    });
    place.await.map_err(failed)
}

/// The branch that's meant, and the one it's to be made off if it's new.
async fn branch_of(place: &Place, branch: String, base: Option<String>) -> Outcome<String> {
    let there = git::list_git_branches(place.checkout()).await;
    let there = there.map_err(failed)?;
    let branch = branch.trim().to_string();
    if branch.is_empty() {
        let nameless = "A branch needs a name.";
        return Err(error(ErrorCode::InvalidParams, nameless));
    }
    let known = base.as_ref().unwrap_or(&branch);
    if !there.iter().any(|b| b.name == *known) {
        let gone = format!("There's no branch “{known}” any more.");
        return Err(error(ErrorCode::NotFound, gone));
    }
    Ok(branch)
}

/// The branch that's checked out in `folder`, which may be inside its
/// repository. None: no branch is, or it's in none. Read from `HEAD` itself, as
/// the phones' list asks for every thread's at each change.
pub(super) fn checked_out(folder: &Path) -> Option<String> {
    let mut above = folder.ancestors().map(|dir| dir.join(".git"));
    let git = above.find(|git| git.exists())?;
    // A worktree's is a file that names the folder.
    let dir = match std::fs::read_to_string(&git) {
        Ok(text) => git.parent()?.join(text.strip_prefix("gitdir:")?.trim()),
        Err(_) => git,
    };
    let head = std::fs::read_to_string(dir.join("HEAD")).ok()?;
    let branch = head.trim().strip_prefix("ref: refs/heads/")?;
    Some(branch.to_string())
}

/// Which of them `checkout` is, or is in.
fn current_of(there: &[WorktreeInfo], checkout: &Path) -> Option<usize> {
    let real = |path: &Path| path.canonicalize().unwrap_or_else(|_| path.into());
    let checkout = real(checkout);
    let paths = there.iter().map(|w| real(Path::new(&w.path))).enumerate();
    paths
        .filter(|(_, path)| checkout.starts_with(path))
        .max_by_key(|(_, path)| path.components().count())
        .map(|(at, _)| at)
}

// ---- What there is ----------------------------------------------------------

async fn branches(ctx: AppContext, params: Value) -> Answer {
    let GitBranchesParams {
        thread_id,
        project_id,
        after,
    } = read(params)?;
    let place = place_of(&ctx, thread_id, project_id).await?;
    if !place.is_repository {
        return write(GitBranchesResult {
            is_not_a_repository: true,
            ..Default::default()
        });
    }
    let there = git::list_git_branches(place.checkout()).await;
    let there = there.map_err(failed)?.into_iter();
    let had = after.unwrap_or(0);
    let (branches, has_more) = page(there.skip(had).map(|b| Branch {
        name: b.name,
        is_current: b.is_current,
    }));
    write(GitBranchesResult {
        after: has_more.then_some(had + branches.len()),
        branches,
        is_not_a_repository: false,
    })
}

async fn worktrees(ctx: AppContext, params: Value) -> Answer {
    let GitWorktreesParams {
        thread_id,
        project_id,
    } = read(params)?;
    let place = place_of(&ctx, thread_id, project_id).await?;
    if !place.is_repository {
        return write(GitWorktreesResult {
            is_not_a_repository: true,
            ..Default::default()
        });
    }
    let there = git::list_git_worktrees(place.project.clone()).await;
    let there = there.map_err(failed)?;
    let current = current_of(&there, &place.checkout);
    let there = there.into_iter().enumerate();
    write(GitWorktreesResult {
        worktrees: there
            .map(|(at, w)| GitWorktree {
                path: w.path,
                branch: w.branch,
                is_primary: w.is_primary,
                is_current: Some(at) == current,
            })
            .collect(),
        is_not_a_repository: false,
    })
}

// ---- What a phone does to them ----------------------------------------------

async fn switch(ctx: AppContext, params: Value) -> Answer {
    let GitSwitchParams {
        thread_id,
        project_id,
        worktree_path,
        branch,
        base,
    } = read(params)?;
    let mut place = place_of(&ctx, thread_id, project_id).await?;
    if let Some(path) = worktree_path {
        let there = git::list_git_worktrees(place.project.clone()).await;
        if !there.map_err(failed)?.iter().any(|w| w.path == path) {
            return Err(error(ErrorCode::NotFound, GONE));
        }
        place.checkout = path.into();
    }
    let branch = branch_of(&place, branch, base.clone()).await?;
    let done = git::checkout_git_branch(place.checkout(), branch, base);
    done.await.map_err(failed)?;
    write(DONE)
}

async fn create_worktree(ctx: AppContext, params: Value) -> Answer {
    let GitCreateWorktreeParams {
        thread_id,
        project_id,
        branch,
        base,
    } = read(params)?;
    let place = place_of(&ctx, thread_id, project_id).await?;
    let branch = branch_of(&place, branch, base.clone()).await?;
    let made = git::create_git_worktree(place.project, branch, base);
    write(GitCreateWorktreeResult {
        path: made.await.map_err(failed)?,
    })
}

async fn delete_worktree(ctx: AppContext, params: Value) -> Answer {
    let GitDeleteWorktreeParams {
        thread_id,
        project_id,
        path,
        is_forced,
    } = read(params)?;
    let place = place_of(&ctx, thread_id, project_id).await?;
    let there = git::list_git_worktrees(place.project.clone()).await;
    let there = there.map_err(failed)?;
    let Some(at) = there.iter().position(|w| w.path == path) else {
        return Err(error(ErrorCode::NotFound, GONE));
    };
    let in_use = [place.checkout.as_path(), Path::new(&place.project)];
    let is_in_use = in_use.map(|folder| current_of(&there, folder) == Some(at));
    if there[at].is_primary || is_in_use.contains(&true) {
        let kept = "The checkout you're in can't be deleted, nor the main one.";
        return Err(error(ErrorCode::InvalidParams, kept));
    }
    let done = git::delete_git_worktree(&ctx, place.project, path, is_forced);
    done.await.map_err(failed)?;
    write(DONE)
}

async fn delete_branch(ctx: AppContext, params: Value) -> Answer {
    let GitDeleteBranchParams {
        thread_id,
        project_id,
        branch,
        is_forced,
    } = read(params)?;
    let place = place_of(&ctx, thread_id, project_id).await?;
    let branch = branch_of(&place, branch, None).await?;
    let done = git::delete_git_branch(place.checkout(), branch, is_forced);
    done.await.map_err(failed)?;
    write(DONE)
}
