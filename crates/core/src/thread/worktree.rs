//! Which worktree a thread works in once it runs: naming one of its project's,
//! moving the thread there (`tools::switch_worktree` for its agent,
//! `thread::switch_worktree` for the user), and whose job it is to
//! remove it in the end.
//!
//! The worktree that was made for a thread is removed once that's done, by
//! itself or with its task (`board::lifecycle::close`). With threads moving
//! between worktrees that isn't enough to go by: one that a thread only borrows
//! (`db::borrows_worktree`) or that others work in stays. And so that none is
//! forgotten, a thread that left one that nobody removes that way has something
//! to clean up (`thread::cleanup`).

use super::{cleanup, list};
use crate::app_context::AppContext;
use crate::checkouts;
use crate::db::{self, ThreadSummary};
use crate::git;
use crate::git_heads;
use crate::state::{AppState, ThreadRoot};
use ai_leash_protocol::git::GitWorktree;
use ai_leash_protocol::threads::RemovableWorktree;
use std::path::{Path, PathBuf};

/// What the project's main checkout may be called where a worktree is named.
pub(crate) const MAIN_CHECKOUT: &str = "main checkout";

/// The threads of their own that work in `folder`, themselves or with a side
/// thread or a running sub-agent, but for those of `except`. Not those that
/// are done.
pub(crate) fn others_in(state: &AppState, folder: &Path, except: &[String]) -> Vec<ThreadSummary> {
    let mut found: Vec<ThreadSummary> = Vec::new();
    let paths = checkouts::paths_of(state, folder);
    let ids = paths
        .iter()
        .flat_map(|path| db::threads_in_worktree(&state.db, path));
    for id in ids {
        let is_over = db::is_sub_agent(&state.db, &id) && !super::is_running(state, &id);
        let Some(row) = cleanup::keeper(&state.db, &id).filter(|_| !is_over) else {
            continue;
        };
        let is_known = except.contains(&row.id) || found.iter().any(|other| other.id == row.id);
        if !row.done && !is_known {
            found.push(row);
        }
    }
    found
}

/// The worktree that goes once `thread_id` is done, along with `closing`: its
/// own, unless others work there. `takes_picked`: also one that isn't its own.
pub(crate) fn goes_with(
    state: &AppState,
    thread_id: &str,
    closing: &[String],
    takes_picked: bool,
) -> Option<PathBuf> {
    let worktree = own(state, thread_id)
        .or_else(|| picked(state, thread_id).filter(|_| takes_picked))
        .filter(|path| is_only_user(state, path, thread_id, closing))?;
    Some(worktree)
}

fn is_only_user(state: &AppState, path: &Path, thread_id: &str, closing: &[String]) -> bool {
    let mut except = closing.to_vec();
    except.push(thread_id.into());
    others_in(state, path, &except).is_empty()
}

/// The worktrees that `closing`, which are closed together, work in without
/// those being their own, as far as they could be removed all the same: nobody
/// else is there, and they're no project's folder.
pub(crate) fn removable(state: &AppState, closing: &[String]) -> Vec<RemovableWorktree> {
    let mut paths: Vec<PathBuf> = Vec::new();
    for id in closing {
        let path = picked(state, id).filter(|path| is_only_user(state, path, id, closing));
        paths.extend(path.filter(|path| !paths.contains(path)));
    }
    let worktree = |path: PathBuf| RemovableWorktree {
        branch: git_heads::branch(state, &path),
        path: path.display().to_string(),
    };
    paths.into_iter().map(worktree).collect()
}

fn picked(state: &AppState, thread_id: &str) -> Option<PathBuf> {
    let row = db::get_thread(&state.db, thread_id)?;
    let path = PathBuf::from(row.worktree_path?);
    if !path.is_dir() || !db::borrows_worktree(&state.db, thread_id) {
        return None;
    }
    let all = Worktrees::of(Path::new(&row.project_root)).ok()?;
    let is_worktree = matches!(all.at(&path)?, Place::Worktree(at) if is_same(&at, &path));
    // It may be a project here itself.
    let has_project = db::list_projects(&state.db)
        .iter()
        .filter_map(|project| Path::new(&project.root_path).canonicalize().ok())
        .any(|root| path.canonicalize().is_ok_and(|path| root.starts_with(path)));
    (is_worktree && !has_project).then_some(path)
}

/// The worktree that's `thread_id`'s to remove: one that was made for it.
fn own(state: &AppState, thread_id: &str) -> Option<PathBuf> {
    let path = PathBuf::from(db::thread_worktree(&state.db, thread_id)?);
    (path.is_dir() && !db::borrows_worktree(&state.db, thread_id)).then_some(path)
}

