//! What the user does to a thread itself from a phone
//! (`ai_leash_protocol::thread_actions`): the `thread_actions.…` methods.
//! `rpc` has checked by then that the phone may write.
//!
//! Each does what the window's own command does, and the window and every
//! phone hear of it as they do then. What the window doesn't offer for a
//! thread is refused here.

use super::compose::{failed, see_through, Outcome};
use super::rpc::{error, read, side_thread, with_thread, write, Answer};
use crate::app_context::AppContext;
use crate::bg_terminals;
use crate::board::messaging;
use crate::db::{self, ThreadSummary};
use crate::git::WorktreeChanges;
use crate::thread::history::{self, BackendSelection, ThreadDoneOutcome};
use ai_leash_protocol::rpc::{method, ErrorCode, RpcError};
use ai_leash_protocol::thread_actions::{
    FinishConfirmation, OpenSideThreadParams, OpenSideThreadResult, StopTerminalParams,
    ThreadActionDone, ThreadActionParams, ThreadRenameParams, ThreadSetDoneParams,
    ThreadSetDoneResult,
};
use futures_util::future::BoxFuture;
use serde_json::{json, Value};

/// Files, and commits, a phone is told a worktree would lose: enough to say
/// how much, in one message whatever is in there.
const MOST_CHANGES: usize = 1000;

/// The work of a method. None: there's no such method.
pub fn route(ctx: &AppContext, name: &str, params: Value) -> Option<BoxFuture<'static, Answer>> {
    let ctx = ctx.clone();
    Some(match name {
        method::THREAD_ACTIONS_RENAME => Box::pin(rename(ctx, params)),
        method::THREAD_ACTIONS_SET_DONE => Box::pin(set_done(ctx, params)),
        method::THREAD_ACTIONS_DELETE => Box::pin(delete(ctx, params)),
        method::THREAD_ACTIONS_OPEN_SIDE_THREAD => Box::pin(open_side_thread(ctx, params)),
        method::THREAD_ACTIONS_DELETE_SUB_AGENT => Box::pin(delete_sub_agent(ctx, params)),
        method::THREAD_ACTIONS_STOP_TERMINAL => Box::pin(stop_terminal(ctx, params)),
        _ => return None,
    })
}

/// The thread, if there is one whose role is `fine`. Its role is None for a
/// thread like any other.
pub(super) async fn thread_with(
    ctx: &AppContext,
    thread_id: String,
    fine: fn(Option<&str>) -> bool,
    otherwise: &str,
) -> Outcome<ThreadSummary> {
    let row = with_thread(ctx.clone(), thread_id, |ctx, id| {
        db::get_thread(ctx.db(), &id)
    });
    let row = row.await?.ok_or_else(gone)?;
    if !fine(row.role.as_deref()) {
        return Err(failed(otherwise));
    }
    Ok(row)
}

fn gone() -> RpcError {
    error(ErrorCode::NotFound, "That thread is gone.")
}

async fn rename(ctx: AppContext, params: Value) -> Answer {
    let ThreadRenameParams { thread_id, title } = read(params)?;
    if title.trim().is_empty() {
        let unnamed = "Write what the thread should be called.";
        return Err(error(ErrorCode::InvalidParams, unnamed));
    }
    let fine = |role: Option<&str>| matches!(role, None | Some("side"));
    let row = thread_with(&ctx, thread_id, fine, "That can't be renamed.").await?;
    let renamed = history::set_thread_title(&ctx, row.id, Some(title));
    renamed.await.map_err(failed)?;
    write(ThreadActionDone {})
}

async fn set_done(ctx: AppContext, params: Value) -> Answer {
    let ThreadSetDoneParams {
        thread_id,
        is_done,
        confirmed_task_id,
    } = read(params)?;
    let refused = "Only a thread of its own can be marked as done.";
    let row = thread_with(&ctx, thread_id, |role| role.is_none(), refused).await?;
    let work = ctx.clone();
    let outcome = see_through(&ctx, async move {
        history::set_thread_done(&work, row.id, is_done, confirmed_task_id).await
    });
    let needs_confirmation = match outcome.await? {
        ThreadDoneOutcome::Done { .. } => None,
        ThreadDoneOutcome::NeedsConfirmation { task, changes } => {
            Some(confirmation(task.id, task.number, changes))
        }
    };
    write(ThreadSetDoneResult { needs_confirmation })
}

