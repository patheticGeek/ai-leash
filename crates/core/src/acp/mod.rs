mod attachments;
mod backend;
mod connection_v1;
mod connection_v2;
mod discovery;
pub mod elicitation;
mod events;
mod extension;
#[cfg(test)]
mod fixture;
mod ledger;
mod mapping;
mod permissions;
mod process;
pub mod quota;
pub mod rate_limit;
mod terminals;

use crate::app_context::AppContext;
use crate::backend::registry::BackendKind;
use crate::commands;
use crate::paths::AppPaths;
use crate::state::{AcpAgentCatalogEntry, AppState};
use agent_client_protocol::schema::ProtocolVersion;
use agent_client_protocol::v1::schema::{
    ClientCapabilities, InitializeRequest, NewSessionRequest, RequestPermissionOutcome,
    RequestPermissionRequest, RequestPermissionResponse, SessionNotification,
};
use agent_client_protocol::v1::ConnectionTo;
use agent_client_protocol::{Agent, Client};
use std::path::PathBuf;

pub(crate) use backend::AcpBackend;
pub(crate) use process::AcpCommand;

/// Whether `thread_id`'s live connection runs `launch_command` and seeded
/// its new session with the thread's earlier history.
pub(crate) fn seeded(ctx: &AppContext, thread_id: &str, launch_command: &str) -> bool {
    process::seeded(ctx, thread_id, launch_command)
}

/// `value`'s name in the model option of `thread_id`'s live connection,
/// when that connection runs `launch_command` and lists it.
pub(crate) fn model_name(
    ctx: &AppContext,
    thread_id: &str,
    launch_command: &str,
    value: &str,
) -> Option<String> {
    process::model_name(ctx, thread_id, launch_command, value)
}
pub use process::AcpSessionOptions;

use discovery::{format_acp_error, model_options_payload, ConfigKind, ConfigOption};

/// The ACP half of `backend::cancel`: wakes the connection's
/// `tokio::select!` (`connection_v1.rs`/`connection_v2.rs`) immediately even while a `Prompt` is in
/// flight — the command channel is only drained between commands, and a
/// `Prompt` typically occupies it for the agent's entire turn — or queues
/// a `Cancel` only when no prompt is in flight. The woken `select!` sends
/// the turn's `session/cancel` itself, so queueing one as well sent a
/// second, stray `session/cancel` once the cancelled turn had ended.
pub(crate) fn cancel(state: &AppState, thread_id: &str) {
    if let Some(session) = state.acp_sessions.lock().unwrap().get(thread_id) {
        if let Some(notify) = session.current_prompt_cancel.lock().unwrap().as_ref() {
            notify.notify_one();
            return;
        }
        let _ = session.sender.send(AcpCommand::Cancel);
    }
}

/// What `thread_id`'s live connection offers right now — the same snapshot
/// `acp://session-options` publishes on every change, for a view that opens
/// after the connection came up.
pub fn get_acp_session_options(ctx: &AppContext, thread_id: String) -> AcpSessionOptions {
    process::session_options(&ctx.state, &thread_id)
}

/// Only meaningful once a session is already connected (send a prompt
/// first) and only has any effect if that agent advertised a Model config
/// option — see `find_model_config_option`. Doesn't spawn a session on its
/// own since there'd be nothing to set a model on yet.
pub async fn set_thread_model(
    ctx: &AppContext,
    thread_id: String,
    value: String,
) -> Result<(), String> {
    set_model(ctx, &thread_id, value)
}

fn set_model(ctx: &AppContext, thread_id: &str, value: String) -> Result<(), String> {
    send_set_config(&ctx.state, thread_id, ConfigKind::Model, value)?;
    // The new model's window may differ from the one the last usage
    // figure was measured against.
    crate::thread::usage::forget_context_length(ctx, thread_id);
    Ok(())
}

pub async fn set_thread_effort(
    ctx: &AppContext,
    thread_id: String,
    value: String,
) -> Result<(), String> {
    send_set_config(&ctx.state, &thread_id, ConfigKind::Effort, value)
}

/// The agent's own mode (see `find_mode_config_option`) — what the thread
/// bar's permission picker sets when the agent advertises modes.
pub async fn set_thread_mode(
    ctx: &AppContext,
    thread_id: String,
    value: String,
) -> Result<(), String> {
    send_set_config(&ctx.state, &thread_id, ConfigKind::Mode, value)
}

