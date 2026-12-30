//! Starting and finishing a board task.
//!
//! Starting gives the task its own thread: in a git project, on a fresh
//! `task/<number>-<slug>` branch in its own worktree; otherwise in the
//! project's one checkout (one task at a time there, unless the project
//! allows more — `db::parallel_main_checkout_tasks`). The thread is an
//! ordinary top-level thread that's linked to the task (`db::thread_tasks`),
//! and its first message is the task itself.
//!
//! Finishing (moving it to Done) closes the threads that have no other task to
//! work on, whether they were started for it or linked later. A worktree that
//! was made for one goes with it — the branch stays — after checking that
//! nothing would be lost, and that none of them has something to clean up.

use super::{changed, find_task, permission_mode};
use crate::app_context::AppContext;
use crate::backend::registry::{self, BackendConfig};
use crate::db::{self, AgentDefaults, DonePlace, Task};
use crate::git::{self, WorktreeChanges};
use crate::host::{blocking, Answer, Caller, Handle};
use crate::state::{AppState, ThreadRoot};
use crate::thread::selection::Selection;
use crate::thread::{list, worktree};
use crate::tools::PermissionLevel;
use ai_leash_protocol::board::{
    CheckFinishParams, FinishTaskParams, FinishTasksParams, StartTaskParams, UnfinishedTasks,
};
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::preferences::PickedWorktrees;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::threads::{
    FinishConfirmation, RemovableWorktree, SetDoneResult, ThreadResult,
};
use std::collections::HashSet;
use std::path::PathBuf;
use uuid::Uuid;

/// How to start a task. Everything is optional; what's left out comes from
/// the task's settings, then Settings > Thread > Task thread, then the app's
/// default backend and its remembered model.
#[derive(Default, Debug, Clone)]
pub struct StartOptions {
    pub backend_id: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub agent_mode: Option<String>,
    /// AI Leash's own tools' permission level (`tools::PermissionLevel`'s
    /// ids).
    pub permission_level: Option<String>,
    /// The project thread's own `start_task` started it, so its thread reports
    /// back there when it's done — see `Task::started_by_project`. Never
    /// from a client: whatever the user starts is theirs.
    pub by_project_thread: bool,
}

/// The task's start-time choices override its saved settings. A legacy task
/// backend_id remains ignored; model_backend_id is the saved picker choice.
fn resolve_agent(explicit: &AgentDefaults, task: &AgentDefaults) -> AgentDefaults {
    let permission_mode = explicit
        .permission_mode
        .clone()
        .or_else(|| task.permission_mode.clone());
    if explicit.backend_id.is_some() {
        return AgentDefaults {
            permission_mode,
            ..explicit.clone()
        };
    }
    AgentDefaults {
        backend_id: task.model_backend_id.clone(),
        model_backend_id: None,
        model: explicit.model.clone().or_else(|| task.model.clone()),
        effort: explicit.effort.clone().or_else(|| task.effort.clone()),
        agent_mode: explicit
            .agent_mode
            .clone()
            .or_else(|| task.agent_mode.clone()),
        permission_mode,
    }
}

fn task_model(
    agent: &AgentDefaults,
    configured_applies: bool,
    configured_model: &str,
    backend: Option<&BackendConfig>,
) -> String {
    match &agent.model {
        Some(model) => model.clone(),
        None if agent.backend_id.is_none()
            && configured_applies
            && !configured_model.is_empty() =>
        {
            configured_model.to_string()
        }
        None => backend
            .map(|backend| backend.remembered_model().to_string())
            .unwrap_or_default(),
    }
}

/// The native agent's effort level for a task of this size.
fn effort_for_size(size: Option<&str>) -> Option<String> {
    match size? {
        "xs" | "s" => Some("low".into()),
        "m" => Some("medium".into()),
        "l" | "xl" => Some("high".into()),
        _ => None,
    }
}

/// Who works on a task: what's said as it starts, then what's set for it, then
/// Settings > Threads > Task thread. `size` sets the effort of the app's own
/// agent where none of these does. It's what `start` runs, and what the topic
/// `composer` tells of a task.
pub(crate) fn select(
    state: &AppState,
    explicit: &AgentDefaults,
    task: &AgentDefaults,
    size: Option<&str>,
) -> Selection {
    let agent = resolve_agent(explicit, task);
    let (configured, configured_level) = {
        let threads = state.preferences.lock().unwrap().task_threads.clone();
        let level = threads.permission.and_then(list::level);
        (threads, level)
    };
    let text = Option::unwrap_or_default;
    let (configured_backend, configured_model, configured_effort, configured_mode) = (
        text(configured.agent),
        text(configured.model),
        text(configured.effort),
        text(configured.mode),
    );
    let (backend_id, model, configured_applies) = {
        let backends = state.backends.lock().unwrap();
        let (default_id, _) = backends.default_selection();
        let configured_exists = !configured_backend.is_empty()
            && backends
                .get(&configured_backend)
                .is_some_and(|b| backends.usable(b));
        let backend_id = agent.backend_id.clone().unwrap_or_else(|| {
            if configured_exists {
                configured_backend.clone()
            } else {
                default_id
            }
        });
        // The configured model/effort/mode belong to the configured backend.
        let configured_applies = (configured_exists && configured_backend == backend_id)
            || (configured_backend.is_empty() && backends.default_selection().0 == backend_id);
        let model = task_model(
            &agent,
            configured_applies,
            &configured_model,
            backends.get(&backend_id),
        );
        (backend_id, model, configured_applies)
    };
    let native = state.backends.lock().unwrap().is_native(&backend_id);
    let effort = agent
        .effort
        .clone()
        .or_else(|| {
            (configured_applies && !configured_effort.is_empty()).then_some(configured_effort)
        })
        .or_else(|| native.then(|| effort_for_size(size)).flatten());
    let mode = agent
        .agent_mode
        .clone()
        .or_else(|| (configured_applies && !configured_mode.is_empty()).then_some(configured_mode));
    let picked_level = agent
        .permission_mode
        .as_deref()
        .and_then(PermissionLevel::parse);
    Selection {
        agent: backend_id,
        model,
        effort,
        mode,
        level: picked_level.or(configured_level).unwrap_or_default(),
    }
}

