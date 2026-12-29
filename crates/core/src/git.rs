//! Git branch/worktree listing, creation, and checkout — shells out to the
//! system `git` binary rather than pulling in `git2`/`libgit2`, matching the
//! app's existing subprocess-based style (ACP agents, shell tool) instead of
//! adding a native dependency to the Tauri bundle. Worktree porcelain
//! (`git worktree add`) is also simpler to drive this way than through
//! libgit2's own worktree support.

use crate::app_context::AppContext;
use crate::checkouts::{self, resolve_for};
use crate::git_heads;
use crate::host::paging::{page, read_cursor};
use crate::host::{blocking, Answer, Caller, Handle};
use crate::platform::NoWindow;
use crate::state::AppState;
use ai_leash_protocol::checkouts::{CheckoutPageParams, CheckoutParams};
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::git::*;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::registry::*;
use std::path::{Path, PathBuf};
use std::process::Command;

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

/// A worktree of `root`'s repo on `branch`: a new one that starts at `base`, or
/// one there is.
pub(crate) fn add_worktree(
    root: &Path,
    branch: &str,
    base: Option<&str>,
) -> Result<PathBuf, String> {
    match base {
        Some(base) => create_worktree_new_branch(root, branch, base),
        None => create_worktree_existing_branch(root, branch),
    }
}

/// Whether there's a local branch of that name.
pub(crate) fn has_branch(root: &Path, branch: &str) -> bool {
    let name = format!("refs/heads/{branch}");
    run_git(root, &["rev-parse", "--verify", "--quiet", &name]).is_ok()
}