/// The thread's saved picks, for its live connection if that runs
/// `launch_command`: what `connect_with_picks` does for a new one. Whatever is
/// current already, or not offered, is skipped.
pub(crate) fn apply_picks(
    ctx: &AppContext,
    thread_id: &str,
    launch_command: &str,
    model: &str,
    effort: Option<&str>,
    mode: Option<&str>,
) {
    let sender = {
        let sessions = ctx.state.acp_sessions.lock().unwrap();
        let live = sessions.get(thread_id);
        live.filter(|s| s.launch_command == launch_command)
            .map(|s| s.sender.clone())
    };
    let Some(sender) = sender else {
        return;
    };
    let picks = [
        (ConfigKind::Model, Some(model).filter(|m| !m.is_empty())),
        (ConfigKind::Effort, effort),
        (ConfigKind::Mode, mode),
    ];
    let picks = picks
        .into_iter()
        .filter_map(|(kind, value)| Some((kind, value?.to_string())));
    let _ = sender.send(AcpCommand::ApplyPicks(picks.collect()));
}

fn send_set_config(
    state: &AppState,
    thread_id: &str,
    kind: ConfigKind,
    value: String,
) -> Result<(), String> {
    let sender = {
        let sessions = state.acp_sessions.lock().unwrap();
        sessions.get(thread_id).map(|s| s.sender.clone())
    };
    let sender = sender.ok_or_else(|| {
        "ACP agent process is no longer running; send a message first to start it.".to_string()
    })?;
    sender
        .send(AcpCommand::SetConfig(kind, value))
        .map_err(|_| "ACP agent process is no longer running.".to_string())
}

/// `discover_acp_options`'s result — each field independently `None` when
/// the agent connects fine but simply doesn't expose that config option.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpDiscoveredOptions {
    pub model: Option<serde_json::Value>,
    pub effort: Option<serde_json::Value>,
    pub mode: Option<serde_json::Value>,
}

/// Spawns a throwaway ACP subprocess purely to ask "what models/effort
/// levels/modes do you offer", then lets the connection close without ever
/// sending a prompt — `connect_with`'s `ChildGuard` kills the subprocess
/// once its closure returns, so there's no separate teardown step. Not
/// registered in `AppState.acp_sessions`, since it's not a real session
/// anything else should be able to find.
///
/// ACP v2 first, like a real connection (`process::run_acp_session`): an
/// agent that advertises `session.options` (unstable) answers
/// `session/options`, which creates no session at all; one that doesn't gets
/// a `session/new` that is deleted again when it advertises `session.delete`
/// (closed otherwise). An agent that answers v1 is asked again over v1 with
/// `session/new`, and remembered as v1 (`process::remember_v1`).
async fn discover_acp_options(
    root: PathBuf,
    launch_command: &str,
) -> Result<AcpDiscoveredOptions, String> {
    if !process::known_v1(launch_command) {
        match discover_acp_options_v2(root.clone(), launch_command).await? {
            Some(options) => return Ok(options),
            None => process::remember_v1(launch_command),
        }
    }
    discover_acp_options_v1(root, launch_command).await
}

fn discovered(options: &[ConfigOption]) -> AcpDiscoveredOptions {
    let payload = |kind: ConfigKind| kind.find(options).map(model_options_payload);
    AcpDiscoveredOptions {
        model: payload(ConfigKind::Model),
        effort: payload(ConfigKind::Effort),
        mode: payload(ConfigKind::Mode),
    }
}

/// `discover_acp_options` over v2; `None` when the agent answered v1.
async fn discover_acp_options_v2(
    root: PathBuf,
    launch_command: &str,
) -> Result<Option<AcpDiscoveredOptions>, String> {
    use agent_client_protocol::v2::schema as v2;
    use agent_client_protocol::v2::InitializeOutcome;

    let agent = crate::backend::builtin::agent(launch_command).map_err(|e| format_acp_error(&e))?;
    Client
        .v2()
        .on_receive_notification(
            async move |_notification: v2::UpdateSessionNotification, _cx| Ok(()),
            agent_client_protocol::on_receive_notification!(),
        )
        .on_receive_request(
            // Discovery never prompts: nothing to approve (see the v1 one).
            async move |_request: v2::RequestPermissionRequest, responder, _cx| {
                responder.respond(v2::RequestPermissionResponse::new(
                    v2::CancelledPermissionOutcome::new().into(),
                ))
            },
            agent_client_protocol::on_receive_request!(),
        )
        .connect_with(
            agent,
            async move |connection: agent_client_protocol::v2::ConnectionTo<Agent>| {
                let request = v2::InitializeRequest::new(
                    ProtocolVersion::V2,
                    v2::Implementation::new("ai-leash", env!("CARGO_PKG_VERSION")),
                );
                let init = match connection.send_initialize(request).block_task().await {
                    Ok(InitializeOutcome::Initialized(init)) => init,
                    Ok(InitializeOutcome::LowerVersion(_)) => return Ok(None),
                    Err(e) if process::retry_as_v1(&e) => return Ok(None),
                    Ok(other) => {
                        return Err(agent_client_protocol::Error::internal_error()
                            .data(format!("unexpected initialize outcome: {other:?}")))
                    }
                    Err(e) => return Err(e),
                };
                let caps = init.capabilities.session.clone().unwrap_or_default();
                if caps.options.is_some() {
                    let response = connection
                        .send_request(v2::SessionOptionsRequest::new(root))
                        .block_task()
                        .await?;
                    return Ok(Some(discovered(&ConfigOption::from_v2(
                        &response.config_options,
                    ))));
                }
                let response = connection
                    .send_request(v2::NewSessionRequest::new(root))
                    .block_task()
                    .await?;
                // Not a session anyone asked for: out of the agent's list
                // again when it can, and closed either way.
                let id = response.session_id.clone();
                let _ = if caps.delete.is_some() {
                    connection
                        .send_request(v2::DeleteSessionRequest::new(id))
                        .block_task()
                        .await
                        .map(drop)
                } else {
                    connection
                        .send_request(v2::CloseSessionRequest::new(id))
                        .block_task()
                        .await
                        .map(drop)
                };
                Ok(Some(discovered(&ConfigOption::from_v2(
                    &response.config_options,
                ))))
            },
        )
        .await
        .map_err(|e| format_acp_error(&e))
}

