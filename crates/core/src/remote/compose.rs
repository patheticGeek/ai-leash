//! Writing in a thread from a phone (`ai_leash_protocol::compose`): the
//! `compose.…` methods, and what changes around a message box that's followed
//! (`compose:<thread id>`). `rpc` has checked by then that the phone may write.
//!
//! The phone doesn't say who answers: that's what's saved for the thread
//! (`messaging::row_selection`), and what it picks is saved there first. The
//! window may never have opened the thread in this run, so whatever it does on
//! opening one is done here (`ready`).

use super::rpc::{error, read, write, Answer};
use super::transcript;
use crate::app_context::AppContext;
use crate::attachments::{self, Attachment};
use crate::backend::registry::{self, BackendConfig, BackendKind};
use crate::backend::thread_commands;
use crate::board::messaging::{self, RowSelection};
use crate::db::{self, NewQueuedMessage, ThreadSummary};
use crate::state::{blocking, AcpAgentCatalogEntry};
use crate::thread::{self, history, queue};
use crate::tools::{self, permissions, PermissionLevel};
use ai_leash_protocol::compose as phone;
use ai_leash_protocol::compose::{
    AgentModels, Choice, Choices, Command, ComposeDone, ComposeFilesParams, ComposeFilesResult,
    ComposeModelsResult, ComposeOptionsParams, ComposeOptionsResult, ComposePickParams,
    ComposeQueueEditParams, ComposeQueueItemParams, ComposeQueueMoveParams, ComposeQueueResult,
    ComposeRunCommandParams, ComposeSeesImagesResult, ComposeSendParams, ComposeThreadParams,
    ComposeThreadsResult, ComposeTopicEvent, ComposeUploadDiscardParams, ComposeUploadFinishParams,
    ComposeUploadFinishResult, ComposeUploadPieceParams, ComposeUploadStartParams,
    ComposeUploadStartResult, MentionedFile, MentionedThread,
};
use ai_leash_protocol::rpc::{method, ErrorCode, RpcError};
use base64::Engine;
use futures_util::future::BoxFuture;
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs::File;
use std::future::Future;
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

/// The work of a method. None: there's no such method.
pub fn route(
    ctx: &AppContext,
    uploads: &Uploads,
    name: &str,
    params: Value,
) -> Option<BoxFuture<'static, Answer>> {
    let (ctx, uploads) = (ctx.clone(), uploads.clone());
    Some(match name {
        method::COMPOSE_SEND => Box::pin(on_thread(ctx, params, send)),
        method::COMPOSE_STOP => Box::pin(on_thread(ctx, params, stop)),
        method::COMPOSE_RETRY => Box::pin(on_thread(ctx, params, retry)),
        method::COMPOSE_RUN_COMMAND => Box::pin(run_command(ctx, params)),
        method::COMPOSE_CLEAR => Box::pin(clear(ctx, params)),
        method::COMPOSE_COMPACT => Box::pin(compact(ctx, params)),
        method::COMPOSE_QUEUE => Box::pin(on_thread(ctx, params, list_queue)),
        method::COMPOSE_QUEUE_EDIT => Box::pin(on_thread(ctx, params, edit_queued)),
        method::COMPOSE_QUEUE_REMOVE => Box::pin(on_thread(ctx, params, remove_queued)),
        method::COMPOSE_QUEUE_MOVE => Box::pin(on_thread(ctx, params, move_queued)),
        method::COMPOSE_QUEUE_SEND_NOW => Box::pin(on_thread(ctx, params, send_queued_now)),
        method::COMPOSE_OPTIONS => Box::pin(on_thread(ctx, params, get_options)),
        method::COMPOSE_MODELS => Box::pin(models(ctx, params)),
        method::COMPOSE_PICK => Box::pin(on_thread(ctx, params, pick)),
        method::COMPOSE_FILES => Box::pin(files(ctx, params)),
        method::COMPOSE_THREADS => Box::pin(on_thread(ctx, params, threads)),
        method::COMPOSE_UPLOAD_START => Box::pin(uploads.start(ctx, params)),
        method::COMPOSE_UPLOAD_PIECE => Box::pin(uploads.add(params)),
        method::COMPOSE_UPLOAD_FINISH => Box::pin(uploads.finish(ctx, params)),
        method::COMPOSE_UPLOAD_DISCARD => Box::pin(uploads.discard(ctx, params)),
        method::COMPOSE_NEW_SESSION => Box::pin(on_thread(ctx, params, new_session)),
        method::COMPOSE_SEES_IMAGES => Box::pin(sees_images(ctx, params)),
        _ => return None,
    })
}

pub(super) type Outcome<T = ComposeDone> = Result<T, RpcError>;

pub(super) const DONE: Outcome = Ok(ComposeDone {});

pub(super) fn failed(message: impl Into<String>) -> RpcError {
    error(ErrorCode::Failed, message)
}

