//! What's done to a thread itself, rather than said in it: made, picked for,
//! renamed, marked as done and deleted. Whoever has the list hears of it
//! (`list::changed`).

use super::list::{changed, sub_agent, thread};
use crate::app_context::AppContext;
use crate::board::lifecycle::{self, FinishOutcome};
use crate::checkouts;
use crate::db::{self, ThreadSummary};
use crate::host::{blocking, Answer, Caller, Handle};
use crate::state::{AppState, ThreadRoot};
use crate::tools::sub_agent_tools::emit_agent_lifecycle;
use crate::tools::{reject_pending, set_level, PermissionLevel};
use ai_leash_protocol::checkouts::CheckoutRef;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::threads::*;
use ai_leash_protocol::transcript::ThreadParams;
use uuid::Uuid;

async fn check_role(
    ctx: &AppContext,
    id: &str,
    roles: &'static [&'static str],
    refusal: &'static str,
) -> Answer<ThreadSummary> {
    let (ctx, id) = (ctx.clone(), id.to_string());
    blocking(move || thread_with(&ctx.state, &id, roles, refusal)).await
}

/// A thread, if it's one whose role is among these (none: an empty one).
fn thread_with(state: &AppState, id: &str, roles: &[&str], refusal: &str) -> Answer<ThreadSummary> {
    let row = db::get_thread(&state.db, id).ok_or_else(gone)?;
    if !roles.contains(&row.role.as_deref().unwrap_or_default()) {
        return Err(refusal.to_string().into());
    }
    Ok(row)
}

fn gone() -> HostError {
    HostError::not_found("That thread is gone.")
}

/// A client makes a new thread's id, so that asking twice makes one thread.
fn check_new_id(id: &str) -> Answer<()> {
    if Uuid::try_parse(id).is_ok_and(|uuid| uuid.to_string() == id) {
        return Ok(());
    }
    Err(HostError::invalid_params("A thread's id is a UUID."))
}

fn remember_root(state: &AppState, thread_id: &str, root: ThreadRoot) {
    let mut roots = state.thread_roots.lock().unwrap();
    roots.insert(thread_id.to_string(), root);
}

fn create(ctx: &AppContext, p: CreateThreadParams) -> Answer<Thread> {
    let state = &ctx.state;
    let id = &p.thread_id;
    check_new_id(id)?;
    if db::is_deleted(&state.db, id) {
        return Err(gone());
    }
    if db::get_thread(&state.db, id).is_none() {
        let pick = whole_pick(id, p.pick.unwrap_or_default());
        // Nothing is made of what can't be.
        level_of(&pick)?;
        let root = checkouts::resolve(
            state,
            &CheckoutRef {
                thread_id: None,
                project_id: p.project_id,
                worktree_path: p.worktree_path,
            },
        )?;
        let project = root.project_root.to_string_lossy();
        let cwd = root.cwd.to_string_lossy();
        let worktree = (!project.is_empty() && cwd != project).then_some(&*cwd);
        if db::create_thread(&state.db, id, &project, worktree) {
            remember_root(state, id, root.clone());
            save_pick(ctx, pick)?;
        }
        changed(ctx, id);
    }
    let roles = ["", "side", "project"];
    let row = thread_with(state, id, &roles, "Another thread has that id.")?;
    Ok(thread(state, row))
}

/// The roles of the threads one can pick for.
const PICKED_FOR: [&str; 3] = ["", "side", "project"];

/// `pick` for a thread that has none yet.
fn whole_pick(thread_id: &str, pick: ThreadPick) -> PickParams {
    PickParams {
        thread_id: thread_id.to_string(),
        agent: pick.agent,
        model: Some(pick.model),
        effort: Some(pick.effort),
        mode: Some(pick.mode),
        permission: pick.permission,
    }
}

fn level_of(pick: &PickParams) -> Answer<Option<PermissionLevel>> {
    Ok(match pick.permission {
        None => None,
        Some(Permission::AskFirst) => Some(PermissionLevel::AskFirst),
        Some(Permission::AutoReview) => Some(PermissionLevel::AutoReview),
        Some(Permission::FullAccess) => Some(PermissionLevel::FullAccess),
        Some(Permission::Unknown) => {
            return Err(HostError::invalid_params("There's no such permission."));
        }
    })
}

fn save_pick(ctx: &AppContext, pick: PickParams) -> Answer<()> {
    let level = level_of(&pick)?;
    db::pick_for_thread(ctx.db(), &pick, level.map(PermissionLevel::id));
    if let Some(level) = level {
        set_level(&ctx.state, &pick.thread_id, level);
    }
    Ok(())
}

