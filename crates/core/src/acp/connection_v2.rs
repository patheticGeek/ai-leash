//! An ACP v2 connection — what every connection asks for first
//! (`process::run_acp_session` falls back to `connection_v1` when the agent
//! answers v1). What v2 changes for the client:
//!
//! - **Setup.** `initialize` sends `info` and `capabilities` (no `fs` or
//!   `terminal`: the client-side `fs/*` and `terminal/*` methods are v1
//!   only). A stored session is reattached with `session/resume` without
//!   `replayFrom` (our transcript is the history; a replay would only be
//!   dropped, see `SuppressReplay` and `replay_complete`). Setup responses
//!   carry the complete config options and command list.
//! - **Options before the session.** When the agent advertises
//!   `session.options` (unstable), `session/options` answers what a new
//!   session would offer without creating one; the thread's
//!   remembered picks that it can take go out with `session/new`, or
//!   `session/resume`, as its initial `configOptions` (a resume the agent
//!   rejects with them is retried without). Without the capability, picks
//!   are set after setup as on v1.
//! - **Modes** are only a config option of category `mode`.
//! - **Prompt lifecycle.** `session/prompt` answers once the message is
//!   inserted, with its `messageId`; the turn ends on an idle
//!   `state_update`, whose `stopReason` says how (`error` carries the
//!   error). A `session/prompt` error means the message never went in.
//!   `session/cancel` ends the turn with an idle `cancelled` state.
//! - **Updates** go through `events::handle_session_update_v2` and
//!   `mapping/v2.rs`; `state_update`s are routed here to end the turn.
//!
//! Every unstable feature is used only when the agent advertises it
//! (`session.options`, `quota`); end-of-turn token usage is read when the
//! idle state carries it. Nothing here is specific to any one agent.

use super::attachments::PromptCaps;
use super::discovery::{
    apply_config_options, available_commands_payload_v2, format_acp_error, mcp_servers_for,
    mcp_servers_v2, reconcile_picks, ConfigKind, ConfigOption,
};
use super::elicitation::bridge_acp_elicitation_v2;
use super::events::{
    debug_json, emit_acp_debug, handle_session_update_v2, push_turn_start, CurrentSegment,
    SharedMapper, SuppressReplay,
};
use super::extension;
use super::mapping::same_shape;
use super::permissions::bridge_acp_permission_v2;
use super::process::{
    apply_configs, begin_turn, cache_acp_config, end_turn, join_prompt_context, mcp_servers_debug,
    open_background_turn, prompt_blocks, publish_ready, retry_as_v1, selected_character,
    set_prompt_cancel, AcpCommand, CharacterPromptContext, Commands, Connection,
    FirstPromptContext, PromptFor, TurnEnd,
};
use crate::app_context::AppContext;
use crate::db;
use crate::prompts::cancel_questions;
use crate::thread::live;
use crate::thread_context::{BackendKind, ThreadContext};
use agent_client_protocol::schema::ProtocolVersion;
use agent_client_protocol::v2::schema as v2;
use agent_client_protocol::v2::{ConnectionTo, InitializeOutcome};
use agent_client_protocol::{AcpAgent, Agent, Client};
use ai_leash_protocol::window::MessageDirection;
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::{mpsc, Notify};

/// How a v2 connection ended.
pub(super) enum Ended {
    /// It ran and closed (or its setup failed in a way already reported).
    Closed,
    /// The agent answered `initialize` with v1: reconnect on v1.
    LowerVersion,
}

/// A `state_update` for our session, as the prompt loop needs it.
enum StateSignal {
    /// `running` or `requires_action`: the agent is working on it.
    Active,
    Idle(Box<v2::IdleStateUpdate>),
}

/// Whether an idle state ends the turn in flight: after the agent was seen
/// working on it, or when it carries a stop reason (an agent may go
/// straight from inserting the prompt to idle). A bare idle before any
/// activity is the state the session was already in.
fn ends_turn(active: bool, idle: &v2::IdleStateUpdate) -> bool {
    active || idle.stop_reason.is_some()
}

/// How a turn that reached idle ended. Clients "MUST recognize idle even
/// when the stop reason is omitted, `null`, or unknown": those are a normal
/// end.
fn turn_end(idle: &v2::IdleStateUpdate) -> TurnEnd {
    match &idle.stop_reason {
        Some(v2::StopReason::Cancelled) => TurnEnd::Cancelled,
        Some(v2::StopReason::Error(e)) => TurnEnd::Failed(match &e.error {
            Some(error) => protocol_error(error),
            None => agent_client_protocol::Error::internal_error()
                .data(json!("The agent ended the turn with an error.")),
        }),
        _ => TurnEnd::Completed,
    }
}

/// A v2 `stopReason: "error"`'s error as the JSON-RPC error type the rest
/// of the app reads (`format_acp_error`, `rate_limit::on_prompt_error`).
fn protocol_error(error: &v2::Error) -> agent_client_protocol::Error {
    let value = serde_json::to_value(error).unwrap_or_default();
    let code = value["code"].as_i64().unwrap_or(-32603) as i32;
    let message = value["message"]
        .as_str()
        .unwrap_or("Internal error")
        .to_string();
    let mut out = agent_client_protocol::Error::new(code, message);
    if let Some(data) = value.get("data").filter(|d| !d.is_null()) {
        out = out.data(data.clone());
    }
    out
}

/// What goes in the standard `systemPrompt` setup field.
struct SetupPrompt {
    text: String,
    /// It carries the AGENTS.md files (the agent reads our
    /// `systemPromptIncludes`, so it skips its own copy).
    with_instructions: bool,
}

impl SetupPrompt {
    fn field(&self) -> v2::SystemPrompt {
        v2::SystemPrompt::new(vec![v2::ContentBlock::from(self.text.clone())])
            .mode(v2::SystemPromptMode::Append)
    }

    /// For the ACP Events tab: its size and what it carries, not the text.
    fn debug(&self) -> serde_json::Value {
        json!({
            "mode": "append",
            "chars": self.text.chars().count(),
            "includesProjectInstructions": self.with_instructions,
        })
    }
}

