//! What's done to a thread itself, rather than said in it: made, picked for,
//! renamed, marked as done and deleted. Whoever has the list hears of it
//! (`list::changed`).

use super::list::{self, changed, sub_agent, thread};
use super::{composer, selection, worktree};
use crate::app_context::AppContext;
use crate::board::{self, lifecycle};
use crate::db::{self, DonePlace, ThreadSummary};
use crate::host::{blocking, Answer, Caller, Handle};
use crate::state::{AppState, ThreadRoot};
use crate::tools::PermissionLevel;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::preferences::PickedWorktrees;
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

/// The threads that are written to, by role: all but a sub-agent's.
pub(super) const WRITABLE: &[&str] = &["", "side", "project"];

/// A thread, if it's one whose role is among these (none: an empty one).
pub(super) fn thread_with(
    state: &AppState,
    id: &str,
    roles: &[&str],
    refusal: &str,
) -> Answer<ThreadSummary> {
    let row = db::get_thread(&state.db, id).ok_or_else(gone)?;
    if !roles.contains(&row.role.as_deref().unwrap_or_default()) {
        return Err(refusal.to_string().into());
    }
    Ok(row)
}

pub(super) fn gone() -> HostError {
    HostError::not_found("That thread is gone.")
}

/// A client makes a new thread's id, so that asking twice makes one thread.
pub(super) fn check_new_id(id: &str) -> Answer<()> {
    if Uuid::try_parse(id).is_ok_and(|uuid| uuid.to_string() == id) {
        return Ok(());
    }
    Err(HostError::invalid_params("A thread's id is a UUID."))
}

fn remember_root(state: &AppState, thread_id: &str, root: ThreadRoot) {
    let mut roots = state.thread_roots.lock().unwrap();
    roots.insert(thread_id.to_string(), root);
}

/// Makes a thread that works in `root`, with `pick`.
pub(super) fn create(ctx: &AppContext, id: &str, root: ThreadRoot, pick: PickParams) -> Answer<()> {
    let state = &ctx.state;
    let project = root.project_root.to_string_lossy().into_owned();
    let cwd = root.cwd.to_string_lossy().into_owned();
    let worktree = (!project.is_empty() && cwd != project).then_some(&*cwd);
    if !db::create_thread(&state.db, id, &project, worktree) {
        return Err("The thread couldn't be saved.".to_string().into());
    }
    remember_root(state, id, root);
    save_pick(ctx, pick)?;
    changed(ctx, id);
    Ok(())
}

/// `pick` for a thread that has none yet.
pub(super) fn whole_pick(thread_id: &str, pick: ThreadPick) -> PickParams {
    PickParams {
        thread_id: thread_id.to_string(),
        agent: pick.agent,
        model: Some(pick.model),
        effort: Some(pick.effort),
        mode: Some(pick.mode),
        permission: pick.permission,
    }
}

pub(super) fn save_pick(ctx: &AppContext, pick: PickParams) -> Answer<()> {
    let level = |permission| {
        list::level(permission)
            .ok_or_else(|| HostError::invalid_params("There's no such permission."))
    };
    let level = pick.permission.map(level).transpose()?;
    db::pick_for_thread(ctx.db(), &pick, level.map(PermissionLevel::id));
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
        if let Some(pick) = selection::for_side(state, &main) {
            save_pick(ctx, whole_pick(id, pick))?;
        }
        changed(ctx, id);
    }
    let row = db::get_thread(&state.db, id).ok_or_else(gone)?;
    Ok(thread(state, row))
}

/// Marks a thread done or not. Done also finishes the task it was started for,
/// if any and unless it's `is_only_thread`, and takes the worktree that was made
/// for the thread. If that fails, it isn't done. It may need the user's go-ahead first: `confirmed_task_id` is that
/// task, and `confirmed_cleanup` says that they agreed to leave what the thread
/// has to clean up.
async fn set_done(ctx: &AppContext, p: SetDoneParams) -> Answer<SetDoneResult> {
    let id = &p.thread_id;
    let confirmed = p.confirmed_task_id.as_deref();
    let task = db::task_for_thread(ctx.db(), id).filter(|_| p.is_done);
    if p.is_done && confirmed.is_some_and(|id| task.as_ref().map(|t| t.id.as_str()) != Some(id)) {
        return Err("The thread's task has changed.".to_string().into());
    }
    let (asked, takes_picked) = picked_worktree(ctx, &p);
    if let Some(asked) = asked {
        return Ok(asked);
    }
    if let Some(task) = task {
        let threads = std::slice::from_ref(id);
        let agreed = lifecycle::Agreed {
            loss: confirmed.is_some(),
            cleanup: confirmed.is_some() || p.confirmed_cleanup == Some(true),
            takes_picked,
        };
        if let Some(unfinished) = lifecycle::close(ctx, threads, agreed).await? {
            return Ok(lifecycle::needs_confirmation(task, unfinished));
        }
        if !p.is_only_thread && task.status != "done" {
            db::finish_task_records(ctx.db(), &task.id, DonePlace::default(), &[])?;
        }
    } else if p.is_done {
        if let Some(asked) = close_without_task(ctx, &p, takes_picked).await? {
            return Ok(asked);
        }
    }
    db::set_thread_done(ctx.db(), id, p.is_done)?;
    if p.is_done {
        lifecycle::closed(ctx, std::slice::from_ref(id));
    } else {
        changed(ctx, id);
    }
    board::links_changed(ctx, id);
    Ok(SetDoneResult::Changed)
}

