//! Starting a thread from a phone (`ai_leash_protocol::new_thread`): the
//! `new_thread.…` methods. `rpc` has checked by then that the phone may write.
//!
//! There's no thread until its first message: what the user picks stays on the
//! phone, which says it each time. What they don't pick is as on the window's
//! own new-thread screen (`defaults`). From there on it's a thread like any
//! other, and its message goes the way of the next ones (`compose::send`).

use super::compose::{self, failed, Outcome, Picked};
use super::rpc::{error, read, write, Answer};
use crate::app_context::AppContext;
use crate::attachments;
use crate::board::messaging::RowSelection;
use crate::commands::threads_root;
use crate::context;
use crate::db::{self, ThreadSummary};
use crate::state::{blocking, AppState};
use crate::thread::history;
use crate::tools::{permissions, shell_tools, PermissionLevel};
use crate::{git, terminals};
use ai_leash_protocol::compose::{
    ComposeFilesResult, ComposeOptionsResult, ComposeSendParams, ComposeThreadsResult,
};
use ai_leash_protocol::new_thread::{
    MainCheckout, NewThreadCheckoutParams, NewThreadCheckoutsResult, NewThreadFilesParams,
    NewThreadOptionsParams, NewThreadPicks, NewThreadProject, NewThreadProjectParams,
    NewThreadProjectsResult, NewThreadStartParams, NewThreadStartResult, NewThreadStartsWithResult,
    Worktree,
};
use ai_leash_protocol::rpc::{method, ErrorCode};
use futures_util::future::BoxFuture;
use serde_json::Value;
use std::path::PathBuf;

/// The work of a method. None: there's no such method.
pub fn route(ctx: &AppContext, name: &str, params: Value) -> Option<BoxFuture<'static, Answer>> {
    let ctx = ctx.clone();
    Some(match name {
        method::NEW_THREAD_PROJECTS => Box::pin(projects(ctx)),
        method::NEW_THREAD_OPTIONS => Box::pin(options(ctx, params)),
        method::NEW_THREAD_MODELS => Box::pin(models(ctx)),
        method::NEW_THREAD_CHECKOUTS => Box::pin(checkouts(ctx, params)),
        method::NEW_THREAD_STARTS_WITH => Box::pin(starts_with(ctx, params)),
        method::NEW_THREAD_FILES => Box::pin(files(ctx, params)),
        method::NEW_THREAD_THREADS => Box::pin(threads(ctx, params)),
        method::NEW_THREAD_START => Box::pin(start(ctx, params)),
        _ => return None,
    })
}

// ---- Where ------------------------------------------------------------------

async fn projects(ctx: AppContext) -> Answer {
    let listed = blocking(move || Ok(ctx.state.remote.hub.projects(&ctx.state)));
    let projects = listed.await.map_err(failed)?.into_iter();
    let projects = projects.map(|(project, root)| NewThreadProject {
        id: project.id,
        name: project.name,
        path: terminals::tilde(&root),
        last_opened_at: project.last_opened_at,
    });
    write(NewThreadProjectsResult {
        projects: projects.collect(),
    })
}

/// The project's folder, as `threads.project_root` has it: empty for none.
pub(super) async fn root_of(ctx: &AppContext, project_id: Option<String>) -> Outcome<String> {
    let Some(id) = project_id else {
        return Ok(String::new());
    };
    let state = ctx.state.clone();
    let root = blocking(move || {
        let mut listed = state.remote.hub.projects(&state).into_iter();
        // Its folder is its id until something is saved for it.
        let found = listed.find(|(p, root)| p.id == id || *root == id);
        let root = found.map(|(_, root)| root);
        Ok(root.filter(|root| PathBuf::from(root).is_dir()))
    });
    let gone = "That project isn't on the computer any more.";
    let root = root.await.map_err(failed)?;
    root.ok_or_else(|| error(ErrorCode::NotFound, gone))
}

