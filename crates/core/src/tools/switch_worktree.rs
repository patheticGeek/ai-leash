//! `switch_worktree`: moves this thread to another checkout of its project
//! while it works: a worktree there is, the main checkout, or a new worktree on
//! a branch. Offered natively and over the MCP bridge, to plain threads and
//! tasks' threads. Called with neither, it lists the worktrees.
//!
//! What's saved and told is `thread::worktree::move_to`. AI Leash's own tools
//! look the checkout up as they're called, so they work in the new one at once,
//! and the native loop reads its instructions anew before each request. An ACP
//! session has one working folder: the agent stays in the old one for the rest
//! of its turn, and its session is taken up again in the new one with the next.

use super::request_permission;
use crate::app_context::AppContext;
use crate::commands;
use crate::db;
use crate::git;
use crate::state::blocking;
use crate::thread::worktree::{self, Place, Worktrees, MAIN_CHECKOUT};
use crate::thread_context::{BackendKind, ThreadContext, ThreadKind};
use serde_json::{json, Value};
use std::path::Path;

pub fn switch_worktree_def() -> Value {
    json!({
        "name": "switch_worktree",
        "description": "Move this thread to another git checkout of its project, so you can work on another branch without disturbing the one you're on. Pass `worktree` for one that exists, or `branch` for a new worktree on that branch. Call it with neither to list the worktrees and who works in each. The user's window (branch, diff, files) follows, and so do AI Leash's own tools at once; the result says where your other tools run. Uncommitted changes stay in the checkout you leave. A new worktree is removed once the thread is done, if you still work there. If you leave one that nothing else removes, the thread is marked as having something to clean up (`set_needs_cleanup`).",
        "parameters": {
            "type": "object",
            "properties": {
                "worktree": {
                    "type": "string",
                    "description": "A worktree of this project, by its path, its folder's name or its branch; \"main checkout\" for the project's own folder."
                },
                "branch": {
                    "type": "string",
                    "description": "Instead of `worktree`: the branch to make a new worktree for. An existing branch is checked out there, any other is made. If a worktree is on it already, you're moved to that one."
                },
                "base": {
                    "type": "string",
                    "description": "What a new `branch` starts at, a branch or commit. Default: what the main checkout is on."
                }
            },
            "required": []
        }
    })
}

/// Where to go, as it was asked for.
#[derive(Debug, PartialEq)]
enum Request {
    List,
    Existing(String),
    Branch {
        branch: String,
        base: Option<String>,
    },
}

fn request(args: &Value) -> Result<Request, String> {
    let text = |name: &str| {
        let value = args.get(name).and_then(Value::as_str).map(str::trim);
        value.filter(|text| !text.is_empty()).map(str::to_string)
    };
    match (text("worktree"), text("branch"), text("base")) {
        (Some(_), Some(_), _) => {
            Err("Pass either `worktree`, for one that exists, or `branch`, for a new one.".into())
        }
        (None, Some(branch), base) => Ok(Request::Branch { branch, base }),
        (_, None, Some(_)) => {
            Err("`base` is where a new `branch` starts, so pass that too.".into())
        }
        (Some(worktree), None, None) => Ok(Request::Existing(worktree)),
        (None, None, None) => Ok(Request::List),
    }
}

/// Why `thread` stays where it is, or `None` if it may move.
pub(crate) fn refusal(thread: &ThreadContext) -> Option<String> {
    if thread.can_switch_worktree() {
        return None;
    }
    Some(match thread.kind {
        ThreadKind::SubAgent { .. } => "A sub-agent works where it was started. Run commands in another worktree by its path, or tell the thread that spawned you to start one there.".into(),
        _ if !thread.has_project() => super::needs_project("worktrees"),
        ThreadKind::Side { .. } => "A side thread works where its main thread does, and moves along with it.".into(),
        _ => "The project thread works in the project's main checkout. Start a task for work on another branch: it gets a worktree of its own.".into(),
    })
}

