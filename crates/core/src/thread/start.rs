//! Starting a thread: its row, the checkout it keeps, and its first message.
//! From there on it's a thread like any other, whose messages go the same way.

use super::actions::{check_new_id, create, gone, thread_with, whole_pick, WRITABLE};
use super::composer::{self, check_client_id, Picked};
use super::{list, live, selection};
use crate::app_context::AppContext;
use crate::attachments;
use crate::checkouts;
use crate::db;
use crate::git;
use crate::host::{blocking, Answer, Caller, Handle};
use crate::state::{AppState, ThreadRoot};
use ai_leash_protocol::checkouts::CheckoutRef;
use ai_leash_protocol::composer::*;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::threads::{Thread, ThreadResult};
use std::path::Path;

const TAKEN: &str = "Another thread has that id.";

/// What `threads.start` asks for, once it's known that it can be done.
struct Checked {
    root: ThreadRoot,
    picked: Picked,
}

fn has_message(p: &StartThreadParams) -> bool {
    let text = p.text.as_deref().unwrap_or_default();
    !text.trim().is_empty() || !p.attachments.is_empty()
}

/// All that can be wrong is found before there's anything to undo.
fn check(ctx: &AppContext, p: &StartThreadParams) -> Answer<Checked> {
    let state = &ctx.state;
    let invalid = |message: &str| Err(HostError::invalid_params(message));
    if p.new_worktree.is_some() && (p.project_id.is_none() || p.worktree_path.is_some()) {
        return invalid("A new worktree is one of a project's.");
    }
    if p.command.is_some() && has_message(p) {
        return invalid("A thread starts with a message or a command, not both.");
    }
    let at = CheckoutRef {
        thread_id: None,
        project_id: p.project_id.clone(),
        worktree_path: p.worktree_path.clone(),
    };
    let root = checkouts::resolve(state, &at)?;
    let pick = p.pick.clone().unwrap_or_default();
    if let Some(permission) = pick.permission {
        list::level(permission)
            .ok_or_else(|| HostError::invalid_params("There's no such permission."))?;
    }
    let selection = selection::for_new(state, p.project_id.as_deref(), pick);
    let picked = Picked::new(ctx, selection, None);
    if has_message(p) {
        check_client_id(p.client_id.as_deref().unwrap_or_default())?;
        if let Some(why) = picked.blocked(state) {
            return Err(why.into());
        }
        attachments::load_all(&attachments::root(&ctx.paths), &p.attachments)?;
    }
    Ok(Checked { root, picked })
}

/// The worktree a thread is to work in, made just now.
pub(super) struct Made<'a> {
    pub state: &'a AppState,
    pub root: &'a Path,
    pub path: String,
    /// Made with it.
    pub branch: Option<String>,
}

impl Made<'_> {
    pub fn undo(self) {
        let path = Path::new(&self.path);
        let _ = git::remove_worktree(self.state, self.root, path, true);
        if let Some(branch) = self.branch {
            // Nothing was done on it.
            let _ = git::delete_branch(self.root, &branch, true);
        }
    }
}

fn find(state: &AppState, id: &str) -> Answer<Option<Thread>> {
    if db::is_deleted(&state.db, id) {
        return Err(gone());
    }
    if db::get_thread(&state.db, id).is_none() {
        return Ok(None);
    }
    let row = thread_with(state, id, WRITABLE, TAKEN)?;
    Ok(Some(list::thread(state, row)))
}

