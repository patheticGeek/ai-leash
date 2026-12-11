use super::attachments::PromptCaps;
use super::discovery::{apply_config_options, format_acp_error, mcp_servers_for, ConfigKind};
use super::elicitation::{bridge_acp_elicitation, cancel_pending_elicitations};
use super::events::{
    close_segment, debug_json, emit_acp_debug, handle_session_notification, CurrentSegment,
    SharedMapper, SuppressReplay,
};
use super::permissions::bridge_acp_permission;
use crate::backend::NativeBackend;
use crate::chat_context::{AgentBackend, ChatContext};
use crate::commands;
use crate::db;
use crate::mcp_bridge;
use crate::notifications::TurnOutcome;
use crate::state::{AcpSession, AppState};
use crate::tools::guidance;
use agent_client_protocol::schema::v1::{
    CancelNotification, ClientCapabilities, ContentBlock, CreateElicitationRequest,
    CreateElicitationResponse, CreateTerminalRequest, ElicitationCapabilities,
    ElicitationFormCapabilities, InitializeRequest, KillTerminalRequest, LoadSessionRequest,
    McpServer, NewSessionRequest, PromptRequest, ReleaseTerminalRequest, RequestPermissionRequest,
    RequestPermissionResponse, SessionConfigId, SessionConfigOption, SessionId,
    SessionNotification, SetSessionConfigOptionRequest, StopReason, TerminalOutputRequest,
    TextContent, WaitForTerminalExitRequest, WaitForTerminalExitResponse,
};
use agent_client_protocol::schema::ProtocolVersion;
use agent_client_protocol::{AcpAgent, Agent, Client, ConnectionTo};
use serde::Serialize;
use serde_json::json;
use std::str::FromStr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{mpsc, oneshot, Notify};

/// Sent from Tauri-command call sites into a running ACP connection actor
/// (`run_acp_session`) over its per-session channel.
pub(crate) enum AcpCommand {
    /// The `oneshot::Sender`, when present, is signalled with this prompt's
    /// outcome once `PromptRequest` resolves — used by
    /// `AcpBackend::run_task` to await a one-shot sub-agent's turn without a
    /// frontend polling `chat://{session_id}/done`/`error` the way a normal
    /// top-level conversation does. `None` for every ordinary
    /// `AcpBackend::send` call, which has no one to notify beyond those
    /// events.
    /// The first `Vec` is files attached as context (`crate::file_context`
    /// — `@path` mentions, say), the second the files the user attached to
    /// the message (`crate::attachments`); both go as content blocks after
    /// the text, and are empty for most prompts.
    Prompt(
        String,
        Vec<crate::file_context::FileContext>,
        Vec<crate::attachments::Attachment>,
        Option<oneshot::Sender<Result<(), String>>>,
    ),
    Cancel,
    /// Sets one of the agent's model/effort/mode session config options, if
    /// it exposes that one (see `ConfigKind::find`) — a no-op (with a
    /// surfaced error) if it doesn't. `String` is the `SessionConfigValueId`
    /// to select, as offered in the matching `AcpSessionOptions` field.
    SetConfig(ConfigKind, String),
    /// A conversation's remembered picks, queued ahead of its first prompt on
    /// a connection that isn't up yet (see `AcpBackend::send`) — applied once
    /// `session/new`/`session/load` has answered, before that prompt runs.
    /// Unlike `SetConfig`, a kind the agent doesn't expose is skipped
    /// silently: these weren't asked for one by one.
    ApplyPicks(Vec<(ConfigKind, String)>),
}

/// A prompt's content blocks: the message text, then the chat's context
/// block if this is the connection's first prompt (`FirstPromptContext`), its
/// `@path` files (`crate::file_context::acp_blocks`), then the files the
/// user attached (`super::attachments::prompt_blocks`) — each in the
/// richest form `caps` allows. The text block is left out when it's empty
/// and there are files to send instead.
fn prompt_blocks(
    context: Option<String>,
    text: String,
    files: &[crate::file_context::FileContext],
    attachments: &[crate::attachments::Attachment],
    caps: PromptCaps,
) -> Vec<ContentBlock> {
    let mut blocks: Vec<ContentBlock> = Vec::new();
    let mut file_blocks = crate::file_context::acp_blocks(files, caps.embedded_context);
    file_blocks.extend(super::attachments::prompt_blocks(attachments, caps));
    // A message that's only attachments goes as just those, not with an
    // empty text block in front — unless there's nothing else to send.
    if !text.trim().is_empty() || file_blocks.is_empty() {
        blocks.push(ContentBlock::Text(TextContent::new(text)));
    }
    // After the user's text, not before: agents such as Copilot CLI title
    // the chat from the start of the first prompt (`session_info_update`).
    blocks.extend(context.map(|c| ContentBlock::Text(TextContent::new(c))));
    blocks.extend(file_blocks);
    blocks
}