/// Params that are about a thread.
trait OnThread: DeserializeOwned + Send + 'static {
    fn thread_id(&self) -> &str;
}

macro_rules! on_thread {
    ($($params:ty),*) => {
        $(impl OnThread for $params {
            fn thread_id(&self) -> &str {
                &self.thread_id
            }
        })*
    };
}
on_thread!(
    ComposeThreadParams,
    ComposeSendParams,
    ComposeRunCommandParams,
    ComposeQueueItemParams,
    ComposeQueueEditParams,
    ComposeQueueMoveParams,
    ComposeOptionsParams,
    ComposePickParams,
    ComposeFilesParams
);

/// `work` with the thread the params are about, if there is one, off the async
/// runtime.
async fn on_thread<P: OnThread, T: serde::Serialize + Send + 'static>(
    ctx: AppContext,
    params: Value,
    work: impl FnOnce(&AppContext, &ThreadSummary, P) -> Outcome<T> + Send + 'static,
) -> Answer {
    write(with_row(ctx, read(params)?, work).await?)
}

async fn with_row<P: OnThread, T: Send + 'static>(
    ctx: AppContext,
    params: P,
    work: impl FnOnce(&AppContext, &ThreadSummary, P) -> Outcome<T> + Send + 'static,
) -> Outcome<T> {
    let answer = blocking(move || {
        let row = db::get_thread(ctx.db(), params.thread_id());
        let row = row.ok_or_else(|| error(ErrorCode::NotFound, "That thread is gone."));
        Ok(row.and_then(|row| work(&ctx, &row, params)))
    });
    answer.await.map_err(failed)?
}

/// Runs to its end whatever becomes of the request: that's dropped with the
/// connection, and when it takes too long.
pub(super) async fn see_through<T: Send + 'static>(
    ctx: &AppContext,
    work: impl Future<Output = Result<T, String>> + Send + 'static,
) -> Outcome<T> {
    let ended = ctx.spawn(work).await;
    ended.map_err(|e| failed(e.to_string()))?.map_err(failed)
}

// ---- Who answers ------------------------------------------------------------

/// What's picked for a thread, with what's known of the agent that is.
pub(super) struct Picked {
    pub(super) row: RowSelection,
    /// None: it was deleted.
    agent: Option<BackendConfig>,
    /// What its live connection offers, if that's to this agent.
    live: Option<crate::acp::AcpSessionOptions>,
    /// What the agent offered when it was last asked.
    known: Option<AcpAgentCatalogEntry>,
}

impl Picked {
    pub(super) fn of(ctx: &AppContext, row: &ThreadSummary) -> Self {
        Self::new(
            ctx,
            messaging::row_selection(&ctx.state, row),
            Some(&row.id),
        )
    }

    /// Without `thread_id` for a thread there isn't yet: nothing runs for it.
    pub(super) fn new(ctx: &AppContext, mut picked: RowSelection, thread_id: Option<&str>) -> Self {
        let state = &ctx.state;
        let agent = {
            let backends = state.backends.lock().unwrap();
            backends.get(&picked.backend_id).cloned()
        };
        if picked.model.is_empty() {
            let last = agent.as_ref().map(BackendConfig::remembered_model);
            picked.model = last.unwrap_or_default().to_string();
        }
        let launch = agent.as_ref().and_then(launch_command);
        let live = thread_id.map(|id| crate::acp::get_acp_session_options(ctx, id.to_string()));
        let catalog = state.acp_agent_catalog.lock().unwrap();
        let known = catalog.iter().find(|e| e.id == picked.backend_id).cloned();
        Self {
            live: live.filter(|o| launch.is_some() && o.launch_command.as_deref() == launch),
            known,
            row: picked,
            agent,
        }
    }

    pub(super) fn is_native(&self) -> bool {
        self.agent
            .as_ref()
            .is_some_and(|a| launch_command(a).is_none())
    }

    fn name(&self) -> &str {
        let label = self.agent.as_ref().map(|a| a.label.as_str());
        label.unwrap_or(&self.row.backend_id)
    }

    /// One of the agent's options, as it is or was last known.
    fn option(
        &self,
        live: fn(&crate::acp::AcpSessionOptions) -> &Option<Value>,
        known: fn(&AcpAgentCatalogEntry) -> &Option<Value>,
    ) -> Option<&Value> {
        let live = self.live.as_ref().and_then(|o| live(o).as_ref());
        live.or_else(|| self.known.as_ref().and_then(|o| known(o).as_ref()))
    }

    fn model_option(&self) -> Option<&Value> {
        self.option(|o| &o.model, |o| &o.model_options)
    }

    /// The agent has modes of its own, which take the place of our levels.
    fn mode_option(&self) -> Option<&Value> {
        self.option(|o| &o.mode, |o| &o.mode_options)
    }