/// Whether a branch may be called that. A dash at the start would be an option.
pub(crate) fn is_branch_name(root: &Path, name: &str) -> bool {
    let full = format!("refs/heads/{name}");
    !name.starts_with('-') && run_git(root, &["check-ref-format", &full]).is_ok()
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

/// Whether git lists `path` as a worktree of `root`'s repository, its primary
/// checkout included.
pub(crate) fn is_worktree_of(root: &Path, path: &str) -> bool {
    list_worktrees(root).is_ok_and(|all| find_worktree(&all, path).is_some())
}

/// Git may write the same folder another way: on Windows never as
/// `canonicalize`, which our own worktrees' paths come from.
pub(crate) fn find_worktree(all: &[GitWorktree], path: &str) -> Option<usize> {
    let folder = |path: &str| Path::new(path).canonicalize().ok();
    let wanted = folder(path);
    let is_it = |listed: &str| listed == path || wanted.is_some() && folder(listed) == wanted;
    all.iter().position(|worktree| is_it(&worktree.path))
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
    if has_branch(root, branch) {
        create_worktree_existing_branch(root, branch)
    } else {
        let base = current_branch(root)?.unwrap_or_else(|| "HEAD".to_string());
        create_worktree_new_branch(root, branch, &base)
    }
}

/// What removing a worktree would lose.
#[derive(Debug, Default, PartialEq)]
pub struct WorktreeChanges {
    /// `git status --porcelain` lines: uncommitted and untracked files.
    pub uncommitted: Vec<String>,
    /// `<short hash> <subject>` of each commit on its branch that no other
    /// local or remote branch has. None if what they do is merged anyway
    /// (`is_merged`).
    pub unmerged_commits: Vec<String>,
}

impl WorktreeChanges {
    pub(crate) fn is_empty(&self) -> bool {
        self.uncommitted.is_empty() && self.unmerged_commits.is_empty()
    }
}

pub(crate) fn worktree_changes(worktree: &Path) -> Result<WorktreeChanges, String> {
    let lines = |out: String| -> Vec<String> {
        out.lines()
            .map(str::to_string)
            .filter(|l| !l.is_empty())
            .collect()
    };
    let uncommitted = lines(run_git(worktree, &["status", "--porcelain"])?);
    let mut args = vec!["log", "--format=%h %s", "HEAD", "--not"];
    let exclude = current_branch(worktree)?.map(|b| format!("--exclude={b}"));
    if let Some(exclude) = &exclude {
        args.push(exclude);
    }
    args.extend(["--branches", "--remotes"]);
    let mut unmerged_commits = lines(run_git(worktree, &args)?);
    if !unmerged_commits.is_empty() && is_merged(worktree) {
        unmerged_commits.clear();
    }
    Ok(WorktreeChanges {
        uncommitted,
        unmerged_commits,
    })
}

/// Whether what `worktree` has committed is in the remote's default branch or in
/// what the main checkout is on, though its commits aren't: they were squashed
/// or rebased, as a pull request's often are.
fn is_merged(worktree: &Path) -> bool {
    let main = list_worktrees(worktree)
        .ok()
        .and_then(|all| all.into_iter().next()?.branch);
    let main = main.map(|branch| format!("refs/heads/{branch}"));
    let targets = ["refs/remotes/origin/HEAD".to_string()];
    let mut targets = targets.into_iter().chain(main);
    targets.any(|target| {
        has_content_of(worktree, &target).unwrap_or(false)
            || has_squashed(worktree, &target).unwrap_or(false)
    })
}

/// Whether merging `HEAD` into `target` would change nothing there.
fn has_content_of(worktree: &Path, target: &str) -> Result<bool, String> {
    let tree = run_git(worktree, &["rev-parse", &format!("{target}^{{tree}}")])?;
    // Fails if they conflict.
    let merged = run_git(worktree, &["merge-tree", "--write-tree", target, "HEAD"])?;
    Ok(merged == tree)
}

/// Whether one commit of `target` does what all of `HEAD`'s do together. That
/// also holds once later ones changed the same lines.
fn has_squashed(worktree: &Path, target: &str) -> Result<bool, String> {
    let base = run_git(worktree, &["merge-base", target, "HEAD"])?;
    // Only to compare it: no branch gets it, so git drops it again.
    let mut squash = vec!["-c", "user.name=AI Leash", "-c", "user.email="];
    squash.extend(["commit-tree", "HEAD^{tree}", "-p", &base, "-m", "squashed"]);
    let squashed = run_git(worktree, &squash)?;
    Ok(run_git(worktree, &["cherry", target, &squashed])?.starts_with("- "))
}

/// `git worktree remove` (`--force` past uncommitted changes), once what runs in
/// it was stopped. Whoever ran in it is in the main checkout from then on.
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
    // Git refuses to then, and what runs there goes on.
    let has_changes = || run_git(worktree, &["status", "--porcelain"]).is_ok_and(|s| !s.is_empty());
    if force || !has_changes() {
        checkouts::stop_all_in(state, worktree);
    }
    let paths = checkouts::paths_of(state, worktree);
    run_git(root, &args)?;
    for path in paths {
        checkouts::worktree_removed(state, &path);
    }
    Ok(())
}

/// Local branches only (`refs/heads/`): remotes aren't offered as a base
/// branch. Sorted by most recently checked out (see `sort_by_recent_checkout`).
fn branches(state: &AppState, root: &Path) -> Result<Vec<GitBranch>, String> {
    let current = git_heads::branch(state, root);
    let all = list_branches(root)?.into_iter().map(|name| GitBranch {
        is_current: current.as_ref() == Some(&name),
        name,
    });
    let mut all: Vec<GitBranch> = all.collect();
    sort_by_recent_checkout(&mut all, &recently_checked_out(root));
    Ok(all)
}

/// Every worktree for the repo containing `root`: the primary checkout first
/// (`git worktree list` always lists it first), then each linked worktree.
pub(crate) fn list_worktrees(root: &Path) -> Result<Vec<GitWorktree>, String> {
    let out = run_git(root, &["worktree", "list", "--porcelain"])?;
    let mut all: Vec<GitWorktree> = Vec::new();
    for line in out.lines() {
        if let Some(path) = line.strip_prefix("worktree ") {
            all.push(GitWorktree {
                path: path.to_string(),
                branch: None,
                is_primary: all.is_empty(),
                is_current: false,
            });
        } else if let Some(branch) = line.strip_prefix("branch ") {
            if let Some(worktree) = all.last_mut() {
                let branch = branch.trim_start_matches("refs/heads/");
                worktree.branch = Some(branch.to_string());
            }
        }
    }
    Ok(all)
}

