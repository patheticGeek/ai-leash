//! Git branch/worktree listing, creation, and checkout — shells out to the
//! system `git` binary rather than pulling in `git2`/`libgit2`, matching the
//! app's existing subprocess-based style (ACP agents, shell tool) instead of
//! adding a native dependency to the Tauri bundle. Worktree porcelain
//! (`git worktree add`) is also simpler to drive this way than through
//! libgit2's own worktree support.
//!
//! Branch is deliberately never persisted (see `db::set_thread_worktree`
//! — only `worktree_path` is stored): whatever's checked out in a worktree
//! can change from outside the app (a manual `git checkout`, a rebase), so a
//! stored branch name would go stale. `watch_git_branch` instead watches the
//! relevant git dir for `HEAD` moving, live, so the frontend can always show
//! the true current branch.

use crate::platform::NoWindow;
use notify::RecursiveMode;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
#[cfg(test)]
use std::time::Duration;

use crate::app_context::AppContext;
use crate::state::{blocking, AppState, GitWatcher};

fn run_git(root: &Path, args: &[&str]) -> Result<String, String> {
    let output = Command::new("git")
        .no_window()
        .arg("-C")
        .arg(root)
        .args(args)
        .output()
        .map_err(|e| format!("failed to run git: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn list_branches(root: &Path) -> Result<Vec<String>, String> {
    let out = run_git(
        root,
        &["for-each-ref", "--format=%(refname:short)", "refs/heads/"],
    )?;
    Ok(out
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect())
}

/// Branches in the order they were last checked out in `root`, most recent
/// first, read from `HEAD`'s reflog (`checkout: moving from A to B` entries,
/// which `git switch` writes too). The reflog is per-worktree, so this is the
/// history of whichever worktree `root` is. An empty or missing reflog (a
/// fresh repo) just yields no history.
fn recently_checked_out(root: &Path) -> Vec<String> {
    let out = run_git(root, &["reflog", "show", "--format=%gs", "HEAD"]).unwrap_or_default();
    let mut seen: Vec<String> = Vec::new();
    for line in out.lines() {
        let Some(rest) = line.strip_prefix("checkout: moving from ") else {
            continue;
        };
        let Some((_, to)) = rest.rsplit_once(" to ") else {
            continue;
        };
        if !seen.iter().any(|b| b == to) {
            seen.push(to.to_string());
        }
    }
    seen
}

/// Current branch first, then by most recent checkout, then branches never
/// checked out here in their original (`for-each-ref`, alphabetical) order —
/// a stable sort keeps that order among the ties.
fn sort_by_recent_checkout(branches: &mut [GitBranch], recent: &[String]) {
    branches.sort_by_key(|b| {
        let rank = recent
            .iter()
            .position(|r| *r == b.name)
            .unwrap_or(usize::MAX);
        (!b.is_current, rank)
    });
}

/// `None` for a detached HEAD (`--abbrev-ref` prints the literal `HEAD`).
pub(crate) fn current_branch(root: &Path) -> Result<Option<String>, String> {
    let branch = run_git(root, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    Ok((branch != "HEAD").then_some(branch))
}

/// Flattens a branch name into a filesystem-safe leaf directory name —
/// branch names can contain `/` (e.g. `feature/foo`), which would otherwise
/// create nested directories under the `.worktrees` folder instead of one
/// leaf per worktree.
fn sanitize_branch_for_path(branch: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for c in branch.chars() {
        if c.is_ascii_alphanumeric() || c == '.' || c == '_' {
            out.push(c);
            last_dash = false;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    let trimmed = out.trim_matches('-');
    if trimmed.is_empty() {
        "branch".to_string()
    } else {
        trimmed.to_string()
    }
}

/// A sibling `<repo-folder-name>.worktrees/<sanitized branch name>` directory
/// next to `repo_root`, created if it doesn't exist yet. Shared by both
/// worktree-creation paths below.
fn worktree_target_path(repo_root: &Path, branch: &str) -> Result<PathBuf, String> {
    let folder_name = repo_root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("repo");
    let parent = repo_root
        .parent()
        .ok_or("repo root has no parent directory")?;
    let worktrees_dir = parent.join(format!("{folder_name}.worktrees"));
    std::fs::create_dir_all(&worktrees_dir).map_err(|e| e.to_string())?;
    let target = worktrees_dir.join(sanitize_branch_for_path(branch));
    if target.exists() {
        return Err(format!("{} already exists", target.display()));
    }
    Ok(target)
}

/// Creates a new branch (`new_branch`, off `base_branch`) plus a worktree
/// checked out to it. Returns the new worktree's absolute path.
fn create_worktree_new_branch(
    root: &Path,
    new_branch: &str,
    base_branch: &str,
) -> Result<PathBuf, String> {
    let repo_root = root.canonicalize().map_err(|e| e.to_string())?;
    let target = worktree_target_path(&repo_root, new_branch)?;
    run_git(
        &repo_root,
        &[
            "worktree",
            "add",
            "-b",
            new_branch,
            target.to_str().ok_or("invalid path")?,
            base_branch,
        ],
    )?;
    Ok(target)
}

/// Attaches a worktree to an existing branch that isn't checked out anywhere
/// else. Returns the new worktree's absolute path.
fn create_worktree_existing_branch(root: &Path, branch: &str) -> Result<PathBuf, String> {
    let repo_root = root.canonicalize().map_err(|e| e.to_string())?;
    let target = worktree_target_path(&repo_root, branch)?;
    run_git(
        &repo_root,
        &[
            "worktree",
            "add",
            target.to_str().ok_or("invalid path")?,
            branch,
        ],
    )?;
    Ok(target)
}

/// The main checkout of the repo `root` is in, or `None` outside a repo.
/// Every linked worktree of a repo, and every folder inside one, resolves to
/// the same path, so it identifies "the project" for state that worktrees
/// should share (project memory). Taken from the repo's common git dir: its
/// parent when that's a `.git` folder, else the common dir itself (a bare
/// repo, or a `--separate-git-dir` layout).
pub(crate) fn main_checkout(root: &Path) -> Option<PathBuf> {
    let common = run_git(root, &["rev-parse", "--git-common-dir"]).ok()?;
    let common = PathBuf::from(common);
    let common = if common.is_absolute() {
        common
    } else {
        root.join(common)
    };
    let common = common.canonicalize().unwrap_or(common);
    if common.file_name().is_some_and(|n| n == ".git") {
        common.parent().map(Path::to_path_buf)
    } else {
        Some(common)
    }
}

/// Whether `root` is inside a git work tree.
pub(crate) fn is_git_repo(root: &Path) -> bool {
    run_git(root, &["rev-parse", "--is-inside-work-tree"]).is_ok_and(|out| out == "true")
}

/// `path` for git, which on Windows doesn't know the form `canonicalize` gives.
fn plain(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(share) if share.starts_with("UNC\\") => format!(r"\\{}", &share[4..]).into(),
        Some(local) => local.into(),
        None => path.into(),
    }
}

/// Whether git ignores `path`, itself or with a folder it's in; never one
/// that's tracked. Both are canonical, and `path` is in `root`, there or not.
///
/// A repository in another one has rules of its own, and may be ignored as a
/// whole: each up to `root`'s is asked. Fails rather than guess when there's a
/// repository that git can't read.
pub(crate) fn is_ignored(root: &Path, path: &Path) -> Result<bool, String> {
    let mut path = path.to_path_buf();
    loop {
        let folder = path.ancestors().skip(1).find(|folder| folder.is_dir());
        let folder = folder.ok_or("Its folder isn't there.")?.to_path_buf();
        let up = match run_git(&plain(&folder), &["rev-parse", "--show-cdup"]) {
            Ok(up) => up,
            Err(why) => {
                let is_in_one = folder.ancestors().any(|at| at.join(".git").exists());
                return if is_in_one { Err(why) } else { Ok(false) };
            }
        };
        let name = path.strip_prefix(&folder).map_err(|e| e.to_string())?;
        let output = Command::new("git")
            .no_window()
            .arg("-C")
            .arg(plain(&folder))
            .args(["check-ignore", "--quiet", "--"])
            // A name that begins with `:` means something else to git.
            .arg(Path::new(".").join(name))
            .output()
            .map_err(|e| format!("failed to run git: {e}"))?;
        match output.status.code() {
            Some(0) => return Ok(true),
            Some(1) => {}
            _ => return Err(String::from_utf8_lossy(&output.stderr).trim().to_string()),
        }
        let levels = up.split('/').filter(|part| *part == "..").count();
        let top = folder.ancestors().nth(levels).unwrap_or(&folder);
        if top == root || !top.starts_with(root) {
            return Ok(false);
        }
        path = top.to_path_buf();
    }
}

/// A worktree for a board task on `branch`: attached to the branch if it
/// already exists (a task started again after its worktree was removed),
/// else a new branch off whatever the primary checkout has checked out.
pub(crate) fn create_task_worktree(root: &Path, branch: &str) -> Result<PathBuf, String> {
    let exists = run_git(
        root,
        &[
            "rev-parse",
            "--verify",
            "--quiet",
            &format!("refs/heads/{branch}"),
        ],
    )
    .is_ok();
    if exists {
        create_worktree_existing_branch(root, branch)
    } else {
        let base = current_branch(root)?.unwrap_or_else(|| "HEAD".to_string());
        create_worktree_new_branch(root, branch, &base)
    }
}

/// What removing a worktree would lose.
#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeChanges {
    /// `git status --porcelain` lines: uncommitted and untracked files.
    pub uncommitted: Vec<String>,
    /// `<short hash> <subject>` of each commit on its branch that no other
    /// local or remote branch has.
    pub unmerged_commits: Vec<String>,
}

impl WorktreeChanges {
    pub(crate) fn is_empty(&self) -> bool {
        self.uncommitted.is_empty() && self.unmerged_commits.is_empty()
    }
}

/// `git status --porcelain` lines: uncommitted and untracked files.
pub(crate) fn uncommitted(checkout: &Path) -> Result<Vec<String>, String> {
    let status = run_git(checkout, &["status", "--porcelain"])?;
    let lines = status.lines().filter(|line| !line.is_empty());
    Ok(lines.map(str::to_string).collect())
}

pub(crate) fn worktree_changes(worktree: &Path) -> Result<WorktreeChanges, String> {
    let lines = |out: String| -> Vec<String> {
        out.lines()
            .map(str::to_string)
            .filter(|l| !l.is_empty())
            .collect()
    };
    let uncommitted = uncommitted(worktree)?;
    let mut args = vec!["log", "--format=%h %s", "HEAD", "--not"];
    let exclude = current_branch(worktree)?.map(|b| format!("--exclude={b}"));
    if let Some(exclude) = &exclude {
        args.push(exclude);
    }
    args.extend(["--branches", "--remotes"]);
    let unmerged_commits = lines(run_git(worktree, &args)?);
    Ok(WorktreeChanges {
        uncommitted,
        unmerged_commits,
    })
}

/// `git worktree remove` (`--force` past uncommitted changes), and forgets
/// the branch watcher on it — its git dir is gone, so a worktree later
/// recreated at the same path needs a fresh one.
pub(crate) fn remove_worktree(
    state: &AppState,
    root: &Path,
    worktree: &Path,
    force: bool,
) -> Result<(), String> {
    let worktree_str = worktree.to_str().ok_or("invalid path")?;
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.push(worktree_str);
    run_git(root, &args)?;
    state.git_watchers.lock().unwrap().remove(worktree);
    Ok(())
}

fn checkout_branch(worktree_path: &Path, branch: &str) -> Result<(), String> {
    run_git(worktree_path, &["checkout", branch]).map(|_| ())
}

fn checkout_new_branch(
    worktree_path: &Path,
    new_branch: &str,
    base_branch: &str,
) -> Result<(), String> {
    run_git(worktree_path, &["checkout", "-b", new_branch, base_branch]).map(|_| ())
}

/// The directory holding `root`'s `HEAD` — for the primary checkout this is
/// `<repo>/.git`, but for a linked worktree `git` keeps its own `HEAD` under
/// the main repo's `.git/worktrees/<name>/` instead, which `--git-dir`
/// resolves correctly either way.
fn git_dir(root: &Path) -> Result<PathBuf, String> {
    let dir = run_git(root, &["rev-parse", "--git-dir"])?;
    let dir = PathBuf::from(dir);
    Ok(if dir.is_absolute() {
        dir
    } else {
        root.join(dir)
    })
}

/// `root`'s git dir as an absolute path (`--absolute-git-dir`), or `None`
/// outside a repo. For a linked worktree that's its own
/// `.git/worktrees/<name>` in the main repo, holding its `index` and `HEAD`.
pub fn absolute_git_dir(root: &Path) -> Option<PathBuf> {
    run_git(root, &["rev-parse", "--absolute-git-dir"])
        .ok()
        .map(PathBuf::from)
}

/// Whether a watcher event on a git dir is `HEAD` actually moving. `git
/// checkout` never edits `HEAD` in place — it writes `HEAD.lock` and renames
/// it over `HEAD` — so the events to look for are creates/renames/writes
/// touching either name. Reads never get here: `head_watcher` subscribes to
/// creates/removes/modifications only (refetching the branch runs `git`,
/// which reads `HEAD`, so counting reads would loop).
fn is_head_change(event: &notify::Event) -> bool {
    event.paths.iter().any(|p| {
        matches!(
            p.file_name().and_then(|n| n.to_str()),
            Some("HEAD" | "HEAD.lock")
        )
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranch {
    pub name: String,
    pub is_current: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub path: String,
    pub branch: Option<String>,
    pub is_primary: bool,
}

/// Local branches only (`refs/heads/`) — remotes aren't offered as a base
/// branch. Takes an explicit `root_path` (a worktree's own path, not
/// necessarily the primary checkout) rather than reading the app's global
/// project root, since the branch bar operates on whichever worktree is
/// currently selected. Sorted by most recently checked out (see
/// `sort_by_recent_checkout`).
pub async fn list_git_branches(root_path: String) -> Result<Vec<GitBranch>, String> {
    blocking(move || list_git_branches_blocking(root_path)).await
}

fn list_git_branches_blocking(root_path: String) -> Result<Vec<GitBranch>, String> {
    let root = PathBuf::from(root_path);
    let current = current_branch(&root)?;
    let mut branches: Vec<GitBranch> = list_branches(&root)?
        .into_iter()
        .map(|name| {
            let is_current = current.as_deref() == Some(name.as_str());
            GitBranch { name, is_current }
        })
        .collect();
    sort_by_recent_checkout(&mut branches, &recently_checked_out(&root));
    Ok(branches)
}

/// Every worktree for the repo containing `root_path` — the primary
/// checkout first (`git worktree list` always lists it first), then each
/// linked worktree.
pub async fn list_git_worktrees(root_path: String) -> Result<Vec<WorktreeInfo>, String> {
    blocking(move || list_git_worktrees_blocking(root_path)).await
}

fn list_git_worktrees_blocking(root_path: String) -> Result<Vec<WorktreeInfo>, String> {
    let root = PathBuf::from(root_path);
    let out = run_git(&root, &["worktree", "list", "--porcelain"])?;
    let mut result: Vec<WorktreeInfo> = Vec::new();
    let mut path: Option<String> = None;
    let mut branch: Option<String> = None;
    for line in out.lines() {
        if let Some(p) = line.strip_prefix("worktree ") {
            if let Some(path) = path.take() {
                result.push(WorktreeInfo {
                    path,
                    branch: branch.take(),
                    is_primary: false,
                });
            }
            path = Some(p.to_string());
        } else if let Some(b) = line.strip_prefix("branch ") {
            branch = Some(b.trim_start_matches("refs/heads/").to_string());
        } else if line == "detached" {
            branch = None;
        }
    }
    if let Some(path) = path {
        result.push(WorktreeInfo {
            path,
            branch,
            is_primary: false,
        });
    }
    if let Some(first) = result.first_mut() {
        first.is_primary = true;
    }
    Ok(result)
}

pub async fn get_current_git_branch(root_path: String) -> Result<Option<String>, String> {
    blocking(move || current_branch(&PathBuf::from(root_path))).await
}

/// `base_branch: None` attaches the worktree to an existing branch;
/// `Some(base)` creates `branch` fresh off `base` instead.
pub async fn create_git_worktree(
    root_path: String,
    branch: String,
    base_branch: Option<String>,
) -> Result<String, String> {
    blocking(move || {
        let root = PathBuf::from(root_path);
        let path = match base_branch {
            Some(base) => create_worktree_new_branch(&root, &branch, &base)?,
            None => create_worktree_existing_branch(&root, &branch)?,
        };
        Ok(path.display().to_string())
    })
    .await
}

/// Switches what's checked out in `worktree_path` — a plain checkout of an
/// existing `branch` (`base_branch: None`), or creating `branch` fresh off
/// `base_branch` first. Independent of which worktree a thread is
/// pinned to (see `commands::set_thread_root`): this changes what's
/// on disk at that path, not the path itself, so it's safe to call at any
/// point in a thread's lifetime, not just before its first message.
pub async fn checkout_git_branch(
    worktree_path: String,
    branch: String,
    base_branch: Option<String>,
) -> Result<(), String> {
    blocking(move || {
        let path = PathBuf::from(worktree_path);
        match base_branch {
            Some(base) => checkout_new_branch(&path, &branch, &base),
            None => checkout_branch(&path, &branch),
        }
    })
    .await
}

/// Removes a linked worktree and, unless still referenced elsewhere, the
/// directory `git worktree add` created for it. `force` maps straight to
/// `git worktree remove --force`, needed when the worktree has uncommitted
/// changes or untracked files — the plain form refuses in that case so a
/// caller can warn before retrying with `force: true`. Never called on the
/// primary checkout; the frontend excludes it from the delete affordance.
pub async fn delete_git_worktree(
    ctx: &AppContext,
    root_path: String,
    worktree_path: String,
    force: bool,
) -> Result<(), String> {
    let ctx = ctx.clone();
    blocking(move || {
        remove_worktree(
            &ctx.state,
            &PathBuf::from(root_path),
            &PathBuf::from(worktree_path),
            force,
        )
    })
    .await
}

/// Deletes a local branch. `force` maps to `-D` instead of `-d`, needed when
/// the branch has unmerged commits — the safe form refuses in that case so a
/// caller can warn before retrying with `force: true`. `git` itself refuses
/// to delete the currently checked-out branch or one attached to another
/// worktree, so no extra guard is needed here.
pub async fn delete_git_branch(
    root_path: String,
    branch: String,
    force: bool,
) -> Result<(), String> {
    blocking(move || {
        let root = PathBuf::from(root_path);
        run_git(&root, &["branch", if force { "-D" } else { "-d" }, &branch]).map(|_| ())
    })
    .await
}

/// Starts watching `root_path`'s git dir (see `git_dir`) for `HEAD` moving and
/// emits `git://branch_changed` (payload: `root_path`, verbatim) on every
/// change, debounced (see `head_watcher`) — a
/// `git checkout`/rebase/branch switch touches `HEAD` in a quick burst of
/// writes, not just one. Watches the directory, not the `HEAD` file: git
/// replaces the file on every switch, and a watch on the old file dies with
/// it. A no-op if this path is already being watched, so the frontend can
/// call it freely (every mount of a branch picker, and once per known
/// project/worktree at startup).
pub async fn watch_git_branch(ctx: &AppContext, root_path: String) -> Result<(), String> {
    let ctx = ctx.clone();
    blocking(move || watch_git_branch_blocking(&ctx, root_path)).await
}

fn watch_git_branch_blocking(ctx: &AppContext, root_path: String) -> Result<(), String> {
    let state = &ctx.state;
    let root = PathBuf::from(&root_path);
    if state.git_watchers.lock().unwrap().contains_key(&root) {
        return Ok(());
    }
    let dir = git_dir(&root)?;
    let head_ctx = ctx.clone();
    let mut watcher = head_watcher(move || {
        let _ = head_ctx.emit("git://branch_changed", &root_path);
    })?;
    watcher
        .watch(&dir, RecursiveMode::NonRecursive)
        .map_err(|e| e.to_string())?;
    let mut watchers = state.git_watchers.lock().unwrap();
    // Another call for the same path may have won the race since the check
    // above — keep its watcher, drop ours.
    watchers.entry(root).or_insert(watcher);
    Ok(())
}

/// A debounced watcher (`notify-debouncer-full` at its defaults: 500 ms,
/// creates/removes/modifications only) that calls `on_change` once per
/// delivered batch that touches `HEAD` — see `is_head_change`. Not watching
/// anything yet; the caller points it at a git dir.
fn head_watcher(mut on_change: impl FnMut() + Send + 'static) -> Result<GitWatcher, String> {
    notify_debouncer_full::new_debouncer_opt(
        notify_debouncer_full::Config::default(),
        move |result: notify_debouncer_full::DebounceEventResult| {
            if result.is_ok_and(|events| events.iter().any(|e| is_head_change(&e.event))) {
                on_change();
            }
        },
        notify_debouncer_full::RecommendedCache::new(),
    )
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use notify::{Event, EventKind};

    fn event(kind: EventKind, path: &str) -> Event {
        Event::new(kind).add_path(PathBuf::from(path))
    }

    #[test]
    fn head_and_its_lock_file_count_as_head_moving() {
        let modify = EventKind::Modify(notify::event::ModifyKind::Any);
        assert!(is_head_change(&event(modify, "/r/.git/HEAD")));
        assert!(is_head_change(&event(modify, "/r/.git/HEAD.lock")));
        assert!(!is_head_change(&event(modify, "/r/.git/index")));
        assert!(!is_head_change(&event(modify, "/r/.git/ORIG_HEAD")));
    }

    #[test]
    fn branches_sort_current_first_then_by_last_checkout() {
        let mut branches: Vec<GitBranch> = ["a", "b", "c", "d", "main"]
            .into_iter()
            .map(|name| GitBranch {
                name: name.to_string(),
                is_current: name == "main",
            })
            .collect();
        let recent = ["main", "c", "a"].map(String::from);
        sort_by_recent_checkout(&mut branches, &recent);
        let names: Vec<&str> = branches.iter().map(|b| b.name.as_str()).collect();
        assert_eq!(names, ["main", "c", "a", "b", "d"]);
    }

    /// The regression this module's watcher exists for: switching branches
    /// replaces `HEAD` (lock file + rename), and every switch — not just
    /// the first — must still be seen.
    #[test]
    fn repeated_branch_switches_are_each_observed() {
        let root = crate::test_support::scratch_dir()
            .join(format!("ai-leash-git-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        for args in [
            &["init", "-q"][..],
            &[
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                // A developer's global signing config would otherwise pop a
                // pinentry prompt and hang the test.
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-q",
                "--allow-empty",
                "-m",
                "init",
            ],
        ] {
            run_git(&root, args).unwrap();
        }

        let (tx, rx) = std::sync::mpsc::channel();
        let mut watcher = head_watcher(move || {
            let _ = tx.send(());
        })
        .unwrap();
        watcher
            .watch(git_dir(&root).unwrap(), RecursiveMode::NonRecursive)
            .unwrap();

        for branch in ["one", "two", "three"] {
            while rx.try_recv().is_ok() {}
            run_git(&root, &["checkout", "-q", "-b", branch]).unwrap();
            assert!(
                rx.recv_timeout(Duration::from_secs(3)).is_ok(),
                "no event for switch to `{branch}`"
            );
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A throwaway repo with one commit on `main`.
    fn temp_repo() -> PathBuf {
        let root = crate::test_support::scratch_dir()
            .join(format!("ai-leash-git-{}", uuid::Uuid::new_v4()))
            .join("repo");
        std::fs::create_dir_all(&root).unwrap();
        for args in [
            vec!["init", "-q", "-b", "main"],
            vec!["config", "user.email", "test@example.com"],
            vec!["config", "user.name", "Test"],
            vec!["config", "commit.gpgsign", "false"],
            vec!["commit", "-q", "--allow-empty", "-m", "first"],
        ] {
            run_git(&root, &args).unwrap();
        }
        root
    }

    #[test]
    fn what_git_ignores_is_known_in_every_repository_on_the_way() {
        let root = temp_repo().canonicalize().unwrap();
        let write = |path: &str, text: &str| {
            let path = root.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        write(".gitignore", ".env\nbuild/\n*.log\n!keep.log\nscratch\n");
        write("src/.gitignore", "local.ts\n");
        write("src/kept.log", "");
        run_git(&root, &["add", "-f", "src/kept.log"]).unwrap();
        for inner in ["inner", "scratch/inner"] {
            write(&format!("{inner}/.gitignore"), "secret\n");
            run_git(&root.join(inner), &["init", "-q"]).unwrap();
        }
        for (path, expected) in [
            (".env", true),
            ("src/.env", true),
            ("src/local.ts", true),
            ("build/a/b.js", true),
            ("a.log", true),
            ("scratch/inner/a.ts", true),
            ("inner/secret", true),
            // Tracked, whatever the rules say.
            ("src/kept.log", false),
            ("keep.log", false),
            ("local.ts", false),
            ("inner/a.ts", false),
            ("src/gone/a.ts", false),
            // Names, not patterns.
            ("*", false),
            (":(top).env", false),
            ("-v", false),
        ] {
            assert_eq!(is_ignored(&root, &root.join(path)), Ok(expected), "{path}");
        }
        // It can't be read: nobody knows.
        std::fs::write(root.join(".git/HEAD"), "?").unwrap();
        assert!(is_ignored(&root, &root.join("a.ts")).is_err());
        std::fs::remove_dir_all(root.join(".git")).unwrap();
        assert_eq!(is_ignored(&root, &root.join(".env")), Ok(false));
        let _ = std::fs::remove_dir_all(root.parent().unwrap());
    }

    #[test]
    fn main_checkout_is_shared_by_worktrees_and_subfolders() {
        let root = temp_repo();
        let main = root.canonicalize().unwrap();
        assert_eq!(main_checkout(&root), Some(main.clone()));

        let sub = root.join("src/deep");
        std::fs::create_dir_all(&sub).unwrap();
        assert_eq!(main_checkout(&sub), Some(main.clone()));

        let worktree = create_task_worktree(&root, "task/2-memory").unwrap();
        assert_eq!(main_checkout(&worktree), Some(main));

        let outside = crate::test_support::scratch_dir()
            .join(format!("ai-leash-nogit-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&outside).unwrap();
        assert_eq!(main_checkout(&outside), None);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn worktree_changes_finds_uncommitted_files_and_unmerged_commits() {
        let root = temp_repo();
        assert!(is_git_repo(&root));
        let worktree = create_task_worktree(&root, "task/1-thing").unwrap();
        assert!(worktree_changes(&worktree).unwrap().is_empty());

        std::fs::write(worktree.join("new.txt"), "hi").unwrap();
        let changes = worktree_changes(&worktree).unwrap();
        assert_eq!(changes.uncommitted, ["?? new.txt"]);
        assert!(changes.unmerged_commits.is_empty());

        run_git(&worktree, &["add", "."]).unwrap();
        run_git(&worktree, &["commit", "-q", "-m", "add new.txt"]).unwrap();
        let changes = worktree_changes(&worktree).unwrap();
        assert!(changes.uncommitted.is_empty());
        assert_eq!(changes.unmerged_commits.len(), 1);
        assert!(changes.unmerged_commits[0].ends_with("add new.txt"));

        // Merged into main: nothing would be lost any more.
        run_git(&root, &["merge", "-q", "--ff-only", "task/1-thing"]).unwrap();
        assert!(worktree_changes(&worktree).unwrap().is_empty());
    }

    #[test]
    fn create_task_worktree_reattaches_an_existing_branch() {
        let root = temp_repo();
        let first = create_task_worktree(&root, "task/2-again").unwrap();
        run_git(&root, &["worktree", "remove", first.to_str().unwrap()]).unwrap();
        let second = create_task_worktree(&root, "task/2-again").unwrap();
        assert_eq!(
            current_branch(&second).unwrap().as_deref(),
            Some("task/2-again")
        );
    }
}