    /// Why nothing can be sent, if so.
    pub(super) fn blocked(&self, ctx: &AppContext) -> Option<String> {
        let RowSelection {
            backend_id, model, ..
        } = &self.row;
        if let Err(why) = registry::resolve(&ctx.state, backend_id, model, None, None) {
            return Some(why);
        }
        if self.is_native() && model.is_empty() {
            return Some("Pick a model first.".into());
        }
        // Only what a running agent says counts: the last list can be old.
        let live = self.live.as_ref().filter(|o| o.ready)?;
        let offered = choices(live.model.as_ref()?, None).options;
        let is_offered = model.is_empty() || offered.iter().any(|o| o.value == *model);
        (!is_offered).then(|| {
            let name = self.name();
            format!("{model} is no longer offered by {name}. Pick another model.")
        })
    }

    /// Has the thread's level be what the user chose, whether or not the window
    /// has opened it in this run (levels are only in memory). With modes of the
    /// agent's own in charge ours mustn't answer for the user.
    fn apply_level(&self, ctx: &AppContext, thread_id: &str) {
        let level = match self.mode_option() {
            Some(_) => PermissionLevel::AskFirst,
            None => self.row.level,
        };
        tools::set_level(&ctx.state, thread_id, level);
    }

    /// Has a running agent use what's picked.
    fn apply_to_agent(&self, ctx: &AppContext, thread_id: &str) {
        let Some(launch) = self.agent.as_ref().and_then(launch_command) else {
            return;
        };
        let RowSelection {
            model,
            effort,
            agent_mode,
            ..
        } = &self.row;
        let (effort, mode) = (effort.as_deref(), agent_mode.as_deref());
        crate::acp::apply_picks(ctx, thread_id, launch, model, effort, mode);
    }

    /// Starts the agent, if it isn't running: only then does it say which
    /// commands it has.
    fn warm(&self, ctx: &AppContext, thread_id: &str) {
        if self.is_native() || self.live.is_some() {
            return;
        }
        let RowSelection {
            backend_id,
            model,
            effort,
            agent_mode,
            ..
        } = &self.row;
        let (effort, mode) = (effort.as_deref(), agent_mode.as_deref());
        if let Ok(backend) = registry::resolve(&ctx.state, backend_id, model, effort, mode) {
            backend.warm(ctx, thread_id);
        }
    }

    pub(super) fn options(&self, ctx: &AppContext) -> ComposeOptionsResult {
        let row = &self.row;
        let model = self.model_option().map(|option| {
            let picked = Some(row.model.as_str()).filter(|m| !m.is_empty());
            choices(option, picked)
        });
        let shown = model.as_ref().and_then(|m| m.value.clone());
        let shown = shown.unwrap_or_else(|| row.model.clone());
        let effort = self.option(|o| &o.effort, |o| &o.effort_options);
        let mode = self.mode_option();
        let live = self.live.as_ref();
        ComposeOptionsResult {
            agent: phone::Agent {
                id: row.backend_id.clone(),
                name: self.name().to_string(),
            },
            blocked: self.blocked(ctx),
            model_name: model
                .and_then(|m| m.options.into_iter().find(|o| o.value == shown))
                .map(|o| o.name),
            model: shown,
            effort: effort.map(|o| choices(o, row.effort.as_deref())),
            mode: mode.map(|o| choices(o, row.agent_mode.as_deref())),
            permission: Some(phone_level(row.level)),
            commands: live
                .and_then(|o| o.commands.clone())
                .and_then(|commands| serde_json::from_value::<Vec<AgentCommand>>(commands).ok())
                .unwrap_or_default()
                .into_iter()
                .map(|c| Command {
                    name: c.name,
                    description: c.description.unwrap_or_default(),
                    hint: c.hint,
                })
                .collect(),
            can_retry: self.is_native(),
            can_compact: self.is_native(),
            refuses_images: live.is_some_and(|o| o.ready && !o.images),
            is_external: self.agent.is_some() && !self.is_native(),
        }
    }
}

/// As `AcpSessionOptions::commands` has them.
#[derive(Deserialize)]
struct AgentCommand {
    name: String,
    description: Option<String>,
    hint: Option<String>,
}

fn launch_command(agent: &BackendConfig) -> Option<&str> {
    match &agent.kind {
        BackendKind::Acp { launch_command } => Some(launch_command),
        _ => None,
    }
}

/// An agent's option (`model_options_payload`), with what's picked or else
/// what the agent is on.
fn choices(option: &Value, picked: Option<&str>) -> Choices {
    let text = |value: &Value| value.as_str().map(str::to_string);
    let options = option["options"].as_array().into_iter().flatten();
    Choices {
        value: picked
            .map(str::to_string)
            .or_else(|| text(&option["currentValue"])),
        options: options
            .filter_map(|o| {
                let value = text(&o["value"])?;
                Some(Choice {
                    name: text(&o["name"]).unwrap_or_else(|| value.clone()),
                    description: text(&o["description"]),
                    value,
                })
            })
            .collect(),
    }
}