fn start(ctx: &AppContext, p: StartThreadParams) -> Answer<(Thread, StartThreadParams)> {
    let state = &ctx.state;
    let id = &p.thread_id;
    check_new_id(id)?;
    if let Some(thread) = find(state, id)? {
        // It's been told what to run, too.
        return Ok((thread, StartThreadParams::default()));
    }
    let Checked { mut root, picked } = check(ctx, &p)?;
    let project = root.project_root.clone();
    let made = match &p.new_worktree {
        None => None,
        Some(NewWorktree { branch, base }) => {
            let path = git::add_worktree(&project, branch, base.as_deref())?;
            root.cwd = path.clone();
            Some(Made {
                state,
                root: &project,
                path: path.to_string_lossy().into_owned(),
                branch: base.as_ref().map(|_| branch.clone()),
            })
        }
    };
    let permission = p.pick.as_ref().and_then(|pick| pick.permission);
    let pick = whole_pick(id, picked.selection.pick(permission));
    if let Err(why) = create(ctx, id, root, pick) {
        if let Some(made) = made {
            made.undo();
        }
        return Err(why);
    }
    // One that was there already isn't the thread's own.
    db::set_borrows_worktree(&state.db, id, p.worktree_path.is_some());
    let thread = find(state, id)?.ok_or_else(gone)?;
    Ok((thread, p))
}

impl Handle for ThreadsStart {
    async fn handle(ctx: &AppContext, _: &Caller, p: StartThreadParams) -> Answer<ThreadResult> {
        // One at a time, so that one that's asked for twice finds itself.
        let _starting = ctx.state.starting_thread.lock().await;
        let task_ctx = ctx.clone();
        let (thread, p) = blocking(move || start(&task_ctx, p)).await?;
        if has_message(&p) {
            let message = SendParams {
                comment_ids: vec![],
                thread_id: p.thread_id,
                client_id: p.client_id.unwrap_or_default(),
                text: p.text.unwrap_or_default(),
                attachments: p.attachments,
            };
            let task_ctx = ctx.clone();
            let sent = blocking(move || {
                // What could hinder it was looked for above. If something does
                // after all, the thread says so.
                let id = message.thread_id.clone();
                if let Err(why) = composer::send(&task_ctx, message) {
                    live::failed(&task_ctx.state, &id, why.message);
                }
                Ok(())
            });
            sent.await?;
        } else if let Some(command) = p.command {
            let task_ctx = ctx.clone();
            let thread_id = p.thread_id;
            // Its output comes to the thread, however long it takes.
            ctx.spawn(async move {
                let command = RunCommandParams {
                    thread_id: thread_id.clone(),
                    command,
                };
                if let Err(why) = composer::run_command(&task_ctx, command).await {
                    live::failed(&task_ctx.state, &thread_id, why.message);
                }
            });
        }
        Ok(ThreadResult { thread })
    }
}

#[cfg(test)]
mod tests {
    use super::super::composer::tests::{agents, ask, id, is_idle, said, wait_until};
    use crate::app_context::tests::{test_context, TestContext};
    use crate::db;
    use ai_leash_protocol::envelope::ErrorCode;
    use serde_json::{json, Value};
    use std::path::Path;
    use std::process::Command;