/// Opens a side thread (see `db::ensure_side_thread`): writes its hidden, owned
/// row the first time, and every time points it at the main thread's checkout
/// for this run. Its tab asks for this whenever it mounts, so a tab restored
/// after a restart works again.
fn open_side(ctx: &AppContext, p: OpenSideThreadParams) -> Answer<Thread> {
    let state = &ctx.state;
    let id = &p.side_thread_id;
    check_new_id(id)?;
    let refusal = "A side thread is opened from a thread of its own.";
    let main = thread_with(state, &p.thread_id, &["", "project"], refusal)?;
    if db::is_deleted(&state.db, id) {
        return Err(gone());
    }
    let is_new = db::get_thread(&state.db, id).is_none();
    let checkout = db::ensure_side_thread(&state.db, id, &main.id)
        .ok_or("That id is already another thread's.".to_string())?;
    // Not `for_row`'s existence check on the worktree: the main thread is
    // running in it, so it's there.
    let mut root = ThreadRoot::for_row(&checkout.project_root, None);
    if let Some(worktree) = checkout.worktree_path {
        root.cwd = worktree.into();
    }
    remember_root(state, id, root);
    if is_new {
        changed(ctx, id);
    }
    let row = db::get_thread(&state.db, id).ok_or_else(gone)?;
    Ok(thread(state, row))
}

/// Marks a thread done or not. Done also finishes the task it works on, if
/// any, which may need the user's go-ahead first: `confirmed_task_id` is the
/// task they gave it for.
async fn set_done(ctx: &AppContext, p: SetDoneParams) -> Answer<SetDoneResult> {
    let id = &p.thread_id;
    let confirmed = p.confirmed_task_id.as_deref();
    let task = db::task_for_thread(ctx.db(), id).filter(|_| p.is_done);
    if p.is_done && confirmed.is_some_and(|id| task.as_ref().map(|t| t.id.as_str()) != Some(id)) {
        return Err("The thread's task has changed.".to_string().into());
    }
    let Some(task) = task else {
        db::set_thread_done(ctx.db(), id, p.is_done)?;
        changed(ctx, id);
        return Ok(SetDoneResult::Changed);
    };
    let finished = lifecycle::finish(ctx, &task.id, None, confirmed.is_some(), Some(id));
    Ok(match finished.await? {
        FinishOutcome::Done { .. } => SetDoneResult::Changed,
        FinishOutcome::NeedsConfirmation { changes } => SetDoneResult::NeedsConfirmation {
            confirmation: FinishConfirmation {
                task_id: task.id,
                task_number: task.number,
                task_title: task.title,
                uncommitted: changes.uncommitted,
                unmerged_commits: changes.unmerged_commits,
            },
        },
    })
}

/// Removes one thread for good — its own row plus everything it owns (see
/// `db::delete_thread`), and each of their in-memory backend state too.
/// Distinct from "/clear" (`super::clear_thread`), which wipes the same rows
/// but keeps the thread itself.
///
/// Cancels and waits out any turn still running for `thread_id` or its
/// sub-agents first — deleting out from under a live turn would otherwise let
/// its next `save_message` call resurrect the row right after this returns,
/// via `upsert_thread`'s `INSERT ... ON CONFLICT DO UPDATE`.
pub(crate) async fn delete(ctx: &AppContext, thread_id: &str) {
    let state = &ctx.state;
    // Everything it owns goes with it, so its sub-agents', its side threads'
    // and their sub-agents' turns and connections must stop too. Marked
    // first: a stopped sub-agent's turn may end only after the rows are gone,
    // and mustn't write them back or hand its result to its owner.
    let ids = db::mark_deleted(&state.db, thread_id);
    for id in &ids {
        crate::backend::cancel(state, id);
    }
    reject_pending(ctx, &ids);
    for id in &ids {
        super::await_idle(state, id).await;
    }
    for id in &ids {
        crate::backend::close(state, id, true);
        super::usage::forget(ctx, id);
    }
    db::delete_thread(&state.db, thread_id);
    for id in &ids {
        super::live::forget(state, id);
        changed(ctx, id);
    }
}

