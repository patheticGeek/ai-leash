//! Project boards: a Kanban board of tasks per project (see `db/tasks.rs`
//! and `db/epics.rs` for storage). This module is the host API's `board.*`
//! methods and its topics `board` and `boards`; starting and finishing a task
//! is `lifecycle.rs`. Every write, a client's or an agent's tool call, says so
//! with `changed`.

pub mod lifecycle;
pub mod messaging;
pub mod read_thread;
pub mod task_mentions;
pub mod thread_mentions;

use crate::app_context::AppContext;
use crate::checkouts::project_root;
use crate::db::{self, AgentDefaults, Epic, EpicPatch, NewEpic, NewTask, Task, TaskPatch};
use crate::git;
use crate::git_heads;
use crate::host::paging::size;
use crate::host::{blocking, Answer, Caller, Follow, Handle, Join};
use crate::state::AppState;
use crate::thread::list;
use crate::thread::selection::Selection;
use crate::tools::PermissionLevel;
use ai_leash_protocol::board::*;
use ai_leash_protocol::composer::TaskTarget;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::projects::ProjectParams;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::threads::{LinkTasksParams, ThreadPick, ThreadResult};
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;
use std::cmp::Reverse;
use std::collections::HashSet;
use std::path::Path;
use std::sync::Mutex;

/// How far back the Done column reaches by default, in seconds — the
/// rest is behind "load older".
const RECENT_DONE_WINDOW_SECS: i64 = 30 * 24 * 60 * 60;

/// How many tasks there are, as those who follow the topic `boards` know it.
/// Held while a board is read and told, so that an older one can't follow a
/// newer one.
#[derive(Default)]
pub struct Told(Mutex<Option<Vec<BoardSummary>>>);

/// Something on a project's board changed. Its followers are told before this
/// returns, so before whoever did it gets the answer.
pub(crate) fn changed(ctx: &AppContext, project_id: &str) {
    changed_in(&ctx.state, project_id);
}

pub(crate) fn changed_in(state: &AppState, project_id: &str) {
    let mut told = state.boards_told.0.lock().unwrap();
    for include_older_done in [false, true] {
        let of = BoardParams {
            project_id: project_id.to_string(),
            include_older_done,
        };
        let stream = BoardTopic::stream(&of);
        if !state.topics.is_followed::<BoardTopic>(&stream) {
            continue;
        }
        match load(state, &of) {
            Ok(board) => {
                let event = BoardEvent::Changed { board };
                state.topics.tell::<BoardTopic>(&stream, event);
            }
            Err(why) => eprintln!("the board can't be read: {}", why.message),
        }
    }
    count(state, &mut told);
    drop(told);
    crate::remote::on_board_changed(state);
}

