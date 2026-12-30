//! Which branch each checkout has checked out: `branch` says, and has whoever
//! shows it hear when it's another, whoever switched it (an agent, a terminal,
//! another app).
//!
//! It's never saved, as it wouldn't stay so. It's read from git's own files:
//! `git` itself would take a process for each project and each thread.

use crate::board;
use crate::checkouts;
use crate::db;
use crate::state::{AppState, WeakState};
use crate::thread::list;
use crate::watch::{self, Change, Watcher};
use notify::RecursiveMode;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Default)]
pub struct Heads(Mutex<Watched>);

#[derive(Default)]
struct Watched {
    /// One for all.
    watcher: Option<Watcher>,
    /// By checkout, the folder where git keeps what's checked out there.
    git_dirs: HashMap<PathBuf, PathBuf>,
    /// By checkout that isn't in a repository, the folder it is: `git init` may
    /// make one of it.
    plain: HashMap<PathBuf, PathBuf>,
}

/// The branch that's checked out in `folder`. `None`: none is, or it isn't in
/// a repository.
pub(crate) fn branch(state: &AppState, folder: &Path) -> Option<String> {
    let mut watched = state.heads.0.lock().unwrap();
    let known = watched.git_dirs.get(folder);
    let known = known.and_then(|dir| std::fs::read_to_string(dir.join("HEAD")).ok());
    // Before it's read, so that nothing is missed.
    let head = known.or_else(|| {
        let dir = git_dir(folder).or_else(|| {
            let is_new = watched.watch_plain(state, folder);
            is_new.then(|| git_dir(folder)).flatten()
        })?;
        watched.watch(state, folder, &dir);
        std::fs::read_to_string(dir.join("HEAD")).ok()
    });
    drop(watched);
    let branch = head?.trim().strip_prefix("ref: refs/heads/")?.to_string();
    match branch.as_str() {
        // What it says where git keeps its refs in tables.
        ".invalid" => crate::git::current_branch(folder).ok().flatten(),
        _ => Some(branch),
    }
}

/// Where git keeps what's checked out in `folder`: the `.git` of the repository
/// it's in, or for a worktree a folder of its own in the main one's.
pub(crate) fn git_dir(folder: &Path) -> Option<PathBuf> {
    // A folder that's gone is in none.
    let folder = folder.canonicalize().ok()?;
    folder.ancestors().find_map(|at| {
        let there = at.join(".git");
        let dir = match std::fs::read_to_string(&there) {
            Ok(link) => at.join(link.trim().strip_prefix("gitdir: ")?),
            Err(_) => there,
        };
        let dir = dir.canonicalize().ok()?;
        dir.join("HEAD").is_file().then_some(dir)
    })
}

impl Watched {
    /// The folder, not `HEAD`: git replaces that file on every switch, and a
    /// watch on the old one dies with it.
    fn watch(&mut self, state: &AppState, folder: &Path, dir: &Path) {
        self.forget_plain(folder);
        if self.git_dirs.values().any(|known| known == dir) || self.begin(state, dir) {
            self.git_dirs.insert(folder.into(), dir.into());
        }
    }

    /// Has a repository in `folder` seen once there is one. Whether that's new.
    /// The home folder isn't watched, as in `watch.rs`.
    fn watch_plain(&mut self, state: &AppState, folder: &Path) -> bool {
        if self.plain.contains_key(folder) || folder == crate::commands::threads_root() {
            return false;
        }
        let Some(real) = folder.canonicalize().ok().filter(|real| real.is_dir()) else {
            return false;
        };
        let is_watched = self.plain.values().any(|known| *known == real);
        if !is_watched && !self.begin(state, &real) {
            return false;
        }
        self.plain.insert(folder.into(), real);
        true
    }

