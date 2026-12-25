//! A project's board on a phone (`ai_leash_protocol::board`): the `board.…`
//! methods. Each does what the window's own command does (`crate::board`), and
//! the window and every phone that follows the board hear of it as they do
//! then.
//!
//! Finishing a task is a method of its own, since it removes a worktree: a
//! plain move into Done is refused here.

use super::compose::{self, failed, see_through, Outcome, Picked};
use super::hub;
use super::new_thread::root_of;
use super::rpc::{error, read, write, Access, Answer};
use super::thread_actions::confirmation;
use crate::app_context::AppContext;
use crate::board::lifecycle::{self, FinishOutcome, StartOptions};
use crate::board::messaging::RowSelection;
use crate::db::{self, AgentDefaults, Epic, EpicPatch, NewEpic, NewTask, Task, TaskPatch};
use crate::state::blocking;
use crate::thread::history;
use crate::tools::PermissionLevel;
use crate::{board, git};
use ai_leash_protocol::board::{
    BoardCreateEpicParams, BoardCreateEpicResult, BoardCreateTaskParams, BoardCreateTaskResult,
    BoardDone, BoardEpic, BoardEpicParams, BoardFinishTaskParams, BoardFinishTaskResult,
    BoardGetParams, BoardGetResult, BoardMoveTaskParams, BoardOpenThreadResult, BoardOptionsParams,
    BoardProjectParams, BoardStartTaskParams, BoardStartTaskResult, BoardSummariesResult,
    BoardSummary, BoardTask, BoardTaskParams, BoardTaskResult, BoardUpdateEpicParams,
    BoardUpdateTaskParams, TaskAgent, TaskPriority, TaskStatus, TaskThread,
};
use ai_leash_protocol::compose::Choices;
use ai_leash_protocol::rpc::{method, ErrorCode, MAX_MESSAGE_BYTES};
use futures_util::future::BoxFuture;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Value};
use std::cmp::Reverse;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

/// What the done tasks may take of an answer, whatever else is in it.
const DONE_BYTES: usize = MAX_MESSAGE_BYTES / 2;

/// What a method needs, and its work. None: there's no such method.
pub fn route(
    ctx: &AppContext,
    name: &str,
    params: Value,
) -> Option<(Access, BoxFuture<'static, Answer>)> {
    let ctx = ctx.clone();
    let needs = match name {
        method::BOARD_GET
        | method::BOARD_SUMMARIES
        | method::BOARD_TASK
        | method::BOARD_OPTIONS => Access::Read,
        _ => Access::ReadWrite,
    };
    let work: BoxFuture<'static, Answer> = match name {
        method::BOARD_GET => Box::pin(get(ctx, params)),
        method::BOARD_SUMMARIES => Box::pin(summaries(ctx)),
        method::BOARD_TASK => Box::pin(task(ctx, params)),
        method::BOARD_OPTIONS => Box::pin(options(ctx, params)),
        method::BOARD_OPEN_THREAD => Box::pin(open_thread(ctx, params)),
        method::BOARD_CREATE_TASK => Box::pin(create_task(ctx, params)),
        method::BOARD_UPDATE_TASK => Box::pin(update_task(ctx, params)),
        method::BOARD_MOVE_TASK => Box::pin(move_task(ctx, params)),
        method::BOARD_DELETE_TASK => Box::pin(delete_task(ctx, params)),
        method::BOARD_START_TASK => Box::pin(start_task(ctx, params)),
        method::BOARD_FINISH_TASK => Box::pin(finish_task(ctx, params)),
        method::BOARD_CREATE_EPIC => Box::pin(create_epic(ctx, params)),
        method::BOARD_UPDATE_EPIC => Box::pin(update_epic(ctx, params)),
        method::BOARD_DELETE_EPIC => Box::pin(delete_epic(ctx, params)),
        method::BOARD_REMOVE_PROJECT => Box::pin(remove_project(ctx, params)),
        _ => return None,
    };
    Some((needs, work))
}

// ---- Words ------------------------------------------------------------------

