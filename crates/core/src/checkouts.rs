//! Which folder a client means (`CheckoutRef`): it names a thread, or a
//! project and maybe one of its worktrees, never just any folder. And the topic
//! `checkout`, which says what happens in it.

use crate::actions;
use crate::app_context::AppContext;
use crate::bg_terminals;
use crate::db;
use crate::git;
use crate::git_heads;
use crate::host::paging::{size, MAX_BYTES};
use crate::host::{blocking, Answer, Caller, Follow, Held, Join};
use crate::run;
use crate::state::{AppState, ThreadRoot};
use crate::terminals;
use crate::watch::{self, Change};
use ai_leash_protocol::checkouts::*;
use ai_leash_protocol::envelope::{ErrorCode, HostError};
use ai_leash_protocol::host::Topic;
use ai_leash_protocol::registry::{ActionsTopic, CheckoutTopic, ReviewCommentsTopic};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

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
        (None, None) if at.worktree_path.is_some() => {
            let whose = "A worktree is one of a project's: that has to be named too.";
            return Err(HostError::invalid_params(whose));
        }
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
    // Git may have forgotten one that its threads still run in.
    let is_its = db::has_thread_in(&state.db, id, worktree)
        || git::is_worktree_of(Path::new(&root), worktree);
    if !is_its {
        let unknown = format!("{worktree} isn't a worktree of this project.");
        return Err(HostError::not_found(unknown));
    }
    Ok(ThreadRoot {
        project_root: root.into(),
        cwd: worktree.into(),
    })
}

/// Where `at` is, for `caller` to see what's in it. The user's home, where a
/// thread without a project runs, isn't for phones to look around in.
pub(crate) fn resolve_for(
    state: &AppState,
    caller: &Caller,
    at: &CheckoutRef,
) -> Answer<ThreadRoot> {
    let root = resolve(state, at)?;
    let is_home = root.project_root.as_os_str().is_empty();
    if is_home && *caller != Caller::Window {
        let why = "That thread isn't in a project.";
        return Err(HostError::new(ErrorCode::NotAllowed, why));
    }
    Ok(root)
}

/// Its folder.
pub(crate) fn for_files(state: &AppState, caller: &Caller, at: &CheckoutRef) -> Answer<PathBuf> {
    Ok(resolve_for(state, caller, at)?.cwd)
}

/// The folder of `at`, for the desktop's shell to open it in another app.
pub async fn folder(ctx: &AppContext, at: CheckoutRef) -> Result<PathBuf, String> {
    let ctx = ctx.clone();
    let folder = blocking(move || Ok(resolve(&ctx.state, &at)?.cwd)).await;
    folder.map_err(|e| e.message)
}

/// The stream of a topic about a checkout.
pub(crate) fn stream(at: &CheckoutRef) -> String {
    match &at.thread_id {
        // The rest is ignored.
        Some(id) => format!("thread {id}"),
        None => serde_json::to_string(at).unwrap_or_default(),
    }
}

/// `thread_id` runs somewhere else from now on.
pub(crate) fn moved(state: &AppState, thread_id: &str) {
    let at = CheckoutRef {
        thread_id: Some(thread_id.into()),
        ..Default::default()
    };
    state.topics.start_over::<CheckoutTopic>(&stream(&at));
    state.topics.start_over::<ActionsTopic>(&stream(&at));
    state.topics.start_over::<ReviewCommentsTopic>(thread_id);
}

/// `folder`, which is still there, by every path that threads and followers have
/// for it. Once it's gone nothing says that they're the same: on Windows git
/// writes it another way than `canonicalize`.
pub(crate) fn paths_of(state: &AppState, folder: &Path) -> BTreeSet<PathBuf> {
    let real = folder.canonicalize().ok();
    let is_it = |path: &PathBuf| real.is_some() && path.canonicalize().ok() == real;
    let known = db::thread_worktrees(&state.db).into_iter();
    let known = known.map(PathBuf::from).chain(watch::folders(state));
    let mut paths: BTreeSet<PathBuf> = known.filter(is_it).collect();
    paths.insert(folder.into());
    paths
}