/// Which of them `checkout` is, or is in.
pub(crate) fn current_of(all: &[GitWorktree], checkout: &Path) -> Option<usize> {
    let real = |path: &Path| path.canonicalize().unwrap_or_else(|_| path.into());
    let checkout = real(checkout);
    let paths = all.iter().map(|w| real(Path::new(&w.path))).enumerate();
    paths
        .filter(|(_, path)| checkout.starts_with(path))
        .max_by_key(|(_, path)| path.components().count())
        .map(|(at, _)| at)
}

/// The branch that's meant in the checkout at `root`, where it has to be, or
/// else the one it's made off. Git would also take a path or an option for one.
fn branch_of(state: &AppState, root: &Path, branch: &str, base: Option<&str>) -> Answer<String> {
    let branch = branch.trim();
    if branch.is_empty() {
        return Err(HostError::invalid_params("A branch needs a name."));
    }
    let known = base.unwrap_or(branch);
    if !branches(state, root)?.iter().any(|b| b.name == known) {
        let gone = format!("There's no branch “{known}” any more.");
        return Err(HostError::not_found(gone));
    }
    Ok(branch.to_string())
}

pub(crate) fn delete_branch(root: &Path, branch: &str, force: bool) -> Result<(), String> {
    run_git(root, &["branch", if force { "-D" } else { "-d" }, branch]).map(|_| ())
}

impl Handle for GitGetBranches {
    async fn handle(
        ctx: &AppContext,
        caller: &Caller,
        p: CheckoutPageParams,
    ) -> Answer<GitBranches> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = resolve_for(&ctx.state, &caller, &p.checkout)?.cwd;
            if git_heads::git_dir(&root).is_none() {
                return Ok(GitBranches {
                    is_not_a_repository: true,
                    ..Default::default()
                });
            }
            let had = read_cursor(p.cursor.as_deref())?;
            let left = branches(&ctx.state, &root)?.into_iter().skip(had);
            let (branches, has_more) = page(&caller, left);
            Ok(GitBranches {
                next_cursor: has_more.then(|| (had + branches.len()).to_string()),
                branches,
                is_not_a_repository: false,
            })
        })
        .await
    }
}

impl Handle for GitGetWorktrees {
    async fn handle(ctx: &AppContext, caller: &Caller, p: CheckoutParams) -> Answer<GitWorktrees> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = resolve_for(&ctx.state, &caller, &p.checkout)?.cwd;
            if git_heads::git_dir(&root).is_none() {
                return Ok(GitWorktrees {
                    is_not_a_repository: true,
                    ..Default::default()
                });
            }
            let mut worktrees = list_worktrees(&root)?;
            if let Some(at) = current_of(&worktrees, &root) {
                worktrees[at].is_current = true;
            }
            Ok(GitWorktrees {
                worktrees,
                is_not_a_repository: false,
            })
        })
        .await
    }
}

impl Handle for GitSwitch {
    async fn handle(ctx: &AppContext, caller: &Caller, p: SwitchBranchParams) -> Answer<Empty> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let state = &ctx.state;
            let root = resolve_for(state, &caller, &p.checkout)?.cwd;
            let branch = branch_of(state, &root, &p.branch, p.base.as_deref())?;
            match &p.base {
                Some(base) => run_git(&root, &["checkout", "-b", &branch, base])?,
                None => run_git(&root, &["checkout", &branch])?,
            };
            git_heads::changed(state, &root);
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for GitCreateWorktree {
    async fn handle(
        ctx: &AppContext,
        caller: &Caller,
        p: CreateWorktreeParams,
    ) -> Answer<CreatedWorktree> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = resolve_for(&ctx.state, &caller, &p.checkout)?;
            let base = p.base.as_deref();
            let branch = branch_of(&ctx.state, &root.cwd, &p.branch, base)?;
            // Beside the project's own folder, whichever this was asked in.
            let path = add_worktree(&root.project_root, &branch, base)?;
            let path = path.display().to_string();
            Ok(CreatedWorktree { path })
        })
        .await
    }
}