/// What becomes of the thread's worktree if it wasn't made for it: whether it's
/// taken along, or what to ask the user first.
fn picked_worktree(ctx: &AppContext, p: &SetDoneParams) -> (Option<SetDoneResult>, bool) {
    use PickedWorktrees::*;
    let there = worktree::removable(&ctx.state, &p.thread_id).filter(|_| p.is_done);
    let Some(there) = there else {
        return (None, false);
    };
    let set = ctx.state.preferences.lock().unwrap().picked_worktrees;
    match p.picked_worktree {
        Some(Remove) => (None, true),
        Some(Keep) => (None, false),
        said => match set.unwrap_or(Ask) {
            Remove => (None, true),
            Ask if said == Some(Ask) => {
                let (path, branch) = (there.path, there.branch);
                (Some(SetDoneResult::AsksWorktree { path, branch }), false)
            }
            _ => (None, false),
        },
    }
}

/// Closes a thread that wasn't started for a task, before it's marked done.
/// Comes back with what the user has to agree to first, if anything.
async fn close_without_task(
    ctx: &AppContext,
    p: &SetDoneParams,
    takes_picked: bool,
) -> Result<Option<SetDoneResult>, String> {
    let id = &p.thread_id;
    let asks_cleanup = p.confirmed_cleanup == Some(false);
    if worktree::goes_with(&ctx.state, id, &[], takes_picked).is_none() {
        let row = db::get_thread(ctx.db(), id).filter(|row| asks_cleanup && row.needs_cleanup);
        return Ok(row.map(|_| SetDoneResult::NeedsCleanup));
    }
    let agreed = lifecycle::Agreed {
        loss: p.confirmed_loss == Some(true),
        cleanup: !asks_cleanup,
        takes_picked,
    };
    let unfinished = lifecycle::close(ctx, std::slice::from_ref(id), agreed).await?;
    Ok(unfinished.and_then(|left| {
        let needs_cleanup = asks_cleanup && !left.to_clean_up.is_empty();
        // An older client can't ask about it: the worktree stays.
        if left.changes.is_empty() || p.confirmed_loss.is_none() {
            return needs_cleanup.then_some(SetDoneResult::NeedsCleanup);
        }
        Some(SetDoneResult::LosesWork {
            uncommitted: left.changes.uncommitted,
            unmerged_commits: left.changes.unmerged_commits,
            needs_cleanup,
        })
    }))
}

/// Removes one thread for good — its own row plus everything it owns (see
/// `db::delete_thread`), and each of their in-memory backend state too.
/// Distinct from "/clear" (`threads.clear`), which wipes the same rows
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
    crate::prompts::refuse(ctx, &ids);
    for id in &ids {
        super::await_idle(state, id).await;
    }
    for id in &ids {
        crate::backend::close(state, id, true);
        super::usage::forget(ctx, id);
        crate::terminals::close_of_thread(state, id);
    }
    let row = db::get_thread(&state.db, thread_id);
    db::delete_thread(&state.db, thread_id);
    // Its shells went with its rows, those that weren't running too.
    crate::terminals::changed(state);
    for id in &ids {
        super::live::forget(state, id);
        changed(ctx, id);
    }
    // Its tasks show another thread, or none.
    let row = row.filter(|row| !row.linked_tasks.is_empty());
    if let Some(project_id) = row.and_then(|row| row.project_id) {
        board::changed(ctx, &project_id);
    }
}

/// Takes a sub-agent that has finished off its owner's list.
fn delete_sub_agent(ctx: &AppContext, id: &str) -> Answer<()> {
    let agent = db::get_sub_agent(ctx.db(), id).map(|row| sub_agent(&ctx.state, row));
    let agent = agent.ok_or_else(gone)?;
    // It would go on writing.
    if agent.state == SubAgentStatus::Running || super::is_generating(&ctx.state, id) {
        let running = "That works once the sub-agent has finished.";
        return Err(running.to_string().into());
    }
    db::delete_sub_agent(ctx.db(), id);
    super::live::forget(&ctx.state, id);
    // Its ledger rows no longer count as its owner's sub-agents'.
    super::usage::spent(ctx, id);
    super::list::tell(&ctx.state, id);
    super::list::sub_agents_changed(&ctx.state, &agent.owner_thread_id);
    Ok(())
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
            let row = thread_with(&ctx.state, &p.thread_id, WRITABLE, refusal)?;
            let before = selection::of_row(&ctx.state, &row);
            save_pick(&ctx, p)?;
            changed(&ctx, &row.id);
            composer::picked_anew(&ctx, &row.id, &before);
            Ok(Empty {})
        })
        .await
    }
}

/// `pick`, but for what the thread has of its own by now.
fn import_pick(ctx: &AppContext, mut pick: PickParams) -> Answer<()> {
    let Ok(row) = thread_with(&ctx.state, &pick.thread_id, WRITABLE, "") else {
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
            db::rename_thread(ctx.db(), &row.id, title);
            changed(&ctx, &row.id);
            board::links_changed(&ctx, &row.id);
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