fn get_options(
    ctx: &AppContext,
    row: &ThreadSummary,
    params: ComposeOptionsParams,
) -> Outcome<ComposeOptionsResult> {
    let picked = Picked::of(ctx, row);
    if params.is_writing {
        writable(row)?;
        picked.warm(ctx, &row.id);
    }
    Ok(picked.options(ctx))
}

async fn models(ctx: AppContext, params: Value) -> Answer {
    let params: ComposeThreadParams = read(params)?;
    let picked = with_row(ctx.clone(), params, |ctx, row, _| Ok(Picked::of(ctx, row)));
    let picked = picked.await?;
    write(all_models(&ctx, Some(&picked)).await)
}

/// What each agent that can answer offers. `picked`: also what that one's live
/// connection says.
pub(super) async fn all_models(ctx: &AppContext, picked: Option<&Picked>) -> ComposeModelsResult {
    let agents: Vec<BackendConfig> = {
        let registry = ctx.state.backends.lock().unwrap();
        let usable = registry.backends.iter().filter(|b| registry.usable(b));
        usable.cloned().collect()
    };
    let catalog = crate::acp::get_acp_agent_catalog(ctx);
    let agents = agents.into_iter().map(|agent| {
        let known = catalog.iter().find(|e| e.id == agent.id);
        let option = known.and_then(|e| e.model_options.clone()).or_else(|| {
            let picked = picked.filter(|p| p.row.backend_id == agent.id);
            picked.and_then(Picked::model_option).cloned()
        });
        async move {
            let models = match (&agent.kind, option) {
                (BackendKind::Acp { .. }, option) => option
                    .map(|o| choices(&o, None).options)
                    .unwrap_or_default(),
                _ => list_models(ctx, &agent.id).await,
            };
            AgentModels {
                takes_any_model: matches!(agent.kind, BackendKind::OpenAiCompatible { .. }),
                agent: phone::Agent {
                    id: agent.id,
                    name: agent.label,
                },
                models,
            }
        }
    });
    let agents = futures_util::future::join_all(agents).await;
    ComposeModelsResult { agents }
}

/// A native agent's models. One that can't be reached has none to pick from.
pub(super) async fn list_models(ctx: &AppContext, agent_id: &str) -> Vec<Choice> {
    let models = registry::list_backend_models(ctx, agent_id.to_string()).await;
    let models = models.unwrap_or_default().into_iter();
    let models = models.map(|m| Choice {
        value: m.name.clone(),
        name: m.name,
        description: None,
    });
    models.collect()
}

pub(super) fn phone_level(level: PermissionLevel) -> phone::PermissionLevel {
    match level {
        PermissionLevel::AskFirst => phone::PermissionLevel::AskFirst,
        PermissionLevel::AutoReview => phone::PermissionLevel::AutoReview,
        PermissionLevel::FullAccess => phone::PermissionLevel::FullAccess,
    }
}

pub(super) fn level(level: phone::PermissionLevel) -> Outcome<PermissionLevel> {
    Ok(match level {
        phone::PermissionLevel::AskFirst => PermissionLevel::AskFirst,
        phone::PermissionLevel::AutoReview => PermissionLevel::AutoReview,
        phone::PermissionLevel::FullAccess => PermissionLevel::FullAccess,
        phone::PermissionLevel::Unknown => {
            let unknown = "AI Leash on the computer doesn't have that permission level.";
            return Err(error(ErrorCode::InvalidParams, unknown));
        }
    })
}

fn pick(
    ctx: &AppContext,
    row: &ThreadSummary,
    params: ComposePickParams,
) -> Outcome<ComposeOptionsResult> {
    writable(row)?;
    let level = params.permission.map(level).transpose()?;

    let was = Picked::of(ctx, row).row;
    let is_new_agent = params
        .agent
        .as_ref()
        .is_some_and(|id| *id != was.backend_id);
    let mut now = history::BackendSelection {
        backend: was.backend_id,
        model: Some(was.model),
        effort: was.effort,
        agent_mode: was.agent_mode,
    };
    if let Some(id) = params.agent.filter(|_| is_new_agent) {
        let registry = ctx.state.backends.lock().unwrap();
        let agent = registry.get(&id).filter(|b| registry.usable(b));
        let agent = agent.ok_or_else(|| failed("That agent isn't there any more."))?;
        now = history::BackendSelection {
            model: Some(agent.remembered_model().to_string()),
            backend: id,
            effort: None,
            agent_mode: None,
        };
    }
    let is_picked =
        is_new_agent || params.model.is_some() || params.effort.is_some() || params.mode.is_some();
    now.model = params.model.or(now.model).filter(|m| !m.trim().is_empty());
    now.effort = params.effort.or(now.effort);
    now.agent_mode = params.mode.or(now.agent_mode);
    if is_picked {
        history::choose_backend(ctx, &row.id, &row.project_root, &now);
    }
    if let Some(level) = level {
        let saved = permissions::choose_level(ctx, &row.id, &row.project_root, level.id(), true);
        saved.map_err(failed)?;
    }

    let row = db::get_thread(ctx.db(), &row.id);
    let row = row.ok_or_else(|| error(ErrorCode::NotFound, "That thread is gone."))?;
    let picked = Picked::of(ctx, &row);
    picked.apply_level(ctx, &row.id);
    picked.apply_to_agent(ctx, &row.id);
    if is_new_agent {
        picked.warm(ctx, &row.id);
    }
    // The window keeps the pick of a thread it has open by itself.
    let _ = ctx.emit(
        "thread://picked",
        json!({
            "threadId": row.id,
            "backendId": picked.row.backend_id,
            "model": picked.row.model,
            "effort": picked.row.effort,
            "agentMode": picked.row.agent_mode,
            "permissionMode": picked.row.level.id(),
        }),
    );
    Ok(picked.options(ctx))
}