/// Counts the tasks, and tells if that's news.
fn count(state: &AppState, told: &mut Option<Vec<BoardSummary>>) -> Vec<BoardSummary> {
    let boards = db::board_summaries(&state.db);
    let before = told.replace(boards.clone());
    if before.is_some_and(|before| before != boards) {
        let event = BoardsEvent::Changed {
            boards: boards.clone(),
        };
        state.topics.tell::<BoardsTopic>("", event);
    }
    boards
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn load(state: &AppState, of: &BoardParams) -> Answer<Board> {
    let db = &state.db;
    let root = project_root(state, &of.project_id)?;
    let done_since = (!of.include_older_done).then(|| now() - RECENT_DONE_WINDOW_SECS);
    let tasks = db::list_tasks(db, &root, done_since);
    let mut threads = db::threads_on_board(db, &of.project_id, None);
    let on_board = |task: Task| {
        let threads = threads.remove(&task.id);
        card(task, threads.unwrap_or_default())
    };
    // Once asked for, it's told when there's another or a first one.
    git_heads::branch(state, Path::new(&root));
    Ok(Board {
        tasks: tasks.into_iter().map(on_board).collect(),
        epics: db::list_epics(db, &root).into_iter().map(epic).collect(),
        done_count: usize::try_from(db::count_done_tasks(db, &root)).unwrap_or(0),
        is_cut: false,
        is_shared_checkout: !git::is_git_repo(Path::new(&root)),
        parallel_main_checkout_tasks: db::parallel_main_checkout_tasks(db, &root),
    })
}

/// The board as `caller` gets it. For a phone it's one message, however many
/// tasks there are.
fn board_for(caller: &Caller, mut board: Board) -> Board {
    if matches!(caller, Caller::Phone { .. }) {
        let most = caller.max_bytes().saturating_sub(size(&board.epics));
        board.is_cut = !keep_first(&mut board.tasks, most);
    }
    board
}

/// Leaves as many of `tasks` as take `most` bytes: the open ones first, those
/// that are worked on before those that wait, then the done ones, the latest
/// first. Whether all the open ones are still there.
fn keep_first(tasks: &mut Vec<BoardTask>, most: usize) -> bool {
    let place = |task: &&BoardTask| {
        let column = match task.status {
            TaskStatus::InProgress => 0,
            TaskStatus::Review => 1,
            TaskStatus::Todo => 2,
            TaskStatus::Backlog | TaskStatus::Unknown => 3,
            TaskStatus::Done => 4,
        };
        // Only a done one has a time. The others stay in their column's order.
        (column, Reverse(task.completed_at))
    };
    let mut all = Vec::from_iter(tasks.iter());
    all.sort_by_key(place);
    let mut left = most;
    let kept = all.into_iter().take_while(|task| {
        let length = size(task);
        let fits = length <= left;
        left = left.saturating_sub(length);
        fits
    });
    let kept = HashSet::<String>::from_iter(kept.map(|task| task.id.clone()));
    let is_kept = |task: &BoardTask| kept.contains(&task.id);
    let mut open = tasks.iter().filter(|task| task.status != TaskStatus::Done);
    let has_all = open.all(is_kept);
    tasks.retain(is_kept);
    has_all
}

// ---- Shapes -----------------------------------------------------------------

/// The database has a status, a priority and a size by the names the protocol
/// has for them. An unknown one is a newer client's.
fn named(value: impl Serialize) -> Answer<String> {
    let name = serde_json::to_value(value).ok();
    let name = name.as_ref().and_then(Value::as_str);
    let known = name.filter(|name| *name != "unknown");
    known.map(str::to_string).ok_or_else(|| {
        HostError::invalid_params("AI Leash on the computer doesn't know that. Update it there.")
    })
}

fn by_name<T: DeserializeOwned>(name: String) -> Option<T> {
    serde_json::from_value(Value::String(name)).ok()
}

/// A task as the board has it, with its threads (`db::threads_on_board`).
fn card(task: Task, threads: Vec<LinkedThread>) -> BoardTask {
    let first = threads.first();
    let shown = first.filter(|thread| !thread.is_done || task.status == "done");
    let thread_id = shown.map(|thread| thread.id.clone());
    BoardTask {
        id: task.id,
        number: task.number,
        label: task.label,
        title: task.title,
        status: by_name(task.status).unwrap_or(TaskStatus::Unknown),
        priority: by_name(task.priority).unwrap_or(TaskPriority::Unknown),
        size: task.size.and_then(by_name),
        epic_id: task.epic_id,
        thread_id,
        threads,
        created_at: task.created_at,
        updated_at: task.updated_at,
        started_at: task.started_at,
        completed_at: task.completed_at,
        issue_url: task.issue_url,
        pull_request_url: task.pull_request_url,
        is_dropped: task.dropped,
        description: None,
        pick: None,
    }
}

/// All there is to a task.
fn whole(state: &AppState, mut task: Task) -> BoardTask {
    let threads =
        db::threads_on_board(&state.db, &task.project_id, Some(&task.id)).remove(&task.id);
    let description = std::mem::take(&mut task.description);
    let pick = pick(std::mem::take(&mut task.agent));
    BoardTask {
        description: Some(description).filter(|text| !text.is_empty()),
        pick: Some(pick).filter(|pick| *pick != ThreadPick::default()),
        ..card(task, threads.unwrap_or_default())
    }
}

fn epic(epic: Epic) -> BoardEpic {
    BoardEpic {
        id: epic.id,
        title: epic.title,
        description: Some(epic.description).filter(|text| !text.is_empty()),
        color: epic.color,
        is_archived: epic.archived,
        open_count: epic.open_count,
        done_count: epic.done_count,
        dropped_count: epic.dropped_count,
        last_change_at: epic.last_change,
    }
}

fn pick(agent: AgentDefaults) -> ThreadPick {
    let level = agent.permission_mode.as_deref();
    ThreadPick {
        agent: agent.model_backend_id,
        model: agent.model,
        effort: agent.effort,
        mode: agent.agent_mode,
        permission: level.and_then(PermissionLevel::parse).map(list::permission),
    }
}

fn permission_mode(pick: &ThreadPick) -> Answer<Option<String>> {
    let level = |permission| {
        list::level(permission)
            .ok_or_else(|| HostError::invalid_params("There's no such permission."))
    };
    let level = pick.permission.map(level).transpose()?;
    Ok(level.map(|level| level.id().to_string()))
}

fn saved_pick(pick: ThreadPick) -> Answer<AgentDefaults> {
    Ok(AgentDefaults {
        permission_mode: permission_mode(&pick)?,
        backend_id: None,
        model_backend_id: pick.agent,
        model: pick.model,
        effort: pick.effort,
        agent_mode: pick.mode,
    })
}

/// Who would work on `task`, were it started with `pick`: what the topic
/// `composer` tells in the place of a message box.
pub(crate) fn selection(state: &AppState, pick: ThreadPick, task: TaskTarget) -> Answer<Selection> {
    let set = saved_pick(task.pick.unwrap_or_default())?;
    let size = task.size.map(named).transpose()?;
    // As `board.start_task` takes it.
    let picked = AgentDefaults {
        permission_mode: permission_mode(&pick)?,
        backend_id: pick.agent,
        model_backend_id: None,
        model: pick.model,
        effort: pick.effort,
        agent_mode: pick.mode,
    };
    Ok(lifecycle::select(state, &picked, &set, size.as_deref()))
}

/// The views put it into their styles as it is.
fn check_color(color: &str) -> Answer<()> {
    let digits = color.strip_prefix('#').unwrap_or_default();
    if digits.len() == 6 && digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Ok(());
    }
    let invalid = "An epic's color is six digits, like #a855f7.";
    Err(HostError::invalid_params(invalid))
}