/// The database has a status, a priority and a size by the names the protocol
/// has for them. None: it's one of a newer phone's.
fn named(value: impl Serialize) -> Outcome<String> {
    let name = serde_json::to_value(value).ok();
    let name = name.as_ref().and_then(Value::as_str);
    let known = name.filter(|name| *name != "unknown");
    known.map(str::to_string).ok_or_else(|| {
        let unknown = "AI Leash on the computer doesn't know that. Update it there.";
        error(ErrorCode::InvalidParams, unknown)
    })
}

fn by_name<T: DeserializeOwned>(name: String) -> Option<T> {
    serde_json::from_value(Value::String(name)).ok()
}

fn phone_task(task: Task) -> BoardTask {
    BoardTask {
        id: task.id,
        number: task.number,
        title: task.title,
        status: by_name(task.status).unwrap_or(TaskStatus::Unknown),
        priority: by_name(task.priority).unwrap_or(TaskPriority::Unknown),
        size: task.size.and_then(by_name),
        epic_id: task.epic_id,
        thread_id: task.thread_id,
        created_at: task.created_at,
        updated_at: task.updated_at,
        started_at: task.started_at,
        completed_at: task.completed_at,
    }
}

fn phone_epic(epic: Epic) -> BoardEpic {
    BoardEpic {
        id: epic.id,
        title: epic.title,
        description: epic.description,
        color: epic.color,
        is_archived: epic.archived,
    }
}

fn phone_agent(agent: AgentDefaults) -> TaskAgent {
    let level = agent.permission_mode.as_deref();
    TaskAgent {
        agent: agent.model_backend_id,
        model: agent.model,
        effort: agent.effort,
        mode: agent.agent_mode,
        permission: level
            .and_then(PermissionLevel::parse)
            .map(compose::phone_level),
    }
}

fn saved_agent(agent: TaskAgent) -> Outcome<AgentDefaults> {
    let level = agent.permission.map(compose::level).transpose()?;
    Ok(AgentDefaults {
        backend_id: None,
        model_backend_id: agent.agent,
        model: agent.model,
        effort: agent.effort,
        permission_mode: level.map(|level| level.id().to_string()),
        agent_mode: agent.mode,
    })
}

// ---- Looking ----------------------------------------------------------------

async fn get(ctx: AppContext, params: Value) -> Answer {
    let BoardGetParams {
        project_id,
        include_older_done,
    } = read(params)?;
    let root = root_of(&ctx, Some(project_id)).await?;
    let board = blocking(move || {
        let is_shared_checkout = !git::is_git_repo(Path::new(&root));
        Ok((
            board::load(&ctx, &root, include_older_done),
            is_shared_checkout,
        ))
    });
    let (board, is_shared_checkout) = board.await.map_err(failed)?;
    let tasks = board.tasks.into_iter().map(phone_task).collect();
    write(BoardGetResult {
        tasks: with_latest_done(tasks, DONE_BYTES),
        epics: board.epics.into_iter().map(phone_epic).collect(),
        done_count: usize::try_from(board.done_count).unwrap_or(0),
        is_shared_checkout,
    })
}

/// Without the done tasks that finished first, if all of them are over `most`
/// bytes.
fn with_latest_done(mut tasks: Vec<BoardTask>, most: usize) -> Vec<BoardTask> {
    let mut done: Vec<&BoardTask> = tasks
        .iter()
        .filter(|t| t.status == TaskStatus::Done)
        .collect();
    done.sort_by_key(|t| Reverse(t.completed_at));
    let mut left = most;
    let kept = done.into_iter().take_while(|task| {
        let length = serde_json::to_string(task).map_or(0, |text| text.len());
        let fits = length <= left;
        left = left.saturating_sub(length);
        fits
    });
    let kept: HashSet<String> = kept.map(|t| t.id.clone()).collect();
    tasks.retain(|t| t.status != TaskStatus::Done || kept.contains(&t.id));
    tasks
}

async fn summaries(ctx: AppContext) -> Answer {
    let read = blocking(move || {
        let projects = ctx.state.remote.hub.projects(&ctx.state);
        Ok((projects, db::board_summaries(ctx.db())))
    });
    let (projects, summaries) = read.await.map_err(failed)?;
    let count = |tasks: i64| usize::try_from(tasks).unwrap_or(0);
    let boards = projects.into_iter().filter_map(|(project, root)| {
        let of = summaries.iter().find(|s| s.project_root == root)?;
        Some(BoardSummary {
            project_id: project.id,
            backlog: count(of.backlog),
            todo: count(of.todo),
            in_progress: count(of.in_progress),
            review: count(of.review),
            done: count(of.done),
        })
    });
    write(BoardSummariesResult {
        boards: boards.collect(),
    })
}