/// The "This chat" block (`guidance::first_prompt_block`) for the first
/// `session/prompt` after this connection's `session/new` or `session/load`,
/// and for no later one. Agents may clip or ignore the MCP bridge's
/// `instructions`, but they read their prompt. Made once per connection,
/// so a resumed session (a new connection doing `session/load`) gets it
/// again, with the context as it is now (a task's branch, say).
struct FirstPromptContext(Option<String>);

impl FirstPromptContext {
    fn new(chat: &ChatContext) -> Self {
        Self(Some(guidance::first_prompt_block(chat)))
    }

    /// The block, the first time only.
    fn take(&mut self) -> Option<String> {
        self.0.take()
    }
}

/// `debug_json(&mcp_servers)`, but with the local MCP bridge's auth token
/// (`mcp_bridge::TOKEN_ENV`) redacted out of the `McpServerStdio` env list —
/// unlike the rest of a conversation's own transcript, the ACP Events tab is
/// meant to be safe to glance at or paste into a bug report, and that token
/// is a live credential for AI Leash's own local MCP bridge server.
fn mcp_servers_debug(mcp_servers: &[McpServer]) -> serde_json::Value {
    let mut value = debug_json(&mcp_servers);
    redact_env_value(&mut value, mcp_bridge::TOKEN_ENV);
    value
}

/// Walks an arbitrary JSON value looking for `{"name": name, "value": ...}`
/// objects (the shape ACP's `EnvVariable` serializes to) and blanks out
/// `value` wherever `name` matches. Recurses into every object/array rather
/// than assuming a fixed shape, since it's fed whatever `McpServer`'s own
/// `Serialize` impl happens to produce.
fn redact_env_value(value: &mut serde_json::Value, name: &str) {
    match value {
        serde_json::Value::Object(map) => {
            if map.get("name").and_then(|v| v.as_str()) == Some(name) {
                if let Some(v) = map.get_mut("value") {
                    *v = json!("<redacted>");
                }
            }
            for v in map.values_mut() {
                redact_env_value(v, name);
            }
        }
        serde_json::Value::Array(items) => {
            for v in items.iter_mut() {
                redact_env_value(v, name);
            }
        }
        _ => {}
    }
}

/// Holds `state.acp_sessions`'s lock across the whole check-then-insert (no
/// `.await` in between) so two concurrent calls for the same session can't
/// double-spawn a subprocess.
///
/// A session_id can outlive the agent it was first spawned for — ACP agent
/// choice is per-conversation on the frontend (see `ChatPanel.tsx`'s
/// `acpActiveId`), so the same project can switch from Claude Code to
/// Copilot and back without a session_id ever changing. If the requested
/// `launch_command` doesn't match the one the currently-running subprocess
/// was started with, drop our handle to it (letting it wind down once it's
/// idle — no explicit shutdown needed, it exits when its last sender clone
/// is dropped and `commands.recv()` returns `None`) and spawn a fresh one
/// for the newly-selected agent instead of silently keeping the old
/// conversation's agent live.
pub(super) fn ensure_acp_session(
    app: &AppHandle,
    state: &State<'_, AppState>,
    session_id: &str,
    launch_command: &str,
    native: NativeBackend,
) -> mpsc::UnboundedSender<AcpCommand> {
    let mut sessions = state.acp_sessions.lock().unwrap();
    if let Some(existing) = sessions.get_mut(session_id) {
        if existing.launch_command == launch_command {
            existing.native = native;
            return existing.sender.clone();
        }
        sessions.remove(session_id);
    }
    let (tx, rx) = mpsc::unbounded_channel::<AcpCommand>();
    sessions.insert(
        session_id.to_string(),
        AcpSession {
            launch_command: launch_command.to_string(),
            sender: tx.clone(),
            native,
            connection: NEXT_CONNECTION.fetch_add(1, Ordering::Relaxed),
            ready: false,
            model_options: None,
            effort_options: None,
            mode_options: None,
            available_commands: None,
            images: false,
            current_prompt_cancel: Arc::new(StdMutex::new(None)),
        },
    );
    drop(sessions);
    publish_session_options(app, session_id);

    // Read now, before the caller saves whatever message this connection
    // was opened to send — see `drive_acp_connection`'s `history_truncated`.
    let had_history = has_replayable_history(&db::load_messages(&state.db, session_id));

    // Not `tokio::spawn`: this can be reached from outside the runtime.
    tauri::async_runtime::spawn(run_acp_session(
        app.clone(),
        session_id.to_string(),
        launch_command.to_string(),
        had_history,
        rx,
    ));
    tx
}

/// Whether `session_id`'s connection has answered `session/new`/
/// `session/load` — false too when it has none at all.
pub(super) fn session_ready(state: &AppState, session_id: &str) -> bool {
    state
        .acp_sessions
        .lock()
        .unwrap()
        .get(session_id)
        .is_some_and(|s| s.ready)
}