pub(crate) async fn switch_worktree(
    ctx: &AppContext,
    caller: BackendKind,
    thread_id: &str,
    args: &Value,
) -> Result<String, String> {
    let thread = ThreadContext::load(ctx.db(), thread_id, Path::new(""), caller);
    if let Some(why) = refusal(&thread) {
        return Err(why);
    }
    let request = request(args)?;
    let title = match &request {
        Request::List => None,
        Request::Existing(worktree) => Some(format!("Switch to worktree `{worktree}`")),
        Request::Branch { branch, .. } => Some(format!("Switch to a worktree on `{branch}`")),
    };
    if let Some(title) = title {
        let detail = match &request {
            Request::Branch {
                base: Some(base), ..
            } => format!("Starts at {base}"),
            _ => String::new(),
        };
        let kind = super::PermissionKind::Edit;
        if !request_permission(ctx, caller, thread_id, kind, false, title, detail).await {
            return Ok("The user denied permission to switch worktrees.".into());
        }
    }
    let (ctx, id) = (ctx.clone(), thread_id.to_string());
    blocking(move || switch(&ctx, caller, &id, request)).await
}

fn switch(
    ctx: &AppContext,
    caller: BackendKind,
    thread_id: &str,
    request: Request,
) -> Result<String, String> {
    let state = &ctx.state;
    let root = commands::get_thread_root(state, thread_id)?;
    let worktrees = Worktrees::of(&root.project_root)?;
    let list = || worktrees.describe(state, thread_id, &root.cwd);
    let (place, is_new) = match request {
        Request::List => return Ok(format!("Worktrees of this project:\n{}", list())),
        Request::Existing(wanted) => {
            let found = worktrees.find(&wanted);
            let place = found.map_err(|why| {
                format!("{why} Pass `branch` to make one. There are:\n{}", list())
            })?;
            (place, false)
        }
        Request::Branch { branch, base } => match worktrees.on_branch(&branch) {
            Some(place) => (place?, false),
            None => (make(&root.project_root, &branch, base.as_deref())?, true),
        },
    };
    let current = worktrees.at(&root.cwd);
    if current.as_ref() == Some(&place) {
        return Ok("This thread works there already.".into());
    }
    worktree::move_to(ctx, thread_id, place.worktree(), is_new)?;
    let folder = place.worktree().unwrap_or(&root.project_root);
    let mut said = match (&place, is_new) {
        (Place::MainCheckout, _) => format!(
            "This thread now works in the project's {MAIN_CHECKOUT}, `{}`, which it shares with the user.",
            folder.display()
        ),
        (_, true) => format!(
            "Made a worktree and moved this thread there: `{}`. It has only what git tracks, so install dependencies again if you need them.",
            folder.display()
        ),
        (_, false) => format!("This thread now works in `{}`.", folder.display()),
    };
    if let Some(branch) = crate::git_heads::branch(state, folder) {
        said.push_str(&format!(" Its branch is `{branch}`."));
    }
    if let Some(users) = worktree::users(state, Some(&place), thread_id) {
        said.push_str(&format!(" Also at work there: {users}."));
    }
    said.push_str("\n\n");
    said.push_str(&match caller {
        BackendKind::Native => "All your tools work there from now on, with paths relative to it. Terminals that were running go on where they started.".to_string(),
        BackendKind::Acp => format!(
            "- **Now:** AI Leash's tools (`shell`, `open_file`, Actions) work in the new checkout, and the user's window shows it.\n\
             - **For the rest of this turn:** your own shell and file tools stay in `{}`. Give them absolute paths in the new checkout, or `cd` there in each command.\n\
             - **From your next turn:** your working folder is the new checkout too, and this conversation goes on.\n\
             - Terminals that were running go on where they started.",
            root.cwd.display()
        ),
    });
    if db::get_thread(&state.db, thread_id).is_some_and(|row| row.needs_cleanup) {
        said.push_str("\n\nThis thread has something to clean up before it's done, such as a worktree it left that nothing else removes. Call `set_needs_cleanup` with false once nothing is left that has to go; the worktree you work in may stay if it holds work.");
    }
    Ok(said)
}