async fn task_of(ctx: &AppContext, task_id: String) -> Outcome<Task> {
    let work = ctx.clone();
    let found = blocking(move || Ok(db::get_task(work.db(), &task_id)));
    let gone = || error(ErrorCode::NotFound, "That task is gone.");
    found.await.map_err(failed)?.ok_or_else(gone)
}

async fn task(ctx: AppContext, params: Value) -> Answer {
    let BoardTaskParams { task_id } = read(params)?;
    let found = task_of(&ctx, task_id).await?;
    let thread_id = found.thread_id.clone();
    let thread = blocking(move || Ok(thread_id.and_then(|id| task_thread(&ctx, &id))));
    write(BoardTaskResult {
        thread: thread.await.map_err(failed)?,
        description: found.description.clone(),
        agent: phone_agent(found.agent.clone()),
        task: phone_task(found),
    })
}

/// None: it was deleted.
fn task_thread(ctx: &AppContext, thread_id: &str) -> Option<TaskThread> {
    let row = db::get_thread(ctx.db(), thread_id)?;
    let picked = Picked::of(ctx, &row);
    let effort = picked.row.effort.clone();
    let options = picked.options(ctx);
    let worktree = row.worktree_path.map(PathBuf::from);
    let checkout = worktree
        .clone()
        .unwrap_or_else(|| PathBuf::from(&row.project_root));
    let name = |path: PathBuf| Some(path.file_name()?.to_string_lossy().into_owned());
    let mode = options.mode.and_then(picked_name);
    Some(TaskThread {
        agent: options.agent,
        model: options
            .model_name
            .or(Some(options.model).filter(|m| !m.is_empty())),
        effort: options.effort.and_then(picked_name).or(effort),
        permission: options.permission.filter(|_| mode.is_none()),
        mode,
        worktree: worktree.and_then(name),
        checkout_path: Some(checkout.to_string_lossy().into_owned()),
        branch: git::current_branch(&checkout).unwrap_or_default(),
    })
}

fn picked_name(Choices { value, options }: Choices) -> Option<String> {
    let value = value?;
    let option = options.into_iter().find(|o| o.value == value);
    Some(option.map_or(value, |o| o.name))
}

/// What a task with this set for it would start with.
fn select(ctx: &AppContext, agent: &AgentDefaults, size: Option<&str>) -> RowSelection {
    lifecycle::select(&ctx.state, &AgentDefaults::default(), agent, size)
}

async fn options(ctx: AppContext, params: Value) -> Answer {
    let BoardOptionsParams { agent, size } = read(params)?;
    let agent = saved_agent(agent)?.cleaned().map_err(failed)?;
    let size = size.map(named).transpose()?;
    let options = blocking(move || {
        let row = select(&ctx, &agent, size.as_deref());
        Ok(Picked::new(&ctx, row, None).options(&ctx))
    });
    write(options.await.map_err(failed)?)
}

// ---- Changing it ------------------------------------------------------------

async fn open_thread(ctx: AppContext, params: Value) -> Answer {
    let BoardProjectParams { project_id } = read(params)?;
    let root = root_of(&ctx, Some(project_id)).await?;
    let opened = board::open_project_thread(&ctx, root);
    write(BoardOpenThreadResult {
        thread_id: opened.await.map_err(failed)?,
    })
}