pub(crate) fn find_task(state: &AppState, id: &str) -> Answer<Task> {
    db::get_task(&state.db, id).ok_or_else(|| HostError::not_found("That task is gone."))
}

// ---- Looking ----------------------------------------------------------------

impl Follow for BoardTopic {
    fn stream(p: &BoardParams) -> String {
        let older = if p.include_older_done { "+older" } else { "" };
        format!("{}{older}", p.project_id)
    }

    async fn state(ctx: &AppContext, caller: &Caller, p: &BoardParams) -> Answer<Board> {
        let (ctx, caller, p) = (ctx.clone(), caller.clone(), p.clone());
        blocking(move || Ok(board_for(&caller, load(&ctx.state, &p)?))).await
    }

    /// Each has the whole board.
    fn join(waiting: &mut BoardEvent, next: BoardEvent) -> Join<BoardEvent> {
        *waiting = next;
        Join::Joined
    }

    fn told_to(caller: &Caller, event: BoardEvent) -> Option<BoardEvent> {
        Some(match event {
            BoardEvent::Changed { board } => BoardEvent::Changed {
                board: board_for(caller, board),
            },
            other => other,
        })
    }
}

impl Follow for BoardsTopic {
    async fn state(ctx: &AppContext, _: &Caller, _: &Empty) -> Answer<BoardSummaries> {
        let ctx = ctx.clone();
        // What a new follower starts from has to be what later counts are
        // compared with.
        blocking(move || {
            let mut told = ctx.state.boards_told.0.lock().unwrap();
            Ok(BoardSummaries {
                boards: count(&ctx.state, &mut told),
            })
        })
        .await
    }

    /// Each has all of them.
    fn join(waiting: &mut BoardsEvent, next: BoardsEvent) -> Join<BoardsEvent> {
        *waiting = next;
        Join::Joined
    }
}

impl Handle for BoardTaskGet {
    async fn handle(ctx: &AppContext, _: &Caller, p: TaskParams) -> Answer<TaskResult> {
        let ctx = ctx.clone();
        blocking(move || {
            let task = whole(&ctx.state, find_task(&ctx.state, &p.task_id)?);
            Ok(TaskResult { task })
        })
        .await
    }
}

impl Handle for BoardFindTask {
    async fn handle(ctx: &AppContext, _: &Caller, p: FindTaskParams) -> Answer<FoundTask> {
        let ctx = ctx.clone();
        blocking(move || {
            let Some(task) = db::task_by_handle(&ctx.state.db, &p.handle) else {
                return Ok(FoundTask::default());
            };
            Ok(FoundTask {
                project_id: Some(task.project_id.clone()),
                task: Some(whole(&ctx.state, task)),
            })
        })
        .await
    }
}

// ---- Changing it ------------------------------------------------------------

/// The id of `project_root`'s board thread, created on first use — opening a
/// project's board is opening this thread.
pub(crate) fn open_thread(ctx: &AppContext, project_root: &str) -> String {
    let id = db::ensure_project_thread(ctx.db(), project_root);
    list::changed(ctx, &id);
    id
}