/// The folder a thread works in: a worktree of the project's, its own
/// folder, or without a project the user's home.
async fn checkout_of(root: &str, worktree: Option<&str>) -> Outcome<PathBuf> {
    let Some(worktree) = worktree else {
        return Ok(match root {
            "" => threads_root(),
            root => PathBuf::from(root),
        });
    };
    let there = git::list_git_worktrees(root.to_string()).await;
    let there = there.unwrap_or_default().into_iter();
    let mut there = there.map(|w| w.path).filter(|path| path == worktree);
    let gone = "That worktree isn't there any more.";
    let path = there.next().map(PathBuf::from).filter(|p| p.is_dir());
    path.ok_or_else(|| error(ErrorCode::NotFound, gone))
}

async fn checkouts(ctx: AppContext, params: Value) -> Answer {
    let NewThreadProjectParams { project_id } = read(params)?;
    let root = root_of(&ctx, project_id).await?;
    let folder = PathBuf::from(&root);
    let main = blocking(move || {
        if folder.as_os_str().is_empty() || !git::is_git_repo(&folder) {
            return Ok(None);
        }
        // A repository without a commit has no branch yet.
        Ok(Some(MainCheckout {
            branch: git::current_branch(&folder).unwrap_or_default(),
            changed_files: git::uncommitted(&folder)?.len(),
        }))
    });
    let Some(main) = main.await.map_err(failed)? else {
        return write(NewThreadCheckoutsResult {
            main: None,
            worktrees: Vec::new(),
            branches: Vec::new(),
        });
    };
    let worktrees = git::list_git_worktrees(root.clone()).await;
    let worktrees = worktrees.map_err(failed)?.into_iter();
    let worktrees = worktrees.filter(|w| !w.is_primary && w.path != root);
    let branches = git::list_git_branches(root.clone()).await.map_err(failed)?;
    write(NewThreadCheckoutsResult {
        main: Some(main),
        worktrees: worktrees
            .map(|w| Worktree {
                path: w.path,
                branch: w.branch,
            })
            .collect(),
        branches: branches.into_iter().map(|b| b.name).collect(),
    })
}

async fn starts_with(ctx: AppContext, params: Value) -> Answer {
    let NewThreadCheckoutParams {
        project_id,
        worktree,
    } = read(params)?;
    let root = root_of(&ctx, project_id).await?;
    let checkout = checkout_of(&root, worktree.as_deref()).await?;
    let found = blocking(move || {
        let checkout = (!root.is_empty()).then_some(checkout.as_path());
        Ok(context::starting_context(&ctx.paths, checkout))
    });
    let found = found.await.map_err(failed)?;
    write(NewThreadStartsWithResult {
        agents_md: found.agents_md,
        global_memory: found.global_memory,
        project_memory: found.project_memory,
        skills: found.skills,
        actions: found.actions,
    })
}

// ---- Mentions ---------------------------------------------------------------

async fn files(ctx: AppContext, params: Value) -> Answer {
    let NewThreadFilesParams {
        project_id,
        worktree,
        query,
    } = read(params)?;
    let root = root_of(&ctx, project_id).await?;
    let checkout = checkout_of(&root, worktree.as_deref()).await?;
    let files = compose::files_in(checkout.to_string_lossy().into_owned(), query);
    write(ComposeFilesResult {
        files: files.await?,
    })
}

async fn threads(ctx: AppContext, params: Value) -> Answer {
    let NewThreadProjectParams { project_id } = read(params)?;
    let root = root_of(&ctx, project_id).await?;
    let threads = blocking(move || Ok(threads_in(&ctx.state, &root)));
    let threads = threads.await.map_err(failed)?.into_iter();
    write(ComposeThreadsResult {
        threads: threads.map(compose::mentioned).collect(),
    })
}

/// The project's threads, or those without one.
fn threads_in(state: &AppState, root: &str) -> Vec<ThreadSummary> {
    let mut threads = db::list_all_threads(&state.db);
    threads.retain(|thread| thread.project_root == root);
    threads
}

// ---- Who answers ------------------------------------------------------------