/// Its threads go first, as in the window. One that's gone was removed before.
async fn remove_project(ctx: AppContext, params: Value) -> Answer {
    let BoardProjectParams { project_id } = read(params)?;
    let work = ctx.clone();
    see_through(&ctx, async move {
        let state = work.state.clone();
        let found = blocking(move || {
            let mut listed = state.remote.hub.projects(&state).into_iter();
            // Whether or not its folder is still there.
            let found = listed.find(|(p, root)| p.id == project_id || *root == project_id);
            Ok(found.map(|(_, root)| {
                let all = db::list_all_threads(&state.db).into_iter();
                let own = all.filter(|t| t.project_root == root);
                let ids: Vec<_> = own.map(|t| t.id).collect();
                (root, ids)
            }))
        });
        let Some((root, ids)) = found.await? else {
            return Ok(());
        };
        for id in ids {
            history::delete_thread(&work, id).await?;
        }
        board::remove_project(&work, root.clone()).await?;
        hub::forget_nav_project(&work.state, &root);
        // The window's own list goes by what the user did in it.
        work.emit("project://removed", json!({ "projectRoot": root }))
    })
    .await?;
    write(BoardDone {})
}

async fn create_task(ctx: AppContext, params: Value) -> Answer {
    let params: BoardCreateTaskParams = read(params)?;
    let task = NewTask {
        title: params.title,
        description: params.description,
        status: params.status.map(named).transpose()?,
        priority: params.priority.map(named).transpose()?,
        size: params.size.map(named).transpose()?,
        epic_id: params.epic_id,
        agent: saved_agent(params.agent)?,
    };
    let root = root_of(&ctx, Some(params.project_id)).await?;
    let created = board::create_task(&ctx, root, task).await.map_err(failed)?;
    write(BoardCreateTaskResult {
        task: phone_task(created),
    })
}

async fn update_task(ctx: AppContext, params: Value) -> Answer {
    let params: BoardUpdateTaskParams = read(params)?;
    let patch = TaskPatch {
        title: params.title,
        description: params.description,
        status: None,
        priority: params.priority.map(named).transpose()?,
        size: match params.size {
            Some(size) => Some(size.map(named).transpose()?),
            None => None,
        },
        epic_id: params.epic_id,
        agent: params.agent.map(saved_agent).transpose()?,
    };
    let task = task_of(&ctx, params.task_id).await?;
    let updated = board::update_task(&ctx, task.id, patch);
    updated.await.map_err(failed)?;
    write(BoardDone {})
}

async fn move_task(ctx: AppContext, params: Value) -> Answer {
    let BoardMoveTaskParams {
        task_id,
        status,
        before_task_id,
    } = read(params)?;
    let to = named(status)?;
    let task = task_of(&ctx, task_id).await?;
    if status == TaskStatus::Done && task.status != to {
        let refused = "A task is finished to get it into Done.";
        return Err(error(ErrorCode::InvalidParams, refused));
    }
    let moved = board::move_task(&ctx, task.id, to, before_task_id);
    moved.await.map_err(failed)?;
    write(BoardDone {})
}

/// One that's gone already is fine: that's how the phone wants it.
async fn delete_task(ctx: AppContext, params: Value) -> Answer {
    let BoardTaskParams { task_id } = read(params)?;
    let deleted = board::delete_task(&ctx, task_id);
    deleted.await.map_err(failed)?;
    write(BoardDone {})
}

async fn start_task(ctx: AppContext, params: Value) -> Answer {
    let BoardStartTaskParams { task_id, agent } = read(params)?;
    let agent = agent.map(saved_agent).transpose()?;
    let task = task_of(&ctx, task_id).await?;
    let options = match agent {
        None => StartOptions::default(),
        // All of it said, so that nothing set for the task fills a gap.
        Some(agent) => {
            let agent = agent.cleaned().map_err(failed)?;
            let RowSelection {
                backend_id,
                model,
                effort,
                agent_mode,
                level,
            } = select(&ctx, &agent, task.size.as_deref());
            StartOptions {
                backend_id: Some(backend_id),
                model: Some(model).filter(|m| !m.is_empty()),
                effort,
                agent_mode,
                permission_level: Some(level.id().to_string()),
                by_project_thread: false,
            }
        }
    };
    let work = ctx.clone();
    let started = see_through(&ctx, async move {
        lifecycle::start_task(&work, task.id, options).await
    });
    write(BoardStartTaskResult {
        thread_id: started.await?,
    })
}