async fn discover_acp_options_v1(
    root: PathBuf,
    launch_command: &str,
) -> Result<AcpDiscoveredOptions, String> {
    let agent = crate::backend::builtin::agent(launch_command).map_err(|e| format_acp_error(&e))?;

    Client
        .v1()
        .on_receive_notification(
            async move |_notification: SessionNotification, _cx| Ok(()),
            agent_client_protocol::on_receive_notification!(),
        )
        .on_receive_request(
            async move |_request: RequestPermissionRequest, responder, _cx| {
                // Discovery never sends a prompt, so the agent has nothing
                // to ask permission for — deny by construction rather than
                // popping up the real permission UI for a session the user
                // never asked to start.
                responder.respond(RequestPermissionResponse::new(
                    RequestPermissionOutcome::Cancelled,
                ))
            },
            agent_client_protocol::on_receive_request!(),
        )
        .connect_with(agent, async move |connection: ConnectionTo<Agent>| {
            connection
                .send_request(
                    InitializeRequest::new(ProtocolVersion::V1)
                        .client_capabilities(ClientCapabilities::new()),
                )
                .block_task()
                .await?;
            let new_session = connection
                .send_request(NewSessionRequest::new(root))
                .block_task()
                .await?;
            Ok(discovered(&ConfigOption::from_v1(
                &new_session.config_options.unwrap_or_default(),
            )))
        })
        .await
        .map_err(|e| format_acp_error(&e))
}

/// Rebuilds the catalog from the registry's enabled ACP agents — called at
/// startup and whenever the registry changes. An agent keeps its discovered
/// options while its launch command is unchanged; a new or re-pointed one
/// is discovered in the background (once a project root exists to run it
/// in — before that, `refresh_acp_catalog_in_background` covers it).
pub fn sync_catalog_with_registry(ctx: &AppContext) {
    let state = &ctx.state;
    let registry = state.backends.lock().unwrap().clone();
    let agents: Vec<(String, String, String)> = registry
        .backends
        .iter()
        .filter(|b| registry.usable(b))
        .filter_map(|b| match &b.kind {
            BackendKind::Acp { launch_command } => {
                Some((b.id.clone(), b.label.clone(), launch_command.clone()))
            }
            _ => None,
        })
        .collect();
    let (catalog, undiscovered) = {
        let mut catalog = state.acp_agent_catalog.lock().unwrap();
        let mut undiscovered = Vec::new();
        let next: Vec<AcpAgentCatalogEntry> = agents
            .into_iter()
            .map(|(id, label, launch_command)| {
                let known = catalog
                    .iter()
                    .find(|e| e.id == id && e.launch_command == launch_command);
                // An entry cached before modes were discovered has none —
                // discover it again rather than never showing its modes.
                let (model_options, effort_options, mode_options, discovering) = match known {
                    Some(e) if e.mode_options.is_some() => (
                        e.model_options.clone(),
                        e.effort_options.clone(),
                        e.mode_options.clone(),
                        false,
                    ),
                    _ => {
                        undiscovered.push((id.clone(), launch_command.clone()));
                        (
                            known.and_then(|e| e.model_options.clone()),
                            known.and_then(|e| e.effort_options.clone()),
                            None,
                            true,
                        )
                    }
                };
                AcpAgentCatalogEntry {
                    id,
                    label,
                    launch_command,
                    model_options,
                    effort_options,
                    mode_options,
                    discovering,
                }
            })
            .collect();
        *catalog = next.clone();
        (next, undiscovered)
    };
    save_acp_catalog_to_disk(&ctx.paths, &catalog);
    let _ = ctx.emit("acp://catalog-updated", &catalog);

    // First-run setup has no project yet; the home directory is a fine
    // place to ask an agent what it offers.
    let Some(root) = commands::get_root_path(state).ok().or_else(dirs::home_dir) else {
        for (id, launch_command) in undiscovered {
            finish_discovery(ctx, &id, &launch_command, None);
        }
        return;
    };
    for (id, launch_command) in undiscovered {
        let task_ctx = ctx.clone();
        let root = root.clone();
        ctx.spawn(async move {
            let options = discover_acp_options(root, &launch_command).await.ok();
            finish_discovery(&task_ctx, &id, &launch_command, options);
        });
    }
}