// ---- Messages ---------------------------------------------------------------

/// A sub-agent has its one task, and hears of nothing else.
fn writable(row: &ThreadSummary) -> Outcome<()> {
    if row.role.as_deref() == Some("sub-agent") {
        return Err(failed("Only its thread can write to a sub-agent."));
    }
    Ok(())
}

/// Gets a thread ready for its agent to go on in, and says who that is.
fn ready(ctx: &AppContext, row: &ThreadSummary) -> Outcome<Picked> {
    writable(row)?;
    let picked = Picked::of(ctx, row);
    if let Some(why) = picked.blocked(ctx) {
        return Err(failed(why));
    }
    messaging::prepare(&ctx.state, &row.id).map_err(failed)?;
    picked.apply_level(ctx, &row.id);
    picked.apply_to_agent(ctx, &row.id);
    Ok(picked)
}

/// Has the thread's agent running, for a turn that goes on without a message.
pub(super) fn connect(ctx: &AppContext, row: &ThreadSummary) -> Outcome<()> {
    ready(ctx, row)?.warm(ctx, &row.id);
    Ok(())
}

/// For what a turn that runs would come between.
fn idle(ctx: &AppContext, row: &ThreadSummary) -> Outcome<()> {
    if thread::is_generating(&ctx.state, &row.id) {
        return Err(failed("That works once the agent has finished this turn."));
    }
    Ok(())
}

pub(super) fn send(ctx: &AppContext, row: &ThreadSummary, params: ComposeSendParams) -> Outcome {
    if params.text.trim().is_empty() && params.attachments.is_empty() {
        return Err(error(ErrorCode::InvalidParams, "There's nothing to send."));
    }
    let root = attachments::root(&ctx.paths);
    let attachments = attachments::load_all(&root, &params.attachments).map_err(failed)?;
    let RowSelection {
        backend_id,
        model,
        effort,
        agent_mode,
        ..
    } = ready(ctx, row)?.row;
    queue::send_or_queue(
        ctx,
        &row.id,
        NewQueuedMessage {
            text: &params.text,
            attachments: &attachments,
            backend_id: &backend_id,
            model: &model,
            effort: effort.as_deref(),
            agent_mode: agent_mode.as_deref(),
        },
    );
    DONE
}

fn stop(ctx: &AppContext, row: &ThreadSummary, _: ComposeThreadParams) -> Outcome {
    thread::cancel_prompt(ctx, row.id.clone()).map_err(failed)?;
    DONE
}

/// What the window's "Start a new agent session" does: the stale session is
/// already forgotten (`drive_acp_connection`), so connecting starts a new one.
/// The notice goes from every screen that has it.
fn new_session(ctx: &AppContext, row: &ThreadSummary, _: ComposeThreadParams) -> Outcome {
    let _ = ctx.emit(
        &format!("thread://{}/acp_session_restore_failed", row.id),
        Option::<String>::None,
    );
    connect(ctx, row)?;
    DONE
}

/// As the window asks (`useModelVision`): only of the app's own agent, whose
/// provider can be asked about the model. Another agent says it in its options.
async fn sees_images(ctx: AppContext, params: Value) -> Answer {
    let asked = with_row(
        ctx.clone(),
        read::<ComposeThreadParams>(params)?,
        |ctx, row, _| {
            let picked = Picked::of(ctx, row);
            let model = &picked.row.model;
            Ok((picked.is_native() && !model.is_empty())
                .then(|| (picked.row.backend_id.clone(), model.clone())))
        },
    );
    let sees_images = match asked.await? {
        Some((backend_id, model)) => registry::model_supports_vision(&ctx, backend_id, model)
            .await
            .ok()
            .flatten(),
        None => None,
    };
    write(ComposeSeesImagesResult { sees_images })
}

