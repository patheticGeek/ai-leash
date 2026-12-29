//! The user moves a thread to another checkout of its project
//! (`threads.switch_worktree`), as its agent can (`tools::switch_worktree`).
//! `worktree.rs` has what both do.
//!
//! Only between turns: an ACP agent's turn would go on in the folder it left.
//! Meanwhile nothing the user sends can start one (`queue::Claim`). A turn that
//! starts by itself all the same, as for a sub-agent's result, ends where it
//! began, as after an agent's own switch.
//!
//! The agent wasn't there when it happened, so its next turn says so
//! (`moved_note`).

use super::actions::gone;
use super::start::Made;
use super::worktree::{self, Place, Worktrees};
use super::{composer, queue};
use crate::app_context::AppContext;
use crate::checkouts;
use crate::db;
use crate::git;
use crate::git_heads;
use crate::host::{blocking, Answer, Caller, Handle};
use crate::state::AppState;
use crate::thread_context::{BackendKind, ThreadContext, ThreadKind};
use ai_leash_protocol::checkouts::CheckoutRef;
use ai_leash_protocol::composer::NewWorktree;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::registry::ThreadsSwitchWorktree;
use ai_leash_protocol::threads::SwitchWorktreeParams;
use std::path::Path;

const RUNNING: &str = "You can switch worktrees once the agent has finished its turn.";
const SIDE_RUNNING: &str =
    "A side thread is at work in this checkout. You can switch worktrees once it has finished.";

/// Why `thread` stays where it is, for the user.
fn refusal(thread: &ThreadContext) -> Option<&'static str> {
    if thread.can_switch_worktree() {
        return None;
    }
    Some(match thread.kind {
        ThreadKind::SubAgent { .. } => "A sub-agent works where it was started.",
        _ if !thread.has_project() => "This thread isn't in a project, so it has no worktrees.",
        ThreadKind::Side { .. } => {
            "A side thread works where its main thread does, and moves along with it."
        }
        _ => "The project thread always works in the project's main checkout.",
    })
}

fn switch(ctx: &AppContext, p: SwitchWorktreeParams) -> Answer<()> {
    let state = &ctx.state;
    let id = &p.thread_id;
    if p.worktree_path.is_some() && p.new_worktree.is_some() {
        let both = "A thread works in a worktree there is or in a new one, not both.";
        return Err(HostError::invalid_params(both));
    }
    db::get_thread(&state.db, id).ok_or_else(gone)?;
    let thread = ThreadContext::load(&state.db, id, Path::new(""), BackendKind::Native);
    if let Some(why) = refusal(&thread) {
        return Err(why.to_string().into());
    }
    let at = CheckoutRef {
        thread_id: Some(id.clone()),
        ..Default::default()
    };
    let root = checkouts::resolve(state, &at)?;
    let project = &root.project_root;
    let worktrees = Worktrees::of(project)?;

    let busy = |why: &str| HostError::from(why.to_string());
    let mut held = vec![Held::of(ctx, id).ok_or_else(|| busy(RUNNING))?];
    // They move along.
    for side in db::side_threads_of(&state.db, id) {
        held.push(Held::of(ctx, &side).ok_or_else(|| busy(SIDE_RUNNING))?);
    }

    let (place, made) = match &p.new_worktree {
        Some(new) => {
            let made = make(state, project, new)?;
            (Place::Worktree(made.path.clone().into()), Some(made))
        }
        None => {
            let place = match p.worktree_path.as_deref() {
                Some(path) => worktrees.by_path(path)?,
                None => Place::MainCheckout,
            };
            (place, None)
        }
    };
    if made.is_none() && worktrees.at(&root.cwd).as_ref() == Some(&place) {
        return Ok(());
    }
    // One that started by itself while git was at it.
    let is_running = held.iter().any(|it| super::is_generating(state, &it.id));
    let moved = match is_running {
        true => Err(RUNNING.to_string()),
        false => {
            let had_session: Vec<bool> = held
                .iter()
                .map(|it| state.acp_sessions.lock().unwrap().contains_key(&it.id))
                .collect();
            worktree::move_to(ctx, id, place.worktree(), made.is_some()).map(|()| had_session)
        }
    };
    let had_session = match moved {
        Ok(had_session) => had_session,
        Err(why) => {
            if let Some(made) = made {
                made.undo();
            }
            return Err(why.into());
        }
    };
    for (it, had_session) in held.iter().zip(had_session) {
        // The first that it left is where its agent last was.
        let mut moved = state.moved_from.lock().unwrap();
        moved
            .entry(it.id.clone())
            .or_insert_with(|| root.cwd.clone());
        drop(moved);
        if had_session {
            // Whoever has it open would be without the agent's commands. If it
            // can't be, its next message says why.
            let _ = composer::connect(ctx, &it.id);
        }
    }
    Ok(())
}