/// Stores one agent's freshly discovered options — only if the catalog
/// still has it with the same launch command (it may have been edited or
/// removed while discovery ran).
fn record_discovered(
    ctx: &AppContext,
    id: &str,
    launch_command: &str,
    options: AcpDiscoveredOptions,
) {
    finish_discovery(ctx, id, launch_command, Some(options));
}

/// Ends an agent's discovery; `None` (it failed) keeps its last-known options.
fn finish_discovery(
    ctx: &AppContext,
    id: &str,
    launch_command: &str,
    options: Option<AcpDiscoveredOptions>,
) {
    let state = &ctx.state;
    let catalog = {
        let mut catalog = state.acp_agent_catalog.lock().unwrap();
        let Some(entry) = catalog
            .iter_mut()
            .find(|e| e.id == id && e.launch_command == launch_command)
        else {
            return;
        };
        entry.discovering = false;
        if let Some(options) = options {
            entry.model_options = options.model;
            entry.effort_options = options.effort;
            entry.mode_options = options.mode;
        }
        catalog.clone()
    };
    save_acp_catalog_to_disk(&ctx.paths, &catalog);
    let _ = ctx.emit("acp://catalog-updated", &catalog);
}

/// Returns the current in-memory catalog — what the frontend's
/// `useAcpAgentCatalog()` query reads, and what's populated at startup from
/// disk (see `lib.rs`'s `.setup()` hook) before any discovery has run.
pub fn get_acp_agent_catalog(ctx: &AppContext) -> Vec<AcpAgentCatalogEntry> {
    ctx.state.acp_agent_catalog.lock().unwrap().clone()
}

fn acp_catalog_path(paths: &AppPaths) -> PathBuf {
    paths.versioned_file("acp-catalog", "json")
}

/// `unwrap_or_default()` on any read/parse failure (no file yet on a first
/// launch, corrupt file, etc.) — same idiom as `actions::load_actions`.
pub fn load_acp_catalog_from_disk(paths: &AppPaths) -> Vec<AcpAgentCatalogEntry> {
    let mut entries: Vec<AcpAgentCatalogEntry> = std::fs::read_to_string(acp_catalog_path(paths))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    for e in &mut entries {
        e.discovering = false;
    }
    entries
}

fn save_acp_catalog_to_disk(paths: &AppPaths, entries: &[AcpAgentCatalogEntry]) {
    let path = acp_catalog_path(paths);
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(entries) {
        let _ = std::fs::write(path, json);
    }
}

/// Re-runs discovery for every agent already in the catalog (loaded from
/// disk at startup, or synced in earlier this run) — the once-per-launch
/// background refresh that keeps the persisted cache from going stale
/// across restarts, without blocking anything on it. Called from
/// `commands::set_project_root` the first time a root becomes available
/// (see `AppState.acp_catalog_refresh_started`'s doc comment for why it's
/// triggered there and not from `lib.rs`'s `.setup()` hook directly).
///
/// A per-agent discovery failure keeps that entry's last-known-good
/// `model_options`/`effort_options` rather than blanking them — a
/// transient failure (binary temporarily missing/busy) shouldn't erase a
/// catalog entry that was working before this refresh happened to run.
pub(crate) async fn refresh_acp_catalog_in_background(ctx: AppContext) {
    // A built-in agent installed (or removed) since startup joins (or
    // leaves) the catalog first.
    let refresh = ctx.clone();
    let _ = ctx
        .spawn_blocking(move || crate::backend::registry::refresh_builtins(&refresh))
        .await;
    let snapshot = ctx.state.acp_agent_catalog.lock().unwrap().clone();
    if snapshot.is_empty() {
        return;
    }

    let Ok(root) = commands::get_root_path(&ctx.state) else {
        return;
    };

    for entry in snapshot {
        if let Ok(options) = discover_acp_options(root.clone(), &entry.launch_command).await {
            record_discovered(&ctx, &entry.id, &entry.launch_command, options);
        }
    }
}

/// Turns `acp://debug` events on or off — called by the frontend's capture
/// hook (`useDebugEventCapture`) as debug mode is enabled and disabled, so
/// the inspector's JSON isn't built for every update when nothing listens.
pub fn set_acp_debug_capture(enabled: bool) {
    events::set_debug_capture(enabled);
}