fn retry(ctx: &AppContext, row: &ThreadSummary, _: ComposeThreadParams) -> Outcome {
    idle(ctx, row)?;
    let picked = ready(ctx, row)?;
    if !picked.is_native() {
        return Err(failed(format!("{} can't retry a turn.", picked.name())));
    }
    let (ctx, id) = (ctx.clone(), row.id.clone());
    let RowSelection {
        backend_id,
        model,
        effort,
        ..
    } = picked.row;
    ctx.clone().spawn(async move {
        let turn = thread_commands::retry_last(&ctx, id.clone(), backend_id, model, effort);
        if let Err(why) = turn.await {
            let _ = ctx.emit(&format!("thread://{id}/error"), why);
        }
    });
    DONE
}

async fn run_command(ctx: AppContext, params: Value) -> Answer {
    let params: ComposeRunCommandParams = read(params)?;
    let checked = with_row(ctx.clone(), params, |ctx, row, params| {
        idle(ctx, row)?;
        writable(row)?;
        messaging::prepare(&ctx.state, &row.id).map_err(failed)?;
        Ok(params)
    });
    let ComposeRunCommandParams { thread_id, command } = checked.await?;
    let task_ctx = ctx.clone();
    see_through(&ctx, async move {
        tools::shell_tools::run_shell_command(&task_ctx, thread_id, command).await
    })
    .await?;
    write(ComposeDone {})
}

/// The window only empties a thread it was told to empty itself.
fn tell_window_replaced(ctx: &AppContext, thread_id: &str) {
    let _ = ctx.emit(&format!("thread://{thread_id}/replaced"), ());
}

async fn clear(ctx: AppContext, params: Value) -> Answer {
    let checked = with_row(ctx.clone(), read(params)?, |ctx, row, params| {
        idle(ctx, row)?;
        writable(row)?;
        Ok(params)
    });
    let ComposeThreadParams { thread_id } = checked.await?;
    let task_ctx = ctx.clone();
    see_through(&ctx, async move {
        thread::clear_thread(&task_ctx, thread_id.clone()).await?;
        tell_window_replaced(&task_ctx, &thread_id);
        Ok(())
    })
    .await?;
    write(ComposeDone {})
}

async fn compact(ctx: AppContext, params: Value) -> Answer {
    let checked = with_row(
        ctx.clone(),
        read(params)?,
        |ctx, row, params: ComposeThreadParams| {
            idle(ctx, row)?;
            let picked = ready(ctx, row)?;
            Ok((params.thread_id, picked.row))
        },
    );
    let (thread_id, picked) = checked.await?;
    let task_ctx = ctx.clone();
    see_through(&ctx, async move {
        let (id, backend_id, model) = (thread_id.clone(), picked.backend_id, picked.model);
        thread_commands::compact_thread(&task_ctx, id, backend_id, model).await?;
        tell_window_replaced(&task_ctx, &thread_id);
        Ok(())
    })
    .await?;
    write(ComposeDone {})
}

// ---- The queue --------------------------------------------------------------

/// A queued message of the computer's: `db::QueuedMessage`, or what
/// `thread://queue` says of one.
#[derive(Deserialize)]
struct Queued {
    id: i64,
    text: String,
    #[serde(default)]
    attachments: Vec<Attachment>,
    error: Option<String>,
}

impl From<db::QueuedMessage> for Queued {
    fn from(message: db::QueuedMessage) -> Self {
        Self {
            id: message.id,
            text: message.text,
            attachments: message.attachments,
            error: message.error,
        }
    }
}

/// The queue as a phone gets it, in one message however long the texts are.
fn queue_for_phone(messages: impl IntoIterator<Item = Queued>) -> Vec<phone::QueuedMessage> {
    let messages = Vec::from_iter(messages);
    let longest = transcript::MAX_BYTES / messages.len().max(1);
    let queued = messages.into_iter().map(|mut message| {
        let length = message.text.len();
        // As it's written in JSON, where a character can take more.
        let mut end = length;
        while end > 0 && json!(&message.text[..end]).to_string().len() > longest {
            end = message.text.floor_char_boundary(end / 2);
        }
        message.text.truncate(end);
        phone::QueuedMessage {
            id: message.id,
            text: message.text,
            attachments: message
                .attachments
                .into_iter()
                .map(transcript::attachment)
                .collect(),
            error: message.error,
            is_cut: end < length,
        }
    });
    queued.collect()
}

fn list_queue(
    ctx: &AppContext,
    row: &ThreadSummary,
    _: ComposeThreadParams,
) -> Outcome<ComposeQueueResult> {
    let messages = queue::list_queued_messages(ctx, row.id.clone());
    Ok(ComposeQueueResult {
        messages: queue_for_phone(messages.into_iter().map(Queued::from)),
    })
}