/// Takes a sub-agent that has finished off its owner's list.
fn delete_sub_agent(ctx: &AppContext, id: &str) -> Answer<()> {
    let agent = db::get_sub_agent(ctx.db(), id).map(sub_agent);
    let agent = agent.ok_or_else(gone)?;
    // It would go on writing.
    if agent.state == SubAgentStatus::Running || super::is_generating(&ctx.state, id) {
        let running = "That works once the sub-agent has finished.";
        return Err(running.to_string().into());
    }
    db::delete_sub_agent(ctx.db(), id);
    super::live::forget(&ctx.state, id);
    // Its ledger rows no longer count as its owner's sub-agents'.
    super::usage::emit_usage_changed(ctx, id);
    emit_agent_lifecycle(ctx, id, &agent.owner_thread_id, "deleted");
    Ok(())
}

impl Handle for ThreadsCreate {
    async fn handle(ctx: &AppContext, _: &Caller, p: CreateThreadParams) -> Answer<ThreadResult> {
        let ctx = ctx.clone();
        blocking(move || {
            let thread = create(&ctx, p)?;
            Ok(ThreadResult { thread })
        })
        .await
    }
}

impl Handle for ThreadsOpenSide {
    async fn handle(ctx: &AppContext, _: &Caller, p: OpenSideThreadParams) -> Answer<ThreadResult> {
        let ctx = ctx.clone();
        blocking(move || {
            let thread = open_side(&ctx, p)?;
            Ok(ThreadResult { thread })
        })
        .await
    }
}

impl Handle for ThreadsPick {
    async fn handle(ctx: &AppContext, _: &Caller, p: PickParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            let refusal = "What a sub-agent runs on was picked when it started.";
            let row = thread_with(&ctx.state, &p.thread_id, &PICKED_FOR, refusal)?;
            save_pick(&ctx, p)?;
            changed(&ctx, &row.id);
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for ThreadsLastPick {
    async fn handle(ctx: &AppContext, _: &Caller, p: LastPickParams) -> Answer<LastPick> {
        let ctx = ctx.clone();
        blocking(move || {
            let row = db::last_picked_thread(ctx.db(), p.project_id.as_deref());
            let pick = row.and_then(|row| thread(&ctx.state, row).pick);
            Ok(LastPick { pick })
        })
        .await
    }
}

/// `pick`, but for what the thread has of its own by now.
fn import_pick(ctx: &AppContext, mut pick: PickParams) -> Answer<()> {
    let Ok(row) = thread_with(&ctx.state, &pick.thread_id, &PICKED_FOR, "") else {
        return Ok(());
    };
    if row.backend.is_some() {
        pick = PickParams {
            thread_id: pick.thread_id,
            permission: pick.permission,
            ..PickParams::default()
        };
    }
    pick.permission = pick.permission.filter(|_| row.permission_mode.is_none());
    save_pick(ctx, pick)?;
    changed(ctx, &row.id);
    Ok(())
}

impl Handle for ThreadsImportPicks {
    async fn handle(ctx: &AppContext, _: &Caller, p: ImportPicksParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            for pick in p.picks {
                import_pick(&ctx, pick)?;
            }
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for ThreadsRename {
    async fn handle(ctx: &AppContext, _: &Caller, p: RenameThreadParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            let title = p.title.trim();
            if title.is_empty() {
                let unnamed = "Write what the thread should be called.";
                return Err(HostError::invalid_params(unnamed));
            }
            let refusal = "That can't be renamed.";
            let row = thread_with(&ctx.state, &p.thread_id, &["", "side"], refusal)?;
            db::set_thread_title(ctx.db(), &row.id, Some(title));
            changed(&ctx, &row.id);
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for ThreadsSetDone {
    async fn handle(ctx: &AppContext, _: &Caller, p: SetDoneParams) -> Answer<SetDoneResult> {
        let refusal = "Only a thread of its own can be marked as done.";
        check_role(ctx, &p.thread_id, &[""], refusal).await?;
        set_done(ctx, p).await
    }
}

impl Handle for ThreadsDelete {
    async fn handle(ctx: &AppContext, _: &Caller, p: ThreadParams) -> Answer<Empty> {
        let (ctx, id) = (ctx.clone(), p.thread_id);
        let refusal = "A project's own thread goes with its project.";
        let row = check_role(&ctx, &id, &["", "side", "sub-agent"], refusal).await?;
        if row.role.as_deref() != Some("sub-agent") {
            delete(&ctx, &id).await;
            return Ok(Empty {});
        }
        blocking(move || {
            delete_sub_agent(&ctx, &id)?;
            Ok(Empty {})
        })
        .await
    }
}