/// Whether an agent is at work in the worktree in `folder`.
pub(crate) fn has_turn_in(state: &AppState, folder: &Path) -> bool {
    let paths = paths_of(state, folder);
    let mut ids = paths
        .iter()
        .flat_map(|path| db::threads_in_worktree(&state.db, path));
    ids.any(|id| crate::thread::is_running(state, &id))
}

/// Stops what runs in the worktree in `folder`, which is about to be removed:
/// Actions, shells and what agents run in the background. It would go on in a
/// folder that isn't there, and on Windows that couldn't be removed.
pub(crate) fn stop_all_in(state: &AppState, folder: &Path) {
    let Ok(real) = folder.canonicalize() else {
        return;
    };
    let is_there = |path: &Path| {
        path.canonicalize()
            .is_ok_and(|path| path.starts_with(&real))
    };
    let mut stopped = actions::stop_in(state, is_there);
    stopped.extend(terminals::end_in(state, is_there));
    stopped.extend(bg_terminals::stop_in(state, is_there));
    run::await_ends(&stopped);
}

/// The worktree in `folder` was removed, and nothing runs there any more.
pub(crate) fn worktree_removed(state: &AppState, folder: &Path) {
    state.runs.forget(folder);
    git_heads::worktree_removed(state, folder);
    watch::forget(state, folder);
    for thread_id in db::threads_in_worktree(&state.db, folder) {
        state.thread_roots.lock().unwrap().remove(&thread_id);
        moved(state, &thread_id);
    }
    // And whoever follows the worktree itself.
    start_over_in::<CheckoutTopic>(state, folder);
    start_over_in::<ActionsTopic>(state, folder);
}

/// For those who follow `T` for the worktree in `folder`, by its path.
fn start_over_in<T: Follow>(state: &AppState, folder: &Path) {
    for stream in state.topics.streams::<T>() {
        let at = serde_json::from_str::<CheckoutRef>(&stream).ok();
        let path = at.and_then(|at| at.worktree_path);
        if path.is_some_and(|path| Path::new(&path) == folder) {
            state.topics.start_over::<T>(&stream);
        }
    }
}

fn checkout(state: &AppState, folder: &Path) -> Checkout {
    Checkout {
        path: folder.display().to_string(),
        branch: git_heads::branch(state, folder),
        is_not_a_repository: git_heads::git_dir(folder).is_none(),
    }
}

/// `folders`, unless they're too many for a message: that's as good as any.
fn few(folders: BTreeSet<String>) -> Option<Vec<String>> {
    Some(Vec::from_iter(folders)).filter(|folders| size(folders) <= MAX_BYTES)
}

/// Those of both.
fn join_folders(one: Option<Vec<String>>, other: Option<Vec<String>>) -> Option<Vec<String>> {
    few(one?.into_iter().chain(other?).collect())
}

impl Follow for CheckoutTopic {
    fn stream(at: &CheckoutRef) -> String {
        stream(at)
    }

    async fn hold(ctx: &AppContext, at: &CheckoutRef) -> Answer<Held> {
        let (state, at) = (ctx.state.clone(), at.clone());
        blocking(move || {
            let folder = resolve(&state, &at)?.cwd;
            let stream = stream(&at);
            let who = format!("{} {stream}", Self::NAME);
            let (telling, about) = (state.downgrade(), folder.clone());
            let hearing = watch::hear(&state, &folder, who, move |change| {
                let Some(state) = telling.upgrade() else {
                    return;
                };
                let event = match change {
                    Change::Files(folders) => CheckoutEvent::Files {
                        folders: folders.clone().and_then(few),
                    },
                    Change::Git => CheckoutEvent::Git {
                        checkout: checkout(&state, &about),
                    },
                    Change::Actions => return,
                };
                state.topics.tell::<Self>(&stream, event);
            });
            Ok(Some(Box::new(hearing) as Box<_>))
        })
        .await
    }