/// It's in this thread's queue. It can have been sent since the phone heard.
fn queued(ctx: &AppContext, row: &ThreadSummary, message_id: i64) -> Outcome<()> {
    let messages = queue::list_queued_messages(ctx, row.id.clone());
    if messages.iter().any(|m| m.id == message_id) {
        return Ok(());
    }
    let gone = "That message isn't in the queue any more.";
    Err(error(ErrorCode::NotFound, gone))
}

fn edit_queued(ctx: &AppContext, row: &ThreadSummary, params: ComposeQueueEditParams) -> Outcome {
    queued(ctx, row, params.message_id)?;
    queue::edit_queued_message(ctx, params.message_id, params.text);
    DONE
}

fn remove_queued(ctx: &AppContext, row: &ThreadSummary, params: ComposeQueueItemParams) -> Outcome {
    queued(ctx, row, params.message_id)?;
    queue::remove_queued_message(ctx, params.message_id);
    DONE
}

fn move_queued(ctx: &AppContext, row: &ThreadSummary, params: ComposeQueueMoveParams) -> Outcome {
    queued(ctx, row, params.message_id)?;
    queue::move_queued_message(ctx, params.message_id, params.index);
    DONE
}

fn send_queued_now(
    ctx: &AppContext,
    row: &ThreadSummary,
    params: ComposeQueueItemParams,
) -> Outcome {
    queued(ctx, row, params.message_id)?;
    // It goes with the agent it was queued for, which needn't be today's.
    writable(row)?;
    messaging::prepare(&ctx.state, &row.id).map_err(failed)?;
    Picked::of(ctx, row).apply_level(ctx, &row.id);
    queue::send_queued_message_now(ctx, params.message_id);
    DONE
}

// ---- Mentions ---------------------------------------------------------------

async fn files(ctx: AppContext, params: Value) -> Answer {
    let checkout = with_row(
        ctx,
        read(params)?,
        |ctx, row, params: ComposeFilesParams| {
            let root = crate::commands::get_thread_cwd(&ctx.state, &row.id).map_err(failed)?;
            Ok((root.to_string_lossy().into_owned(), params.query))
        },
    );
    let (root, query) = checkout.await?;
    write(ComposeFilesResult {
        files: files_in(root, query).await?,
    })
}

pub(super) async fn files_in(checkout: String, query: String) -> Outcome<Vec<MentionedFile>> {
    let found = crate::mentions::search_mentions(checkout, query).await;
    let files = found.map_err(failed)?.into_iter();
    let files = files.map(|file| MentionedFile {
        path: file.path,
        is_dir: file.is_dir,
    });
    Ok(files.collect())
}

fn threads(
    ctx: &AppContext,
    row: &ThreadSummary,
    _: ComposeThreadParams,
) -> Outcome<ComposeThreadsResult> {
    let threads = db::list_mention_threads(ctx.db(), &row.id).into_iter();
    Ok(ComposeThreadsResult {
        threads: threads.map(mentioned).collect(),
    })
}

pub(super) fn mentioned(thread: ThreadSummary) -> MentionedThread {
    MentionedThread {
        is_board: thread.role.as_deref() == Some("project"),
        is_side: thread.role.as_deref() == Some("side"),
        id: thread.id,
        title: thread.title,
        task_number: thread.task_number,
    }
}

// ---- Files from the phone ---------------------------------------------------

/// Files a phone is sending, by their upload's id. Those that aren't finished
/// go when its connection does.
#[derive(Clone, Default)]
pub struct Uploads(Arc<Mutex<HashMap<String, Arc<Mutex<Upload>>>>>);

struct Upload {
    /// Among the attachments, whose sweep takes what a crash leaves behind.
    dir: PathBuf,
    file: File,
    name: String,
    size: u64,
    received: u64,
}

impl Upload {
    fn path(dir: &std::path::Path) -> PathBuf {
        dir.join("upload")
    }

    fn add(&mut self, offset: u64, data: &[u8]) -> Outcome<()> {
        let invalid = |message: &str| Err(error(ErrorCode::InvalidParams, message));
        if offset != self.received {
            return invalid("That isn't the piece that comes next.");
        }
        if self.received + data.len() as u64 > self.size {
            return invalid("That's more than the file has.");
        }
        if offset == 0 {
            attachments::check_upload(&self.name, self.size, data).map_err(failed)?;
        }
        self.file
            .write_all(data)
            .map_err(|e| failed(format!("Couldn't save {}: {e}", self.name)))?;
        self.received += data.len() as u64;
        Ok(())
    }
}

impl Drop for Upload {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

impl Uploads {
    /// Files at a time. As many as a phone can ask for things.
    const AT_ONCE: usize = super::rpc::AT_ONCE;

    fn find(&self, id: &str) -> Outcome<Arc<Mutex<Upload>>> {
        let upload = self.0.lock().unwrap().get(id).cloned();
        upload.ok_or_else(|| error(ErrorCode::NotFound, "Attach that file again."))
    }