async fn finish_task(ctx: AppContext, params: Value) -> Answer {
    let BoardFinishTaskParams {
        task_id,
        is_confirmed,
    } = read(params)?;
    let task = task_of(&ctx, task_id).await?;
    // The answer got lost: it was done.
    if task.status == "done" {
        return write(BoardFinishTaskResult::default());
    }
    let (work, id) = (ctx.clone(), task.id.clone());
    let outcome = see_through(&ctx, async move {
        lifecycle::finish_task(&work, id, None, is_confirmed).await
    });
    let needs_confirmation = match outcome.await? {
        FinishOutcome::Done { .. } => None,
        FinishOutcome::NeedsConfirmation { changes } => {
            Some(confirmation(task.id, task.number, changes))
        }
    };
    write(BoardFinishTaskResult { needs_confirmation })
}

async fn create_epic(ctx: AppContext, params: Value) -> Answer {
    let BoardCreateEpicParams {
        project_id,
        title,
        description,
        color,
    } = read(params)?;
    let color = color.map(checked_color).transpose()?;
    let root = root_of(&ctx, Some(project_id)).await?;
    let epic = NewEpic {
        title,
        description,
        color,
    };
    let created = board::create_epic(&ctx, root, epic).await.map_err(failed)?;
    write(BoardCreateEpicResult {
        epic: phone_epic(created),
    })
}

async fn update_epic(ctx: AppContext, params: Value) -> Answer {
    let params: BoardUpdateEpicParams = read(params)?;
    let patch = EpicPatch {
        title: params.title,
        description: params.description,
        color: params.color.map(checked_color).transpose()?,
        archived: params.is_archived,
    };
    let (work, id) = (ctx.clone(), params.epic_id.clone());
    let found = blocking(move || Ok(db::get_epic(work.db(), &id)));
    if found.await.map_err(failed)?.is_none() {
        return Err(error(ErrorCode::NotFound, "That epic is gone."));
    }
    let updated = board::update_epic(&ctx, params.epic_id, patch);
    updated.await.map_err(failed)?;
    write(BoardDone {})
}

/// The window puts it into its styles as it is.
fn checked_color(color: String) -> Outcome<String> {
    let digits = color.strip_prefix('#').unwrap_or_default();
    if digits.len() == 6 && digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Ok(color);
    }
    let invalid = "An epic's color is six digits, as #a855f7.";
    Err(error(ErrorCode::InvalidParams, invalid))
}

/// As `delete_task`.
async fn delete_epic(ctx: AppContext, params: Value) -> Answer {
    let BoardEpicParams { epic_id } = read(params)?;
    let deleted = board::delete_epic(&ctx, epic_id);
    deleted.await.map_err(failed)?;
    write(BoardDone {})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_long_boards_oldest_done_tasks_stay_behind() {
        let task = |id: &str, status, completed_at| BoardTask {
            id: id.into(),
            number: 1,
            title: "Fix the build".into(),
            status,
            priority: TaskPriority::Medium,
            size: None,
            epic_id: None,
            thread_id: None,
            created_at: 1,
            updated_at: 1,
            started_at: None,
            completed_at,
        };
        let tasks = vec![
            task("a", TaskStatus::Done, Some(20)),
            task("b", TaskStatus::Done, Some(10)),
            task("c", TaskStatus::Done, Some(30)),
            task("d", TaskStatus::Todo, None),
        ];
        let ids = |most| {
            let kept = with_latest_done(tasks.clone(), most).into_iter();
            kept.map(|t| t.id).collect::<Vec<_>>()
        };
        assert_eq!(ids(DONE_BYTES), ["a", "b", "c", "d"]);
        let one = serde_json::to_string(&tasks[0]).unwrap().len();
        assert_eq!(ids(one * 2), ["a", "c", "d"]);
        assert_eq!(ids(0), ["d"]);
    }

    #[test]
    fn a_newer_phones_words_are_refused() {
        assert_eq!(named(TaskStatus::InProgress).unwrap(), "in_progress");
        let unknown = named(TaskStatus::Unknown).unwrap_err();
        assert_eq!(unknown.code, ErrorCode::InvalidParams);
        assert_eq!(
            by_name::<TaskStatus>("review".into()),
            Some(TaskStatus::Review)
        );
        assert_eq!(checked_color("#A855f7".into()).unwrap(), "#A855f7");
        assert!(checked_color("red".into()).is_err());
    }
}