/// `task/<number or label>-<a few words of the title>`. A label goes as it's
/// written, but for what a branch can't be called: that's how Jira and Linear
/// tell which issue a branch is for.
fn task_branch(task: &Task) -> String {
    let mut slug = String::new();
    for c in task.title.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            slug.push(c);
        } else if !slug.ends_with('-') && !slug.is_empty() {
            slug.push('-');
        }
        if slug.len() >= 40 {
            break;
        }
    }
    let slug = slug.trim_matches('-');
    let label = task.label.as_deref().unwrap_or_default();
    let name = label
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let name = if name.is_empty() {
        task.number.to_string()
    } else {
        name
    };
    if slug.is_empty() {
        format!("task/{name}")
    } else {
        format!("task/{name}-{slug}")
    }
}

/// The task's first message: the work itself. Where to work (branch,
/// worktree) and how to finish (review, reporting to the project thread) are
/// the thread's context, given to every agent: the "This thread" section of the
/// native system prompt and of the MCP bridge's instructions, and the first
/// ACP prompt's context block (`guidance::first_prompt_block`).
fn task_prompt(task: &Task, epic: Option<&str>) -> String {
    let mut details = vec![format!("Priority: {}", task.priority)];
    if let Some(size) = &task.size {
        details.push(format!("Size: {}", size.to_uppercase()));
    }
    if let Some(epic) = epic {
        details.push(format!("Epic: {epic}"));
    }
    if let Some(url) = &task.issue_url {
        details.push(format!("Issue: {url}"));
    }
    if let Some(url) = &task.pull_request_url {
        details.push(format!("Pull request: {url}"));
    }
    let mut prompt = format!(
        "Work on {} from this project's board: {}\n\n{}",
        task.name(),
        task.title,
        details.join(" · ")
    );
    if !task.description.trim().is_empty() {
        prompt.push_str("\n\n");
        prompt.push_str(task.description.trim());
    }
    prompt
}

/// Starts `task_id`: its checkout, its thread, and its first turn (left
/// running in the background). Returns the thread's thread id.
pub(crate) fn start(
    ctx: &AppContext,
    task_id: &str,
    options: StartOptions,
) -> Result<String, String> {
    let state = &ctx.state;
    let task = db::get_task(&state.db, task_id).ok_or("no such task")?;
    if task.status == "done" {
        return Err(format!(
            "{} is done. Move it back to Todo to start it again.",
            task.name()
        ));
    }
    if !db::open_threads_of_task(&state.db, task_id).is_empty() {
        return Err(format!(
            "A thread already works on {} — it's in the nav panel.",
            task.name()
        ));
    }
    let project_root = db::project_root_for_id(&state.db, &task.project_id)
        .ok_or("this task's project is gone")?;
    let root = PathBuf::from(&project_root);

    let explicit = AgentDefaults {
        backend_id: options.backend_id.clone(),
        model_backend_id: None,
        model: options.model.clone(),
        effort: options.effort.clone(),
        agent_mode: options.agent_mode.clone(),
        permission_mode: options.permission_level.clone(),
    };
    // Only a level somebody picked is saved with the thread.
    let picked_level = resolve_agent(&explicit, &task.agent)
        .permission_mode
        .as_deref()
        .and_then(PermissionLevel::parse);
    let Selection {
        agent: backend_id,
        model,
        effort,
        mode: agent_mode,
        ..
    } = select(state, &explicit, &task.agent, task.size.as_deref());
    // Fails before anything is created if the backend is gone or off.
    let backend = registry::resolve(
        state,
        &backend_id,
        &model,
        effort.as_deref(),
        agent_mode.as_deref(),
    )?;

    let (cwd, branch) = if git::is_git_repo(&root) {
        let branch = task_branch(&task);
        (git::create_task_worktree(&root, &branch)?, Some(branch))
    } else {
        let running = db::running_tasks(&state.db, &project_root, task_id);
        if !running.is_empty() && !db::parallel_main_checkout_tasks(&state.db, &project_root) {
            let numbers: Vec<String> = running.iter().map(Task::name).collect();
            return Err(format!(
                "{} already in progress in this project's only checkout (it isn't a git \
                 repository, so tasks can't get worktrees of their own). Finish it first, or \
                 allow parallel tasks in the board's settings.",
                numbers.join(", ")
            ));
        }
        (root.clone(), None)
    };

    let thread_id = Uuid::new_v4().to_string();
    let worktree = branch.as_ref().map(|_| cwd.display().to_string());
    db::set_thread_worktree(&state.db, &thread_id, &project_root, worktree.as_deref());
    db::set_thread_title(&state.db, &thread_id, Some(&task.title));
    db::set_thread_backend(
        &state.db,
        &thread_id,
        &project_root,
        &backend_id,
        (!model.is_empty()).then_some(model.as_str()),
        effort.as_deref(),
        agent_mode.as_deref(),
    );
    // Ask first too: a level that isn't saved is one nobody picked, and follows
    // Settings, as any thread's does (`thread::composer::enforce_level`).
    if let Some(level) = picked_level {
        db::set_thread_permission_mode(&state.db, &thread_id, &project_root, level.id());
    }
    state.thread_roots.lock().unwrap().insert(
        thread_id.clone(),
        ThreadRoot {
            project_root: root,
            cwd,
        },
    );
    db::set_task_thread(
        &state.db,
        task_id,
        Some(&thread_id),
        options.by_project_thread,
    );
    let task = db::move_task(&state.db, task_id, "in_progress", None)?;
    list::changed(ctx, &thread_id);
    changed(ctx, &task.project_id);

    let epic = task
        .epic_id
        .as_deref()
        .and_then(|id| {
            db::list_epics(&state.db, &project_root)
                .into_iter()
                .find(|e| e.id == id)
        })
        .map(|e| e.title);
    let prompt = task_prompt(&task, epic.as_deref());
    let task_ctx = ctx.clone();
    let id = thread_id.clone();
    ctx.spawn(async move {
        // A failure shows on the thread's own error event.
        let _ = backend.send(&task_ctx, &id, prompt, Vec::new(), &[]).await;
    });
    Ok(thread_id)
}