    /// Whether what happens right in `dir` is told from now on.
    fn begin(&mut self, state: &AppState, dir: &Path) -> bool {
        let watching = self.watcher(state).and_then(|watcher| {
            let watching = watcher.watch(dir, RecursiveMode::NonRecursive);
            watching.map_err(|e| e.to_string())
        });
        if let Err(e) = &watching {
            eprintln!("watching {}: {e}", dir.display());
        }
        watching.is_ok()
    }

    fn watcher(&mut self, state: &AppState) -> Result<&mut Watcher, String> {
        if self.watcher.is_none() {
            let state = state.downgrade();
            let watcher = notify_debouncer_full::new_debouncer_opt(
                notify_debouncer_full::Config::default(),
                move |result: notify_debouncer_full::DebounceEventResult| {
                    let events = result.into_iter().flatten();
                    let paths = events.flat_map(|event| event.event.paths);
                    on_events(&state, paths.collect());
                },
                notify_debouncer_full::NoCache,
            );
            self.watcher = Some(watcher.map_err(|e| e.to_string())?);
        }
        self.watcher.as_mut().ok_or("There's no watcher.".into())
    }

    /// Whoever asks next has it watched anew.
    fn forget(&mut self, folder: &Path) {
        self.forget_plain(folder);
        let dir = self.git_dirs.remove(folder);
        if let Some(dir) = dir.filter(|dir| !self.git_dirs.values().any(|other| other == dir)) {
            self.end(&dir);
        }
    }

    fn forget_plain(&mut self, folder: &Path) {
        let real = self.plain.remove(folder);
        if let Some(real) = real.filter(|real| !self.plain.values().any(|other| other == real)) {
            self.end(&real);
        }
    }

    fn end(&mut self, dir: &Path) {
        if let Some(watcher) = &mut self.watcher {
            // It may be gone, and its watch with it.
            let _ = watcher.unwatch(dir);
        }
    }
}

/// `git checkout` writes `HEAD.lock` and renames it over `HEAD`.
fn is_head(path: &Path) -> bool {
    let name = path.file_name().and_then(|name| name.to_str());
    matches!(name, Some("HEAD" | "HEAD.lock"))
}

fn on_events(state: &WeakState, paths: Vec<PathBuf>) {
    let Some(state) = state.upgrade() else {
        return;
    };
    let watched = state.heads.0.lock().unwrap();
    let is_about = |dir: &PathBuf| {
        let mut paths = paths.iter();
        paths.any(|path| path == dir || is_head(path) && path.parent() == Some(dir))
    };
    let about = watched.git_dirs.iter().filter(|(_, dir)| is_about(dir));
    let folders = about.map(|(folder, dir)| (folder.clone(), dir.exists()));
    let folders: Vec<(PathBuf, bool)> = folders.collect();
    let has_git_now = |folder: &PathBuf| paths.contains(&folder.join(".git"));
    let new = watched.plain.iter().filter(|(_, real)| has_git_now(real));
    let new: Vec<PathBuf> = new.map(|(folder, _)| folder.clone()).collect();
    drop(watched);
    for (folder, is_there) in folders {
        if is_there {
            changed(&state, &folder);
        } else if folder.is_dir() || db::project_at(&state.db, &folder).is_some() {
            repository_changed(&state, &folder);
        } else {
            checkouts::worktree_removed(&state, &folder);
        }
    }
    for folder in new {
        repository_changed(&state, &folder);
    }
}

/// There's a repository in `folder` now, or there was one.
fn repository_changed(state: &AppState, folder: &Path) {
    state.heads.0.lock().unwrap().forget(folder);
    changed(state, folder);
    // A board says whether its tasks can have worktrees.
    if let Some(project) = db::project_at(&state.db, folder) {
        board::changed_in(state, &project);
    }
}

/// Another branch may be checked out in `folder`, or it's gone.
pub(crate) fn changed(state: &AppState, folder: &Path) {
    if let Some(shown) = watch::shown(state, folder) {
        shown.tell(&Change::Git);
    }
    for thread_id in db::threads_in_worktree(&state.db, folder) {
        // Its row is one of its owner's.
        let owner = db::sub_agent_parent(&state.db, &thread_id);
        list::sub_agents_changed(state, &owner.unwrap_or(thread_id));
    }
    crate::projects::sync(state);
}