/// Source of `AcpSession::connection`.
static NEXT_CONNECTION: AtomicU64 = AtomicU64::new(1);

/// What a conversation's live ACP connection offers, as one snapshot — the
/// payload of `acp://session-options` and `get_acp_session_options`. All
/// `None`/`false` when the conversation has no connection.
#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AcpSessionOptions {
    pub session_id: String,
    pub connection: Option<u64>,
    pub launch_command: Option<String>,
    pub ready: bool,
    pub model: Option<serde_json::Value>,
    pub effort: Option<serde_json::Value>,
    pub mode: Option<serde_json::Value>,
    pub commands: Option<serde_json::Value>,
    /// The agent takes `image` blocks in a prompt (meaningful once `ready`).
    pub images: bool,
}

pub(super) fn session_options(state: &AppState, session_id: &str) -> AcpSessionOptions {
    let sessions = state.acp_sessions.lock().unwrap();
    let Some(s) = sessions.get(session_id) else {
        return AcpSessionOptions {
            session_id: session_id.to_string(),
            ..Default::default()
        };
    };
    AcpSessionOptions {
        session_id: session_id.to_string(),
        connection: Some(s.connection),
        launch_command: Some(s.launch_command.clone()),
        ready: s.ready,
        model: s.model_options.clone(),
        effort: s.effort_options.clone(),
        mode: s.mode_options.clone(),
        commands: s.available_commands.clone(),
        images: s.images,
    }
}

/// Emits `session_id`'s current snapshot — whatever connection is in the map
/// now, so a late call from a replaced connection's task still reports the
/// replacement, never stale state.
pub(super) fn publish_session_options(app: &AppHandle, session_id: &str) {
    let snapshot = session_options(&app.state::<AppState>(), session_id);
    let _ = app.emit("acp://session-options", snapshot);
}

/// Updates this session's `AcpSession` entry, if it's still live, and
/// publishes the result. A no-op if the session has since been dropped or
/// replaced, which can't happen from any of this function's own call sites
/// (they all run inside the same connection's still-live task) but is
/// possible in principle if this ever gets called from elsewhere.
pub(super) fn cache_acp_config(
    app: &AppHandle,
    session_id: &str,
    update: impl FnOnce(&mut AcpSession),
) {
    let updated = match app
        .state::<AppState>()
        .acp_sessions
        .lock()
        .unwrap()
        .get_mut(session_id)
    {
        Some(session) => {
            update(session);
            true
        }
        None => false,
    };
    if updated {
        publish_session_options(app, session_id);
    }
}

/// Registers or clears this session's current-turn cancel notifier — see
/// `AcpSession::current_prompt_cancel`'s doc comment. Only ever called from
/// within the `Prompt` arm below, around the request it guards, so the
/// lookup can't fail in practice; a no-op if the session's already gone for
/// some other reason, same reasoning as `cache_acp_config`.
fn set_prompt_cancel(app: &AppHandle, session_id: &str, notify: Option<Arc<Notify>>) {
    if let Some(session) = app
        .state::<AppState>()
        .acp_sessions
        .lock()
        .unwrap()
        .get(session_id)
    {
        *session.current_prompt_cancel.lock().unwrap() = notify;
    }
}

/// Removes this session_id's map entry only if it's still the one *this*
/// task spawned (matched by `launch_command`) — a slow-to-exit subprocess
/// finishing its cleanup after `ensure_acp_session` has already replaced it
/// with a different agent (see its doc comment) must not delete the *new*
/// entry out from under it, or the new subprocess would be silently
/// orphaned (still running, but no longer reachable via `acp_sessions`).
fn remove_if_still_current(app: &AppHandle, session_id: &str, launch_command: &str) {
    let state = app.state::<AppState>();
    let mut sessions = state.acp_sessions.lock().unwrap();
    if sessions
        .get(session_id)
        .is_some_and(|s| s.launch_command == launch_command)
    {
        sessions.remove(session_id);
    }
    drop(sessions);
    // Also reached after an explicit removal (`/clear`, a worktree switch)
    // once the subprocess winds down, so the frontend learns it's gone.
    publish_session_options(app, session_id);
}

/// Whether this conversation already has transcript worth telling the user
/// they're about to lose — see `is_fresh_session`'s doc comment for why a
/// freshly-connected agent can't just pick this history up itself. `false`
/// for a genuinely brand-new conversation (nothing to lose) or a transcript
/// that's only empty/tool-call rows.
fn has_replayable_history(messages: &[db::PersistedMessage]) -> bool {
    messages
        .iter()
        .any(|m| matches!(m.role.as_str(), "user" | "assistant") && !m.content.trim().is_empty())
}