/// A thread that no turn of the user's starts in until this is dropped.
struct Held {
    ctx: AppContext,
    id: String,
    claim: Option<queue::Claim>,
    /// What was queued already. It waits for the same as before.
    queued: Vec<i64>,
}

impl Held {
    /// `None`: a turn runs there, or something else that none may come between.
    fn of(ctx: &AppContext, id: &str) -> Option<Self> {
        let claim = queue::Claim::of(ctx, id)?;
        Some(Self {
            ctx: ctx.clone(),
            id: id.into(),
            claim: Some(claim),
            queued: queued(&ctx.state, id),
        })
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        self.claim = None;
        // What was sent meanwhile goes now: no turn ends that would send it.
        let is_new = |id: &i64| !self.queued.contains(id);
        if queued(&self.ctx.state, &self.id).iter().any(is_new) {
            queue::drain(&self.ctx, &self.id);
        }
    }
}

fn queued(state: &AppState, id: &str) -> Vec<i64> {
    let queue = db::list_queued_messages(&state.db, id).into_iter();
    queue.map(|message| message.id).collect()
}

/// Makes the worktree that's asked for. `worktree::make` would also make a
/// branch that the user thinks is there.
fn make<'a>(state: &'a AppState, project: &'a Path, new: &NewWorktree) -> Answer<Made<'a>> {
    let branch = new.branch.trim();
    let base = new.base.as_deref();
    match (git::has_branch(project, branch), base) {
        (true, Some(_)) => {
            return Err(format!("There's a branch “{branch}” already.").into());
        }
        (false, None) => {
            let gone = format!("There's no branch “{branch}” any more.");
            return Err(HostError::not_found(gone));
        }
        _ => {}
    }
    let path = worktree::make(project, branch, base)?;
    Ok(Made {
        state,
        root: project,
        path: path.to_string_lossy().into_owned(),
        branch: base.map(|_| branch.to_string()),
    })
}

/// What `thread_id`'s agent has to know at the start of its turn, once: that the
/// user moved the thread since its last one. Nothing if they moved it back.
pub(crate) fn moved_note(state: &AppState, thread_id: &str) -> Option<String> {
    let left = state.moved_from.lock().unwrap().remove(thread_id)?;
    let root = crate::commands::get_thread_root(state, thread_id).ok()?;
    if worktree::is_same(&left, &root.cwd) {
        return None;
    }
    let what = match worktree::is_same(&root.cwd, &root.project_root) {
        true => "the project's main checkout",
        false => "a worktree of the project",
    };
    let branch = git_heads::branch(state, &root.cwd);
    let branch = branch.map(|name| format!(", on branch `{name}`"));
    Some(format!(
        "[AI Leash: since your last turn the user moved this thread from `{}` to `{}`, {what}{}. Work there from now on, also where paths from before are in the old folder. What wasn't committed stayed there.]",
        left.display(),
        root.cwd.display(),
        branch.unwrap_or_default(),
    ))
}

/// `prompt` for an ACP agent, behind that note if there is one.
pub(crate) fn with_moved_note(state: &AppState, thread_id: &str, prompt: String) -> String {
    match moved_note(state, thread_id) {
        Some(note) => format!("{note}\n\n{prompt}"),
        None => prompt,
    }
}