/// `finish`'s result: done, or what that would lose or leave behind.
pub enum FinishOutcome {
    Done {
        task: Box<Task>,
    },
    NeedsConfirmation(Unfinished),
    /// See `takes_picked`.
    AsksWorktree(Vec<RemovableWorktree>),
}

/// What closing threads would lose or leave behind.
#[derive(Default)]
pub struct Unfinished {
    /// What goes with their worktrees.
    pub changes: WorktreeChanges,
    /// Those of them that have something to clean up.
    pub to_clean_up: Vec<String>,
}

impl Unfinished {
    /// `closing`, `takes_picked`: see `worktrees_of`.
    fn of(
        state: &AppState,
        threads: &[String],
        closing: &[String],
        takes_picked: bool,
    ) -> Result<Self, String> {
        let mut all = Self::default();
        for worktree in worktrees_of(state, threads, closing, takes_picked) {
            let changes = git::worktree_changes(&worktree)?;
            all.changes.uncommitted.extend(changes.uncommitted);
            all.changes
                .unmerged_commits
                .extend(changes.unmerged_commits);
        }
        let to_clean_up = threads.iter().filter(|id| needs_cleanup(state, id));
        all.to_clean_up = to_clean_up.cloned().collect();
        Ok(all)
    }

    fn is_nothing(&self) -> bool {
        self.changes.is_empty() && self.to_clean_up.is_empty()
    }
}

fn needs_cleanup(state: &AppState, thread_id: &str) -> bool {
    db::get_thread(&state.db, thread_id).is_some_and(|row| row.needs_cleanup)
}

impl FinishOutcome {
    /// What a client hears of it, who asked for `task`.
    pub fn answer(self, task: Task) -> SetDoneResult {
        match self {
            Self::Done { .. } => SetDoneResult::Changed,
            Self::NeedsConfirmation(unfinished) => needs_confirmation(task, unfinished),
            Self::AsksWorktree(worktrees) => SetDoneResult::AsksWorktree { worktrees },
        }
    }
}

pub(crate) fn needs_confirmation(task: Task, unfinished: Unfinished) -> SetDoneResult {
    SetDoneResult::NeedsConfirmation {
        confirmation: confirmation(task, unfinished),
    }
}

fn confirmation(task: Task, unfinished: Unfinished) -> FinishConfirmation {
    FinishConfirmation {
        task_id: task.id,
        task_number: task.number,
        task_title: task.title,
        task_label: task.label,
        uncommitted: unfinished.changes.uncommitted,
        unmerged_commits: unfinished.changes.unmerged_commits,
        threads_to_clean_up: unfinished.to_clean_up,
    }
}

/// The threads that are closed with `task`: those linked to it that work on no
/// others but `with` it.
fn closed_threads(state: &AppState, task: &Task, with: &[String]) -> Vec<String> {
    let mut threads = db::open_threads_of_task(&state.db, &task.id);
    threads.retain(|thread| {
        let open = db::open_tasks_of_thread(&state.db, thread);
        open.iter().all(|id| *id == task.id || with.contains(id))
    });
    threads
}

/// The worktrees that go with `threads` (`worktree::goes_with`), which are
/// closed along with others: `closing` are all of them.
fn worktrees_of(
    state: &AppState,
    threads: &[String],
    closing: &[String],
    takes_picked: bool,
) -> Vec<PathBuf> {
    let mut worktrees = Vec::new();
    for thread in threads {
        let worktree = worktree::goes_with(state, thread, closing, takes_picked);
        worktrees.extend(worktree.filter(|path| !worktrees.contains(path)));
    }
    worktrees
}

/// What closing threads needs the user's go-ahead for, and whether that's there.
/// And whether they want worktrees gone that weren't made for them.
#[derive(Clone, Copy)]
pub(crate) struct Agreed {
    /// Losing what's only in the worktrees that go with them.
    pub(crate) loss: bool,
    /// Leaving what they have to clean up.
    pub(crate) cleanup: bool,
    /// Taking along those that weren't made for them.
    pub(crate) takes_picked: bool,
}

/// Whether the worktrees that `threads` work in go with them although they
/// weren't made for them: what's `said` of it, or what's set. Fails with which
/// they are if the user has to say so first. A client that can't ask them
/// (`said` is `None`), or an agent, leaves them.
pub(crate) fn takes_picked(
    state: &AppState,
    threads: &[String],
    said: Option<PickedWorktrees>,
) -> Result<bool, Vec<RemovableWorktree>> {
    use PickedWorktrees::*;
    let choice = match said {
        Some(Remove | Keep) => said,
        _ => state.preferences.lock().unwrap().picked_worktrees,
    };
    match choice {
        Some(Remove) => Ok(true),
        Some(Keep) => Ok(false),
        _ if said != Some(Ask) => Ok(false),
        _ => {
            let there = worktree::removable(state, threads);
            if there.is_empty() {
                Ok(false)
            } else {
                Err(there)
            }
        }
    }
}