/// What a new thread starts on, as in the window (`threadSlice.ts`'s
/// `startNewThread`, `useThread.ts`'s `initialSelection`): Settings > Threads'
/// defaults, and where they name no agent what the project's last thread was
/// on.
fn defaults(state: &AppState, root: &str) -> RowSelection {
    const ROLE: &str = "task";
    let text = |value: &str| Some(value.trim().to_string()).filter(|v| !v.is_empty());
    let last = threads_in(state, root)
        .into_iter()
        .max_by_key(|t| t.updated_at);
    let prefs = state.preferences.lock().unwrap();
    let registry = state.backends.lock().unwrap();
    let usable = |id: &String| registry.get(id).is_some_and(|agent| registry.usable(agent));

    let configured = text(prefs.default_backend(ROLE));
    let last = last
        .filter(|_| configured.is_none())
        .filter(|t| t.backend.as_ref().is_some_and(usable));
    let backend_id = configured
        .filter(usable)
        .or_else(|| last.as_ref()?.backend.clone())
        .unwrap_or_else(|| registry.default_selection().0);
    let applies = prefs.default_applies_to(ROLE, &backend_id);
    let default = |value: &str| text(value).filter(|_| applies);
    let (model, effort, agent_mode) = last
        .map(|t| (t.model, t.effort, t.agent_mode))
        .unwrap_or_default();
    RowSelection {
        model: default(prefs.default_model(ROLE))
            .or(model)
            .or_else(|| Some(registry.get(&backend_id)?.remembered_model().to_string()))
            .unwrap_or_default(),
        effort: default(prefs.default_effort(ROLE)).or(effort),
        agent_mode: default(prefs.default_agent_mode(ROLE)).or(agent_mode),
        level: PermissionLevel::parse(prefs.default_permission(ROLE)).unwrap_or_default(),
        backend_id,
    }
}

/// `defaults`, but for what the user picked.
fn select(state: &AppState, root: &str, picks: NewThreadPicks) -> Outcome<RowSelection> {
    let mut now = defaults(state, root);
    if let Some(id) = picks.agent.filter(|id| *id != now.backend_id) {
        let registry = state.backends.lock().unwrap();
        let model = registry.get(&id).map(|agent| agent.remembered_model());
        now = RowSelection {
            model: model.unwrap_or_default().to_string(),
            backend_id: id,
            effort: None,
            agent_mode: None,
            level: now.level,
        };
    }
    now.model = picks.model.unwrap_or(now.model);
    now.effort = picks.effort.or(now.effort);
    now.agent_mode = picks.mode.or(now.agent_mode);
    if let Some(level) = picks.permission {
        now.level = compose::level(level)?;
    }
    Ok(now)
}

async fn picked(ctx: &AppContext, root: &str, picks: NewThreadPicks) -> Outcome<Picked> {
    let (work, root) = (ctx.clone(), root.to_string());
    let selected = blocking(move || {
        let selected = select(&work.state, &root, picks);
        Ok(selected.map(|row| Picked::new(&work, row, None)))
    });
    let mut picked = selected.await.map_err(failed)??;
    // As the window does when none was ever used.
    if picked.is_native() && picked.row.model.is_empty() {
        let mut models = compose::list_models(ctx, &picked.row.backend_id).await;
        if !models.is_empty() {
            picked.row.model = models.swap_remove(0).value;
        }
    }
    Ok(picked)
}

async fn options(ctx: AppContext, params: Value) -> Answer {
    let NewThreadOptionsParams { project_id, picks } = read(params)?;
    let root = root_of(&ctx, project_id).await?;
    let options: ComposeOptionsResult = picked(&ctx, &root, picks).await?.options(&ctx);
    write(options)
}

async fn models(ctx: AppContext) -> Answer {
    write(compose::all_models(&ctx, None).await)
}

// ---- Starting it ------------------------------------------------------------

async fn start(ctx: AppContext, params: Value) -> Answer {
    let params: NewThreadStartParams = read(params)?;
    let work = ctx.clone();
    // To its end, also when the phone is gone by then: it asks again, and is
    // told of the thread there is.
    let started = ctx.spawn(async move { create_and_send(&work, params).await });
    let thread_id = started.await.map_err(|e| failed(e.to_string()))??;
    write(NewThreadStartResult { thread_id })
}