impl Handle for ThreadsSwitchWorktree {
    async fn handle(ctx: &AppContext, _: &Caller, p: SwitchWorktreeParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            switch(&ctx, p)?;
            Ok(Empty {})
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::acp::rate_limit::tests::connected;
    use crate::app_context::tests::{test_context, TestContext};
    use crate::backend::Backend;
    use crate::db::NewQueuedMessage;
    use crate::test_support::{ask, git, temp_repo};
    use crate::thread::live::tests::{model, text};
    use ai_leash_protocol::transcript::TurnOutcome;
    use serde_json::{json, Value};
    use std::path::PathBuf;

    const METHOD: &str = "threads.switch_worktree";

    /// A project with the thread "t" in its main checkout, and a worktree on
    /// the branch "other".
    struct Project {
        t: TestContext,
        root: PathBuf,
        other: PathBuf,
    }

    impl Project {
        fn new() -> Self {
            let (t, root) = (test_context(), temp_repo());
            let project = root.to_str().unwrap().to_string();
            db::add_projects(t.ctx.db(), std::slice::from_ref(&project));
            assert!(db::create_thread(t.ctx.db(), "t", &project, None));
            let other = git::create_task_worktree(&root, "other").unwrap();
            Self { t, root, other }
        }

        async fn switch(&self, params: Value) -> Result<(), String> {
            let asked = ask(&self.t.ctx, &Caller::Window, METHOD, params).await;
            asked.map(drop).map_err(|e| e.message)
        }

        async fn to_other(&self) {
            let params = json!({ "threadId": "t", "worktreePath": self.other });
            self.switch(params).await.unwrap();
        }

        fn cwd(&self, id: &str) -> PathBuf {
            crate::commands::get_thread_cwd(&self.t.ctx.state, id).unwrap()
        }

        fn note(&self, id: &str) -> Option<String> {
            moved_note(&self.t.ctx.state, id)
        }

        fn queue(&self, text: &str) {
            let message = NewQueuedMessage {
                client_id: None,
                text,
                attachments: &[],
                backend_id: "none",
                model: "m",
                effort: None,
                agent_mode: None,
                comments: &[],
            };
            db::enqueue_message(self.t.ctx.db(), "t", message).unwrap();
        }
    }

    #[tokio::test]
    async fn the_user_moves_a_thread_there_and_back() {
        let p = Project::new();
        let db = p.t.ctx.db();
        db::ensure_side_thread(db, "side", "t").unwrap();
        std::fs::write(p.root.join("a.txt"), "a").unwrap();
        p.to_other().await;
        assert_eq!(
            (p.cwd("t"), p.cwd("side")),
            (p.other.clone(), p.other.clone())
        );
        assert!(db::borrows_worktree(db, "t"));
        // What isn't committed stays.
        assert!(p.root.join("a.txt").exists() && !p.other.join("a.txt").exists());

        for id in ["t", "side"] {
            let note = p.note(id).unwrap();
            let (from, to) = (p.root.to_str().unwrap(), p.other.to_str().unwrap());
            assert!(note.contains(&format!("from `{from}` to `{to}`")), "{note}");
            assert!(note.contains("on branch `other`"), "{note}");
            // Once is enough.
            assert!(p.note(id).is_none());
        }
        p.switch(json!({ "threadId": "t" })).await.unwrap();
        assert_eq!(p.cwd("t"), p.root);
        assert!(p.note("t").unwrap().contains("the project's main checkout"));
        // There and back between two turns is nothing to tell.
        p.to_other().await;
        p.switch(json!({ "threadId": "t" })).await.unwrap();
        assert!(p.note("t").is_none());
    }

    #[tokio::test]
    async fn a_new_worktree_is_made_for_it_and_goes_with_it() {
        let p = Project::new();
        let new = |branch: &str, base: Option<&str>| {
            let new = json!({ "branch": branch, "base": base });
            json!({ "threadId": "t", "newWorktree": new })
        };
        for (params, why) in [
            (
                new("other", Some("main")),
                "There's a branch “other” already.",
            ),
            (new("gone", None), "There's no branch “gone” any more."),
            (new("other", None), "other"),
            (new("a..b", Some("main")), "can't be called"),
        ] {
            let said = p.switch(params).await.unwrap_err();
            assert!(said.contains(why), "{said}");
            assert_eq!(p.cwd("t"), p.root);
        }
        let base = git(&p.root, &["branch", "--show-current"]);
        p.switch(new("mine", Some(base.trim()))).await.unwrap();
        let mine = p.cwd("t");
        assert_eq!(git(&mine, &["branch", "--show-current"]).trim(), "mine");
        assert!(!db::borrows_worktree(p.t.ctx.db(), "t"));
        // It's left behind, and nothing else would remove it.
        p.to_other().await;
        assert!(db::get_thread(p.t.ctx.db(), "t").unwrap().needs_cleanup);
        assert!(mine.is_dir());
    }

    #[tokio::test]
    async fn only_threads_with_a_checkout_of_their_own_move_and_only_within_the_project() {
        let p = Project::new();
        let db = p.t.ctx.db();
        db::record_sub_agent_started(db, "sub", "t", "look", "m", None);
        db::ensure_side_thread(db, "side", "t").unwrap();
        let board = db::ensure_project_thread(db, p.root.to_str().unwrap());
        assert!(db::create_thread(db, "loose", "", None));
        for (id, why) in [
            ("sub", "A sub-agent works where it was started."),
            ("side", "where its main thread does"),
            (&board, "always works in the project's main checkout"),
            ("loose", "isn't in a project"),
            ("nobody", "That thread is gone."),
        ] {
            let params = json!({ "threadId": id, "worktreePath": p.other });
            let said = p.switch(params).await.unwrap_err();
            assert!(said.contains(why), "{id}: {said}");
        }
        let elsewhere = temp_repo();
        let params = json!({ "threadId": "t", "worktreePath": elsewhere });
        let said = p.switch(params).await.unwrap_err();
        assert!(said.contains("isn't there any more"), "{said}");
        let new = json!({ "branch": "x", "base": "main" });
        let both = json!({ "threadId": "t", "worktreePath": p.other, "newWorktree": new });
        assert!(p.switch(both).await.unwrap_err().contains("not both"));
        assert_eq!(p.cwd("t"), p.root);
    }

    #[tokio::test]
    async fn not_while_an_agent_is_at_work_there() {
        let p = Project::new();
        let ctx = &p.t.ctx;
        db::ensure_side_thread(ctx.db(), "side", "t").unwrap();
        let params = json!({ "threadId": "t", "worktreePath": p.other });
        for (id, why) in [("t", RUNNING), ("side", SIDE_RUNNING)] {
            super::super::turn_started(ctx, id, false);
            assert_eq!(p.switch(params.clone()).await.unwrap_err(), why);
            assert_eq!(p.cwd("t"), p.root);
            super::super::turn_ended(ctx, id, TurnOutcome::Done, None);
        }
        // Something is on its way to it, which has no turn yet.
        let claim = queue::Claim::of(ctx, "t").unwrap();
        assert_eq!(p.switch(params.clone()).await.unwrap_err(), RUNNING);
        drop(claim);
        p.switch(params).await.unwrap();
        assert_eq!(p.cwd("t"), p.other);
    }

    /// What was held stays so, and what's sent meanwhile goes once it's over.
    #[tokio::test]
    async fn queued_messages_wait_while_it_moves() {
        let p = Project::new();
        let ctx = &p.t.ctx;
        p.queue("held");
        p.to_other().await;
        assert_eq!(queued(&ctx.state, "t").len(), 1);

        let held = Held::of(ctx, "t").unwrap();
        p.queue("sent just now");
        assert!(!queue::drain(ctx, "t"));
        assert_eq!(queued(&ctx.state, "t").len(), 2);
        drop(held);
        assert!(queued(&ctx.state, "t").is_empty());
    }

    #[tokio::test]
    async fn an_agent_hears_of_it_with_its_next_prompt() {
        let p = Project::new();
        let state = &p.t.ctx.state;
        let _sent = connected(state, "t");
        p.to_other().await;
        // It's in the old folder.
        assert!(!state.acp_sessions.lock().unwrap().contains_key("t"));
        let pending =
            |text: &str| crate::board::messaging::with_pending_notes(state, "t", text.into());
        let prompt = pending("Go on");
        assert!(prompt.starts_with("[AI Leash: "), "{prompt}");
        assert!(prompt.ends_with("\n\nGo on"), "{prompt}");
        assert_eq!(pending("And then?"), "And then?");
    }

    #[tokio::test]
    async fn the_native_agent_hears_of_it_and_the_transcript_doesnt_say_so() {
        let p = Project::new();
        let ctx = &p.t.ctx;
        p.to_other().await;
        let native = model(vec![(200, vec![text("Done")])]).await;
        let sent = native.send(ctx, "t", "Go".into(), vec![], &[]);
        sent.await.unwrap();
        let history = ctx.state.thread_messages.lock().unwrap()["t"].clone();
        let notes = history
            .iter()
            .filter(|m| m.content.starts_with("[AI Leash: "));
        assert_eq!(notes.count(), 1);
        let saved = db::load_messages(ctx.db(), "t");
        assert!(saved.iter().all(|m| !m.content.contains("[AI Leash: ")));
    }

    #[tokio::test]
    async fn a_worktree_an_agent_is_at_work_in_isnt_deleted() {
        let p = Project::new();
        let ctx = &p.t.ctx;
        p.to_other().await;
        let delete = |checkout: Value| {
            let params = json!({ "checkout": checkout, "path": p.other, "isForced": true });
            ask(ctx, &Caller::Window, "git.delete_worktree", params)
        };
        // Nor the thread's own, whatever it does.
        let own = delete(json!({ "threadId": "t" })).await.unwrap_err();
        assert!(own.message.contains("The checkout you're in"));
        let project = db::get_thread(ctx.db(), "t").unwrap().project_id;
        super::super::turn_started(ctx, "t", false);
        let busy = delete(json!({ "projectId": project })).await.unwrap_err();
        assert!(busy.message.contains("at work in that worktree"));
        assert!(p.other.is_dir());
        super::super::turn_ended(ctx, "t", TurnOutcome::Done, None);
        delete(json!({ "projectId": project })).await.unwrap();
        assert_eq!(p.cwd("t"), p.root);
    }
}