/// Stops `threads`, all of one project, and removes the worktrees that go with
/// them. Nothing happens if those have uncommitted changes or commits no other
/// branch has, or one of the threads has something to clean up, unless that's
/// `agreed` to: it comes back for the caller to confirm. The threads move to the
/// main checkout, so they can still be read; marking them done is up to the
/// caller, and then telling of it with `closed`.
pub(crate) async fn close(
    ctx: &AppContext,
    threads: &[String],
    agreed: Agreed,
) -> Result<Option<Unfinished>, String> {
    let state = &ctx.state;
    let Some(first) = threads.first() else {
        return Ok(None);
    };
    if !agreed.loss || !agreed.cleanup {
        let unfinished = Unfinished::of(state, threads, threads, agreed.takes_picked)?;
        let is_asked = !agreed.loss && !unfinished.changes.is_empty()
            || !agreed.cleanup && !unfinished.to_clean_up.is_empty();
        if is_asked {
            return Ok(Some(unfinished));
        }
    }
    for id in threads {
        crate::thread::cancel_and_await_idle(state, id).await;
        // Its ACP subprocess, if any, runs inside the worktree.
        crate::backend::disconnect(state, id);
    }
    let project_root = db::get_thread(&state.db, first)
        .ok_or("no such thread")?
        .project_root;
    for worktree in worktrees_of(state, threads, threads, agreed.takes_picked) {
        let (task_state, folder) = (state.clone(), worktree.clone());
        let root = PathBuf::from(&project_root);
        crate::state::blocking(move || git::remove_worktree(&task_state, &root, &folder, true))
            .await?;
        for id in threads {
            if db::thread_worktree(&state.db, id).is_some_and(|path| worktree == *path) {
                db::set_thread_worktree(&state.db, id, &project_root, None);
                state.thread_roots.lock().unwrap().remove(id);
            }
        }
    }
    Ok(None)
}

/// `threads` were closed, and are marked done by now. A worktree of theirs that
/// others still work in becomes those's.
pub(crate) fn closed(ctx: &AppContext, threads: &[String]) {
    for id in threads {
        worktree::hand_over(ctx, id);
        list::changed(ctx, id);
        list::sub_agents_changed(&ctx.state, id);
    }
}

/// Moves `task_id` to its `place` in Done, and closes the threads that have
/// nothing else to work on (`close`, which can ask to confirm first). A thread
/// that still works on other tasks goes on as it is, and so does its worktree.
/// So does `asked_by`, the thread whose agent finishes the task: that would stop
/// it at its work. `picked`: see `takes_picked`.
pub(crate) async fn finish(
    ctx: &AppContext,
    task_id: &str,
    place: DonePlace<'_>,
    force: bool,
    asked_by: Option<&str>,
    picked: Option<PickedWorktrees>,
) -> Result<FinishOutcome, String> {
    let state = &ctx.state;
    let task = db::get_task(&state.db, task_id).ok_or("no such task")?;
    let mut threads = closed_threads(state, &task, &[]);
    threads.retain(|id| Some(id.as_str()) != asked_by);
    db::check_done_place(&state.db, &task, place)?;
    let takes_picked = match takes_picked(state, &threads, picked) {
        Ok(takes_picked) => takes_picked,
        Err(worktrees) => return Ok(FinishOutcome::AsksWorktree(worktrees)),
    };
    let agreed = Agreed {
        loss: force,
        cleanup: force,
        takes_picked,
    };
    if let Some(unfinished) = close(ctx, &threads, agreed).await? {
        return Ok(FinishOutcome::NeedsConfirmation(unfinished));
    }
    let task = db::finish_task_records(&state.db, task_id, place, &threads)?;
    closed(ctx, &threads);
    changed(ctx, &task.project_id);
    Ok(FinishOutcome::Done {
        task: Box::new(task),
    })
}

impl Handle for BoardStartTask {
    async fn handle(ctx: &AppContext, _: &Caller, p: StartTaskParams) -> Answer<ThreadResult> {
        let ctx = ctx.clone();
        blocking(move || {
            find_task(&ctx.state, &p.task_id)?;
            let pick = p.pick.unwrap_or_default();
            let options = StartOptions {
                permission_level: permission_mode(&pick)?,
                backend_id: pick.agent,
                model: pick.model,
                effort: pick.effort,
                agent_mode: pick.mode,
                by_project_thread: false,
            };
            let id = start(&ctx, &p.task_id, options)?;
            Ok(ThreadResult {
                thread: list::get(&ctx.state, &id)?,
            })
        })
        .await
    }
}

impl Handle for BoardFinishTask {
    async fn handle(ctx: &AppContext, _: &Caller, p: FinishTaskParams) -> Answer<SetDoneResult> {
        let (task_ctx, id) = (ctx.clone(), p.task_id);
        let task = blocking(move || find_task(&task_ctx.state, &id)).await?;
        let confirmed = p.confirmed_task_id;
        if confirmed.as_ref().is_some_and(|id| *id != task.id) {
            let other = "That's another task than the one that was agreed to.";
            return Err(HostError::invalid_params(other));
        }
        // Asked for again, as the answer got lost.
        if task.status == "done" {
            return Ok(SetDoneResult::Changed);
        }
        let place = DonePlace {
            before: p.before_task_id.as_deref(),
            epic: p.epic_id.as_ref().map(Option::as_deref),
            dropped: p.is_dropped,
        };
        let finished = finish(
            ctx,
            &task.id,
            place,
            confirmed.is_some(),
            None,
            p.picked_worktree,
        );
        Ok(finished.await?.answer(task))
    }
}

/// Those of `ids` that aren't in Done yet. One that's gone isn't either.
fn unfinished(state: &AppState, ids: &[String]) -> Vec<Task> {
    let tasks = ids.iter().filter_map(|id| db::get_task(&state.db, id));
    tasks.filter(|task| task.status != "done").collect()
}