/// What finishing a task would lose, for the user to agree to.
pub(super) fn confirmation(
    task_id: String,
    task_number: i64,
    changes: WorktreeChanges,
) -> FinishConfirmation {
    let WorktreeChanges {
        mut uncommitted,
        mut unmerged_commits,
    } = changes;
    uncommitted.truncate(MOST_CHANGES);
    unmerged_commits.truncate(MOST_CHANGES);
    FinishConfirmation {
        task_id,
        task_number,
        uncommitted,
        unmerged_commits,
    }
}

async fn delete(ctx: AppContext, params: Value) -> Answer {
    let ThreadActionParams { thread_id } = read(params)?;
    let fine = |role: Option<&str>| matches!(role, None | Some("side"));
    let row = thread_with(&ctx, thread_id, fine, "That can't be deleted here.").await?;
    let work = ctx.clone();
    see_through(
        &ctx,
        async move { history::delete_thread(&work, row.id).await },
    )
    .await?;
    write(ThreadActionDone {})
}

/// A new one is answered as in the window (`SideThreadTab`): by the main
/// thread's agent, with Settings > Agents' model for side threads, unless
/// they have an agent of their own there.
async fn open_side_thread(ctx: AppContext, params: Value) -> Answer {
    let OpenSideThreadParams {
        thread_id,
        side_thread_id,
    } = read(params)?;
    if !uuid::Uuid::try_parse(&side_thread_id).is_ok_and(|id| id.to_string() == side_thread_id) {
        let invalid = "A side thread's id is a UUID.";
        return Err(error(ErrorCode::InvalidParams, invalid));
    }
    let fine = |role: Option<&str>| matches!(role, None | Some("project"));
    let refused = "A side thread is opened from a thread of its own.";
    let main = thread_with(&ctx, thread_id, fine, refused).await?;
    let opened = history::open_side_thread(&ctx, main.id.clone(), side_thread_id);
    let side = opened.await.map_err(failed)?;
    let opened = with_thread(ctx, side.id.clone(), move |ctx, _| {
        if side.backend.is_none() {
            if let Some(selection) = as_main(ctx, &main) {
                history::choose_backend(ctx, &side.id, &side.project_root, &selection);
            }
        }
        side_thread(ctx, side)
    });
    write(OpenSideThreadResult {
        side_thread: opened.await?,
    })
}

/// Who answers a side thread of `main`. None: side threads have an agent of
/// their own, which is found without this.
fn as_main(ctx: &AppContext, main: &ThreadSummary) -> Option<BackendSelection> {
    let set = |value: &str| Some(value.trim().to_string()).filter(|v| !v.is_empty());
    let (model, effort, agent_mode) = {
        let preferences = ctx.state.preferences.lock().unwrap();
        if set(preferences.default_backend("side")).is_some() {
            return None;
        }
        (
            set(preferences.default_model("side")),
            set(preferences.default_effort("side")),
            set(preferences.default_agent_mode("side")),
        )
    };
    let mains = messaging::row_selection(&ctx.state, main);
    Some(BackendSelection {
        backend: mains.backend_id,
        model,
        effort: effort.or(mains.effort),
        agent_mode,
    })
}

async fn delete_sub_agent(ctx: AppContext, params: Value) -> Answer {
    let ThreadActionParams { thread_id } = read(params)?;
    let agent = with_thread(ctx.clone(), thread_id, |ctx, id| {
        db::get_sub_agent(ctx.db(), &id)
    });
    let agent = agent
        .await?
        .ok_or_else(|| error(ErrorCode::NotFound, "That sub-agent is gone."))?;
    // It would go on writing.
    if agent.status == "running" || crate::thread::is_generating(&ctx.state, &agent.id) {
        return Err(failed("That works once the sub-agent has finished."));
    }
    let deleted = history::delete_sub_agent(&ctx, agent.id.clone());
    deleted.await.map_err(failed)?;
    // The window reads its list again on this. By itself it only does so
    // for what it deleted.
    let _ = ctx.emit(
        "sub_agent://lifecycle",
        json!({
            "threadId": agent.id,
            "ownerId": agent.owner_thread_id,
            "lifecycle": "deleted",
        }),
    );
    write(ThreadActionDone {})
}

async fn stop_terminal(ctx: AppContext, params: Value) -> Answer {
    let StopTerminalParams { terminal_id } = read(params)?;
    bg_terminals::stop_bg_terminal(&ctx, terminal_id)
        .map_err(|_| error(ErrorCode::NotFound, "That background terminal is gone."))?;
    write(ThreadActionDone {})
}