fn make(project_root: &Path, branch: &str, base: Option<&str>) -> Result<Place, String> {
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
    Ok(Place::Worktree(path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::{test_context, TestContext};
    use crate::backend::Backend;
    use crate::host::Caller;
    use crate::test_support::{ask, git, temp_repo};
    use crate::thread;
    use crate::thread::live::tests::{call_with, model, text};
    use crate::tools::PermissionLevel;
    use std::path::PathBuf;

    /// A project with threads, each in its own way.
    struct Project {
        t: TestContext,
        root: PathBuf,
    }

    impl Project {
        fn new() -> Self {
            let (t, root) = (test_context(), temp_repo());
            let project = root.to_str().unwrap().to_string();
            db::add_projects(t.ctx.db(), std::slice::from_ref(&project));
            Self { t, root }
        }

        fn thread(&self, id: &str, worktree: Option<&Path>) {
            let worktree = worktree.map(|path| path.to_str().unwrap());
            let root = self.root.to_str().unwrap();
            assert!(db::create_thread(self.t.ctx.db(), id, root, worktree));
        }

        /// The thread of a task, in a worktree of its own.
        fn task(&self, id: &str) -> (String, PathBuf) {
            let worktree = git::create_task_worktree(&self.root, &format!("task/{id}")).unwrap();
            self.thread(id, Some(&worktree));
            let new = db::NewTask {
                title: format!("The task of {id}"),
                ..Default::default()
            };
            let task = db::create_task(self.t.ctx.db(), self.root.to_str().unwrap(), new).unwrap();
            db::set_task_thread(self.t.ctx.db(), &task.id, Some(id), false);
            (task.id, worktree)
        }

        async fn switch(&self, id: &str, args: Value) -> Result<String, String> {
            switch_worktree(&self.t.ctx, BackendKind::Acp, id, &args).await
        }

        fn cwd(&self, id: &str) -> PathBuf {
            commands::get_thread_cwd(&self.t.ctx.state, id).unwrap()
        }

        fn needs_cleanup(&self, id: &str) -> bool {
            db::get_thread(self.t.ctx.db(), id).unwrap().needs_cleanup
        }

        /// Finishes a task, and says what that asked about, if anything.
        async fn finish(&self, task: &str) -> Value {
            let params = json!({ "taskId": task });
            let by = &Caller::Window;
            let asked = ask(&self.t.ctx, by, "board.finish_task", params).await;
            asked.unwrap()["confirmation"].clone()
        }
    }

    #[tokio::test]
    async fn a_thread_moves_by_branch_folder_path_and_back() {
        let p = Project::new();
        let (_, other) = p.task("other");
        p.thread("t", None);
        db::ensure_side_thread(p.t.ctx.db(), "side", "t").unwrap();
        let listed = p.switch("t", json!({})).await.unwrap();
        assert!(
            listed.contains("the main checkout, where this thread works"),
            "{listed}"
        );
        assert!(listed.contains("used by the thread of Task 1"), "{listed}");

        let folder = other.file_name().unwrap().to_str().unwrap();
        for name in ["task/other", folder, other.to_str().unwrap()] {
            let said = p.switch("t", json!({ "worktree": name })).await.unwrap();
            assert!(said.contains("Its branch is `task/other`"), "{said}");
            assert!(
                said.contains("Also at work there: the thread of Task 1"),
                "{said}"
            );
            assert_eq!(p.cwd("t"), other);
            // A side thread shares the checkout.
            assert_eq!(p.cwd("side"), other);
            let again = p.switch("t", json!({ "worktree": name })).await.unwrap();
            assert!(again.contains("already"), "{again}");
            let row = db::get_thread(p.t.ctx.db(), "t").unwrap();
            assert_eq!(row.worktree_path.as_deref(), other.to_str());
            let back = json!({ "worktree": "main checkout" });
            p.switch("t", back).await.unwrap();
            assert_eq!(p.cwd("t"), p.root);
        }
        // It only looked around: nothing is its to clean up.
        assert!(!p.needs_cleanup("t") && !p.needs_cleanup("other"));
    }

    #[tokio::test]
    async fn only_worktrees_of_the_project_and_sound_branches_will_do() {
        let p = Project::new();
        p.thread("t", None);
        let elsewhere = temp_repo();
        for (args, why) in [
            (
                json!({ "worktree": elsewhere }),
                "No worktree of this project",
            ),
            (json!({ "worktree": "/" }), "No worktree of this project"),
            (json!({ "worktree": "a", "branch": "b" }), "Pass either"),
            (json!({ "base": "main" }), "pass that too"),
            (json!({ "branch": "-x" }), "can't be called"),
            (json!({ "branch": "a..b" }), "can't be called"),
            (
                json!({ "branch": "new", "base": "--detach" }),
                "to start at",
            ),
        ] {
            let said = p.switch("t", args.clone()).await.unwrap_err();
            assert!(said.contains(why), "{args}: {said}");
        }
        git(&p.root, &["branch", "there"]);
        let args = json!({ "branch": "there", "base": "main" });
        let said = p.switch("t", args).await.unwrap_err();
        assert!(said.contains("already"), "{said}");
        assert_eq!(p.cwd("t"), p.root);

        let args = json!({ "branch": "there" });
        p.switch("t", args.clone()).await.unwrap();
        let made = p.cwd("t");
        assert_eq!(git(&made, &["branch", "--show-current"]).trim(), "there");
        // Again from elsewhere: it isn't made twice.
        p.switch("t", json!({ "worktree": "main checkout" }))
            .await
            .unwrap();
        p.switch("t", args).await.unwrap();
        assert_eq!(p.cwd("t"), made);
    }

    #[tokio::test]
    async fn threads_that_have_no_checkout_of_their_own_stay() {
        let p = Project::new();
        let db = p.t.ctx.db();
        p.thread("t", None);
        db::record_sub_agent_started(db, "sub", "t", "look", "m", None);
        db::ensure_side_thread(db, "side", "t").unwrap();
        let board = db::ensure_project_thread(db, p.root.to_str().unwrap());
        assert!(db::create_thread(db, "loose", "", None));
        for (id, why) in [
            ("sub", "A sub-agent works where it was started"),
            ("side", "where its main thread does"),
            (&board, "The project thread"),
            ("loose", "isn't in a project"),
        ] {
            let said = p.switch(id, json!({ "branch": "x" })).await.unwrap_err();
            assert!(said.contains(why), "{id}: {said}");
        }
    }

    /// An ACP agent's turn goes on where it is, while AI Leash's own tools work
    /// in the new checkout. Its session is what the next turn takes up again.
    #[tokio::test]
    async fn an_acp_agents_turn_goes_on_and_the_next_starts_there() {
        let p = Project::new();
        let state = &p.t.ctx.state;
        p.thread("t", None);
        let session = db::AgentSessionId::new("session");
        db::set_acp_agent_session_id(&state.db, "t", "agent", &session);
        thread::turn_started(&p.t.ctx, "t", false);
        let said = p.switch("t", json!({ "branch": "fix" })).await.unwrap();
        let old = format!("stay in `{}`", p.root.display());
        for part in ["**Now:**", &old, "**From your next turn:**"] {
            assert!(said.contains(part), "{said}");
        }
        let made = p.cwd("t");
        assert_ne!(made, p.root);
        let waits = || state.reconnect_after_turn.lock().unwrap().contains("t");
        assert!(waits() && thread::is_generating(state, "t"));

        let outcome = ai_leash_protocol::transcript::TurnOutcome::Done;
        thread::turn_ended(&p.t.ctx, "t", outcome, None);
        assert!(!waits());
        let saved = db::get_acp_agent_session_id(&state.db, "t", "agent");
        assert_eq!(saved.unwrap().as_str(), session.as_str());
        // As after a restart.
        state.thread_roots.lock().unwrap().clear();
        assert_eq!(p.cwd("t"), made);
    }

    #[tokio::test]
    async fn the_native_agent_works_there_within_the_same_turn() {
        let p = Project::new();
        let ctx = &p.t.ctx;
        p.thread("t", None);
        let level = PermissionLevel::FullAccess;
        db::set_thread_permission_mode(ctx.db(), "t", p.root.to_str().unwrap(), level.id());
        let native = model(vec![
            (
                200,
                vec![call_with("switch_worktree", json!({ "branch": "fix" }))],
            ),
            (
                200,
                vec![call_with(
                    "write_file",
                    json!({ "path": "new.txt", "content": "here" }),
                )],
            ),
            (200, vec![text("Done")]),
        ])
        .await;
        let sent = native.send(ctx, "t", "Go".into(), vec![], &[]);
        sent.await.unwrap();
        let made = p.cwd("t");
        assert_ne!(made, p.root);
        assert_eq!(
            std::fs::read_to_string(made.join("new.txt")).unwrap(),
            "here"
        );
        assert!(!p.root.join("new.txt").exists());
        let messages = db::load_messages(&ctx.state.db, "t");
        assert!(messages
            .iter()
            .any(|m| m.content.contains("All your tools work there from now on")));
    }

    #[tokio::test]
    async fn a_new_worktree_goes_with_its_thread_unless_that_left_it() {
        let p = Project::new();
        let (db, by) = (p.t.ctx.db(), &Caller::Window);
        let done = |id: &str| json!({ "threadId": id, "isDone": true });
        for id in ["stays", "leaves"] {
            p.thread(id, None);
            let said = p.switch(id, json!({ "branch": id })).await.unwrap();
            assert!(!said.contains("something to clean up"), "{said}");
            assert!(!p.needs_cleanup(id));
        }
        let (own, left) = (p.cwd("stays"), p.cwd("leaves"));
        let back = json!({ "worktree": "main checkout" });
        let said = p.switch("leaves", back).await.unwrap();
        assert!(said.contains("something to clean up"), "{said}");
        assert!(p.needs_cleanup("leaves"));
        for id in ["stays", "leaves"] {
            let params = done(id);
            ask(&p.t.ctx, by, "threads.set_done", params).await.unwrap();
            assert!(db::get_thread(db, id).unwrap().done);
        }
        assert!(!own.exists() && left.is_dir());
    }

    #[tokio::test]
    async fn finishing_after_a_switch_leaves_a_shared_worktree() {
        let p = Project::new();
        let (first, _) = p.task("first");
        let (second, others) = p.task("second");
        p.switch("first", json!({ "worktree": "task/second" }))
            .await
            .unwrap();
        // The one it left is nobody's else to remove.
        assert!(p.needs_cleanup("first") && !p.needs_cleanup("second"));
        // What's uncommitted there isn't lost, so it isn't asked about.
        std::fs::write(others.join("a.txt"), "a").unwrap();
        let asked = p.finish(&first).await;
        assert_eq!(asked["threadsToCleanUp"], json!(["first"]));
        assert_eq!(asked["uncommitted"], json!([]));

        db::set_needs_cleanup(p.t.ctx.db(), "first", false);
        assert!(p.finish(&first).await.is_null());
        assert!(others.is_dir());
        // It goes with the task it was made for.
        let asked = p.finish(&second).await;
        assert_eq!(asked["uncommitted"], json!(["?? a.txt"]));
        std::fs::remove_file(others.join("a.txt")).unwrap();
        assert!(p.finish(&second).await.is_null());
        assert!(!others.exists());
    }

    #[tokio::test]
    async fn a_worktree_goes_to_who_works_there_yet() {
        let p = Project::new();
        let (first, shared) = p.task("first");
        let (second, _) = p.task("second");
        p.thread("plain", None);
        let to_first = json!({ "worktree": "task/first" });
        p.switch("second", to_first.clone()).await.unwrap();
        // It cleaned up the one it left.
        db::set_needs_cleanup(p.t.ctx.db(), "second", false);
        // Finished together, it's lost with the last of them.
        std::fs::write(shared.join("a.txt"), "a").unwrap();
        let both = json!({ "taskIds": [first, second] });
        let by = &Caller::Window;
        let asked = ask(&p.t.ctx, by, "board.check_finish", both).await.unwrap();
        let asked = asked["confirmations"].as_array().unwrap();
        assert_eq!(asked.len(), 1);
        assert_eq!(asked[0]["uncommitted"], json!(["?? a.txt"]));
        std::fs::remove_file(shared.join("a.txt")).unwrap();

        assert!(p.finish(&first).await.is_null());
        assert!(shared.is_dir());
        p.switch("plain", to_first).await.unwrap();
        assert!(p.finish(&second).await.is_null());
        // It goes with the thread that's there yet.
        assert!(shared.is_dir() && !p.needs_cleanup("plain"));
        let done = json!({ "threadId": "plain", "isDone": true });
        ask(&p.t.ctx, by, "threads.set_done", done).await.unwrap();
        assert!(!shared.exists());
    }

    #[tokio::test]
    async fn finishing_leaves_a_worktree_a_sub_agent_of_another_thread_works_in() {
        let p = Project::new();
        let (state, db) = (&p.t.ctx.state, p.t.ctx.db());
        let (task, shared) = p.task("first");
        let (next, theirs) = p.task("second");
        p.thread("plain", None);
        for (sub, folder) in [("runs", &shared), ("is over", &theirs)] {
            db::record_sub_agent_started(db, sub, "plain", "look", "m", None);
            db::set_sub_agent_checkout(db, sub, folder.to_str().unwrap());
        }
        let _link = commands::SubAgentLink::new(state, "plain", "runs");
        assert!(p.finish(&task).await.is_null());
        assert!(shared.is_dir());
        assert!(p.needs_cleanup("plain"));
        // One that's over has no more to do there.
        assert!(p.finish(&next).await.is_null());
        assert!(!theirs.exists());
    }

    #[tokio::test]
    async fn a_tasks_new_worktree_goes_with_it_and_the_one_it_left_doesnt() {
        let p = Project::new();
        let (task, own) = p.task("t");
        p.switch("t", json!({ "branch": "more" })).await.unwrap();
        let more = p.cwd("t");
        assert!(p.needs_cleanup("t"));
        db::set_needs_cleanup(p.t.ctx.db(), "t", false);
        assert!(p.finish(&task).await.is_null());
        assert!(own.is_dir() && !more.exists());
    }
}