/// `thread_id` is done and its own worktree stays, as others work there: it's
/// one of theirs now.
pub(crate) fn hand_over(ctx: &AppContext, thread_id: &str) {
    if let Some(worktree) = own(&ctx.state, thread_id) {
        pass_on(ctx, thread_id, &worktree);
        db::set_borrows_worktree(ctx.db(), thread_id, true);
    }
}

/// Leaves `worktree` to another thread that works there, or to `thread_id`,
/// which made it, to clean up.
fn pass_on(ctx: &AppContext, thread_id: &str, worktree: &Path) {
    let state = &ctx.state;
    let others = others_in(state, worktree, &[thread_id.to_string()]);
    // The project thread is never done.
    let ends = |other: &&ThreadSummary| other.role.as_deref() != Some("project");
    let has_it = |other: &&ThreadSummary| {
        let path = other.worktree_path.as_deref();
        path.is_some_and(|path| is_same(Path::new(path), worktree))
    };
    if let Some(other) = others.iter().filter(ends).find(has_it) {
        // It's removed once that one is done.
        db::set_borrows_worktree(&state.db, &other.id, false);
        return;
    }
    let keeper = others.iter().find(ends);
    cleanup::set(ctx, keeper.map_or(thread_id, |other| &other.id), true);
}

/// Where a sub-agent works (`checkout`), when that isn't where its owner does.
pub(crate) fn elsewhere(
    state: &AppState,
    owner_id: &str,
    checkout: Option<&str>,
) -> Option<GitWorktree> {
    let folder = Path::new(checkout?);
    let owner = db::get_thread(&state.db, owner_id)?;
    let root = ThreadRoot::for_row(&owner.project_root, owner.worktree_path.as_deref());
    if !folder.is_dir() || is_same(folder, &root.cwd) {
        return None;
    }
    Some(GitWorktree {
        path: folder.display().to_string(),
        branch: git_heads::branch(state, folder),
        is_primary: is_same(folder, &root.project_root),
        is_current: false,
    })
}

pub(crate) fn is_same(one: &Path, other: &Path) -> bool {
    let real = |path: &Path| path.canonicalize().ok();
    one == other || real(one).is_some() && real(one) == real(other)
}

/// Moves `thread_id` and its side threads to `worktree`, or to the main
/// checkout. `is_new`: it was made for this. AI Leash's own tools work there at
/// once, an ACP agent once its turn is over (`reconnect_after_turn`), in the
/// same session.
pub(crate) fn move_to(
    ctx: &AppContext,
    thread_id: &str,
    worktree: Option<&Path>,
    is_new: bool,
) -> Result<(), String> {
    let state = &ctx.state;
    let row = db::get_thread(&state.db, thread_id).ok_or("this thread is gone")?;
    let left = own(state, thread_id);
    let path = worktree.map(|path| path.display().to_string());
    let is_borrowed = path.is_some() && !is_new;
    db::move_thread_to_worktree(&state.db, thread_id, path.as_deref(), is_borrowed)?;
    if let Some(left) = left {
        pass_on(ctx, thread_id, &left);
    }

    let mut ids = vec![thread_id.to_string()];
    ids.extend(db::side_threads_of(&state.db, thread_id));
    let root = ThreadRoot::for_row(&row.project_root, path.as_deref());
    for id in &ids {
        let mut roots = state.thread_roots.lock().unwrap();
        roots.insert(id.clone(), root.clone());
        drop(roots);
        // Those are folders of the checkout it was in.
        state.touched_dirs.lock().unwrap().remove(id);
        checkouts::moved(state, id);
        super::reconnect_after_turn(state, id);
        list::changed(ctx, id);
        // They stay, so now they're the ones that work elsewhere.
        list::sub_agents_changed(state, id);
    }
    Ok(())
}

/// A new worktree of the project on `branch`. Without `base` that can be one there
/// is, or else it starts at what the main checkout is on.
pub(crate) fn make(
    project_root: &Path,
    branch: &str,
    base: Option<&str>,
) -> Result<PathBuf, String> {
    if !git::is_branch_name(project_root, branch) {
        return Err(format!("A branch can't be called `{branch}`."));
    }
    let path = match (git::has_branch(project_root, branch), base) {
        (true, Some(_)) => {
            return Err(format!(
                "There's a branch `{branch}` already, so it can't start at another one. Leave out `base` to check it out, or pick another name."
            ));
        }
        (false, Some(base)) if base.starts_with('-') => {
            return Err(format!("There's no `{base}` to start at."));
        }
        (false, Some(base)) => git::add_worktree(project_root, branch, Some(base))?,
        (_, None) => git::create_task_worktree(project_root, branch)?,
    };
    Ok(path)
}