    fn git(root: &Path, args: &[&str]) -> String {
        let out = Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com"])
            .args(["-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(root)
            .output()
            .unwrap();
        assert!(out.status.success(), "{args:?}");
        String::from_utf8(out.stdout).unwrap()
    }

    /// A project with a commit on `main`: its folder and its id.
    fn project(t: &TestContext) -> (std::path::PathBuf, String) {
        let root = crate::test_support::scratch_dir().join(format!("start-{}/shop", id()));
        std::fs::create_dir_all(&root).unwrap();
        let root = root.canonicalize().unwrap();
        git(&root, &["init", "-q", "-b", "main"]);
        git(&root, &["commit", "-q", "--allow-empty", "-m", "first"]);
        let path = root.to_str().unwrap().to_string();
        db::add_projects(t.ctx.db(), std::slice::from_ref(&path));
        let id = db::ensure_project(t.ctx.db(), &path);
        (root, id)
    }

    #[tokio::test]
    async fn a_thread_starts_with_its_first_message_once() {
        let t = test_context();
        agents(&t.ctx.state);
        let new = id();
        let params = json!({
            "threadId": new,
            "clientId": id(),
            "text": "Fix the build",
            "pick": { "agent": "local", "model": "gemma" },
        });
        for _ in 0..2 {
            let made = ask(&t, "threads.start", params.clone()).await.unwrap();
            let pick = &made["thread"]["pick"];
            assert_eq!(pick, &json!({ "agent": "local", "model": "gemma" }));
        }
        wait_until(|| !said(&t, &new).is_empty() && is_idle(&t, &new)).await;
        assert_eq!(said(&t, &new), ["Fix the build"]);
    }

    #[tokio::test]
    async fn a_worktree_that_was_made_for_a_thread_goes_once_its_done() {
        let t = test_context();
        let db = t.ctx.db();
        agents(&t.ctx.state);
        let (_, project_id) = project(&t);
        let start = |place: Value| {
            let mut params = json!({ "threadId": id(), "projectId": project_id });
            let place = place.as_object().unwrap().clone();
            params.as_object_mut().unwrap().extend(place);
            params
        };
        let done = |thread: &str, more: Value| {
            let mut params = json!({
                "threadId": thread, "isDone": true,
                "confirmedCleanup": false, "confirmedLoss": false,
            });
            let more = more.as_object().unwrap().clone();
            params.as_object_mut().unwrap().extend(more);
            params
        };
        let is_done = |thread: &str| db::get_thread(db, thread).unwrap().done;
        let made = |branch: &str| json!({ "newWorktree": { "branch": branch, "base": "main" } });
        let mut threads = Vec::new();
        for branch in ["one", "two", "three"] {
            let params = start(made(branch));
            let thread = ask(&t, "threads.start", params).await.unwrap()["thread"].clone();
            let path = thread["worktreePath"].as_str().unwrap().to_string();
            threads.push((thread["id"].as_str().unwrap().to_string(), path));
        }
        let [(one, first), (two, second), (three, third)] = &threads[..] else {
            panic!()
        };
        let changed = json!({ "outcome": "changed" });

        // Another thread that picked it keeps it there, and has it from then on.
        let guest = start(json!({ "worktreePath": first }));
        let guest = ask(&t, "threads.start", guest).await.unwrap()["thread"].clone();
        let guest = guest["id"].as_str().unwrap();
        let said = ask(&t, "threads.set_done", done(one, json!({}))).await;
        assert_eq!(said.unwrap(), changed);
        assert!(is_done(one) && Path::new(first).is_dir());
        let said = ask(&t, "threads.set_done", done(guest, json!({}))).await;
        assert_eq!(said.unwrap(), changed);
        assert!(is_done(guest) && !Path::new(first).exists());

        // Not over work that's nowhere else, unless that's agreed to.
        std::fs::write(Path::new(second).join("a.txt"), "a").unwrap();
        db::set_needs_cleanup(db, two, true);
        let said = ask(&t, "threads.set_done", done(two, json!({}))).await;
        let loses = json!({
            "outcome": "loses_work", "uncommitted": ["?? a.txt"],
            "unmergedCommits": [], "needsCleanup": true,
        });
        assert_eq!(said.unwrap(), loses);
        assert!(!is_done(two) && Path::new(second).is_dir());
        let agreed = json!({ "confirmedCleanup": true, "confirmedLoss": true });
        let said = ask(&t, "threads.set_done", done(two, agreed)).await;
        assert_eq!(said.unwrap(), changed);
        assert!(is_done(two) && !Path::new(second).exists());

        // An older client can't ask: it's kept. And one that was there stays.
        std::fs::write(Path::new(third).join("a.txt"), "a").unwrap();
        let old = json!({ "threadId": three, "isDone": true });
        ask(&t, "threads.set_done", old).await.unwrap();
        assert!(is_done(three) && Path::new(third).is_dir());
        std::fs::remove_file(Path::new(third).join("a.txt")).unwrap();
        let guest = start(json!({ "worktreePath": third }));
        let guest = ask(&t, "threads.start", guest).await.unwrap()["thread"].clone();
        let guest = guest["id"].as_str().unwrap();
        ask(&t, "threads.set_done", done(guest, json!({})))
            .await
            .unwrap();
        assert!(is_done(guest) && Path::new(third).is_dir());
    }

    #[tokio::test]
    async fn a_worktree_that_was_picked_goes_if_the_user_says_so() {
        let t = test_context();
        let db = t.ctx.db();
        agents(&t.ctx.state);
        let (root, project_id) = project(&t);
        let start = |branch: &str| {
            let path = root.parent().unwrap().join(branch.replace('/', "-"));
            let path = path.to_str().unwrap().to_string();
            git(&root, &["worktree", "add", "-q", "-b", branch, &path]);
            let new = json!({ "threadId": id(), "projectId": project_id, "worktreePath": path });
            (new["threadId"].as_str().unwrap().to_string(), path, new)
        };
        let done = |thread: &str, picked: Value| {
            let mut params = json!({
                "threadId": thread, "isDone": true,
                "confirmedCleanup": false, "confirmedLoss": false,
            });
            if !picked.is_null() {
                params["pickedWorktree"] = picked;
            }
            params
        };
        let is_done = |thread: &str| db::get_thread(db, thread).unwrap().done;
        let set = |choice: &str| {
            let choice = json!({ "pickedWorktrees": choice });
            ask(&t, "preferences.update", choice)
        };
        let changed = json!({ "outcome": "changed" });

        // Asked at first, and work is still asked about after.
        let (thread, path, new) = start("mine/one");
        ask(&t, "threads.start", new).await.unwrap();
        std::fs::write(Path::new(&path).join("a.txt"), "a").unwrap();
        let said = ask(&t, "threads.set_done", done(&thread, json!("ask"))).await;
        let asks = json!({ "outcome": "asks_worktree", "worktrees": [{ "path": path, "branch": "mine/one" }] });
        assert_eq!(said.unwrap(), asks);
        let said = ask(&t, "threads.set_done", done(&thread, json!("remove"))).await;
        assert_eq!(said.unwrap()["outcome"], "loses_work");
        assert!(!is_done(&thread) && Path::new(&path).is_dir());
        let mut agreed = done(&thread, json!("remove"));
        agreed["confirmedLoss"] = json!(true);
        let said = ask(&t, "threads.set_done", agreed).await.unwrap();
        assert_eq!(said, changed);
        assert!(is_done(&thread) && !Path::new(&path).exists());

        // By what's said, then by what's set. An older client can't ask.
        for (n, (setting, picked, stays)) in [
            ("ask", json!("keep"), true),
            ("ask", json!(null), true),
            ("keep", json!("ask"), true),
            ("remove", json!("keep"), true),
            ("remove", json!("ask"), false),
            ("remove", json!(null), false),
        ]
        .into_iter()
        .enumerate()
        {
            set(setting).await.unwrap();
            let (thread, path, new) = start(&format!("mine/more-{n}"));
            ask(&t, "threads.start", new).await.unwrap();
            let said = ask(&t, "threads.set_done", done(&thread, picked)).await;
            assert_eq!(said.unwrap(), changed);
            assert!(is_done(&thread));
            assert_eq!(Path::new(&path).is_dir(), stays, "{n}");
        }

        // One that others work in, or that's a project itself, isn't removed.
        let (thread, path, new) = start("mine/shared");
        ask(&t, "threads.start", new.clone()).await.unwrap();
        let mut other = new;
        other["threadId"] = json!(id());
        ask(&t, "threads.start", other.clone()).await.unwrap();
        let said = ask(&t, "threads.set_done", done(&thread, json!("ask"))).await;
        assert_eq!(said.unwrap(), changed);
        assert!(Path::new(&path).is_dir());
        db::add_projects(db, std::slice::from_ref(&path));
        let other = other["threadId"].as_str().unwrap();
        let said = ask(&t, "threads.set_done", done(other, json!("remove"))).await;
        assert_eq!(said.unwrap(), changed);
        assert!(is_done(other) && Path::new(&path).is_dir());
    }

    #[tokio::test]
    async fn a_thread_isnt_done_when_its_worktree_cant_be_removed() {
        let t = test_context();
        agents(&t.ctx.state);
        let (root, project_id) = project(&t);
        let new = json!({
            "threadId": id(), "projectId": project_id,
            "newWorktree": { "branch": "one", "base": "main" },
        });
        let thread = ask(&t, "threads.start", new).await.unwrap()["thread"].clone();
        let path = thread["worktreePath"].as_str().unwrap();
        // Git refuses that even by force.
        git(&root, &["worktree", "lock", path]);
        let done = json!({ "threadId": thread["id"], "isDone": true });
        let why = ask(&t, "threads.set_done", done.clone()).await.unwrap_err();
        assert!(why.message.contains("lock"), "{}", why.message);
        let is_done = || {
            let id = thread["id"].as_str().unwrap();
            db::get_thread(t.ctx.db(), id).unwrap().done
        };
        assert!(!is_done() && Path::new(path).is_dir());
        git(&root, &["worktree", "unlock", path]);
        ask(&t, "threads.set_done", done).await.unwrap();
        assert!(is_done() && !Path::new(path).exists());
    }

    #[tokio::test]
    async fn a_thread_starts_in_a_new_worktree_or_not_at_all() {
        let t = test_context();
        let (root, project_id) = project(&t);
        let new = |change: Value| {
            let mut params = json!({
                "threadId": id(),
                "projectId": project_id,
                "newWorktree": { "branch": "fix/build", "base": "main" },
                "clientId": id(),
                "text": "Fix the build",
            });
            let change = change.as_object().unwrap().clone();
            params.as_object_mut().unwrap().extend(change);
            params
        };
        // There's no agent yet.
        let params = new(json!({}));
        assert!(ask(&t, "threads.start", params.clone()).await.is_err());
        let is_there = |id: &Value| db::get_thread(t.ctx.db(), id.as_str().unwrap()).is_some();
        assert!(!is_there(&params["threadId"]));
        assert_eq!(git(&root, &["branch", "--list", "fix/*"]), "");

        agents(&t.ctx.state);
        // The same again, now that it can be done.
        let made = ask(&t, "threads.start", params.clone()).await.unwrap();
        let worktree = made["thread"]["worktreePath"].as_str().unwrap();
        assert!(git(Path::new(worktree), &["branch", "--show-current"]).starts_with("fix/build"));
        let thread_id = params["threadId"].as_str().unwrap();
        let cwd = crate::commands::get_thread_cwd(&t.ctx.state, thread_id).unwrap();
        assert_eq!(cwd.to_str(), Some(worktree));

        // That branch is taken now.
        let params = new(json!({}));
        assert!(ask(&t, "threads.start", params.clone()).await.is_err());
        assert!(!is_there(&params["threadId"]));
        for wrong in [
            json!({ "projectId": null }),
            json!({ "command": "ls" }),
            json!({ "clientId": null }),
        ] {
            let refused = ask(&t, "threads.start", new(wrong)).await.unwrap_err();
            assert_eq!(refused.code, ErrorCode::InvalidParams);
        }
        wait_until(|| !said(&t, thread_id).is_empty() && is_idle(&t, thread_id)).await;
    }

    #[tokio::test]
    async fn a_thread_starts_with_a_command() {
        let t = test_context();
        let new = id();
        let params = json!({ "threadId": new, "command": "echo hello" });
        ask(&t, "threads.start", params).await.unwrap();
        let output = || {
            let messages = db::load_messages(t.ctx.db(), &new);
            messages.last().map(|message| message.content.clone())
        };
        wait_until(|| output().is_some_and(|text| text.contains("hello"))).await;
    }
}