impl Handle for GitDeleteWorktree {
    async fn handle(ctx: &AppContext, caller: &Caller, p: DeleteWorktreeParams) -> Answer<Empty> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = resolve_for(&ctx.state, &caller, &p.checkout)?;
            let all = list_worktrees(&root.project_root)?;
            let Some(at) = find_worktree(&all, &p.path) else {
                let gone = "That worktree isn't there any more.";
                return Err(HostError::not_found(gone));
            };
            let mut in_use = [&root.cwd, &root.project_root].into_iter();
            if all[at].is_primary || in_use.any(|folder| current_of(&all, folder) == Some(at)) {
                let kept = "The checkout you're in can't be deleted, nor the main one.";
                return Err(HostError::invalid_params(kept));
            }
            let path = Path::new(&p.path);
            if checkouts::has_turn_in(&ctx.state, path) {
                let busy = "A thread is at work in that worktree. Stop it first, or wait until it has finished.";
                return Err(busy.to_string().into());
            }
            remove_worktree(&ctx.state, &root.project_root, path, p.is_forced)?;
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for GitDeleteBranch {
    async fn handle(ctx: &AppContext, caller: &Caller, p: DeleteBranchParams) -> Answer<Empty> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = resolve_for(&ctx.state, &caller, &p.checkout)?.cwd;
            let branch = branch_of(&ctx.state, &root, &p.branch, None)?;
            delete_branch(&root, &branch, p.is_forced)?;
            Ok(Empty {})
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::db;
    use crate::test_support::{ask, git, temp_repo};
    use ai_leash_protocol::envelope::ErrorCode;
    use serde_json::json;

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
    fn a_worktree_is_one_however_its_path_is_written() {
        let root = temp_repo();
        let worktree = create_task_worktree(&root, "task/3-path").unwrap();
        let is_one = |path: &Path| is_worktree_of(&root, path.to_str().unwrap());
        assert!(is_one(&worktree) && is_one(&root));
        assert!(is_one(&worktree.join("../task-3-path")));
        assert!(!is_one(root.parent().unwrap()));
        assert!(!is_one(&root.join("gone")));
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
    fn squashed_commits_are_merged() {
        let root = temp_repo();
        let worktree = create_task_worktree(&root, "task/1-thing").unwrap();
        for (file, text) in [("a.txt", "one\n"), ("a.txt", "two\n"), ("b.txt", "b\n")] {
            std::fs::write(worktree.join(file), text).unwrap();
            run_git(&worktree, &["add", "."]).unwrap();
            run_git(&worktree, &["commit", "-q", "-m", "more"]).unwrap();
        }
        let left = || worktree_changes(&worktree).unwrap().unmerged_commits.len();
        assert_eq!(left(), 3);
        run_git(&root, &["merge", "-q", "--squash", "task/1-thing"]).unwrap();
        assert_eq!(left(), 3);
        run_git(&root, &["commit", "-q", "-m", "thing (#1)"]).unwrap();
        assert_eq!(left(), 0);
        // Also once that was changed further.
        std::fs::write(root.join("a.txt"), "three\n").unwrap();
        run_git(&root, &["commit", "-q", "-a", "-m", "change it"]).unwrap();
        assert_eq!(left(), 0);
        // But not what came after it.
        std::fs::write(worktree.join("c.txt"), "c").unwrap();
        run_git(&worktree, &["add", "."]).unwrap();
        run_git(&worktree, &["commit", "-q", "-m", "late"]).unwrap();
        assert!(left() > 0);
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

    #[tokio::test]
    async fn branches_and_worktrees_are_listed_made_and_deleted() {
        let t = test_context();
        let root = temp_repo();
        let path = root.to_str().unwrap();
        let id = db::ensure_project(t.ctx.db(), path);
        let main = json!({ "projectId": id });
        let git_does = async |what: &str, params: serde_json::Value| {
            let method = format!("git.{what}");
            ask(&t.ctx, &Caller::Window, &method, params).await
        };
        let code = |answer: Answer<_>| answer.map(drop).unwrap_err().code;

        let new = json!({ "checkout": main, "branch": " fix ", "base": "main" });
        git_does("switch", new).await.unwrap();
        let there = git_does("branches", json!({ "checkout": main })).await;
        let expected = json!({ "branches": [
            { "name": "fix", "isCurrent": true }, { "name": "main" },
        ] });
        assert_eq!(there.unwrap(), expected);
        // Neither is a branch.
        for branch in ["gone", "-f", "", "README.md"] {
            let switch = json!({ "checkout": main, "branch": branch });
            assert!(git_does("switch", switch).await.is_err(), "{branch}");
        }

        let make = json!({ "checkout": main, "branch": "task/1", "base": "main" });
        let made = git_does("create_worktree", make).await.unwrap();
        let made = made["path"].as_str().unwrap().to_string();
        let worktree = json!({ "projectId": id, "worktreePath": made });
        // Another of the project's goes beside its folder too.
        let make = json!({ "checkout": worktree, "branch": "main" });
        let other = git_does("create_worktree", make).await.unwrap();
        let other = other["path"].as_str().unwrap().to_string();
        assert_eq!(Path::new(&other).parent(), Path::new(&made).parent());
        let there = git_does("worktrees", json!({ "checkout": worktree })).await;
        let expected = json!({ "worktrees": [
            { "path": path, "branch": "fix", "isPrimary": true },
            { "path": other, "branch": "main" },
            { "path": made, "branch": "task/1", "isCurrent": true },
        ] });
        assert_eq!(there.unwrap(), expected);

        let delete = |at: &serde_json::Value, path: &str| {
            let params = json!({ "checkout": at, "path": path });
            git_does("delete_worktree", params)
        };
        for kept in [path, &made] {
            let refused = code(delete(&worktree, kept).await);
            assert_eq!(refused, ErrorCode::InvalidParams, "{kept}");
        }
        assert_eq!(code(delete(&main, "/tmp").await), ErrorCode::NotFound);

        // The thread that ran there goes on in the main checkout.
        assert!(db::create_thread(t.ctx.db(), "t1", path, Some(&made)));
        let thread = || crate::thread::list::get(&t.ctx.state, "t1").unwrap();
        let before = thread();
        assert_eq!(before.worktree_path.as_ref(), Some(&made));
        assert_eq!(before.branch.as_deref(), Some("task/1"));
        std::fs::write(Path::new(&made).join("a"), "").unwrap();
        assert_eq!(code(delete(&main, &made).await), ErrorCode::Failed);
        let forced = json!({ "checkout": main, "path": made, "isForced": true });
        git_does("delete_worktree", forced).await.unwrap();
        assert_eq!((thread().worktree_path, thread().branch), (None, None));

        let delete = json!({ "checkout": main, "branch": "task/1" });
        git_does("delete_branch", delete.clone()).await.unwrap();
        assert_eq!(
            code(git_does("delete_branch", delete).await),
            ErrorCode::NotFound
        );
        assert!(!git(&root, &["branch"]).contains("task/1"));
    }

    #[tokio::test]
    async fn a_folder_without_a_repository_has_none() {
        let t = test_context();
        let folder = tempfile::tempdir().unwrap();
        let id = db::ensure_project(t.ctx.db(), folder.path().to_str().unwrap());
        let params = json!({ "checkout": { "projectId": id } });
        for (method, list) in [
            ("git.branches", "branches"),
            ("git.worktrees", "worktrees"),
            ("files.changes", "files"),
        ] {
            let none = ask(&t.ctx, &Caller::Window, method, params.clone()).await;
            let expected = json!({ list: [], "isNotARepository": true });
            assert_eq!(none.unwrap(), expected);
        }
    }
}