impl Handle for BoardCheckFinish {
    async fn handle(ctx: &AppContext, _: &Caller, p: CheckFinishParams) -> Answer<UnfinishedTasks> {
        let ctx = ctx.clone();
        blocking(move || {
            let mut confirmations = Vec::new();
            let tasks = unfinished(&ctx.state, &p.task_ids);
            let threads_of = |task: &Task| closed_threads(&ctx.state, task, &p.task_ids);
            let closing: Vec<String> = tasks.iter().flat_map(threads_of).collect();
            // What the user is still to be asked for loses nothing yet.
            let takes_picked = takes_picked(&ctx.state, &closing, None).unwrap_or(false);
            for task in tasks {
                // A worktree that only they work in goes with the last of them.
                let unfinished =
                    Unfinished::of(&ctx.state, &threads_of(&task), &closing, takes_picked)?;
                if !unfinished.is_nothing() {
                    confirmations.push(confirmation(task, unfinished));
                }
            }
            Ok(UnfinishedTasks {
                confirmations,
                worktrees: Vec::new(),
            })
        })
        .await
    }
}

impl Handle for BoardFinishTasks {
    async fn handle(ctx: &AppContext, _: &Caller, p: FinishTasksParams) -> Answer<UnfinishedTasks> {
        let (task_ctx, ids) = (ctx.clone(), p.task_ids);
        // Asked once, for all of them.
        let (tasks, takes_picked) = blocking(move || {
            let state = &task_ctx.state;
            let tasks = unfinished(state, &ids);
            let threads_of = |task: &Task| closed_threads(state, task, &ids);
            let closing: Vec<String> = tasks.iter().flat_map(threads_of).collect();
            Ok((tasks, takes_picked(state, &closing, p.picked_worktree)))
        })
        .await?;
        let picked = match takes_picked {
            Ok(true) => PickedWorktrees::Remove,
            Ok(false) => PickedWorktrees::Keep,
            Err(worktrees) => {
                return Ok(UnfinishedTasks {
                    confirmations: Vec::new(),
                    worktrees,
                })
            }
        };
        let agreed: HashSet<String> = p
            .confirmed_task_ids
            .iter()
            .flat_map(|id| db::open_threads_of_task(ctx.db(), id))
            .collect();
        let mut confirmations = Vec::new();
        let mut failed = None;
        for task in tasks {
            // A thread is closed with the last of its tasks, and what that loses
            // was said of each of them.
            let is_confirmed = db::open_threads_of_task(ctx.db(), &task.id)
                .iter()
                .all(|thread| agreed.contains(thread));
            let place = DonePlace::default();
            match finish(ctx, &task.id, place, is_confirmed, None, Some(picked)).await {
                Ok(FinishOutcome::Done { .. } | FinishOutcome::AsksWorktree(_)) => {}
                Ok(FinishOutcome::NeedsConfirmation(unfinished)) => {
                    confirmations.push(confirmation(task, unfinished));
                }
                // The others don't depend on it.
                Err(why) => failed = failed.or(Some(format!("{}: {why}", task.name()))),
            }
        }
        match failed {
            Some(why) => Err(why.into()),
            None => Ok(UnfinishedTasks {
                confirmations,
                worktrees: Vec::new(),
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(number: i64, title: &str) -> Task {
        Task {
            id: "t".into(),
            project_id: "p".into(),
            epic_id: None,
            number,
            title: title.into(),
            description: String::new(),
            status: "todo".into(),
            priority: "high".into(),
            size: Some("m".into()),
            position: 1.0,
            thread_id: None,
            started_by_project: false,
            created_at: 0,
            updated_at: 0,
            started_at: None,
            completed_at: None,
            agent: AgentDefaults::default(),
            label: None,
            issue_url: None,
            pull_request_url: None,
            dropped: false,
        }
    }

    #[test]
    fn branch_names_are_short_safe_slugs() {
        assert_eq!(
            task_branch(&task(12, "Fix the diff colours!")),
            "task/12-fix-the-diff-colours"
        );
        assert_eq!(task_branch(&task(3, "???")), "task/3");
        let long = task_branch(&task(1, &"word ".repeat(30)));
        assert!(long.len() <= "task/1-".len() + 40, "{long}");
        assert!(!long.ends_with('-'));
        let mut named = task(12, "Fix it");
        named.label = Some("ENG-482".into());
        assert_eq!(task_branch(&named), "task/ENG-482-fix-it");
        named.label = Some("../é ~x".into());
        assert_eq!(task_branch(&named), "task/x-fix-it");
        named.label = Some("é".into());
        assert_eq!(task_branch(&named), "task/12-fix-it");
    }

    #[tokio::test]
    async fn a_thread_goes_on_until_the_last_of_its_tasks_is_done() {
        use crate::app_context::tests::test_context;
        use crate::test_support::{ask, temp_repo};
        use serde_json::json;

        let t = test_context();
        let (db, by) = (t.ctx.db(), &Caller::Window);
        let root = temp_repo();
        let path = root.to_str().unwrap();
        let worktree = git::create_task_worktree(&root, "task/1").unwrap();
        assert!(db::create_thread(db, "t1", path, worktree.to_str()));
        let new = |title: &str| {
            let new = db::NewTask {
                title: title.into(),
                ..Default::default()
            };
            db::create_task(db, path, new).unwrap().id
        };
        let (own, other, third) = (new("own"), new("other"), new("third"));
        db::set_task_thread(db, &own, Some("t1"), false);
        let link = json!({ "threadId": "t1", "link": [other] });
        ask(&t.ctx, by, "threads.link_tasks", link).await.unwrap();
        let is_open = || !db::get_thread(db, "t1").unwrap().done && worktree.exists();
        let get = json!({ "taskId": other });
        let shown = ask(&t.ctx, by, "board.task", get).await.unwrap();
        assert_eq!(shown["task"]["threadId"], json!("t1"));

        ask(&t.ctx, by, "board.finish_task", json!({ "taskId": own }))
            .await
            .unwrap();
        assert_eq!(db::get_task(db, &own).unwrap().status, "done");
        assert!(is_open());

        // Together they close it, but not over work that would be lost.
        db::move_task(db, &own, "review", None).unwrap();
        std::fs::write(worktree.join("new.txt"), "x").unwrap();
        let ids = json!([own, other, third]);
        let check = json!({ "taskIds": ids });
        let lost = ask(&t.ctx, by, "board.check_finish", check).await.unwrap();
        assert_eq!(lost["confirmations"][0]["taskId"], json!(own));
        assert_eq!(lost["confirmations"][1]["taskId"], json!(other));
        assert_eq!(lost["confirmations"].as_array().unwrap().len(), 2);

        let finish = json!({ "taskIds": ids, "confirmedTaskIds": [] });
        let left = ask(&t.ctx, by, "board.finish_tasks", finish).await.unwrap();
        assert_eq!(left["confirmations"][0]["taskId"], json!(other));
        assert_eq!(db::get_task(db, &own).unwrap().status, "done");
        assert_eq!(db::get_task(db, &third).unwrap().status, "done");
        assert!(is_open());

        let finish = json!({ "taskIds": ids, "confirmedTaskIds": [other] });
        let left = ask(&t.ctx, by, "board.finish_tasks", finish).await.unwrap();
        assert_eq!(left["confirmations"], json!([]));
        assert!(db::get_thread(db, "t1").unwrap().done && !worktree.exists());
    }

    #[tokio::test]
    async fn a_linked_thread_is_closed_like_a_started_one_but_a_borrowed_worktree_stays() {
        use crate::app_context::tests::test_context;
        use crate::test_support::{ask, temp_repo};
        use serde_json::json;

        let t = test_context();
        let (db, by) = (t.ctx.db(), &Caller::Window);
        let root = temp_repo();
        let path = root.to_str().unwrap();
        let mine = git::create_task_worktree(&root, "mine").unwrap();
        let made = git::create_task_worktree(&root, "task/1").unwrap();
        assert!(db::create_thread(db, "linked", path, mine.to_str()));
        db::set_borrows_worktree(db, "linked", true);
        assert!(db::create_thread(db, "started", path, made.to_str()));
        assert!(db::create_thread(db, "guest", path, made.to_str()));
        let new = db::NewTask {
            title: "Fix it".into(),
            ..Default::default()
        };
        let task = db::create_task(db, path, new).unwrap().id;
        db::set_task_thread(db, &task, Some("started"), false);
        let link = json!({ "threadId": "linked", "link": [task] });
        ask(&t.ctx, by, "threads.link_tasks", link).await.unwrap();
        assert!(start(&t.ctx, &task, StartOptions::default()).is_err());

        // The thread alone: its task stays open, for the other one.
        let alone = json!({ "threadId": "started", "isDone": true, "isOnlyThread": true });
        ask(&t.ctx, by, "threads.set_done", alone).await.unwrap();
        assert_eq!(db::get_task(db, &task).unwrap().status, "todo");
        // Somebody else works there.
        assert!(made.exists());

        // An agent that finishes its own goes on.
        let place = DonePlace::default();
        let by_agent = finish(&t.ctx, &task, place, false, Some("linked"), None);
        by_agent.await.unwrap();
        assert!(!db::get_thread(db, "linked").unwrap().done);
        db::move_task(db, &task, "review", None).unwrap();

        let finish = json!({ "taskId": task });
        ask(&t.ctx, by, "board.finish_task", finish).await.unwrap();
        assert!(db::get_thread(db, "linked").unwrap().done && mine.exists());
        assert!(!db::get_thread(db, "guest").unwrap().done);
    }

    #[tokio::test]
    async fn a_picked_worktree_goes_with_a_finished_task_if_the_user_says_so() {
        use crate::app_context::tests::test_context;
        use crate::test_support::{ask, temp_repo};
        use serde_json::json;

        let t = test_context();
        let (db, by) = (t.ctx.db(), &Caller::Window);
        let root = temp_repo();
        let path = root.to_str().unwrap();
        // A task, and a thread that works on it in a worktree of the user's.
        let make = |name: &str| {
            let folder = git::create_task_worktree(&root, name).unwrap();
            assert!(db::create_thread(db, name, path, folder.to_str()));
            db::set_borrows_worktree(db, name, true);
            let new = db::NewTask {
                title: name.into(),
                ..Default::default()
            };
            let task = db::create_task(db, path, new).unwrap().id;
            db::link_tasks(db, name, std::slice::from_ref(&task), &[]).unwrap();
            (task, folder)
        };
        let status = |task: &str| db::get_task(db, task).unwrap().status;
        let shown = |name: &str, folder: &PathBuf| json!({ "path": folder, "branch": name });

        // One is asked about, then what that loses.
        let (one, folder) = make("one");
        std::fs::write(folder.join("a.txt"), "a").unwrap();
        let mut finish = json!({ "taskId": one, "pickedWorktree": "ask" });
        let said = ask(&t.ctx, by, "board.finish_task", finish.clone()).await;
        let asks = json!({ "outcome": "asks_worktree", "worktrees": [shown("one", &folder)] });
        assert_eq!(said.unwrap(), asks);
        finish["pickedWorktree"] = json!("remove");
        let said = ask(&t.ctx, by, "board.finish_task", finish.clone()).await;
        let said = said.unwrap();
        assert_eq!(said["confirmation"]["uncommitted"], json!(["?? a.txt"]));
        assert!(status(&one) != "done" && folder.exists());
        finish["confirmedTaskId"] = json!(one);
        ask(&t.ctx, by, "board.finish_task", finish).await.unwrap();
        assert!(status(&one) == "done" && !folder.exists());

        // Several at once, all in one question.
        let (two, second) = make("two");
        let (three, third) = make("three");
        let mut finish = json!({ "taskIds": [two, three], "pickedWorktree": "ask" });
        let said = ask(&t.ctx, by, "board.finish_tasks", finish.clone()).await;
        let both = json!([shown("two", &second), shown("three", &third)]);
        assert_eq!(said.unwrap()["worktrees"], both);
        assert!(status(&two) != "done" && status(&three) != "done");
        finish["pickedWorktree"] = json!("remove");
        let said = ask(&t.ctx, by, "board.finish_tasks", finish).await.unwrap();
        assert_eq!(said, json!({ "confirmations": [] }));
        assert!(status(&two) == "done" && status(&three) == "done");
        assert!(!second.exists() && !third.exists());

        // An agent can't ask: it's as it's set, and stays if that's to ask.
        for (n, (setting, stays)) in [("ask", true), ("keep", true), ("remove", false)]
            .into_iter()
            .enumerate()
        {
            let set = json!({ "pickedWorktrees": setting });
            ask(&t.ctx, by, "preferences.update", set).await.unwrap();
            let (task, folder) = make(&format!("agent-{n}"));
            let place = DonePlace::default();
            let done = finish_by_agent(&t.ctx, &task, place).await;
            assert!(matches!(done, FinishOutcome::Done { .. }), "{setting}");
            assert_eq!(folder.exists(), stays, "{setting}");
        }

        // What it's set to lose is said when it's checked.
        let (last, folder) = make("last");
        std::fs::write(folder.join("a.txt"), "a").unwrap();
        let check = json!({ "taskIds": [last] });
        let lost = ask(&t.ctx, by, "board.check_finish", check).await.unwrap();
        let lost = &lost["confirmations"][0]["uncommitted"];
        assert_eq!(*lost, json!(["?? a.txt"]));
    }

    async fn finish_by_agent(ctx: &AppContext, task: &str, place: DonePlace<'_>) -> FinishOutcome {
        finish(ctx, task, place, false, Some("agent"), None)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn a_thread_with_something_to_clean_up_is_asked_about_first() {
        use crate::app_context::tests::test_context;
        use crate::test_support::ask;
        use crate::tools::board_tools;
        use serde_json::json;

        let t = test_context();
        let (db, by) = (t.ctx.db(), &Caller::Window);
        let is_done = |id: &str| db::get_thread(db, id).unwrap().done;

        // Without a task, by what the user agreed to. An older client can't ask.
        for id in ["loose", "old"] {
            assert!(db::create_thread(db, id, "/proj", None));
            db::set_needs_cleanup(db, id, true);
        }
        let done =
            |agreed| json!({ "threadId": "loose", "isDone": true, "confirmedCleanup": agreed });
        let asked = ask(&t.ctx, by, "threads.set_done", done(false)).await;
        assert_eq!(asked.unwrap(), json!({ "outcome": "needs_cleanup" }));
        assert!(!is_done("loose"));
        ask(&t.ctx, by, "threads.set_done", done(true))
            .await
            .unwrap();
        assert!(is_done("loose"));
        let old = json!({ "threadId": "old", "isDone": true });
        ask(&t.ctx, by, "threads.set_done", old).await.unwrap();
        assert!(is_done("old"));

        // With one, by the task, whichever way it's finished.
        let mut ids = Vec::new();
        for n in 0..4 {
            let new = db::NewTask {
                title: format!("Task {n}"),
                ..Default::default()
            };
            let (task, thread) = (db::create_task(db, "/proj", new).unwrap(), format!("t{n}"));
            assert!(db::create_thread(db, &thread, "/proj", None));
            db::set_task_thread(db, &task.id, Some(&thread), false);
            db::set_needs_cleanup(db, &thread, true);
            ids.push(task.id);
        }
        let ways = [
            (
                "threads.set_done",
                json!({ "threadId": "t0", "isDone": true }),
            ),
            ("board.finish_task", json!({ "taskId": ids[1] })),
            (
                "board.finish_task",
                json!({ "taskId": ids[2], "isDropped": true }),
            ),
        ];
        for (n, (method, mut params)) in ways.into_iter().enumerate() {
            let asked = ask(&t.ctx, by, method, params.clone()).await.unwrap();
            assert_eq!(asked["outcome"], "needs_confirmation", "{method}");
            let confirmation = &asked["confirmation"];
            assert_eq!(confirmation["threadsToCleanUp"], json!([format!("t{n}")]));
            assert!(!is_done(&format!("t{n}")));
            params["confirmedTaskId"] = json!(ids[n]);
            let done = ask(&t.ctx, by, method, params).await.unwrap();
            assert_eq!(done["outcome"], "changed", "{method}");
            assert!(is_done(&format!("t{n}")));
        }
        let several = json!({ "taskIds": [ids[3]] });
        for method in ["board.check_finish", "board.finish_tasks"] {
            let asked = ask(&t.ctx, by, method, several.clone()).await.unwrap();
            let to_clean_up = &asked["confirmations"][0]["threadsToCleanUp"];
            assert_eq!(*to_clean_up, json!(["t3"]), "{method}");
        }

        // An agent isn't asked, but refused. Its own thread isn't closed.
        for id in ["other", "t3"] {
            let root = ThreadRoot {
                project_root: "/proj".into(),
                cwd: "/proj".into(),
            };
            db::create_thread(db, id, "/proj", None);
            t.ctx
                .state
                .thread_roots
                .lock()
                .unwrap()
                .insert(id.into(), root);
        }
        let number = db::get_task(db, &ids[3]).unwrap().number;
        let args = json!({ "task": format!("Task {number}"), "status": "done" });
        let refused = board_tools::execute(&t.ctx, "other", "update_task", &args).await;
        let why = refused.unwrap_err();
        assert!(why.contains("`set_needs_cleanup`"), "{why}");
        let own = board_tools::execute(&t.ctx, "t3", "update_task", &args).await;
        assert!(own.is_ok() && !is_done("t3"));
        assert!(needs_cleanup(&t.ctx.state, "t3"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_finished_task_leaves_no_shell_in_its_worktree() {
        use crate::app_context::tests::test_context;
        use crate::test_support::{ask, temp_repo};
        use serde_json::json;

        let t = test_context();
        let (db, by) = (t.ctx.db(), &Caller::Window);
        let root = temp_repo();
        let path = root.to_str().unwrap();
        let worktree = git::create_task_worktree(&root, "task/1").unwrap();
        assert!(db::create_thread(db, "t1", path, worktree.to_str()));
        let new = db::NewTask {
            title: "Fix it".into(),
            ..Default::default()
        };
        let task = db::create_task(db, path, new).unwrap();
        db::set_task_thread(db, &task.id, Some("t1"), true);
        let shell = json!({
            "terminalId": "s", "checkout": { "threadId": "t1" }, "cols": 90, "rows": 20,
        });
        ask(&t.ctx, by, "terminals.start", shell).await.unwrap();
        assert_eq!(t.ctx.state.ptys.lock().unwrap().len(), 1);

        let finish = json!({ "taskId": task.id });
        ask(&t.ctx, by, "board.finish_task", finish).await.unwrap();
        assert!(!worktree.exists());
        assert!(t.ctx.state.ptys.lock().unwrap().is_empty());
        assert_eq!(db::get_task(db, &task.id).unwrap().status, "done");
    }

    fn agent(
        backend: Option<&str>,
        model: Option<&str>,
        permission: Option<&str>,
    ) -> AgentDefaults {
        AgentDefaults {
            backend_id: backend.map(str::to_string),
            model: model.map(str::to_string),
            permission_mode: permission.map(str::to_string),
            ..Default::default()
        }
    }

    #[test]
    fn start_choices_override_task_settings_and_ignore_legacy_backend() {
        let task = agent(
            Some("legacy-backend"),
            Some("saved-model"),
            Some("full-access"),
        );
        let explicit = agent(None, Some("start-model"), Some("ask-first"));

        let got = resolve_agent(&explicit, &task);
        assert_eq!(got.backend_id, None);
        assert_eq!(got.model.as_deref(), Some("start-model"));
        assert_eq!(got.permission_mode.as_deref(), Some("ask-first"));

        let got = resolve_agent(&AgentDefaults::default(), &task);
        assert_eq!(got.backend_id, None, "legacy task backend is ignored");
        assert_eq!(got.model.as_deref(), Some("saved-model"));
        assert_eq!(got.permission_mode.as_deref(), Some("full-access"));
    }

    #[test]
    fn saved_model_provider_is_used_unless_start_selects_another() {
        let task = AgentDefaults {
            model_backend_id: Some("saved-provider".into()),
            model: Some("saved-model".into()),
            effort: Some("high".into()),
            ..Default::default()
        };
        let got = resolve_agent(&AgentDefaults::default(), &task);
        assert_eq!(got.backend_id.as_deref(), Some("saved-provider"));
        assert_eq!(got.model.as_deref(), Some("saved-model"));
        let got = resolve_agent(&agent(Some("other"), None, None), &task);
        assert_eq!(got.backend_id.as_deref(), Some("other"));
        assert_eq!(got.model, None);
        assert_eq!(got.effort, None);
    }

    #[test]
    fn provider_default_uses_its_remembered_model_not_settings_model() {
        let backend = BackendConfig {
            id: "provider".into(),
            label: "Provider".into(),
            enabled: true,
            native_settings: registry::NativeSettings::default(),
            kind: registry::BackendKind::Ollama {
                host: String::new(),
                model: "remembered".into(),
            },
        };
        let inherited = AgentDefaults::default();
        assert_eq!(
            task_model(&inherited, true, "settings-model", Some(&backend)),
            "settings-model"
        );
        let selected = agent(Some("provider"), None, None);
        assert_eq!(
            task_model(&selected, true, "settings-model", Some(&backend)),
            "remembered"
        );
        assert_eq!(
            task_model(
                &agent(Some("provider"), Some("picked"), None),
                false,
                "settings-model",
                Some(&backend)
            ),
            "picked"
        );
    }

    #[test]
    fn an_explicit_backend_does_not_inherit_the_task_model() {
        let explicit = AgentDefaults {
            backend_id: Some("selected-agent".into()),
            ..Default::default()
        };
        let task = agent(None, Some("saved-model"), None);

        let got = resolve_agent(&explicit, &task);
        assert_eq!(got.backend_id.as_deref(), Some("selected-agent"));
        assert_eq!(got.model, None);
    }

    #[test]
    fn effort_follows_size() {
        assert_eq!(effort_for_size(Some("xs")).as_deref(), Some("low"));
        assert_eq!(effort_for_size(Some("m")).as_deref(), Some("medium"));
        assert_eq!(effort_for_size(Some("xl")).as_deref(), Some("high"));
        assert_eq!(effort_for_size(None), None);
    }

    #[test]
    fn the_prompt_is_the_work_itself() {
        let mut t = task(7, "Add dark mode");
        t.description = "Use the existing tokens.".into();
        let prompt = task_prompt(&t, Some("Theming"));
        assert_eq!(
            prompt,
            "Work on Task 7 from this project's board: Add dark mode\n\n\
             Priority: high · Size: M · Epic: Theming\n\n\
             Use the existing tokens."
        );
        // Branch, worktree and review rules are the thread context's job.
        assert!(!prompt.contains("worktree"));
        assert!(!prompt.contains("update_task"));
        t.description.clear();
        assert!(task_prompt(&t, None).ends_with("Priority: high · Size: M"));
    }
}