/// The project's checkouts, and which of them is its own folder's.
pub(crate) struct Worktrees {
    all: Vec<GitWorktree>,
    main: usize,
    project_root: PathBuf,
}

/// One of them.
#[derive(Debug, PartialEq)]
pub(crate) enum Place {
    MainCheckout,
    Worktree(PathBuf),
}

impl Place {
    pub(crate) fn worktree(&self) -> Option<&Path> {
        match self {
            Self::MainCheckout => None,
            Self::Worktree(path) => Some(path),
        }
    }
}

impl Worktrees {
    pub(crate) fn of(project_root: &Path) -> Result<Self, String> {
        let no_git = "This project isn't a git repository, so it has no worktrees.";
        let all = git::list_worktrees(project_root).map_err(|_| no_git)?;
        let main = git::current_of(&all, project_root).ok_or(no_git)?;
        Ok(Self {
            all,
            main,
            project_root: project_root.into(),
        })
    }

    fn place(&self, at: usize) -> Result<Place, String> {
        if at == self.main {
            return Ok(Place::MainCheckout);
        }
        let path = PathBuf::from(&self.all[at].path);
        if !path.is_dir() {
            let gone = format!("The folder of that worktree is gone: {}", path.display());
            return Err(gone);
        }
        Ok(Place::Worktree(path))
    }

    /// The one that `folder` is in.
    pub(crate) fn at(&self, folder: &Path) -> Option<Place> {
        self.place(git::current_of(&self.all, folder)?).ok()
    }

    /// Where `branch` is checked out.
    pub(crate) fn on_branch(&self, branch: &str) -> Option<Result<Place, String>> {
        let is_it = |worktree: &GitWorktree| worktree.branch.as_deref() == Some(branch);
        Some(self.place(self.all.iter().position(is_it)?))
    }

    /// The one in the folder `path`.
    pub(crate) fn by_path(&self, path: &str) -> Result<Place, String> {
        match git::find_worktree(&self.all, path) {
            Some(at) => self.place(at),
            None => Err("That worktree isn't there any more.".into()),
        }
    }

    /// The one that's meant by its branch, its path (or one from the project's
    /// folder), or the name of its folder.
    pub(crate) fn find(&self, wanted: &str) -> Result<Place, String> {
        let wanted = wanted.trim();
        if let Some(found) = self.on_branch(wanted) {
            return found;
        }
        if ["main", "primary", MAIN_CHECKOUT].contains(&wanted.to_lowercase().as_str()) {
            return Ok(Place::MainCheckout);
        }
        let path = self.project_root.join(wanted);
        let by_path = git::find_worktree(&self.all, &path.to_string_lossy());
        let name = |at: &usize| Path::new(&self.all[*at].path).file_name();
        let by_name = || (0..self.all.len()).find(|at| name(at).is_some_and(|n| n == wanted));
        match by_path.or_else(by_name) {
            Some(at) => self.place(at),
            None => Err(format!("No worktree of this project is `{wanted}`.")),
        }
    }

    /// Each on a line of its own: its path and branch, and who works there.
    /// `here`: where `thread_id` does.
    pub(crate) fn describe(&self, state: &AppState, thread_id: &str, here: &Path) -> String {
        let here = git::current_of(&self.all, here);
        let line = |(at, worktree): (usize, &GitWorktree)| {
            let branch = match &worktree.branch {
                Some(branch) => format!("branch `{branch}`"),
                None => "no branch".into(),
            };
            let mut line = format!("- `{}`, {branch}", worktree.path);
            if at == self.main {
                line.push_str(", the main checkout");
            }
            if Some(at) == here {
                line.push_str(", where this thread works");
            }
            let users = users(state, self.place(at).ok().as_ref(), thread_id);
            if let Some(users) = users {
                line.push_str(&format!(", used by {users}"));
            }
            line
        };
        let lines: Vec<String> = self.all.iter().enumerate().map(line).collect();
        lines.join("\n")
    }
}

/// Who else works in a worktree, by name. Not for the main checkout: that's
/// everybody's.
pub(crate) fn users(state: &AppState, place: Option<&Place>, thread_id: &str) -> Option<String> {
    let path = place?.worktree()?;
    let others = others_in(state, path, &[thread_id.to_string()]);
    let names = others
        .iter()
        .map(|other| crate::thread_context::thread_label(&state.db, &other.id));
    let names = names.collect::<Vec<_>>().join(", ");
    (!names.is_empty()).then_some(names)
}