    async fn start(self, ctx: AppContext, params: Value) -> Answer {
        let ComposeUploadStartParams { name, size } = read(params)?;
        if self.0.lock().unwrap().len() >= Self::AT_ONCE {
            return Err(error(ErrorCode::Busy, "That's too many files at once."));
        }
        let upload_id = uuid::Uuid::new_v4().to_string();
        let id = upload_id.clone();
        let upload = blocking(move || {
            let dir = attachments::root(&ctx.paths).join(id);
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let file = File::create(Upload::path(&dir)).map_err(|e| e.to_string())?;
            Ok(Upload {
                dir,
                file,
                name,
                size,
                received: 0,
            })
        });
        let upload = Arc::new(Mutex::new(upload.await.map_err(failed)?));
        self.0.lock().unwrap().insert(upload_id.clone(), upload);
        write(ComposeUploadStartResult { upload_id })
    }

    async fn add(self, params: Value) -> Answer {
        let ComposeUploadPieceParams {
            upload_id,
            offset,
            data,
        } = read(params)?;
        let upload = self.find(&upload_id)?;
        let added = blocking(move || {
            let data = base64::engine::general_purpose::STANDARD.decode(data);
            let data = data.map_err(|e| error(ErrorCode::InvalidParams, e.to_string()));
            Ok(data.and_then(|data| upload.lock().unwrap().add(offset, &data)))
        });
        added.await.map_err(failed)??;
        write(ComposeDone {})
    }

    async fn finish(self, ctx: AppContext, params: Value) -> Answer {
        let ComposeUploadFinishParams { upload_id } = read(params)?;
        let upload = self.find(&upload_id)?;
        let uploads = self.clone();
        let staged = blocking(move || {
            let upload = upload.lock().unwrap();
            if upload.received != upload.size {
                let missing = "Not all of that file has arrived.";
                return Ok(Err(error(ErrorCode::InvalidParams, missing)));
            }
            let root = attachments::root(&ctx.paths);
            let path = Upload::path(&upload.dir);
            let staged = attachments::stage_upload(&root, &path, &upload.name);
            // Whatever came of it, there's nothing more to add.
            uploads.0.lock().unwrap().remove(&upload_id);
            Ok(staged.map_err(failed))
        });
        let attachment = transcript::attachment(staged.await.map_err(failed)??);
        write(ComposeUploadFinishResult { attachment })
    }

    async fn discard(self, ctx: AppContext, params: Value) -> Answer {
        let ComposeUploadDiscardParams { id } = read(params)?;
        let upload = self.0.lock().unwrap().remove(&id);
        let discarded = blocking(move || {
            if upload.is_none() {
                attachments::discard_attachment(&ctx, id);
            }
            Ok(())
        });
        discarded.await.map_err(failed)?;
        write(ComposeDone {})
    }
}

// ---- What changes around the box --------------------------------------------

/// An event of the computer's that means something to a followed message box.
pub enum Change {
    Queue,
    /// Something else is picked for a thread, or can be.
    Options,
    /// The same, whichever thread it is.
    AllOptions,
}

impl Change {
    pub fn of(event: &str) -> Option<Self> {
        Some(match event {
            "thread://queue" => Self::Queue,
            "thread://changed" | "acp://session-options" => Self::Options,
            "acp://catalog-updated" | "backends://changed" => Self::AllOptions,
            _ => return None,
        })
    }

    /// The thread, if it's about one, and what its followers are told.
    pub fn read(&self, payload: &str) -> Option<(Option<String>, ComposeTopicEvent)> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct About {
            thread_id: String,
            /// Of `thread://changed`.
            reason: Option<String>,
            #[serde(default)]
            messages: Vec<Queued>,
        }
        if matches!(self, Self::AllOptions) {
            return Some((None, ComposeTopicEvent::OptionsChanged));
        }
        let about: About = serde_json::from_str(payload).ok()?;
        let event = match self {
            Self::Queue => ComposeTopicEvent::Queue {
                messages: queue_for_phone(about.messages),
            },
            _ => {
                let reason = about.reason.as_deref();
                if reason.is_some_and(|r| r != "backend" && r != "permission") {
                    return None;
                }
                ComposeTopicEvent::OptionsChanged
            }
        };
        Some((Some(about.thread_id), event))
    }
}

/// Puts `next` into `last` if that says all there is to say.
pub fn join(last: &mut ComposeTopicEvent, next: &ComposeTopicEvent) -> bool {
    match (&mut *last, next) {
        (ComposeTopicEvent::Queue { .. }, ComposeTopicEvent::Queue { .. }) => {
            last.clone_from(next);
            true
        }
        (ComposeTopicEvent::OptionsChanged, ComposeTopicEvent::OptionsChanged) => true,
        _ => false,
    }
}