impl Handle for BoardOpenThread {
    async fn handle(ctx: &AppContext, _: &Caller, p: ProjectParams) -> Answer<ThreadResult> {
        let ctx = ctx.clone();
        blocking(move || {
            let root = project_root(&ctx.state, &p.project_id)?;
            let id = open_thread(&ctx, &root);
            Ok(ThreadResult {
                thread: list::get(&ctx.state, &id)?,
            })
        })
        .await
    }
}

impl Handle for BoardCreateTask {
    async fn handle(ctx: &AppContext, _: &Caller, p: CreateTaskParams) -> Answer<TaskResult> {
        let ctx = ctx.clone();
        blocking(move || {
            let root = project_root(&ctx.state, &p.project_id)?;
            let task_id = p.task_id.as_deref();
            if task_id.is_some_and(|id| uuid::Uuid::try_parse(id).is_err()) {
                return Err(HostError::invalid_params("A task's id is a UUID."));
            }
            let new = NewTask {
                id: p.task_id,
                title: p.title,
                description: p.description.unwrap_or_default(),
                status: p.status.map(named).transpose()?,
                priority: p.priority.map(named).transpose()?,
                size: p.size.map(named).transpose()?,
                epic_id: p.epic_id,
                agent: saved_pick(p.pick.unwrap_or_default())?,
                label: p.label,
                issue_url: p.issue_url,
                pull_request_url: p.pull_request_url,
            };
            let task = db::create_task(ctx.db(), &root, new)?;
            changed(&ctx, &task.project_id);
            Ok(TaskResult {
                task: whole(&ctx.state, task),
            })
        })
        .await
    }
}

impl Handle for BoardUpdateTask {
    async fn handle(ctx: &AppContext, _: &Caller, p: UpdateTaskParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            let task = find_task(&ctx.state, &p.task_id)?;
            let status = p.status.map(named).transpose()?;
            if status.as_deref() == Some("done") && task.status != "done" {
                let refused = "A task is finished to get it into Done.";
                return Err(HostError::invalid_params(refused));
            }
            let patch = TaskPatch {
                title: p.title,
                description: p.description.map(Option::unwrap_or_default),
                status,
                priority: p.priority.map(named).transpose()?,
                size: match p.size {
                    Some(size) => Some(size.map(named).transpose()?),
                    None => None,
                },
                epic_id: p.epic_id,
                agent: p.pick.map(saved_pick).transpose()?,
                label: p.label,
                issue_url: p.issue_url,
                pull_request_url: p.pull_request_url,
            };
            let is_renamed = patch.title.is_some() || patch.label.is_some();
            let place = p.before_task_id.as_ref().map(Option::as_deref);
            let task = db::change_task(ctx.db(), &task.id, patch, place)?;
            changed(&ctx, &task.project_id);
            if is_renamed {
                threads_changed(&ctx, &db::threads_of_task(ctx.db(), &task.id));
            }
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for BoardDeleteTask {
    /// One that's gone already is as it was asked for.
    async fn handle(ctx: &AppContext, _: &Caller, p: TaskParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            let threads = db::threads_of_task(ctx.db(), &p.task_id);
            if let Some(task) = db::delete_task(ctx.db(), &p.task_id) {
                changed(&ctx, &task.project_id);
                threads_changed(&ctx, &threads);
            }
            Ok(Empty {})
        })
        .await
    }
}

/// A thread's row names the tasks it works on.
pub(crate) fn threads_changed(ctx: &AppContext, thread_ids: &[String]) {
    for id in thread_ids {
        list::changed(ctx, id);
    }
}

/// A thread's tasks name it and say whether it's done: that, or which tasks
/// they are, has changed.
pub(crate) fn links_changed(ctx: &AppContext, thread_id: &str) {
    let thread = db::get_thread(ctx.db(), thread_id);
    if let Some(project_id) = thread.and_then(|thread| thread.project_id) {
        changed(ctx, &project_id);
    }
}