async fn create_and_send(ctx: &AppContext, params: NewThreadStartParams) -> Outcome<String> {
    let invalid = |message: &str| Err(error(ErrorCode::InvalidParams, message));
    let id = params.thread_id;
    if !uuid::Uuid::try_parse(&id).is_ok_and(|uuid| uuid.to_string() == id) {
        return invalid("A thread's id is a UUID.");
    }
    let command = params.command.filter(|c| !c.trim().is_empty());
    let message = ComposeSendParams {
        thread_id: id.clone(),
        text: params.text,
        attachments: params.attachments,
    };
    if command.is_none() && message.text.trim().is_empty() && message.attachments.is_empty() {
        return invalid("There's nothing to send.");
    }

    // One at a time, so that one that's asked for twice finds itself.
    let _starting = ctx.state.remote.starting.lock().await;
    let (state, thread_id) = (ctx.state.clone(), id.clone());
    let row = blocking(move || Ok(db::get_thread(&state.db, &thread_id)));
    if row.await.map_err(failed)?.is_some() {
        return Ok(id);
    }

    // All that can go wrong does before there's anything to undo.
    let root = root_of(ctx, params.project_id).await?;
    let picked = picked(ctx, &root, params.picks).await?;
    if command.is_none() {
        if let Some(why) = picked.blocked(ctx) {
            return Err(failed(why));
        }
        let (folder, ids) = (attachments::root(&ctx.paths), message.attachments.clone());
        let there = blocking(move || attachments::load_all(&folder, &ids).map(|_| ()));
        there.await.map_err(failed)?;
    }
    let worktree = match (params.new_worktree, params.worktree) {
        (_, _) if root.is_empty() => None,
        (Some(new), _) => {
            let made = git::create_git_worktree(root.clone(), new.branch, new.base);
            Some(made.await.map_err(failed)?)
        }
        (None, Some(path)) => {
            checkout_of(&root, Some(&path)).await?;
            Some(path)
        }
        (None, None) => None,
    };

    let (work, thread_id) = (ctx.clone(), id.clone());
    let sent = blocking(move || {
        create(&work, &thread_id, &root, worktree.as_deref(), &picked.row);
        let sent = match command {
            Some(command) => run(&work, &thread_id, command),
            None => send(&work, &thread_id, message),
        };
        if sent.is_err() {
            db::delete_thread(&work.state.db, &thread_id);
        }
        history::emit_thread_changed(&work, &thread_id, "created");
        Ok(sent)
    });
    sent.await.map_err(failed)??;
    Ok(id)
}

/// The thread's row, with what's picked for it. The window goes on showing
/// what it shows.
fn create(ctx: &AppContext, id: &str, root: &str, worktree: Option<&str>, picked: &RowSelection) {
    db::set_thread_worktree(ctx.db(), id, root, worktree);
    let selection = history::BackendSelection {
        backend: picked.backend_id.clone(),
        model: Some(picked.model.clone()).filter(|m| !m.is_empty()),
        effort: picked.effort.clone(),
        agent_mode: picked.agent_mode.clone(),
    };
    history::choose_backend(ctx, id, root, &selection);
    // Fails for a level there isn't, which one of ours is.
    let _ = permissions::choose_level(ctx, id, root, picked.level.id(), true);
}

fn send(ctx: &AppContext, id: &str, message: ComposeSendParams) -> Outcome {
    let row = db::get_thread(ctx.db(), id).ok_or_else(|| failed("Couldn't save the thread."))?;
    compose::send(ctx, &row, message)
}

/// Its output comes to the thread once there is some, however long it takes.
fn run(ctx: &AppContext, id: &str, command: String) -> Outcome {
    crate::board::messaging::prepare(&ctx.state, id).map_err(failed)?;
    let (work, id) = (ctx.clone(), id.to_string());
    ctx.spawn(async move {
        let ran = shell_tools::run_shell_command(&work, id.clone(), command).await;
        if let Err(why) = ran {
            let _ = work.emit(&format!("thread://{id}/error"), why);
        }
    });
    compose::DONE
}