async fn run_acp_session(
    app: AppHandle,
    session_id: String,
    launch_command: String,
    had_history: bool,
    mut commands: mpsc::UnboundedReceiver<AcpCommand>,
) {
    let root = {
        let state = app.state::<AppState>();
        match commands::get_session_root(state.inner(), &session_id) {
            Ok(r) => r,
            Err(e) => {
                emit_acp_debug(
                    &app,
                    &session_id,
                    "received",
                    "connection/error",
                    json!({ "message": format!("ACP: {e}") }),
                );
                let _ = app.emit(&format!("chat://{session_id}/error"), format!("ACP: {e}"));
                remove_if_still_current(&app, &session_id, &launch_command);
                return;
            }
        }
    };

    let agent = match AcpAgent::from_str(&launch_command) {
        Ok(a) => a,
        Err(e) => {
            let message = format!(
                "Failed to parse ACP launch command: {}",
                format_acp_error(&e)
            );
            emit_acp_debug(
                &app,
                &session_id,
                "received",
                "connection/error",
                json!({ "message": message }),
            );
            let _ = app.emit(&format!("chat://{session_id}/error"), message);
            remove_if_still_current(&app, &session_id, &launch_command);
            return;
        }
    };
    emit_acp_debug(
        &app,
        &session_id,
        "sent",
        "connection/start",
        json!({ "launchCommand": launch_command }),
    );

    if let Err(e) = drive_acp_connection(
        app.clone(),
        session_id.clone(),
        launch_command.clone(),
        root,
        agent,
        had_history,
        &mut commands,
    )
    .await
    {
        let message = format!("ACP agent exited: {}", format_acp_error(&e));
        emit_acp_debug(
            &app,
            &session_id,
            "received",
            "connection/error",
            json!({ "message": message }),
        );
        let _ = app.emit(&format!("chat://{session_id}/error"), message);
    }

    emit_acp_debug(
        &app,
        &session_id,
        "received",
        "connection/closed",
        json!({}),
    );
    cancel_pending_elicitations(&app, &session_id);
    remove_if_still_current(&app, &session_id, &launch_command);
}