impl Handle for ThreadsLinkTasks {
    async fn handle(ctx: &AppContext, _: &Caller, p: LinkTasksParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            list::get(&ctx.state, &p.thread_id)?;
            db::link_tasks(ctx.db(), &p.thread_id, &p.link, &p.unlink)?;
            list::changed(&ctx, &p.thread_id);
            links_changed(&ctx, &p.thread_id);
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for BoardCreateEpic {
    async fn handle(ctx: &AppContext, _: &Caller, p: CreateEpicParams) -> Answer<EpicResult> {
        let ctx = ctx.clone();
        blocking(move || {
            let root = project_root(&ctx.state, &p.project_id)?;
            p.color.as_deref().map(check_color).transpose()?;
            let new = NewEpic {
                title: p.title,
                description: p.description.unwrap_or_default(),
                color: p.color,
            };
            let created = db::create_epic(ctx.db(), &root, new)?;
            changed(&ctx, &created.project_id);
            Ok(EpicResult {
                epic: epic(created),
            })
        })
        .await
    }
}

impl Handle for BoardUpdateEpic {
    async fn handle(ctx: &AppContext, _: &Caller, p: UpdateEpicParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            p.color.as_deref().map(check_color).transpose()?;
            let patch = EpicPatch {
                title: p.title,
                description: p.description.map(Option::unwrap_or_default),
                color: p.color,
                archived: p.is_archived,
            };
            let updated = db::update_epic(ctx.db(), &p.epic_id, patch)?;
            let updated = updated.ok_or_else(|| HostError::not_found("That epic is gone."))?;
            changed(&ctx, &updated.project_id);
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for BoardDeleteEpic {
    /// As a task.
    async fn handle(ctx: &AppContext, _: &Caller, p: EpicParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            if let Some(epic) = db::delete_epic(ctx.db(), &p.epic_id) {
                changed(&ctx, &epic.project_id);
            }
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for BoardUpdate {
    async fn handle(ctx: &AppContext, _: &Caller, p: UpdateBoardParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            let root = project_root(&ctx.state, &p.project_id)?;
            if let Some(allowed) = p.parallel_main_checkout_tasks {
                db::set_parallel_main_checkout_tasks(ctx.db(), &root, allowed);
                changed(&ctx, &p.project_id);
            }
            Ok(Empty {})
        })
        .await
    }
}

/// Forgets a project's whole board, for when the project itself is removed
/// from the app.
pub(crate) fn forget_project(ctx: &AppContext, project_id: &str, project_root: &str) {
    db::delete_project_board(ctx.db(), project_root);
    changed(ctx, project_id);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::{test_context, TestContext};
    use crate::host::paging::MAX_BYTES;
    use crate::host::Connection;
    use crate::remote::MAX_MESSAGE_BYTES;
    use crate::thread::composer::tests::{agents, ask};
    use ai_leash_protocol::envelope::{ErrorCode, FromHost, Subscribe};
    use ai_leash_protocol::host::Access;
    use serde_json::json;
    use std::process::Command;
    use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

    /// A project's folder and id.
    fn project(t: &TestContext) -> (String, String) {
        let id = uuid::Uuid::new_v4();
        let root = crate::test_support::scratch_dir().join(format!("board-{id}/shop"));
        std::fs::create_dir_all(&root).unwrap();
        let root = root.to_str().unwrap().to_string();
        let id = db::ensure_project(t.ctx.db(), &root);
        (root, id)
    }

    fn git(root: &str, args: &[&str]) {
        let out = Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com"])
            .args(["-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(root)
            .output()
            .unwrap();
        assert!(out.status.success(), "{args:?}");
    }

    async fn create(t: &TestContext, params: Value) -> BoardTask {
        let made = ask(t, "board.create_task", params).await.unwrap();
        serde_json::from_value(made["task"].clone()).unwrap()
    }

    async fn get(t: &TestContext, task_id: &str) -> BoardTask {
        let found = ask(t, "board.task", json!({ "taskId": task_id })).await;
        serde_json::from_value(found.unwrap()["task"].clone()).unwrap()
    }

    fn board(t: &TestContext, project_id: &str) -> Board {
        let of = BoardParams {
            project_id: project_id.into(),
            include_older_done: false,
        };
        load(&t.ctx.state, &of).unwrap()
    }

    fn titles(board: &Board, status: TaskStatus) -> Vec<&str> {
        let tasks = board.tasks.iter().filter(|t| t.status == status);
        tasks.map(|t| t.title.as_str()).collect()
    }

    struct Follower<S, E> {
        connection: Connection,
        messages: UnboundedReceiver<String>,
        taken: u64,
        of: std::marker::PhantomData<(S, E)>,
    }

    impl<S: DeserializeOwned, E: DeserializeOwned> Follower<S, E> {
        async fn new(t: &TestContext, topic: &str, params: Value) -> (Self, S) {
            let (send, messages) = unbounded_channel();
            let connection = Connection::new(&t.ctx, Caller::Window, move |message| {
                let _ = send.send(message);
            });
            connection.subscribe(Subscribe {
                id: "s1".into(),
                topic: topic.into(),
                params,
            });
            let of = std::marker::PhantomData;
            let mut follower = Self {
                connection,
                messages,
                taken: 0,
                of,
            };
            let (state, _) = follower.next().await;
            (follower, state.unwrap())
        }

        async fn next(&mut self) -> (Option<S>, Vec<E>) {
            let message = self.messages.recv().await.unwrap();
            self.taken += 1;
            self.connection.ack(self.taken);
            let FromHost::<S, E>::Event {
                state,
                events,
                error: None,
                ..
            } = serde_json::from_str(&message).unwrap()
            else {
                panic!("{message}");
            };
            (state, events.unwrap_or_default())
        }
    }

    #[tokio::test]
    async fn a_task_is_made_changed_and_moved() {
        let t = test_context();
        let (_, project) = project(&t);
        let new = |title: &str| json!({ "projectId": project, "title": title });
        let a = create(&t, new("a")).await;
        assert_eq!(
            (a.status, a.priority),
            (TaskStatus::Todo, TaskPriority::Medium)
        );
        let b = create(
            &t,
            json!({
                "projectId": project, "title": "b", "description": "How it goes.",
                "status": "review", "priority": "urgent", "size": "xl",
                "pick": { "agent": "claude", "permission": "full_access" },
            }),
        )
        .await;
        assert_eq!(get(&t, &b.id).await, b);
        let handle = json!({ "handle": &b.id[..8] });
        let found = ask(&t, "board.find_task", handle.clone()).await.unwrap();
        assert_eq!(found["task"]["id"], json!(b.id));
        assert_eq!(found["projectId"], json!(project));
        assert_eq!(b.size, Some(TaskSize::Xl));
        let pick = b.pick.unwrap();
        assert_eq!(pick.agent.as_deref(), Some("claude"));

        // All at once, and the rest stays.
        let patch = json!({
            "taskId": b.id, "status": "todo", "beforeTaskId": a.id, "size": null, "title": "c",
        });
        ask(&t, "board.update_task", patch).await.unwrap();
        let now = get(&t, &b.id).await;
        assert_eq!((now.size, now.priority), (None, TaskPriority::Urgent));
        assert_eq!(now.description.as_deref(), Some("How it goes."));
        let clear = json!({ "taskId": b.id, "description": null });
        ask(&t, "board.update_task", clear).await.unwrap();
        assert_eq!(get(&t, &b.id).await.description, None);
        let board = board(&t, &project);
        assert_eq!(titles(&board, TaskStatus::Todo), ["c", "a"]);
        // The board has the cards alone.
        assert!(board
            .tasks
            .iter()
            .all(|t| t.description.is_none() && t.pick.is_none()));

        let gone = json!({ "taskId": b.id });
        ask(&t, "board.delete_task", gone.clone()).await.unwrap();
        ask(&t, "board.delete_task", gone.clone()).await.unwrap();
        let looked = ask(&t, "board.task", gone).await.unwrap_err();
        assert_eq!(looked.code, ErrorCode::NotFound);
        let found = ask(&t, "board.find_task", handle).await.unwrap();
        assert_eq!(found, json!({}));
    }

    #[tokio::test]
    async fn what_a_task_cant_be_is_refused() {
        let t = test_context();
        let (_, project) = project(&t);
        let a = create(&t, json!({ "projectId": project, "title": "a" })).await;
        for (method, params, code) in [
            (
                "board.create_task",
                json!({ "projectId": "gone", "title": "b" }),
                ErrorCode::NotFound,
            ),
            // Finishing asks what it may lose.
            (
                "board.update_task",
                json!({ "taskId": a.id, "status": "done" }),
                ErrorCode::InvalidParams,
            ),
            // A newer client's word.
            (
                "board.update_task",
                json!({ "taskId": a.id, "status": "blocked" }),
                ErrorCode::InvalidParams,
            ),
            (
                "board.create_epic",
                json!({ "projectId": project, "title": "E", "color": "red" }),
                ErrorCode::InvalidParams,
            ),
            (
                "board.update_epic",
                json!({ "epicId": "gone", "title": "E" }),
                ErrorCode::NotFound,
            ),
            (
                "board.finish_task",
                json!({ "taskId": a.id, "confirmedTaskId": "another" }),
                ErrorCode::InvalidParams,
            ),
        ] {
            let refused = ask(&t, method, params).await.unwrap_err();
            assert_eq!(refused.code, code, "{method}");
        }
        assert_eq!(titles(&board(&t, &project), TaskStatus::Todo), ["a"]);
    }

    #[tokio::test]
    async fn epics_and_the_boards_own_settings_change() {
        let t = test_context();
        let (_, project) = project(&t);
        let new = json!({ "projectId": project, "title": "Theming", "color": "#A855f7" });
        let made = ask(&t, "board.create_epic", new).await.unwrap();
        let id = made["epic"]["id"].as_str().unwrap();
        for change in [
            json!({ "description": "How it looks." }),
            json!({ "isArchived": true }),
        ] {
            let mut patch = change;
            patch["epicId"] = id.into();
            ask(&t, "board.update_epic", patch).await.unwrap();
        }
        let description = || board(&t, &project).epics[0].description.clone();
        assert_eq!(description().as_deref(), Some("How it looks."));
        let clear = json!({ "epicId": id, "description": null });
        ask(&t, "board.update_epic", clear).await.unwrap();
        assert_eq!(description(), None);
        let on = json!({ "projectId": project, "parallelMainCheckoutTasks": true });
        ask(&t, "board.update", on).await.unwrap();
        let now = board(&t, &project);
        assert!(now.epics[0].is_archived && now.parallel_main_checkout_tasks);
        assert_eq!(now.epics[0].color, "#A855f7");
        // Its folder isn't a git repository.
        assert!(now.is_shared_checkout);

        ask(&t, "board.delete_epic", json!({ "epicId": id }))
            .await
            .unwrap();
        assert!(board(&t, &project).epics.is_empty());
    }

    #[tokio::test]
    async fn who_follows_a_board_hears_of_each_change() {
        let t = test_context();
        let (_, project) = project(&t);
        let of = json!({ "projectId": project });
        let (mut follower, state) = Follower::<Board, BoardEvent>::new(&t, "board", of).await;
        assert!(state.tasks.is_empty());
        let (mut counts, state) =
            Follower::<BoardSummaries, BoardsEvent>::new(&t, "boards", json!({})).await;
        assert!(state.boards.is_empty());

        let a = create(&t, json!({ "projectId": project, "title": "a" })).await;
        let (_, events) = follower.next().await;
        let [BoardEvent::Changed { board }] = &events[..] else {
            panic!("{events:?}");
        };
        assert_eq!(board.tasks[0].id, a.id);
        let (_, events) = counts.next().await;
        let [BoardsEvent::Changed { boards }] = &events[..] else {
            panic!("{events:?}");
        };
        assert_eq!(
            (boards[0].project_id.as_str(), boards[0].todo),
            (&*project, 1)
        );

        // Renaming one counts none anew, so the next they hear is of the last.
        let rename = json!({ "taskId": a.id, "title": "b" });
        ask(&t, "board.update_task", rename).await.unwrap();
        ask(&t, "board.finish_task", json!({ "taskId": a.id }))
            .await
            .unwrap();
        let (_, events) = counts.next().await;
        let [BoardsEvent::Changed { boards }] = &events[..] else {
            panic!("{events:?}");
        };
        assert_eq!((boards[0].todo, boards[0].done), (0, 1));
        loop {
            let (_, events) = follower.next().await;
            let Some(BoardEvent::Changed { board }) = events.last() else {
                panic!("{events:?}");
            };
            if board.done_count == 1 {
                assert_eq!(titles(board, TaskStatus::Done), ["b"]);
                break;
            }
        }
    }

    #[tokio::test]
    async fn a_board_hears_which_thread_its_linked_tasks_show() {
        let t = test_context();
        let (root, project_id) = project(&t);
        let of = json!({ "projectId": project_id });
        let new = json!({ "projectId": project_id, "title": "Linked" });
        let task = create(&t, new).await.id;
        assert!(db::create_thread(t.ctx.db(), "t1", &root, None));
        let (mut follower, state) = Follower::<Board, BoardEvent>::new(&t, "board", of).await;
        assert_eq!(state.tasks[0].thread_id, None);

        let link = json!({ "threadId": "t1", "link": [task] });
        let done = |is_done| json!({ "threadId": "t1", "isDone": is_done });
        let gone = json!({ "threadId": "t1" });
        for (method, params, shown) in [
            ("threads.link_tasks", link, Some("t1")),
            ("threads.set_done", done(true), None),
            ("threads.set_done", done(false), Some("t1")),
            ("threads.delete", gone, None),
        ] {
            ask(&t, method, params).await.unwrap();
            let (_, events) = follower.next().await;
            let Some(BoardEvent::Changed { board }) = events.last() else {
                panic!("{method}");
            };
            assert_eq!(board.tasks[0].thread_id.as_deref(), shown, "{method}");
        }
    }

    #[tokio::test]
    async fn a_started_task_is_finished_once_its_loss_is_agreed_to() {
        let t = test_context();
        agents(&t.ctx.state);
        let (root, project) = project(&t);
        git(&root, &["init", "-q", "-b", "main"]);
        git(&root, &["commit", "-q", "--allow-empty", "-m", "first"]);
        let a = create(&t, json!({ "projectId": project, "title": "a" })).await;
        let pick = json!({ "agent": "local", "permission": "auto_review" });
        let start = json!({ "taskId": a.id, "pick": pick });
        let started = ask(&t, "board.start_task", start).await.unwrap();
        let thread = &started["thread"];
        assert_eq!(thread["taskNumber"], 1);
        assert_eq!(thread["pick"]["permission"], "auto_review");
        let worktree = thread["worktreePath"].as_str().unwrap().to_string();
        std::fs::write(format!("{worktree}/new.txt"), "work").unwrap();

        let new = json!({ "projectId": project, "title": "Theming" });
        let epic = ask(&t, "board.create_epic", new).await.unwrap();
        let epic = epic["epic"]["id"].as_str().unwrap();

        let finish = json!({ "taskId": a.id, "epicId": epic });
        let asked = ask(&t, "board.finish_task", finish.clone()).await.unwrap();
        assert_eq!(asked["outcome"], "needs_confirmation");
        assert_eq!(asked["confirmation"]["taskId"], json!(a.id));
        // Nothing happened yet, also where it can't go.
        for (key, gone) in [("epicId", "gone"), ("beforeTaskId", "gone")] {
            let mut nowhere = json!({ "taskId": a.id, "confirmedTaskId": a.id });
            nowhere[key] = gone.into();
            assert!(ask(&t, "board.finish_task", nowhere).await.is_err());
        }
        assert!(Path::new(&worktree).is_dir());
        assert_eq!(get(&t, &a.id).await.epic_id, None);

        let agreed = json!({ "taskId": a.id, "epicId": epic, "confirmedTaskId": a.id });
        let done = ask(&t, "board.finish_task", agreed).await.unwrap();
        assert_eq!(done, json!({ "outcome": "changed" }));
        assert_eq!(get(&t, &a.id).await.epic_id.as_deref(), Some(epic));
        assert!(!Path::new(&worktree).exists());
        // Whoever didn't get the answer asks again.
        let again = ask(&t, "board.finish_task", finish).await.unwrap();
        assert_eq!(again, json!({ "outcome": "changed" }));
    }

    #[test]
    fn a_phone_gets_as_many_tasks_as_go_in_a_message() {
        let task = |id: &str, status, completed_at| BoardTask {
            id: id.into(),
            number: 1,
            title: "Fix the build".into(),
            status,
            priority: TaskPriority::Medium,
            size: None,
            epic_id: None,
            thread_id: None,
            threads: vec![],
            created_at: 1,
            updated_at: 1,
            started_at: None,
            completed_at,
            label: None,
            issue_url: None,
            pull_request_url: None,
            is_dropped: false,
            description: None,
            pick: None,
        };
        let tasks = vec![
            task("a", TaskStatus::Done, Some(20)),
            task("b", TaskStatus::Done, Some(10)),
            task("c", TaskStatus::Done, Some(30)),
            task("d", TaskStatus::Backlog, None),
            task("e", TaskStatus::InProgress, None),
            task("f", TaskStatus::Backlog, None),
        ];
        let one = serde_json::to_string(&tasks[0]).unwrap().len();
        let kept = |most| {
            let mut tasks = tasks.clone();
            let has_all = keep_first(&mut tasks, most);
            let ids = tasks.into_iter().map(|t| t.id).collect::<String>();
            (ids, has_all)
        };
        assert_eq!(kept(MAX_BYTES), ("abcdef".into(), true));
        // The latest done ones, then the first that wait.
        assert_eq!(kept(one * 5), ("acdef".into(), true));
        assert_eq!(kept(one * 2), ("de".into(), false));
        assert_eq!(kept(0), (String::new(), false));

        let board = |status, completed_at| Board {
            tasks: Vec::from_iter(
                (0..MAX_BYTES / one * 2).map(|i| task(&i.to_string(), status, completed_at)),
            ),
            epics: vec![],
            done_count: 0,
            is_cut: false,
            is_shared_checkout: false,
            parallel_main_checkout_tasks: false,
        };
        let phone = Caller::Phone {
            id: "p1".into(),
            access: Access::Read,
        };
        for board in [
            board(TaskStatus::Done, Some(1)),
            board(TaskStatus::Todo, None),
        ] {
            assert_eq!(board_for(&Caller::Window, board.clone()), board);
            let part = board_for(&phone, board.clone());
            assert!(part.tasks.len() < board.tasks.len());
            assert!(size(&part) < MAX_MESSAGE_BYTES);
            assert_eq!(part.is_cut, board.tasks[0].status != TaskStatus::Done);
        }
    }
}