/// The worktree in `folder` was removed. One that's made there again is another.
pub(crate) fn worktree_removed(state: &AppState, folder: &Path) {
    state.heads.0.lock().unwrap().forget(folder);
    changed(state, folder);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::host::Caller;
    use crate::test_support::{follow, git, scratch_dir, temp_repo};
    use std::time::{Duration, Instant};

    #[test]
    fn a_branch_is_read_wherever_git_keeps_it() {
        let t = test_context();
        let branch = |folder: &Path| branch(&t.ctx.state, folder);
        let root = temp_repo();
        assert_eq!(branch(&root).as_deref(), Some("main"));
        let sub = root.join("src/deep");
        std::fs::create_dir_all(&sub).unwrap();
        assert_eq!(branch(&sub).as_deref(), Some("main"));

        let worktree = root.with_file_name("wt");
        let path = worktree.to_str().unwrap();
        git(&root, &["worktree", "add", "-q", "-b", "task/1-a", path]);
        assert_eq!(branch(&worktree).as_deref(), Some("task/1-a"));
        git(&worktree, &["checkout", "-q", "--detach"]);
        assert_eq!(branch(&worktree), None);
        assert!(git_dir(&worktree).is_some());

        git(&root, &["worktree", "remove", path]);
        assert_eq!(branch(&worktree), None);
        assert!(git_dir(&worktree).is_none());
        // It has no commit to be on yet.
        let new = scratch_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&new).unwrap();
        assert!(branch(&new).is_none() && git_dir(&new).is_none());
        git(&new, &["init", "-q", "-b", "trunk"]);
        assert_eq!(branch(&new).as_deref(), Some("trunk"));
    }

    /// Switching replaces `HEAD`, and each switch has to be seen, not just the
    /// first. A worktree that's made anew is watched anew.
    #[test]
    fn every_switch_is_told() {
        let t = test_context();
        let state = &t.ctx.state;
        let root = temp_repo();
        let path = root.to_str().unwrap().to_string();
        db::add_projects(&state.db, std::slice::from_ref(&path));
        let told = || state.projects.branch_of(&path);
        let wait_for = |branch: &str| {
            let deadline = Instant::now() + Duration::from_secs(5);
            while told().as_deref() != Some(branch) {
                assert!(Instant::now() < deadline, "{branch} wasn't told");
                std::thread::sleep(Duration::from_millis(20));
            }
        };
        crate::projects::sync(state);
        wait_for("main");
        for branch in ["one", "two", "three"] {
            git(&root, &["checkout", "-q", "-b", branch]);
            wait_for(branch);
        }
        std::fs::remove_dir_all(root.join(".git")).unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while told().is_some() {
            assert!(Instant::now() < deadline, "that it's gone wasn't told");
            std::thread::sleep(Duration::from_millis(20));
        }
        git(&root, &["init", "-q", "-b", "again"]);
        wait_for("again");
        git(&root, &["checkout", "-q", "-b", "and-again"]);
        wait_for("and-again");
    }

    /// Its tasks can have worktrees from then on.
    #[tokio::test]
    async fn a_board_is_told_that_there_is_a_repository_now() {
        let t = test_context();
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().canonicalize().unwrap();
        let id = db::ensure_project(&t.ctx.state.db, root.to_str().unwrap());
        let of = serde_json::json!({ "projectId": id });
        let mut board = follow(&t.ctx, Caller::Window, "board", of);
        assert_eq!(board.next().await.0["isSharedCheckout"], true);
        git(&root, &["init", "-q"]);
        let is_shared = |event: &serde_json::Value| !event["board"]["isSharedCheckout"].is_null();
        board.until(|event| !is_shared(event)).await;
        std::fs::remove_dir_all(root.join(".git")).unwrap();
        board.until(is_shared).await;
    }
}