pub(super) async fn drive(
    conn: &Connection,
    agent: AcpAgent,
    commands: &mut Commands<'_>,
) -> Result<Ended, agent_client_protocol::Error> {
    let ctx = conn.ctx.clone();
    let thread_id = conn.thread_id.clone();
    let launch_command = conn.launch_command.clone();
    let cwd = conn.cwd.clone();
    let had_history = conn.had_history;

    let current_segment: CurrentSegment = Arc::new(StdMutex::new(None));
    let mapper: SharedMapper = Arc::default();
    let suppress_replay: SuppressReplay = Arc::new(AtomicBool::new(false));
    let (state_tx, mut state_rx) = mpsc::unbounded_channel::<StateSignal>();
    // The agent's id for our session, once known: updates for any other
    // session (a sub-agent's) aren't ours to put in this transcript.
    let our_session: Arc<StdMutex<Option<String>>> = Arc::default();

    let notif_ctx = ctx.clone();
    let notif_thread_id = thread_id.clone();
    let notif_segment = current_segment.clone();
    let notif_mapper = mapper.clone();
    let notif_suppress = suppress_replay.clone();
    let notif_ours = our_session.clone();
    let perm_ctx = ctx.clone();
    let perm_thread_id = thread_id.clone();
    let elicit_ctx = ctx.clone();
    let elicit_thread_id = thread_id.clone();
    let quota_ctx = ctx.clone();
    let quota_thread_id = thread_id.clone();
    // Which agent this is, once `initialize` says (`quota::agent_for`):
    // its quota snapshots are kept under it.
    let quota_agent: Arc<StdMutex<Option<super::quota::AgentRef>>> = Arc::default();
    let push_agent = quota_agent.clone();
    // What the turn in flight reported about usage (`ledger.rs`).
    let tally: super::ledger::SharedTally = Arc::default();
    let notif_tally = tally.clone();
    let perm_tally = tally.clone();
    let ledger_ctx = ctx.clone();
    let ledger_thread_id = thread_id.clone();
    let ledger_tally = tally.clone();
    let ledger_ours = our_session.clone();

    Client
        .v2()
        .on_receive_notification(
            async move |notification: v2::UpdateSessionNotification, _cx| {
                let ours = notif_ours.lock().unwrap().clone();
                if ours.is_some_and(|id| id != notification.session_id.to_string()) {
                    emit_acp_debug(
                        &notif_ctx,
                        &notif_thread_id,
                        MessageDirection::Received,
                        "session/update (other session)",
                        debug_json(&notification),
                    );
                    return Ok(());
                }
                if let v2::SessionUpdate::StateUpdate(state) = &notification.update {
                    emit_acp_debug(
                        &notif_ctx,
                        &notif_thread_id,
                        MessageDirection::Received,
                        "session/update",
                        debug_json(&notification.update),
                    );
                    if let Some(signal) = state_signal(state) {
                        let _ = state_tx.send(signal);
                    }
                    return Ok(());
                }
                handle_session_update_v2(
                    &notif_ctx,
                    &notif_thread_id,
                    &notif_segment,
                    &notif_mapper,
                    &notif_suppress,
                    &notif_tally,
                    notification.update,
                );
                Ok(())
            },
            agent_client_protocol::on_receive_notification!(),
        )
        .on_receive_request(
            async move |request: v2::RequestPermissionRequest, responder, _cx| {
                emit_acp_debug(
                    &perm_ctx,
                    &perm_thread_id,
                    MessageDirection::Received,
                    "session/request_permission",
                    debug_json(&request),
                );
                // Answered from its own task: a handler holds up the
                // connection's dispatch loop until it returns, and the
                // `state_update`s and a `$/cancel_request` for this very
                // request keep arriving while the user decides.
                let (ctx, thread_id) = (perm_ctx.clone(), perm_thread_id.clone());
                let tally = perm_tally.clone();
                perm_ctx.spawn(async move {
                    let (outcome, refused) =
                        bridge_acp_permission_v2(&ctx, &thread_id, &request).await;
                    if refused {
                        tally.lock().unwrap().refused();
                    }
                    emit_acp_debug(
                        &ctx,
                        &thread_id,
                        MessageDirection::Sent,
                        "session/request_permission_response",
                        debug_json(&outcome),
                    );
                    let _ = responder.respond(v2::RequestPermissionResponse::new(outcome));
                });
                Ok(())
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_request(
            async move |request: v2::CreateElicitationRequest, responder, _cx| {
                emit_acp_debug(
                    &elicit_ctx,
                    &elicit_thread_id,
                    MessageDirection::Received,
                    "elicitation/create",
                    debug_json(&request),
                );
                let (ctx, thread_id) = (elicit_ctx.clone(), elicit_thread_id.clone());
                elicit_ctx.spawn(async move {
                    let action = bridge_acp_elicitation_v2(&ctx, &thread_id, &request).await;
                    emit_acp_debug(
                        &ctx,
                        &thread_id,
                        MessageDirection::Sent,
                        "elicitation/create_response",
                        debug_json(&action),
                    );
                    let _ = responder.respond(v2::CreateElicitationResponse::new(action));
                });
                Ok(())
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_notification(
            // Only sent by an agent that advertised `quota` (unstable):
            // the account's limits, kept per agent (`quota.rs`). The
            // rate-limit banner still comes from prompt errors
            // (`rate_limit.rs`).
            async move |notification: v2::QuotaStatusUpdateNotification, _cx| {
                emit_acp_debug(
                    &quota_ctx,
                    &quota_thread_id,
                    MessageDirection::Received,
                    "quota/status_update",
                    debug_json(&notification),
                );
                let agent = push_agent.lock().unwrap().clone();
                if let Some(agent) = agent {
                    super::quota::on_snapshot(&quota_ctx, &agent, &notification.pools);
                }
                Ok(())
            },
            agent_client_protocol::on_receive_notification!(),
        )
        .on_receive_notification(
            // Our extension's usage records, sent because our `initialize`
            // opts in (`ledger::client_meta`).
            async move |notification: super::ledger::LedgerNotification, _cx| {
                let ours = ledger_ours.lock().unwrap().clone();
                if ours.is_none_or(|id| id == notification.session_id) {
                    super::ledger::on_record(
                        &ledger_ctx,
                        &ledger_thread_id,
                        &ledger_tally,
                        &notification,
                    );
                }
                Ok(())
            },
            agent_client_protocol::on_receive_notification!(),
        )
        .connect_with(agent, async move |connection: ConnectionTo<Agent>| {
            let request = v2::InitializeRequest::new(
                ProtocolVersion::V2,
                v2::Implementation::new("ai-leash", env!("CARGO_PKG_VERSION")),
            )
            .capabilities(
                v2::ClientCapabilities::new()
                    .elicitation(
                        v2::ElicitationCapabilities::new()
                            .form(v2::ElicitationFormCapabilities::new()),
                    )
                    .meta(super::ledger::client_meta()),
            );
            emit_acp_debug(
                &ctx,
                &thread_id,
                MessageDirection::Sent,
                "initialize",
                debug_json(&request),
            );
            let init = match negotiate(&connection, request).await? {
                Negotiated::V2(init) => init,
                Negotiated::V1(why) => {
                    emit_acp_debug(
                        &ctx,
                        &thread_id,
                        MessageDirection::Received,
                        "initialize/response",
                        why,
                    );
                    return Ok(Ended::LowerVersion);
                }
            };
            emit_acp_debug(
                &ctx,
                &thread_id,
                MessageDirection::Received,
                "initialize/response",
                debug_json(&init),
            );
            let agent = super::quota::agent_for(&ctx, &launch_command, &init.info);
            {
                let mut t = tally.lock().unwrap();
                t.engine = Some(init.info.name.clone());
                t.backend_id = Some(agent.id.clone());
            }
            *quota_agent.lock().unwrap() = Some(agent.clone());
            let has_quota = init.capabilities.quota.is_some();

            let session_caps = init.capabilities.session.clone().unwrap_or_default();
            // Whether `@path` mentions and attached files can go as
            // embedded resources and images as `image` blocks (see
            // `prompt_blocks`). v2 marks support by an object's presence.
            let prompt_caps = session_caps.prompt.clone().unwrap_or_default();
            let caps = PromptCaps {
                image: prompt_caps.image.is_some(),
                embedded_context: prompt_caps.embedded_context.is_some(),
            };

            let thread = ThreadContext::load(&ctx.state.db, &thread_id, &cwd, BackendKind::Acp);
            // The standard `session.systemPrompt` setup field, when the
            // agent advertises it: the harness guidance (and, for an agent
            // that reads our `systemPromptIncludes`, the AGENTS.md files)
            // goes in at setup, on every `session/new` and `session/resume`,
            // instead of riding along with the first prompt.
            // The theme selected at setup; later changes go with a prompt.
            let setup_character = selected_character(&ctx);
            let system_prompt = session_caps.system_prompt.is_some().then(|| {
                let with_instructions = extension::reads_setup_field(
                    init.capabilities.meta.as_ref(),
                    "systemPromptIncludes",
                );
                SetupPrompt {
                    text: crate::context::acp_system_prompt(
                        &ctx.paths,
                        &cwd,
                        &thread,
                        setup_character,
                        with_instructions,
                    ),
                    with_instructions,
                }
            });
            let mcp_servers = mcp_servers_for(&ctx, &thread_id, &cwd, &thread);
            // Our tools that replace the agent's own, when the thread has
            // them (through the bridge) and the agent can turn its own off.
            let provides: Vec<&str> = if !mcp_servers.is_empty()
                && extension::reads_setup_field(init.capabilities.meta.as_ref(), "clientProvides")
            {
                let messaging =
                    crate::tools::board_tools::board_tools_for(&thread).contains(&"send_message");
                [
                    thread.allows_sub_agents().then_some("subAgents"),
                    messaging.then_some("messaging"),
                ]
                .into_iter()
                .flatten()
                .collect()
            } else {
                Vec::new()
            };
            let setup_meta = extension::setup_meta(
                system_prompt.as_ref().is_some_and(|p| p.with_instructions),
                &provides,
            );
            let mcp_debug = mcp_servers_debug(&mcp_servers);
            let mcp_servers = mcp_servers_v2(&mcp_servers);

            // `session/resume` is part of v2's baseline. As on v1, a
            // thread with no messages yet has nothing to resume.
            let stored_agent_session_id =
                if !had_history || super::process::ran_elsewhere_since(conn) {
                    let state = &ctx.state;
                    db::delete_acp_agent_session_id(&state.db, &thread_id, &launch_command);
                    None
                } else {
                    let state = &ctx.state;
                    db::get_acp_agent_session_id(&state.db, &thread_id, &launch_command)
                };
            let is_fresh_session = stored_agent_session_id.is_none();
            // A new session for a thread with history (an agent switch, or a
            // session the agent lost) gets that history up front when the
            // agent takes our `seedHistory`.
            let seed = (is_fresh_session
                && had_history
                && extension::reads_setup_field(init.capabilities.meta.as_ref(), "seedHistory"))
            .then(|| {
                let state = &ctx.state;
                let messages: Vec<_> = db::load_messages(&state.db, &thread_id)
                    .into_iter()
                    .filter(|m| conn.history_end.is_some_and(|end| m.id <= end))
                    .collect();
                crate::thread::history::seed_entries(&messages)
            })
            .filter(|seed| !seed.is_empty());
            let new_session_meta = extension::with_seed(setup_meta.clone(), seed.as_deref());
            let picks = commands.take_picks();
            // The remembered picks the session can start with (the
            // permission level among them), on `session/new` and on
            // `session/resume` alike. A resume without them opens at the
            // agent's defaults and switches after: for Claude Code, Full
            // access then means a restart right before the prompt.
            let initial =
                if session_caps.options.is_some() && (is_fresh_session || !picks.is_empty()) {
                    pre_session_picks(&ctx, &thread_id, &connection, &cwd, &picks).await
                } else {
                    Vec::new()
                };
            let initial_options = |initial: &[(String, String)]| {
                initial
                    .iter()
                    .map(|(id, value)| {
                        v2::InitialSessionConfigOption::new(id.as_str(), value.as_str())
                    })
                    .collect::<Vec<_>>()
            };

            let mut unsaved_session_id: Option<db::AgentSessionId> = None;
            let (acp_session_id, config_options, available_commands) = if let Some(stored_id) =
                stored_agent_session_id
            {
                let resume = |initial: &[(String, String)]| {
                    v2::ResumeSessionRequest::new(stored_id.as_str(), cwd.clone())
                        .mcp_servers(mcp_servers.clone())
                        .system_prompt(system_prompt.as_ref().map(SetupPrompt::field))
                        .config_options(initial_options(initial))
                        .meta(setup_meta.clone())
                };
                emit_acp_debug(
                    &ctx,
                    &thread_id,
                    MessageDirection::Sent,
                    "session/resume",
                    json!({
                        "sessionId": stored_id.as_str(),
                        "mcpServers": mcp_debug,
                        "configOptions": initial,
                        "systemPrompt": system_prompt.as_ref().map(SetupPrompt::debug),
                        "clientProvides": provides,
                    }),
                );
                *our_session.lock().unwrap() = Some(stored_id.as_str().to_string());
                suppress_replay.store(true, Ordering::Release);
                let result = match connection.send_request(resume(&initial)).block_task().await {
                    // As on `session/new`: picks the agent no longer takes
                    // shouldn't cost the session its context; resume on its
                    // defaults (the picks are applied below).
                    Err(e) if !initial.is_empty() => {
                        emit_acp_debug(
                            &ctx,
                            &thread_id,
                            MessageDirection::Received,
                            "session/resume/error",
                            json!({ "message": format_acp_error(&e) }),
                        );
                        connection.send_request(resume(&[])).block_task().await
                    }
                    other => other,
                };
                suppress_replay.store(false, Ordering::Release);
                match result {
                    Ok(resp) => {
                        emit_acp_debug(
                            &ctx,
                            &thread_id,
                            MessageDirection::Received,
                            "session/resume/response",
                            debug_json(&resp),
                        );
                        (
                            v2::SessionId::new(stored_id.as_str()),
                            resp.config_options,
                            resp.available_commands,
                        )
                    }
                    Err(e) => {
                        emit_acp_debug(
                            &ctx,
                            &thread_id,
                            MessageDirection::Received,
                            "session/resume/error",
                            json!({ "message": format_acp_error(&e) }),
                        );
                        // As on v1: the agent no longer knows this id,
                        // so the next attempt starts a fresh session,
                        // and the user is told the agent lost the
                        // context.
                        let state = &ctx.state;
                        db::delete_acp_agent_session_id(&state.db, &thread_id, &launch_command);
                        live::session_lost(state, &thread_id, Some(format_acp_error(&e)));
                        return Ok(Ended::Closed);
                    }
                }
            } else {
                let new_session = |initial: &[(String, String)]| {
                    v2::NewSessionRequest::new(cwd.clone())
                        .mcp_servers(mcp_servers.clone())
                        .system_prompt(system_prompt.as_ref().map(SetupPrompt::field))
                        .meta(new_session_meta.clone())
                        .config_options(initial_options(initial))
                };
                emit_acp_debug(
                    &ctx,
                    &thread_id,
                    MessageDirection::Sent,
                    "session/new",
                    json!({
                        "mcpServers": mcp_debug,
                        "configOptions": initial,
                        "systemPrompt": system_prompt.as_ref().map(SetupPrompt::debug),
                        "clientProvides": provides,
                        "seedHistory": seed.as_ref().map(Vec::len),
                    }),
                );
                let response = match connection
                    .send_request(new_session(&initial))
                    .block_task()
                    .await
                {
                    Ok(r) => r,
                    // The options may have changed between the two
                    // requests: start on the agent's defaults rather
                    // than not at all (the picks are applied below).
                    Err(e) if !initial.is_empty() => {
                        emit_acp_debug(
                            &ctx,
                            &thread_id,
                            MessageDirection::Received,
                            "session/new/error",
                            json!({ "message": format_acp_error(&e) }),
                        );
                        connection
                            .send_request(new_session(&[]))
                            .block_task()
                            .await?
                    }
                    Err(e) => return Err(e),
                };
                emit_acp_debug(
                    &ctx,
                    &thread_id,
                    MessageDirection::Received,
                    "session/new/response",
                    debug_json(&response),
                );
                *our_session.lock().unwrap() = Some(response.session_id.to_string());
                unsaved_session_id = Some(db::AgentSessionId::new(response.session_id.to_string()));
                (
                    response.session_id,
                    response.config_options,
                    response.available_commands,
                )
            };

            // Whatever the session didn't start with: `apply_configs` skips
            // picks already current or no longer offered.
            if !picks.is_empty() {
                commands.push_front(AcpCommand::ApplyPicks(picks));
            }
            let seeded = seed.is_some();
            if seeded {
                cache_acp_config(&ctx, &thread_id, |s| s.seeded = true);
                crate::thread::agent_switch::set_handoff(
                    &ctx,
                    &thread_id,
                    ai_leash_protocol::transcript::Handoff::Seeded,
                    conn.history_end,
                );
            }
            // A new session after the thread ran on another agent, which
            // didn't take the thread as history: that agent writes this one
            // a handoff note before the first prompt.
            let mut needs_handoff = is_fresh_session
                && had_history
                && !seeded
                && super::process::ran_elsewhere_since(conn);
            publish_ready(
                conn,
                is_fresh_session && had_history && !seeded && !needs_handoff,
                &ConfigOption::from_v2(&config_options),
                Some(available_commands_payload_v2(&available_commands)),
                caps.image,
            );
            crate::thread::agent_switch::name_new_model(
                &ctx,
                &thread_id,
                &launch_command,
                conn.history_end,
            );
            // The agent's quota now that a session is open (an agent may
            // read it through one): answered off the loop, since a fresh
            // read can take a few seconds.
            if has_quota {
                let (connection, task_ctx, thread_id) =
                    (connection.clone(), ctx.clone(), thread_id.clone());
                let agent = agent.clone();
                ctx.spawn(async move {
                    emit_acp_debug(
                        &task_ctx,
                        &thread_id,
                        MessageDirection::Sent,
                        "quota/status",
                        json!({}),
                    );
                    match connection
                        .send_request(v2::QuotaStatusRequest::new())
                        .block_task()
                        .await
                    {
                        Ok(status) => {
                            emit_acp_debug(
                                &task_ctx,
                                &thread_id,
                                MessageDirection::Received,
                                "quota/status_response",
                                debug_json(&status),
                            );
                            super::quota::on_snapshot(&task_ctx, &agent, &status.pools);
                        }
                        Err(e) => emit_acp_debug(
                            &task_ctx,
                            &thread_id,
                            MessageDirection::Received,
                            "quota/status_error",
                            debug_json(&e),
                        ),
                    }
                });
            }
            let (mut first_prompt_context, mut character_context) = if system_prompt.is_some() {
                (
                    FirstPromptContext::none(),
                    CharacterPromptContext::already_sent(setup_character),
                )
            } else {
                (
                    FirstPromptContext::new(&thread),
                    CharacterPromptContext::new(),
                )
            };

            loop {
                // Between prompts, the agent can start working on its own
                // (Claude Code picking up a background task it was waiting
                // on): a turn of its own, shown and ended like a prompt's.
                // A command that's already queued goes first: a prompt's
                // turn takes that work over.
                let cmd = tokio::select! {
                    biased;
                    cmd = commands.next() => match cmd {
                        Some(cmd) => cmd,
                        None => break,
                    },
                    signal = state_rx.recv() => match signal {
                        Some(StateSignal::Active) => {
                            push_turn_start(&ctx, &thread_id, &current_segment);
                            let own = PromptFor::Other;
                            begin_turn(&ctx, &thread_id, &current_segment, &mapper, own);
                            tally.lock().unwrap().begin_turn();
                            let cancel_notify = Arc::new(Notify::new());
                            set_prompt_cancel(&ctx, &thread_id, Some(cancel_notify.clone()));
                            let result =
                                wait_for_own_turn(&mut state_rx, &cancel_notify, || {
                                    cancel_questions(&ctx, &thread_id);
                                    emit_acp_debug(
                                        &ctx,
                                        &thread_id,
                                        MessageDirection::Sent,
                                        "session/cancel",
                                        json!({}),
                                    );
                                    let _ = connection.send_notification(
                                        v2::CancelSessionNotification::new(acp_session_id.clone()),
                                    );
                                })
                                .await;
                            super::ledger::end_turn(
                                &ctx,
                                &thread_id,
                                &tally,
                                result.as_ref().ok().map(|idle| &**idle),
                            );
                            let end = match result {
                                Ok(idle) => turn_end(&idle),
                                Err(e) => TurnEnd::Failed(e),
                            };
                            end_turn(&ctx, &thread_id, &current_segment, end, None);
                            continue;
                        }
                        Some(StateSignal::Idle(_)) => continue,
                        None => break,
                    },
                };
                let configs: Vec<(ConfigKind, String, bool)> = match cmd {
                    AcpCommand::Prompt(
                        text,
                        files,
                        thread_mentions,
                        attachments,
                        done_tx,
                        prompt_for,
                    ) => {
                        // The first prompt after a switch to an agent that
                        // couldn't take the thread as history carries the
                        // previous agent's handoff note.
                        let text = if std::mem::take(&mut needs_handoff) {
                            crate::thread::agent_switch::with_handoff(
                                &ctx,
                                &thread_id,
                                conn.history_end,
                                text,
                            )
                            .await
                        } else {
                            text
                        };
                        let context = join_prompt_context(
                            first_prompt_context.take(),
                            character_context.take(selected_character(&ctx)),
                        );
                        emit_acp_debug(
                            &ctx,
                            &thread_id,
                            MessageDirection::Sent,
                            "session/prompt",
                            json!({ "context": context, "text": text }),
                        );
                        if let Some(id) = unsaved_session_id.take() {
                            let state = &ctx.state;
                            db::set_acp_agent_session_id(
                                &state.db,
                                &thread_id,
                                &launch_command,
                                &id,
                            );
                        }
                        begin_turn(&ctx, &thread_id, &current_segment, &mapper, prompt_for);
                        tally.lock().unwrap().begin_turn();
                        // Only states from here on belong to this turn.
                        while state_rx.try_recv().is_ok() {}
                        let cancel_notify = Arc::new(Notify::new());
                        set_prompt_cancel(&ctx, &thread_id, Some(cancel_notify.clone()));

                        let blocks: Vec<v2::ContentBlock> = prompt_blocks(
                            context,
                            text,
                            &thread_mentions,
                            &files,
                            &attachments,
                            caps,
                        )
                        .iter()
                        .filter_map(same_shape)
                        .collect();
                        let prompt = connection
                            .send_request(v2::PromptRequest::new(acp_session_id.clone(), blocks))
                            .block_task();
                        let result = wait_for_turn(
                            prompt,
                            &mut state_rx,
                            &cancel_notify,
                            |response| {
                                emit_acp_debug(
                                    &ctx,
                                    &thread_id,
                                    MessageDirection::Received,
                                    "session/prompt/response",
                                    debug_json(response),
                                )
                            },
                            || {
                                // An open form question would keep the
                                // agent from reaching idle.
                                cancel_questions(&ctx, &thread_id);
                                emit_acp_debug(
                                    &ctx,
                                    &thread_id,
                                    MessageDirection::Sent,
                                    "session/cancel",
                                    json!({}),
                                );
                                let _ = connection.send_notification(
                                    v2::CancelSessionNotification::new(acp_session_id.clone()),
                                );
                            },
                        )
                        .await;
                        // The turn's usage, with the idle state's
                        // end-of-turn figures when it reached one.
                        super::ledger::end_turn(
                            &ctx,
                            &thread_id,
                            &tally,
                            result.as_ref().ok().map(|idle| &**idle),
                        );
                        let end = match result {
                            Ok(idle) => turn_end(&idle),
                            // `-32800`: cancelled before it was inserted.
                            Err(e) if i32::from(e.code) == -32800 => TurnEnd::Cancelled,
                            Err(e) => TurnEnd::Failed(e),
                        };
                        end_turn(&ctx, &thread_id, &current_segment, end, done_tx);
                        continue;
                    }
                    AcpCommand::Cancel => {
                        emit_acp_debug(
                            &ctx,
                            &thread_id,
                            MessageDirection::Sent,
                            "session/cancel",
                            json!({}),
                        );
                        cancel_questions(&ctx, &thread_id);
                        let _ = connection.send_notification(v2::CancelSessionNotification::new(
                            acp_session_id.clone(),
                        ));
                        continue;
                    }
                    // Opens its turn now that nothing else runs, with the
                    // other results that came in meanwhile, and runs the
                    // prompt that reacts to them next.
                    AcpCommand::Background(result) => {
                        let results = commands.take_background(result);
                        commands.push_front(open_background_turn(&ctx, &thread_id, results));
                        continue;
                    }
                    AcpCommand::SetConfig(kind, value) => vec![(kind, value, true)],
                    AcpCommand::ApplyPicks(picks) => picks
                        .into_iter()
                        .map(|(kind, value)| (kind, value, false))
                        .collect(),
                };
                apply_configs(&ctx, &thread_id, configs, |config_id, value| {
                    let request = connection.send_request(v2::SetSessionConfigOptionRequest::new(
                        acp_session_id.clone(),
                        config_id.as_str(),
                        value.as_str(),
                    ));
                    async move {
                        let resp = request.block_task().await?;
                        Ok((
                            debug_json(&resp),
                            ConfigOption::from_v2(&resp.config_options),
                        ))
                    }
                })
                .await;
            }
            Ok(Ended::Closed)
        })
        .await
}

/// What a v2 `initialize` came back with.
pub(super) enum Negotiated {
    V2(Box<v2::InitializeResponse>),
    /// The agent selected a lower version, or rejected the v2 request the
    /// way a v1 agent would (`retry_as_v1`): reconnect on v1. The value says
    /// why, for the ACP Events tab.
    V1(serde_json::Value),
}

/// Sends `initialize` asking for v2 and sorts the answer: a v2 one, a
/// reason to fall back to v1, or a failure (the agent didn't start, or
/// crashed) that no other version would fix.
pub(super) async fn negotiate(
    connection: &ConnectionTo<Agent>,
    request: v2::InitializeRequest,
) -> Result<Negotiated, agent_client_protocol::Error> {
    match connection.send_initialize(request).block_task().await {
        Ok(InitializeOutcome::Initialized(init)) => Ok(Negotiated::V2(init)),
        Ok(InitializeOutcome::LowerVersion(mismatch)) => Ok(Negotiated::V1(
            json!({ "selectedVersion": mismatch.selected().to_string() }),
        )),
        Ok(other) => Err(agent_client_protocol::Error::internal_error()
            .data(json!(format!("unexpected initialize outcome: {other:?}")))),
        Err(e) if retry_as_v1(&e) => Ok(Negotiated::V1(json!({ "error": format_acp_error(&e) }))),
        Err(e) => Err(e),
    }
}

/// A `state_update` as the prompt loop reads it; `None` for a state this
/// client doesn't know (v2 reserves new ones).
fn state_signal(state: &v2::StateUpdate) -> Option<StateSignal> {
    match state {
        v2::StateUpdate::Idle(idle) => Some(StateSignal::Idle(Box::new(idle.clone()))),
        v2::StateUpdate::Running(_) | v2::StateUpdate::RequiresAction(_) => {
            Some(StateSignal::Active)
        }
        _ => None,
    }
}

/// Waits out one v2 turn: `prompt` (the `session/prompt` request) answers
/// once the message is inserted (`on_response`), and the turn ends on the
/// idle state that follows (`ends_turn`). An idle can arrive before the
/// response is read; the turn then ends once the response is in, since
/// dropping the request unanswered would cancel it. `cancel` firing sends
/// `session/cancel` (`on_cancel`) and keeps waiting for the idle state that
/// ends the turn. An error answer means the message never went in.
async fn wait_for_turn<F>(
    prompt: F,
    states: &mut mpsc::UnboundedReceiver<StateSignal>,
    cancel: &Notify,
    mut on_response: impl FnMut(&v2::PromptResponse),
    mut on_cancel: impl FnMut(),
) -> Result<Box<v2::IdleStateUpdate>, agent_client_protocol::Error>
where
    F: std::future::Future<Output = Result<v2::PromptResponse, agent_client_protocol::Error>>,
{
    tokio::pin!(prompt);
    let mut inserted = false;
    let mut active = false;
    let mut ended: Option<Box<v2::IdleStateUpdate>> = None;
    loop {
        tokio::select! {
            res = &mut prompt, if !inserted => match res {
                Ok(response) => {
                    on_response(&response);
                    inserted = true;
                    if let Some(idle) = ended.take() {
                        return Ok(idle);
                    }
                }
                Err(e) => return Err(e),
            },
            signal = states.recv() => match signal {
                Some(StateSignal::Active) => active = true,
                Some(StateSignal::Idle(idle)) if ends_turn(active, &idle) => {
                    if inserted {
                        return Ok(idle);
                    }
                    ended = Some(idle);
                }
                Some(StateSignal::Idle(_)) => {}
                None => {
                    return Err(agent_client_protocol::Error::internal_error()
                        .data(json!("The agent closed the connection mid-turn.")))
                }
            },
            _ = cancel.notified() => on_cancel(),
        }
    }
}

/// Waits out a turn the agent started on its own (it went `running` with no
/// prompt open): it ends on the next idle, whatever its stop reason. Stop
/// (`cancel`) sends `session/cancel` (`on_cancel`) and still waits for that
/// idle, as a prompt's turn does.
async fn wait_for_own_turn(
    states: &mut mpsc::UnboundedReceiver<StateSignal>,
    cancel: &Notify,
    mut on_cancel: impl FnMut(),
) -> Result<Box<v2::IdleStateUpdate>, agent_client_protocol::Error> {
    loop {
        tokio::select! {
            signal = states.recv() => match signal {
                Some(StateSignal::Idle(idle)) => return Ok(idle),
                Some(StateSignal::Active) => {}
                None => {
                    return Err(agent_client_protocol::Error::internal_error()
                        .data(json!("The agent closed the connection mid-turn.")))
                }
            },
            _ = cancel.notified() => on_cancel(),
        }
    }
}

/// `session/options` (the agent advertised it): what a new session would
/// offer, without creating one. Published to the thread toolbar right away, and
/// the remembered picks it can take as they are become the new session's
/// initial `configOptions`. A failure here just means no initial options.
async fn pre_session_picks(
    ctx: &AppContext,
    thread_id: &str,
    connection: &ConnectionTo<Agent>,
    cwd: &std::path::Path,
    picks: &[(ConfigKind, String)],
) -> Vec<(String, String)> {
    emit_acp_debug(
        ctx,
        thread_id,
        MessageDirection::Sent,
        "session/options",
        json!({}),
    );
    match connection
        .send_request(v2::SessionOptionsRequest::new(cwd.to_path_buf()))
        .block_task()
        .await
    {
        Ok(resp) => {
            emit_acp_debug(
                ctx,
                thread_id,
                MessageDirection::Received,
                "session/options/response",
                debug_json(&resp),
            );
            let options = ConfigOption::from_v2(&resp.config_options);
            // The thread toolbar can show the agent's choices while the session
            // is still being created (not `ready` yet).
            cache_acp_config(ctx, thread_id, |s| apply_config_options(s, &options));
            reconcile_picks(picks, &options)
        }
        Err(e) => {
            emit_acp_debug(
                ctx,
                thread_id,
                MessageDirection::Received,
                "session/options/error",
                json!({ "message": format_acp_error(&e) }),
            );
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::fixture::{self, update, Reply};
    use super::super::mapping::{Effect, TurnMapper};
    use super::*;
    use serde_json::Value;

    fn v2_init() -> Value {
        json!({ "protocolVersion": 2, "info": { "name": "fixture", "version": "1" }, "capabilities": {} })
    }

    fn init_request() -> v2::InitializeRequest {
        v2::InitializeRequest::new(ProtocolVersion::V2, v2::Implementation::new("test", "0"))
    }

    /// Connects to a fixture agent that answers `initialize` with `reply`.
    async fn negotiate_with(
        reply: impl Fn() -> Reply + Send + 'static,
    ) -> Result<Negotiated, agent_client_protocol::Error> {
        let (transport, agent) = fixture::agent(move |method, _| match method {
            "initialize" => vec![reply()],
            _ => vec![],
        });
        tokio::spawn(agent);
        Client
            .v2()
            .connect_with(transport, async move |cx: ConnectionTo<Agent>| {
                negotiate(&cx, init_request()).await
            })
            .await
    }

    #[tokio::test]
    async fn a_v2_agent_is_driven_on_v2_and_a_v1_one_falls_back() {
        let v2 = negotiate_with(|| Reply::Result(v2_init())).await.unwrap();
        assert!(matches!(v2, Negotiated::V2(ref init) if init.info.name == "fixture"));

        // A v1 agent that selects v1 (`copilot --acp`, say)…
        let v1 = negotiate_with(|| {
            Reply::Result(
                json!({ "protocolVersion": 1, "agentCapabilities": {}, "authMethods": [] }),
            )
        })
        .await
        .unwrap();
        assert!(matches!(v1, Negotiated::V1(_)));
        // …one that can't parse v2's `initialize`, or refuses the version…
        for code in [-32602, -32022] {
            let rejected = negotiate_with(move || Reply::Error(code, "nope"))
                .await
                .unwrap();
            assert!(matches!(rejected, Negotiated::V1(_)), "{code}");
        }
        // …but an agent that fails for another reason isn't retried.
        let failed = negotiate_with(|| Reply::Error(-32603, "boom")).await;
        assert!(failed.is_err());
    }

    /// What a client sees of one fixture turn: the idle state it ended on,
    /// the prompt's `messageId`, the transcript rows' text, and the methods
    /// it sent.
    struct Turn {
        idle: Result<Box<v2::IdleStateUpdate>, agent_client_protocol::Error>,
        message_id: Option<String>,
        texts: Vec<String>,
        sent: Vec<String>,
    }

    async fn run_turn(
        script: impl Fn(&str, &Value) -> Vec<Reply> + Send + 'static,
        cancel_at_once: bool,
    ) -> Turn {
        let (transport, agent) = fixture::agent(script);
        let agent = tokio::spawn(agent);
        let (state_tx, mut state_rx) = mpsc::unbounded_channel::<StateSignal>();
        let mapper: Arc<StdMutex<TurnMapper>> = Arc::default();
        let texts: Arc<StdMutex<Vec<String>>> = Arc::default();
        let (notif_mapper, notif_texts) = (mapper.clone(), texts.clone());
        let (idle, message_id) = Client
            .v2()
            .on_receive_notification(
                async move |n: v2::UpdateSessionNotification, _cx| {
                    if let v2::SessionUpdate::StateUpdate(state) = &n.update {
                        if let Some(signal) = state_signal(state) {
                            let _ = state_tx.send(signal);
                        }
                    } else {
                        for effect in notif_mapper.lock().unwrap().map_v2(&n.update) {
                            if let Effect::Text { text, .. } = effect {
                                notif_texts.lock().unwrap().push(text);
                            }
                        }
                    }
                    Ok(())
                },
                agent_client_protocol::on_receive_notification!(),
            )
            .connect_with(transport, async move |cx: ConnectionTo<Agent>| {
                let Negotiated::V2(_) = negotiate(&cx, init_request()).await? else {
                    panic!("expected v2");
                };
                let blocks: Vec<v2::ContentBlock> =
                    vec![serde_json::from_value(json!({ "type": "text", "text": "hi" })).unwrap()];
                let prompt = cx
                    .send_request(v2::PromptRequest::new(v2::SessionId::new("s1"), blocks))
                    .block_task();
                let cancel = Notify::new();
                if cancel_at_once {
                    cancel.notify_one();
                }
                let mut message_id = None;
                let idle = wait_for_turn(
                    prompt,
                    &mut state_rx,
                    &cancel,
                    |r| message_id = Some(r.message_id.to_string()),
                    || {
                        let _ = cx.send_notification(v2::CancelSessionNotification::new(
                            v2::SessionId::new("s1"),
                        ));
                    },
                )
                .await;
                Ok((idle, message_id))
            })
            .await
            .unwrap();
        let texts = texts.lock().unwrap().clone();
        Turn {
            idle,
            message_id,
            texts,
            sent: agent.await.unwrap(),
        }
    }

    fn state(value: Value) -> Reply {
        let mut update = json!({ "sessionUpdate": "state_update" });
        update
            .as_object_mut()
            .unwrap()
            .extend(value.as_object().unwrap().clone());
        fixture::update("s1", update)
    }

    fn chunk(text: &'static str) -> Reply {
        update(
            "s1",
            json!({ "sessionUpdate": "agent_message_chunk", "messageId": "m1", "content": { "type": "text", "text": text } }),
        )
    }

    /// The v2 prompt lifecycle: the response carries the user message's id,
    /// and the turn ends on the idle `state_update` — whether that comes
    /// after the response or before the client has read it.
    #[tokio::test]
    async fn a_v2_turn_ends_on_the_idle_state_not_the_response() {
        for idle_first in [false, true] {
            let turn = run_turn(
                move |method, _| match method {
                    "initialize" => vec![Reply::Result(v2_init())],
                    "session/prompt" => {
                        let response = Reply::Result(json!({ "messageId": "u1" }));
                        let idle = state(json!({ "state": "idle", "stopReason": "end_turn" }));
                        let mut replies = vec![state(json!({ "state": "running" }))];
                        if idle_first {
                            replies.extend([chunk("Hello"), chunk(" there."), idle, response]);
                        } else {
                            replies.extend([response, chunk("Hello"), chunk(" there."), idle]);
                        }
                        replies
                    }
                    _ => vec![],
                },
                false,
            )
            .await;
            let idle = turn.idle.expect("the turn ended");
            assert!(
                matches!(turn_end(&idle), TurnEnd::Completed),
                "{idle_first}"
            );
            assert_eq!(turn.message_id.as_deref(), Some("u1"));
            assert_eq!(turn.texts, vec!["Hello", " there."]);
            assert_eq!(turn.sent, vec!["initialize", "session/prompt"]);
        }
    }

    /// A bare idle left over from before the prompt isn't the turn's end;
    /// a cancel sends `session/cancel` and the turn ends on the agent's
    /// idle `cancelled`.
    #[tokio::test]
    async fn a_cancelled_v2_turn_ends_on_its_cancelled_idle() {
        let turn = run_turn(
            |method, _| match method {
                "initialize" => vec![Reply::Result(v2_init())],
                "session/prompt" => vec![
                    state(json!({ "state": "idle" })),
                    Reply::Result(json!({ "messageId": "u1" })),
                    state(json!({ "state": "running" })),
                ],
                "session/cancel" => {
                    vec![state(json!({ "state": "idle", "stopReason": "cancelled" }))]
                }
                _ => vec![],
            },
            true,
        )
        .await;
        let idle = turn.idle.expect("the turn ended");
        assert!(matches!(turn_end(&idle), TurnEnd::Cancelled));
        assert_eq!(
            turn.sent,
            vec!["initialize", "session/prompt", "session/cancel"]
        );
    }

    /// A `session/prompt` error means the message never went in: the turn
    /// fails with it, no idle needed.
    #[tokio::test]
    async fn a_rejected_v2_prompt_fails_the_turn() {
        let turn = run_turn(
            |method, _| match method {
                "initialize" => vec![Reply::Result(v2_init())],
                "session/prompt" => vec![Reply::Error(-32002, "Session not found")],
                _ => vec![],
            },
            false,
        )
        .await;
        let error = turn.idle.expect_err("the prompt failed");
        assert_eq!(i32::from(error.code), -32002);
    }

    /// A turn the agent starts on its own ends on its next idle, bare or
    /// not; Stop sends a cancel and still waits for that idle.
    #[tokio::test]
    async fn an_agent_started_turn_ends_on_its_idle() {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let cancel = Notify::new();
        tx.send(StateSignal::Active).unwrap();
        tx.send(StateSignal::Idle(Box::new(idle(
            json!({ "state": "idle" }),
        ))))
        .unwrap();
        let mut cancels = 0;
        let ended = wait_for_own_turn(&mut rx, &cancel, || cancels += 1)
            .await
            .expect("ended");
        assert!(matches!(turn_end(&ended), TurnEnd::Completed));
        assert_eq!(cancels, 0);

        cancel.notify_one();
        let later = tokio::spawn(async move {
            tokio::task::yield_now().await;
            tx.send(StateSignal::Idle(Box::new(idle(
                json!({ "state": "idle", "stopReason": "cancelled" }),
            ))))
            .unwrap();
            tx
        });
        let ended = wait_for_own_turn(&mut rx, &cancel, || cancels += 1)
            .await
            .expect("ended");
        assert!(matches!(turn_end(&ended), TurnEnd::Cancelled));
        assert_eq!(cancels, 1);
        drop(later.await.unwrap());
        assert!(wait_for_own_turn(&mut rx, &cancel, || {}).await.is_err());
    }

    fn idle(json: serde_json::Value) -> v2::IdleStateUpdate {
        match serde_json::from_value::<v2::StateUpdate>(json).unwrap() {
            v2::StateUpdate::Idle(idle) => idle,
            other => panic!("not idle: {other:?}"),
        }
    }

    #[test]
    fn the_setup_prompt_goes_in_the_standard_field_with_our_meta() {
        let with = SetupPrompt {
            text: "guidance".into(),
            with_instructions: true,
        };
        let request = v2::NewSessionRequest::new("/p")
            .system_prompt(Some(with.field()))
            .meta(extension::setup_meta(
                with.with_instructions,
                &["subAgents"],
            ));
        let value = serde_json::to_value(&request).unwrap();
        assert_eq!(
            value["systemPrompt"],
            json!({ "mode": "append", "content": [{ "type": "text", "text": "guidance" }] })
        );
        assert_eq!(
            value["_meta"],
            json!({ "sh.pgd.ai-leash": {
                "systemPromptIncludes": ["projectInstructions"],
                "clientProvides": ["subAgents"],
            } })
        );
        assert_eq!(with.debug()["chars"], 8);
    }

    #[test]
    fn the_idle_state_says_how_the_turn_ended() {
        let done = idle(json!({ "state": "idle", "stopReason": "end_turn" }));
        assert!(matches!(turn_end(&done), TurnEnd::Completed));
        let cancelled = idle(json!({ "state": "idle", "stopReason": "cancelled" }));
        assert!(matches!(turn_end(&cancelled), TurnEnd::Cancelled));
        let unknown = idle(json!({ "state": "idle", "stopReason": "something_new" }));
        assert!(matches!(turn_end(&unknown), TurnEnd::Completed));
        let failed = idle(json!({
            "state": "idle",
            "stopReason": "error",
            "error": { "code": -32000, "message": "Rate limited", "data": { "errorKind": "rate_limit" } },
        }));
        let TurnEnd::Failed(e) = turn_end(&failed) else {
            panic!("expected a failed turn");
        };
        assert_eq!(i32::from(e.code), -32000);
        assert_eq!(e.message, "Rate limited");
        assert_eq!(e.data, Some(json!({ "errorKind": "rate_limit" })));
    }

    #[test]
    fn a_bare_idle_before_any_activity_is_not_the_end() {
        let bare = idle(json!({ "state": "idle" }));
        assert!(!ends_turn(false, &bare));
        assert!(ends_turn(true, &bare));
        let stopped = idle(json!({ "state": "idle", "stopReason": "end_turn" }));
        assert!(ends_turn(false, &stopped));
    }

    #[test]
    fn end_of_turn_usage_is_read_from_the_idle_state() {
        let with_usage = idle(json!({
            "state": "idle",
            "stopReason": "end_turn",
            "usage": { "totalTokens": 30, "inputTokens": 20, "outputTokens": 10 },
        }));
        let usage = with_usage.usage.expect("usage");
        assert_eq!(usage.total_tokens, 30);
    }
}