    async fn state(ctx: &AppContext, _: &Caller, at: &CheckoutRef) -> Answer<Checkout> {
        let (state, at) = (ctx.state.clone(), at.clone());
        blocking(move || Ok(checkout(&state, &resolve(&state, &at)?.cwd))).await
    }

    fn join(waiting: &mut CheckoutEvent, next: CheckoutEvent) -> Join<CheckoutEvent> {
        use CheckoutEvent::{Files, Git};
        match (waiting, next) {
            (Files { folders }, Files { folders: next }) => {
                *folders = join_folders(folders.take(), next);
            }
            (Git { checkout }, Git { checkout: next }) => *checkout = next,
            (_, next) => return Join::Unrelated(next),
        }
        Join::Joined
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::test_support::{ask, follow, git, temp_repo};
    use serde_json::json;

    #[test]
    fn folders_are_told_together_until_they_are_too_many() {
        let files = |folders: Option<&[&str]>| CheckoutEvent::Files {
            folders: folders.map(|all| all.iter().map(|f| f.to_string()).collect()),
        };
        let join = |mut one, other| {
            let joined = CheckoutTopic::join(&mut one, other);
            assert!(matches!(joined, Join::Joined));
            one
        };
        let both = join(files(Some(&["b", ""])), files(Some(&["a", "b"])));
        assert_eq!(both, files(Some(&["", "a", "b"])));
        assert_eq!(join(files(None), files(Some(&["a"]))), files(None));
        assert_eq!(join(files(Some(&["a"])), files(None)), files(None));
        let long = "x".repeat(MAX_BYTES);
        assert_eq!(
            join(files(Some(&["a"])), files(Some(&[&long]))),
            files(None)
        );
    }

    /// Two that show different checkouts each hear of their own, and a thread's
    /// follows it out of a worktree that's removed.
    #[tokio::test]
    async fn each_follower_hears_of_its_own_checkout() {
        let t = test_context();
        let root = temp_repo();
        let path = root.to_str().unwrap();
        let id = db::ensure_project(t.ctx.db(), path);
        let main = json!({ "projectId": id });
        let make = json!({ "checkout": main, "branch": "task", "base": "main" });
        let made = ask(&t.ctx, &Caller::Window, "git.create_worktree", make).await;
        let made = made.unwrap()["path"].as_str().unwrap().to_string();
        assert!(db::create_thread(t.ctx.db(), "t1", path, Some(&made)));

        let mut here = follow(&t.ctx, Caller::Window, "checkout", main.clone());
        let at = json!({ "threadId": "t1" });
        let mut there = follow(&t.ctx, Caller::Window, "checkout", at);
        let (state, _) = here.next().await;
        assert_eq!(state, json!({ "path": path, "branch": "main" }));
        let (state, _) = there.next().await;
        assert_eq!(state, json!({ "path": made, "branch": "task" }));
        let any = json!({ "type": "files" });
        for following in [&mut here, &mut there] {
            following.until(|event| *event == any).await;
        }

        std::fs::create_dir(root.join("src")).unwrap();
        let files = json!({ "type": "files", "folders": [""] });
        here.until(|event| *event == files).await;
        git(&made, &["checkout", "-q", "-b", "next"]);
        let is_git = |event: &serde_json::Value| event["type"] == "git";
        let switched = there.until(|e| is_git(e) && e["checkout"]["branch"] == "next");
        assert_eq!(switched.await["checkout"]["path"], json!(made));

        let delete = json!({ "checkout": main, "path": made });
        let deleted = ask(&t.ctx, &Caller::Window, "git.delete_worktree", delete);
        deleted.await.unwrap();
        loop {
            let (state, _) = there.next().await;
            if !state.is_null() {
                assert_eq!(state, json!({ "path": path, "branch": "main" }));
                break;
            }
        }
        assert!(watch::shown(&t.ctx.state, Path::new(&made)).is_none());
        drop((here, there));
    }

    /// Whoever follows a removed worktree as one of the project's hears that it's
    /// gone, and one that's made there again is watched anew. The path it's
    /// removed by needn't be the one they have for it.
    #[tokio::test]
    async fn a_worktree_that_is_made_again_is_another() {
        let t = test_context();
        let root = temp_repo();
        let path = root.to_str().unwrap();
        let id = db::ensure_project(t.ctx.db(), path);
        let main = json!({ "projectId": id });
        let make = json!({ "checkout": main, "branch": "task", "base": "main" });
        let made = ask(&t.ctx, &Caller::Window, "git.create_worktree", make).await;
        let made = made.unwrap()["path"].as_str().unwrap().to_string();
        assert!(db::create_thread(t.ctx.db(), "t1", path, Some(&made)));
        let folder = Path::new(&made);
        let other = folder.join("..").join(folder.file_name().unwrap());

        let at = json!({ "projectId": id, "worktreePath": made });
        let any = json!({ "type": "files" });
        let mut before = follow(&t.ctx, Caller::Window, "checkout", at.clone());
        before.next().await;
        before.until(|event| *event == any).await;
        let mut actions = follow(&t.ctx, Caller::Window, "actions", at.clone());
        actions.next().await;
        let delete = json!({ "checkout": main, "path": other });
        let deleted = ask(&t.ctx, &Caller::Window, "git.delete_worktree", delete);
        deleted.await.unwrap();
        assert_eq!(db::thread_worktree(t.ctx.db(), "t1"), Some(made.clone()));
        assert_eq!(resolve_thread(&t.ctx.state, "t1"), root);
        // It's told no more.
        let stream = stream(&serde_json::from_value(at.clone()).unwrap());
        let topics = &t.ctx.state.topics;
        let is_over = || {
            !topics.is_followed::<CheckoutTopic>(&stream)
                && !topics.is_followed::<ActionsTopic>(&stream)
        };
        crate::thread::composer::tests::wait_until(is_over).await;

        let again = json!({ "checkout": main, "branch": "task" });
        let again = ask(&t.ctx, &Caller::Window, "git.create_worktree", again).await;
        assert_eq!(again.unwrap()["path"], json!(made));
        let mut after = follow(&t.ctx, Caller::Window, "checkout", at);
        after.next().await;
        after.until(|event| *event == any).await;
        std::fs::write(folder.join("a"), "").unwrap();
        let files = json!({ "type": "files", "folders": [""] });
        after.until(|event| *event == files).await;
        drop((before, actions));
    }

    /// What an Action, two shells and an agent run, one of the shells in the main
    /// checkout.
    #[cfg(unix)]
    #[tokio::test]
    async fn what_runs_in_a_worktree_ends_before_it_is_removed() {
        let t = test_context();
        let (state, by) = (&t.ctx.state, &Caller::Window);
        let root = temp_repo();
        let path = root.to_str().unwrap();
        let id = db::ensure_project(t.ctx.db(), path);
        let main = json!({ "projectId": id });
        let make = json!({ "checkout": main, "branch": "task", "base": "main" });
        let made = ask(&t.ctx, by, "git.create_worktree", make).await.unwrap();
        let made = made["path"].as_str().unwrap().to_string();
        assert!(db::create_thread(t.ctx.db(), "t1", path, Some(&made)));
        let thread = json!({ "threadId": "t1" });

        let action = json!({ "checkout": thread, "name": "dev", "command": "cat" });
        let action = ask(&t.ctx, by, "actions.create", action).await.unwrap();
        let action = json!({ "checkout": thread, "actionId": action["action"]["id"] });
        let run = ask(&t.ctx, by, "actions.run", action).await.unwrap();
        let run = run["action"]["run"]["terminalId"].as_str().unwrap().into();
        for (terminal, at) in [("there", &thread), ("here", &main)] {
            let shell = json!({ "terminalId": terminal, "checkout": at, "cols": 90, "rows": 20 });
            ask(&t.ctx, by, "terminals.start", shell).await.unwrap();
        }
        let spec = bg_terminals::Spec {
            thread_id: "t1".into(),
            command: crate::pty::PtyCommand::Shell("cat".into()),
            title: None,
            cwd: Path::new(&made).join(".ai-leash"),
            env: Vec::new(),
            origin: bg_terminals::Origin::Tool,
            output_byte_limit: None,
        };
        let agents = bg_terminals::start(&t.ctx, spec).unwrap();
        let all: [String; 4] = [run, "there".into(), agents.id.clone(), "here".into()];
        let running = async || {
            let mut running = Vec::new();
            for id in &all {
                let terminal = json!({ "terminalId": id });
                let mut following = follow(&t.ctx, Caller::Window, "terminal", terminal);
                let (state, _) = following.next().await;
                running.push(state["info"]["status"] == "running");
            }
            running
        };
        assert_eq!(running().await, [true; 4]);

        // The Action's file isn't committed, so git refuses.
        let delete = json!({ "checkout": main, "path": made });
        let refused = ask(&t.ctx, by, "git.delete_worktree", delete).await;
        assert_eq!(refused.unwrap_err().code, ErrorCode::Failed);
        assert_eq!(running().await, [true; 4]);

        let runs = state.runs.all();
        let forced = json!({ "checkout": main, "path": made, "isForced": true });
        ask(&t.ctx, by, "git.delete_worktree", forced)
            .await
            .unwrap();
        assert!(!Path::new(&made).exists());
        assert!(runs.iter().all(|run| run.lock().unwrap().process_ended));
        assert!(agents.has_exited() && agents.is_quiet());
        // Only the main checkout's is still in a pty.
        assert_eq!(state.ptys.lock().unwrap().len(), 1);
        assert!(state.runs.all().is_empty());
        for (terminal, status) in [("there", "exited"), ("here", "running")] {
            let terminal = json!({ "terminalId": terminal });
            let mut following = follow(&t.ctx, Caller::Window, "terminal", terminal);
            let (state, _) = following.next().await;
            assert_eq!(state["info"]["status"], status);
        }
    }

    fn resolve_thread(state: &AppState, thread_id: &str) -> PathBuf {
        let at = CheckoutRef {
            thread_id: Some(thread_id.into()),
            ..Default::default()
        };
        resolve(state, &at).unwrap().cwd
    }

    #[test]
    fn only_a_worktree_that_git_lists_is_a_project_s() {
        let t = test_context();
        let root = temp_repo();
        let id = db::ensure_project(t.ctx.db(), root.to_str().unwrap());
        let resolve = |path: &Path| {
            let at = CheckoutRef {
                project_id: Some(id.clone()),
                worktree_path: Some(path.display().to_string()),
                ..Default::default()
            };
            resolve(&t.ctx.state, &at).map(|root| root.cwd)
        };
        let worktree = root.with_file_name("wt");
        let made = worktree.to_str().unwrap();
        assert!(resolve(&worktree).is_err());
        git(&root, &["worktree", "add", "-q", "-b", "wt", made]);
        assert_eq!(resolve(&worktree).unwrap(), worktree);
        assert_eq!(resolve(&root).unwrap(), root);
        for other in [root.parent().unwrap(), &root.join(".git")] {
            assert_eq!(resolve(other).unwrap_err().code, ErrorCode::NotFound);
        }
        // Git forgot it. A thread that runs there still does.
        std::fs::remove_dir_all(root.join(".git/worktrees")).unwrap();
        assert_eq!(resolve(&worktree).unwrap_err().code, ErrorCode::NotFound);
        let path = root.to_str().unwrap();
        assert!(db::create_thread(t.ctx.db(), "t1", path, Some(made)));
        assert_eq!(resolve(&worktree).unwrap(), worktree);
    }

    #[test]
    fn a_worktree_of_no_project_is_nowhere() {
        let t = test_context();
        let at = CheckoutRef {
            worktree_path: Some("/tmp".into()),
            ..Default::default()
        };
        let refused = resolve(&t.ctx.state, &at).err().unwrap();
        assert_eq!(refused.code, ErrorCode::InvalidParams);
    }
}