async fn drive_acp_connection(
    app: AppHandle,
    session_id: String,
    launch_command: String,
    cwd: std::path::PathBuf,
    agent: AcpAgent,
    had_history: bool,
    commands: &mut mpsc::UnboundedReceiver<AcpCommand>,
) -> Result<(), agent_client_protocol::Error> {
    // Shared between the notification handler (which streams
    // AgentMessageChunk/AgentThoughtChunk text as it arrives, one DB row per
    // contiguous run — see `CurrentSegment`'s doc comment) and the prompt
    // loop below, which closes out whatever run is still open once
    // PromptRequest resolves.
    let current_segment: CurrentSegment = Arc::new(StdMutex::new(None));
    // Maps this connection's updates onto the transcript (in-flight tool
    // calls, message ids) — see `mapping.rs`.
    let mapper: SharedMapper = Arc::default();
    // See `SuppressReplay`'s doc comment — held true only around the
    // `LoadSessionRequest` call below, while the agent is replaying a
    // resumed session's history we already have in SQLite.
    let suppress_replay: SuppressReplay = Arc::new(AtomicBool::new(false));

    let notif_app = app.clone();
    let notif_session_id = session_id.clone();
    let notif_current_segment = current_segment.clone();
    let notif_mapper = mapper.clone();
    let notif_suppress_replay = suppress_replay.clone();
    let perm_app = app.clone();
    let perm_session_id = session_id.clone();
    let elicit_app = app.clone();
    let elicit_session_id = session_id.clone();
    // ACP terminals this connection created (`acp::terminals`), released
    // when it ends.
    let created_terminals: Arc<StdMutex<Vec<String>>> = Arc::new(StdMutex::new(Vec::new()));
    let term_create = (
        app.clone(),
        session_id.clone(),
        cwd.clone(),
        created_terminals.clone(),
    );
    let term_output = (app.clone(), session_id.clone());
    let term_wait = (app.clone(), session_id.clone());
    let term_kill = (app.clone(), session_id.clone());
    let term_release = (app.clone(), session_id.clone());
    let end_app = app.clone();

    let result = Client
        .builder()
        .on_receive_notification(
            async move |notification: SessionNotification, _cx| {
                handle_session_notification(
                    &notif_app,
                    &notif_session_id,
                    &notif_current_segment,
                    &notif_mapper,
                    &notif_suppress_replay,
                    notification.update,
                );
                Ok(())
            },
            agent_client_protocol::on_receive_notification!(),
        )
        .on_receive_request(
            async move |request: RequestPermissionRequest, responder, _cx| {
                emit_acp_debug(
                    &perm_app,
                    &perm_session_id,
                    "received",
                    "session/request_permission",
                    debug_json(&request),
                );
                let outcome = bridge_acp_permission(&perm_app, &perm_session_id, &request).await;
                emit_acp_debug(
                    &perm_app,
                    &perm_session_id,
                    "sent",
                    "session/request_permission_response",
                    debug_json(&outcome),
                );
                responder.respond(RequestPermissionResponse::new(outcome))
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_request(
            async move |request: CreateElicitationRequest, responder, _cx| {
                emit_acp_debug(
                    &elicit_app,
                    &elicit_session_id,
                    "received",
                    "elicitation/create",
                    debug_json(&request),
                );
                let action =
                    bridge_acp_elicitation(&elicit_app, &elicit_session_id, &request).await;
                emit_acp_debug(
                    &elicit_app,
                    &elicit_session_id,
                    "sent",
                    "elicitation/create_response",
                    debug_json(&action),
                );
                responder.respond(CreateElicitationResponse::new(action))
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_request(
            async move |request: CreateTerminalRequest, responder, _cx| {
                let (app, session_id, cwd, created) = &term_create;
                emit_acp_debug(
                    app,
                    session_id,
                    "received",
                    "terminal/create",
                    debug_json(&request),
                );
                let response = super::terminals::create(app, session_id, cwd, &request);
                if let Ok(r) = &response {
                    created.lock().unwrap().push(r.terminal_id.to_string());
                }
                responder.respond_with_result(response)
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_request(
            async move |request: TerminalOutputRequest, responder, _cx| {
                let (app, session_id) = &term_output;
                responder.respond_with_result(super::terminals::output(app, session_id, &request))
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_request(
            async move |request: WaitForTerminalExitRequest, responder, _cx| {
                let (app, session_id) = &term_wait;
                let term = match super::terminals::find(app, session_id, &request.terminal_id) {
                    Ok(term) => term,
                    Err(e) => return responder.respond_with_error(e),
                };
                // Answered from its own task: a handler blocks the
                // connection's dispatch loop until it returns, and a dev
                // server may never exit.
                tauri::async_runtime::spawn(async move {
                    term.wait_exit(None).await;
                    let status = super::terminals::exit_status(&term).unwrap_or_default();
                    let _ = responder.respond(WaitForTerminalExitResponse::new(status));
                });
                Ok(())
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_request(
            async move |request: KillTerminalRequest, responder, _cx| {
                let (app, session_id) = &term_kill;
                emit_acp_debug(
                    app,
                    session_id,
                    "received",
                    "terminal/kill",
                    debug_json(&request),
                );
                responder.respond_with_result(super::terminals::kill(app, session_id, &request))
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_request(
            async move |request: ReleaseTerminalRequest, responder, _cx| {
                let (app, session_id) = &term_release;
                responder.respond_with_result(super::terminals::release(app, session_id, &request))
            },
            agent_client_protocol::on_receive_request!(),
        )
        .connect_with(agent, async move |connection: ConnectionTo<Agent>| {
            emit_acp_debug(&app, &session_id, "sent", "initialize", json!({}));
            let init_response = connection
                .send_request(
                    InitializeRequest::new(ProtocolVersion::V1).client_capabilities(
                        ClientCapabilities::new()
                            .elicitation(
                                ElicitationCapabilities::new()
                                    .form(ElicitationFormCapabilities::new()),
                            )
                            // `terminal/*` lands in our background terminals
                            // (`acp::terminals`).
                            .terminal(true),
                    ),
                )
                .block_task()
                .await?;
            emit_acp_debug(
                &app,
                &session_id,
                "received",
                "initialize/response",
                debug_json(&init_response),
            );

            // Snapshot at connect time, like the Actions and skills the
            // bridge lists: for the bridge's instructions and the first
            // prompt's context block.
            let chat = ChatContext::load(
                &app.state::<AppState>().db,
                &session_id,
                &cwd,
                AgentBackend::Acp,
            );
            let mcp_servers = mcp_servers_for(&app, &session_id, &cwd, &chat);
            // Whether `@path` mentions and attached files can go as
            // embedded resources (with their contents) or only as
            // `resource_link`s, and attached images as `image` blocks — see
            // `prompt_blocks`. Images are also published (`images` in
            // `AcpSessionOptions`) so the composer can refuse them.
            let prompt_capabilities = &init_response.agent_capabilities.prompt_capabilities;
            let caps = PromptCaps {
                image: prompt_capabilities.image,
                embedded_context: prompt_capabilities.embedded_context,
            };

            // Only worth a lookup at all if the agent can actually resume
            // from it — an agent that never advertises `loadSession` would
            // just reject the id anyway.
            //
            // Nor if this conversation has no messages yet: there's nothing
            // to restore, so a failed `session/load` would only show the
            // user an error about a session they never used. The stale id
            // is dropped and a fresh one started instead.
            let stored_agent_session_id = if !init_response.agent_capabilities.load_session {
                None
            } else if !had_history {
                let state = app.state::<AppState>();
                db::delete_acp_agent_session_id(&state.db, &session_id, &launch_command);
                None
            } else {
                let state = app.state::<AppState>();
                db::get_acp_agent_session_id(&state.db, &session_id, &launch_command)
            };
            // No `session/load` to fall back on for this connection (either
            // this agent never advertised the capability, or it's simply
            // never handled this conversation before) — ACP has no
            // cross-agent "import history" primitive (`session/load` only
            // lets an agent resume *its own* prior session), so rather than
            // silently starting this agent blank, or synthesizing a fake
            // context block it never actually saw, we tell the user their
            // earlier messages won't be visible to it (see
            // `chat://{session_id}/acp_history_truncated` below).
            let is_fresh_session = stored_agent_session_id.is_none();

            // A new session's id, saved once it's sent its first prompt
            // rather than on connect: warming up a conversation nobody has
            // talked in yet (a project's board chat exists before its first
            // message) shouldn't leave a session id behind for it.
            let mut unsaved_session_id: Option<db::AgentSessionId> = None;
            let (acp_session_id, config_options): (SessionId, Option<Vec<SessionConfigOption>>) =
                if let Some(stored_id) = stored_agent_session_id {
                    emit_acp_debug(
                        &app,
                        &session_id,
                        "sent",
                        "session/load",
                        json!({
                            "sessionId": stored_id.as_str(),
                            "mcpServers": mcp_servers_debug(&mcp_servers),
                        }),
                    );
                    suppress_replay.store(true, Ordering::Release);
                    let load_result = connection
                        .send_request(
                            LoadSessionRequest::new(SessionId::new(stored_id.as_str()), cwd)
                                .mcp_servers(mcp_servers),
                        )
                        .block_task()
                        .await;
                    suppress_replay.store(false, Ordering::Release);

                    match load_result {
                        Ok(resp) => {
                            emit_acp_debug(
                                &app,
                                &session_id,
                                "received",
                                "session/load/response",
                                debug_json(&resp),
                            );
                            (SessionId::new(stored_id.as_str()), resp.config_options)
                        }
                        Err(e) => {
                            emit_acp_debug(
                                &app,
                                &session_id,
                                "received",
                                "session/load/error",
                                json!({ "message": format_acp_error(&e) }),
                            );
                            // The agent no longer recognizes this id (expired,
                            // or its own session store was cleared) — drop it
                            // so the next attempt (the user retrying, or just
                            // sending another message) goes straight to a
                            // fresh `session/new` instead of repeating this
                            // same failure. Told to the user rather than
                            // silently started over, since context from the
                            // prior conversation is genuinely gone from the
                            // agent's side even though our own transcript
                            // still has it.
                            let state = app.state::<AppState>();
                            db::delete_acp_agent_session_id(
                                &state.db,
                                &session_id,
                                &launch_command,
                            );
                            let _ = app.emit(
                                &format!("chat://{session_id}/acp_session_restore_failed"),
                                format_acp_error(&e),
                            );
                            return Ok(());
                        }
                    }
                } else {
                    emit_acp_debug(
                        &app,
                        &session_id,
                        "sent",
                        "session/new",
                        json!({ "mcpServers": mcp_servers_debug(&mcp_servers) }),
                    );
                    let new_session = connection
                        .send_request(NewSessionRequest::new(cwd).mcp_servers(mcp_servers))
                        .block_task()
                        .await?;
                    emit_acp_debug(
                        &app,
                        &session_id,
                        "received",
                        "session/new/response",
                        debug_json(&new_session),
                    );
                    unsaved_session_id =
                        Some(db::AgentSessionId::new(new_session.session_id.to_string()));
                    (new_session.session_id, new_session.config_options)
                };

            // Emitted on every connect, true or false, so switching back to
            // an agent that *can* resume natively clears a stale banner left
            // over from an earlier switch to one that couldn't. Judged by the
            // transcript as it was when this connection was opened, not now:
            // a new thread's first send opens it and saves its own message
            // straight after, which this agent is about to receive, not lose.
            let history_truncated = is_fresh_session && had_history;
            let _ = app.emit(
                &format!("chat://{session_id}/acp_history_truncated"),
                history_truncated,
            );

            // The model, effort levels and modes this agent offers, if it
            // exposes them as config options (many don't — the chat bar then
            // shows nothing to pick, or Ask/Bypass for the mode). Published
            // together with `ready` so the frontend sees the connection come
            // up in one snapshot.
            let config_options = config_options.unwrap_or_default();
            let config_id = |kind: ConfigKind| -> Option<SessionConfigId> {
                kind.find(&config_options).map(|o| o.id.clone())
            };
            // Whether the session was new or loaded, its first prompt here
            // carries the chat's context.
            let mut first_prompt_context = FirstPromptContext::new(&chat);
            cache_acp_config(&app, &session_id, |s| {
                s.model_options = None;
                s.effort_options = None;
                s.mode_options = None;
                apply_config_options(s, &config_options);
                s.images = caps.image;
                s.ready = true;
            });

            while let Some(cmd) = commands.recv().await {
                // Prompt and Cancel are handled in place; the two config
                // commands fall through to one shared loop below as
                // `(kind, value, report_missing)`.
                let configs: Vec<(ConfigKind, String, bool)> = match cmd {
                    AcpCommand::Prompt(text, files, attachments, done_tx) => {
                        let context = first_prompt_context.take();
                        emit_acp_debug(
                            &app,
                            &session_id,
                            "sent",
                            "session/prompt",
                            json!({ "context": context, "text": text }),
                        );
                        if let Some(id) = unsaved_session_id.take() {
                            let state = app.state::<AppState>();
                            db::set_acp_agent_session_id(
                                &state.db,
                                &session_id,
                                &launch_command,
                                &id,
                            );
                        }
                        *current_segment.lock().unwrap() = None;
                        mapper.lock().unwrap().start_turn();
                        crate::chat::set_generating(&app, &session_id, true, false);

                        // Registered for the duration of this one request so
                        // `backend::cancel` can wake the
                        // `select!` below immediately, even while the
                        // request itself is still in flight — see
                        // `AcpSession::current_prompt_cancel`'s doc comment
                        // on why that can't go through `commands` (this same
                        // channel) instead.
                        let cancel_notify = Arc::new(Notify::new());
                        set_prompt_cancel(&app, &session_id, Some(cancel_notify.clone()));

                        let prompt_fut = connection
                            .send_request(PromptRequest::new(
                                acp_session_id.clone(),
                                prompt_blocks(context, text, &files, &attachments, caps),
                            ))
                            .block_task();
                        tokio::pin!(prompt_fut);
                        let result = loop {
                            tokio::select! {
                                res = &mut prompt_fut => break res,
                                _ = cancel_notify.notified() => {
                                    cancel_pending_elicitations(&app, &session_id);
                                    let _ = connection.send_notification(
                                        CancelNotification::new(acp_session_id.clone()),
                                    );
                                }
                            }
                        };
                        set_prompt_cancel(&app, &session_id, None);
                        cancel_pending_elicitations(&app, &session_id);

                        crate::chat::set_generating(&app, &session_id, false, false);

                        let outcome = match result {
                            Ok(response) => {
                                emit_acp_debug(
                                    &app,
                                    &session_id,
                                    "received",
                                    "session/prompt/response",
                                    json!({}),
                                );
                                // Whatever run was still open (reply or
                                // thinking) is done now that the turn has
                                // resolved — close it out so its bookkeeping
                                // (see `close_segment`) isn't lost.
                                close_segment(&app, &session_id, &current_segment);
                                super::rate_limit::on_turn_completed(&app, &session_id);
                                let _ = app.emit(&format!("chat://{session_id}/done"), ());
                                if let Some(tx) = done_tx {
                                    let _ = tx.send(Ok(()));
                                }
                                if response.stop_reason == StopReason::Cancelled {
                                    TurnOutcome::Cancelled
                                } else {
                                    TurnOutcome::Completed
                                }
                            }
                            Err(e) => {
                                let message = format_acp_error(&e);
                                super::rate_limit::on_prompt_error(&app, &session_id, &e);
                                emit_acp_debug(
                                    &app,
                                    &session_id,
                                    "received",
                                    "session/prompt/error",
                                    json!({ "message": message }),
                                );
                                let _ = app
                                    .emit(&format!("chat://{session_id}/error"), message.clone());
                                let rate_limited = crate::db::get_pending_rate_limit(
                                    &app.state::<AppState>().db,
                                    &session_id,
                                )
                                .is_some();
                                if let Some(tx) = done_tx {
                                    let _ = tx.send(Err(message));
                                }
                                if rate_limited {
                                    TurnOutcome::RateLimited
                                } else {
                                    TurnOutcome::Failed
                                }
                            }
                        };
                        // After `close_segment` has saved the reply, which
                        // the board's turn-ended update quotes.
                        let continues = crate::board::messaging::on_turn_end(&app, &session_id);
                        crate::notifications::on_turn_end(&app, &session_id, outcome, continues);
                        continue;
                    }
                    AcpCommand::Cancel => {
                        emit_acp_debug(&app, &session_id, "sent", "session/cancel", json!({}));
                        cancel_pending_elicitations(&app, &session_id);
                        let _ = connection
                            .send_notification(CancelNotification::new(acp_session_id.clone()));
                        continue;
                    }
                    AcpCommand::SetConfig(kind, value) => vec![(kind, value, true)],
                    AcpCommand::ApplyPicks(picks) => picks
                        .into_iter()
                        .map(|(kind, value)| (kind, value, false))
                        .collect(),
                };
                for (kind, value, report_missing) in configs {
                    if !report_missing && config_id(kind).is_none() {
                        continue;
                    }
                    emit_acp_debug(
                        &app,
                        &session_id,
                        "sent",
                        kind.debug_method(),
                        json!({ "value": value }),
                    );
                    let Some(config_id) = config_id(kind) else {
                        let _ = app.emit(
                            &format!("chat://{session_id}/error"),
                            format!(
                                "This ACP agent doesn't expose a {} to select.",
                                kind.label()
                            ),
                        );
                        continue;
                    };
                    match connection
                        .send_request(SetSessionConfigOptionRequest::new(
                            acp_session_id.clone(),
                            config_id,
                            value.as_str(),
                        ))
                        .block_task()
                        .await
                    {
                        Ok(resp) => {
                            emit_acp_debug(
                                &app,
                                &session_id,
                                "received",
                                &format!("{}/response", kind.debug_method()),
                                debug_json(&resp),
                            );
                            // The full option list: a changed model can
                            // change what effort levels are offered too.
                            cache_acp_config(&app, &session_id, |s| {
                                apply_config_options(s, &resp.config_options)
                            });
                        }
                        Err(e) => {
                            emit_acp_debug(
                                &app,
                                &session_id,
                                "received",
                                &format!("{}/error", kind.debug_method()),
                                json!({ "message": format_acp_error(&e) }),
                            );
                            let _ = app.emit(
                                &format!("chat://{session_id}/error"),
                                format!("Failed to set {}: {}", kind.label(), format_acp_error(&e)),
                            );
                        }
                    }
                }
            }

            Ok(())
        })
        .await;
    // Ended (closed, errored or replaced): its terminals go with it.
    let created = std::mem::take(&mut *created_terminals.lock().unwrap());
    crate::bg_terminals::release_acp(&end_app, &created);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat_context::ChatKind;

    fn task_chat() -> ChatContext {
        ChatContext {
            kind: ChatKind::Task {
                number: 7,
                title: "Add dark mode".into(),
            },
            backend: AgentBackend::Acp,
            project_name: "demo".into(),
            project_root: "/p/demo".into(),
            in_worktree: true,
        }
    }

    fn texts(blocks: &[ContentBlock]) -> Vec<String> {
        blocks
            .iter()
            .map(|b| match b {
                ContentBlock::Text(t) => t.text.clone(),
                _ => panic!("not text"),
            })
            .collect()
    }

    /// One connection's prompts, as the prompt loop sends them.
    fn connection(chat: &ChatContext, prompts: &[&str]) -> Vec<Vec<String>> {
        let mut first = FirstPromptContext::new(chat);
        prompts
            .iter()
            .map(|p| {
                texts(&prompt_blocks(
                    first.take(),
                    p.to_string(),
                    &[],
                    &[],
                    PromptCaps {
                        image: true,
                        embedded_context: true,
                    },
                ))
            })
            .collect()
    }

    #[test]
    fn first_prompt_carries_the_context_block_then_never_again() {
        let chat = task_chat();
        let block = guidance::first_prompt_block(&chat);
        // A `session/new` connection, then a later `session/load` one: each
        // starts with its own `FirstPromptContext`.
        for _ in ["new", "resumed"] {
            let sent = connection(&chat, &["Work on Task 7", "and again", "once more"]);
            assert_eq!(sent[0], vec!["Work on Task 7".to_string(), block.clone()]);
            assert!(sent[0][1].contains("This is the chat of Task 7, *Add dark mode*"));
            assert_eq!(sent[1], vec!["and again".to_string()]);
            assert_eq!(sent[2], vec!["once more".to_string()]);
        }
    }

    #[test]
    fn a_resumed_session_gets_the_context_as_it_is_now() {
        let mut chat = task_chat();
        let before = connection(&chat, &["hi"]);
        if let ChatKind::Task { title, .. } = &mut chat.kind {
            *title = "Add a dark theme".into();
        }
        let after = connection(&chat, &["hi"]);
        assert!(before[0][1].contains("*Add dark mode*"));
        assert!(after[0][1].contains("*Add a dark theme*"));
    }

    #[test]
    fn an_attachments_only_message_sends_no_empty_text_block() {
        let root = std::env::temp_dir().join(format!("al-pb-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let a = crate::attachments::stage_bytes(&root, "notes.md", b"# hi".to_vec()).unwrap();
        let caps = PromptCaps {
            image: true,
            embedded_context: true,
        };
        let blocks = prompt_blocks(None, String::new(), &[], &[a], caps);
        assert_eq!(blocks.len(), 1);
        assert!(matches!(blocks[0], ContentBlock::Resource(_)));
        // Nothing to send but the (empty) text: it still goes.
        let blocks = prompt_blocks(None, String::new(), &[], &[], caps);
        assert!(matches!(blocks[..], [ContentBlock::Text(_)]));
        let _ = std::fs::remove_dir_all(&root);
    }
}
