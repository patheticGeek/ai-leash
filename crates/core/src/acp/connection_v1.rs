//! An ACP v1 connection: what agents that answer `protocolVersion: 1`
//! (GitHub Copilot CLI, Gemini CLI, …) get. `session/load` resumes a
//! session (its replay suppressed, see `SuppressReplay`), the stop reason
//! comes back on the `session/prompt` response, and the client serves the
//! v1-only `terminal/*` methods (`acp::terminals`).

use super::attachments::PromptCaps;
use super::discovery::{format_acp_error, mcp_servers_for, ConfigKind, ConfigOption};
use super::elicitation::bridge_acp_elicitation;
use super::events::{
    debug_json, emit_acp_debug, handle_session_notification, CurrentSegment, SharedMapper,
    SuppressReplay,
};
use super::permissions::bridge_acp_permission;
use super::process::{
    apply_configs, begin_turn, end_turn, join_prompt_context, mcp_servers_debug,
    open_background_turn, prompt_blocks, publish_ready, selected_character, set_prompt_cancel,
    AcpCommand, CharacterPromptContext, Commands, Connection, FirstPromptContext, TurnEnd,
};
use crate::db;
use crate::prompts::cancel_questions;
use crate::thread::live;
use crate::thread_context::{BackendKind, ThreadContext};
use agent_client_protocol::schema::ProtocolVersion;
use agent_client_protocol::v1::schema::{
    CancelNotification, ClientCapabilities, ClientSessionCapabilities, CompactionCapabilities,
    CreateElicitationRequest, CreateElicitationResponse, CreateTerminalRequest,
    ElicitationCapabilities, ElicitationFormCapabilities, InitializeRequest, KillTerminalRequest,
    LoadSessionRequest, NewSessionRequest, PromptRequest, PromptResponse, ReleaseTerminalRequest,
    RequestPermissionRequest, RequestPermissionResponse, SessionId, SessionNotification,
    SetSessionConfigOptionRequest, StopReason, TerminalOutputRequest, WaitForTerminalExitRequest,
    WaitForTerminalExitResponse,
};
use agent_client_protocol::v1::ConnectionTo;
use agent_client_protocol::{AcpAgent, Agent, Client};
use ai_leash_protocol::window::MessageDirection;
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::Notify;

pub(super) async fn drive(
    conn: &Connection,
    agent: AcpAgent,
    commands: &mut Commands<'_>,
) -> Result<(), agent_client_protocol::Error> {
    let Connection {
        ctx,
        thread_id,
        launch_command,
        cwd,
        had_history,
        ..
    } = conn;
    let (ctx, thread_id, launch_command, cwd, had_history) = (
        ctx.clone(),
        thread_id.clone(),
        launch_command.clone(),
        cwd.clone(),
        *had_history,
    );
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

    let notif_ctx = ctx.clone();
    let notif_thread_id = thread_id.clone();
    let notif_current_segment = current_segment.clone();
    let notif_mapper = mapper.clone();
    let notif_suppress_replay = suppress_replay.clone();
    let perm_ctx = ctx.clone();
    let perm_thread_id = thread_id.clone();
    let elicit_ctx = ctx.clone();
    let elicit_thread_id = thread_id.clone();
    // ACP terminals this connection created (`acp::terminals`), released
    // when it ends.
    let created_terminals: Arc<StdMutex<Vec<String>>> = Arc::new(StdMutex::new(Vec::new()));
    let term_create = (
        ctx.clone(),
        thread_id.clone(),
        cwd.clone(),
        created_terminals.clone(),
    );
    let term_output = (ctx.clone(), thread_id.clone());
    let term_wait = (ctx.clone(), thread_id.clone());
    let term_kill = (ctx.clone(), thread_id.clone());
    let term_release = (ctx.clone(), thread_id.clone());
    let end_ctx = ctx.clone();

    let result = Client
        .v1()
        .on_receive_notification(
            async move |notification: SessionNotification, _cx| {
                handle_session_notification(
                    &notif_ctx,
                    &notif_thread_id,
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
                    &perm_ctx,
                    &perm_thread_id,
                    MessageDirection::Received,
                    "session/request_permission",
                    debug_json(&request),
                );
                let outcome = bridge_acp_permission(&perm_ctx, &perm_thread_id, &request).await;
                emit_acp_debug(
                    &perm_ctx,
                    &perm_thread_id,
                    MessageDirection::Sent,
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
                    &elicit_ctx,
                    &elicit_thread_id,
                    MessageDirection::Received,
                    "elicitation/create",
                    debug_json(&request),
                );
                let action = bridge_acp_elicitation(&elicit_ctx, &elicit_thread_id, &request).await;
                emit_acp_debug(
                    &elicit_ctx,
                    &elicit_thread_id,
                    MessageDirection::Sent,
                    "elicitation/create_response",
                    debug_json(&action),
                );
                responder.respond(CreateElicitationResponse::new(action))
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_request(
            async move |request: CreateTerminalRequest, responder, _cx| {
                let (ctx, thread_id, cwd, created) = &term_create;
                emit_acp_debug(
                    ctx,
                    thread_id,
                    MessageDirection::Received,
                    "terminal/create",
                    debug_json(&request),
                );
                let response = super::terminals::create(ctx, thread_id, cwd, &request);
                if let Ok(r) = &response {
                    created.lock().unwrap().push(r.terminal_id.to_string());
                }
                responder.respond_with_result(response)
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_request(
            async move |request: TerminalOutputRequest, responder, _cx| {
                let (ctx, thread_id) = &term_output;
                responder.respond_with_result(super::terminals::output(ctx, thread_id, &request))
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_request(
            async move |request: WaitForTerminalExitRequest, responder, _cx| {
                let (ctx, thread_id) = &term_wait;
                let term = match super::terminals::find(ctx, thread_id, &request.terminal_id) {
                    Ok(term) => term,
                    Err(e) => return responder.respond_with_error(e),
                };
                // Answered from its own task: a handler blocks the
                // connection's dispatch loop until it returns, and a dev
                // server may never exit.
                ctx.spawn(async move {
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
                let (ctx, thread_id) = &term_kill;
                emit_acp_debug(
                    ctx,
                    thread_id,
                    MessageDirection::Received,
                    "terminal/kill",
                    debug_json(&request),
                );
                responder.respond_with_result(super::terminals::kill(ctx, thread_id, &request))
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_request(
            async move |request: ReleaseTerminalRequest, responder, _cx| {
                let (ctx, thread_id) = &term_release;
                responder.respond_with_result(super::terminals::release(ctx, thread_id, &request))
            },
            agent_client_protocol::on_receive_request!(),
        )
        .connect_with(agent, async move |connection: ConnectionTo<Agent>| {
            emit_acp_debug(
                &ctx,
                &thread_id,
                MessageDirection::Sent,
                "initialize",
                json!({}),
            );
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
                            .terminal(true)
                            // Compactions show in the transcript
                            // (`mapping.rs`); v2 needs no capability for them.
                            .session(
                                ClientSessionCapabilities::new()
                                    .compaction(CompactionCapabilities::new()),
                            ),
                    ),
                )
                .block_task()
                .await?;
            emit_acp_debug(
                &ctx,
                &thread_id,
                MessageDirection::Received,
                "initialize/response",
                debug_json(&init_response),
            );

            // Snapshot at connect time, like the Actions and skills the
            // bridge lists: for the bridge's instructions and the first
            // prompt's context block.
            let thread = ThreadContext::load(&ctx.state.db, &thread_id, &cwd, BackendKind::Acp);
            let mcp_servers = mcp_servers_for(&ctx, &thread_id, &cwd, &thread);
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
            // Nor if this thread has no messages yet: there's nothing
            // to restore, so a failed `session/load` would only show the
            // user an error about a session they never used. The stale id
            // is dropped and a fresh one started instead.
            let stored_agent_session_id = if !init_response.agent_capabilities.load_session {
                None
            } else if !had_history || super::process::ran_elsewhere_since(conn) {
                let state = &ctx.state;
                db::delete_acp_agent_session_id(&state.db, &thread_id, &launch_command);
                None
            } else {
                let state = &ctx.state;
                db::get_acp_agent_session_id(&state.db, &thread_id, &launch_command)
            };
            // No `session/load` to fall back on for this connection (either
            // this agent never advertised the capability, or it's simply
            // never handled this thread before) — ACP has no
            // cross-agent "import history" primitive (`session/load` only
            // lets an agent resume *its own* prior session), so rather than
            // silently starting this agent blank, or synthesizing a fake
            // context block it never actually saw, we tell the user their
            // earlier messages won't be visible to it (see
            // `ThreadInfo::is_history_hidden`).
            let is_fresh_session = stored_agent_session_id.is_none();

            // A new session's id, saved once it's sent its first prompt
            // rather than on connect: warming up a thread nobody has
            // talked in yet (a project's board thread exists before its first
            // message) shouldn't leave a session id behind for it.
            let mut unsaved_session_id: Option<db::AgentSessionId> = None;
            let (acp_session_id, config_options) = if let Some(stored_id) = stored_agent_session_id
            {
                emit_acp_debug(
                    &ctx,
                    &thread_id,
                    MessageDirection::Sent,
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
                            &ctx,
                            &thread_id,
                            MessageDirection::Received,
                            "session/load/response",
                            debug_json(&resp),
                        );
                        (SessionId::new(stored_id.as_str()), resp.config_options)
                    }
                    Err(e) => {
                        emit_acp_debug(
                            &ctx,
                            &thread_id,
                            MessageDirection::Received,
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
                        // prior thread is genuinely gone from the
                        // agent's side even though our own transcript
                        // still has it.
                        let state = &ctx.state;
                        db::delete_acp_agent_session_id(&state.db, &thread_id, &launch_command);
                        live::session_lost(state, &thread_id, Some(format_acp_error(&e)));
                        return Ok(());
                    }
                }
            } else {
                emit_acp_debug(
                    &ctx,
                    &thread_id,
                    MessageDirection::Sent,
                    "session/new",
                    json!({ "mcpServers": mcp_servers_debug(&mcp_servers) }),
                );
                let new_session = connection
                    .send_request(NewSessionRequest::new(cwd).mcp_servers(mcp_servers))
                    .block_task()
                    .await?;
                emit_acp_debug(
                    &ctx,
                    &thread_id,
                    MessageDirection::Received,
                    "session/new/response",
                    debug_json(&new_session),
                );
                unsaved_session_id =
                    Some(db::AgentSessionId::new(new_session.session_id.to_string()));
                (new_session.session_id, new_session.config_options)
            };

            // Judged by the transcript as it was when this connection was
            // opened, not now: a new thread's first send opens it and saves
            // its own message straight after, which this agent is about to
            // receive, not lose.
            let options = ConfigOption::from_v1(&config_options.unwrap_or_default());
            // A new session after the thread ran on another agent: that
            // agent writes this one a handoff note before the first prompt
            // (v1 agents can't take our `seedHistory`).
            let mut needs_handoff =
                is_fresh_session && had_history && super::process::ran_elsewhere_since(conn);
            publish_ready(
                conn,
                is_fresh_session && had_history && !needs_handoff,
                &options,
                None,
                caps.image,
            );
            crate::thread::agent_switch::name_new_model(
                &ctx,
                &thread_id,
                &launch_command,
                conn.history_end,
            );
            // Whether the session was new or loaded, its first prompt here
            // carries the thread's context.
            let mut first_prompt_context = FirstPromptContext::new(&thread);
            let mut character_context = CharacterPromptContext::new();

            while let Some(cmd) = commands.next().await {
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

                        // Registered for the duration of this one request so
                        // `backend::cancel` can wake the `select!` below
                        // immediately, even while the request itself is
                        // still in flight — see
                        // `AcpSession::current_prompt_cancel`'s doc comment
                        // on why that can't go through `commands` (this same
                        // channel) instead.
                        let cancel_notify = Arc::new(Notify::new());
                        set_prompt_cancel(&ctx, &thread_id, Some(cancel_notify.clone()));

                        let prompt_fut = connection
                            .send_request(PromptRequest::new(
                                acp_session_id.clone(),
                                prompt_blocks(
                                    context,
                                    text,
                                    &thread_mentions,
                                    &files,
                                    &attachments,
                                    caps,
                                ),
                            ))
                            .block_task();
                        tokio::pin!(prompt_fut);
                        let result = loop {
                            tokio::select! {
                                res = &mut prompt_fut => break res,
                                _ = cancel_notify.notified() => {
                                    cancel_questions(&ctx, &thread_id);
                                    let _ = connection.send_notification(
                                        CancelNotification::new(acp_session_id.clone()),
                                    );
                                }
                            }
                        };
                        let end = match result {
                            Ok(response) => {
                                emit_acp_debug(
                                    &ctx,
                                    &thread_id,
                                    MessageDirection::Received,
                                    "session/prompt/response",
                                    debug_json(&response),
                                );
                                turn_end(&response)
                            }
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
                        let _ = connection
                            .send_notification(CancelNotification::new(acp_session_id.clone()));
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
                    let request = connection.send_request(SetSessionConfigOptionRequest::new(
                        acp_session_id.clone(),
                        config_id,
                        value.as_str(),
                    ));
                    async move {
                        let resp = request.block_task().await?;
                        Ok((
                            debug_json(&resp),
                            ConfigOption::from_v1(&resp.config_options),
                        ))
                    }
                })
                .await;
            }

            Ok(())
        })
        .await;
    // Ended (closed, errored or replaced): its terminals go with it.
    let created = std::mem::take(&mut *created_terminals.lock().unwrap());
    crate::bg_terminals::release_acp(&end_ctx, &created);
    result
}

/// v1 ends a turn with the `session/prompt` response's stop reason.
fn turn_end(response: &PromptResponse) -> TurnEnd {
    if response.stop_reason == StopReason::Cancelled {
        TurnEnd::Cancelled
    } else {
        TurnEnd::Completed
    }
}

#[cfg(test)]
mod tests {
    use super::super::fixture::{self, update, Reply};
    use super::super::mapping::{Effect, TurnMapper};
    use super::*;
    use agent_client_protocol::v1::schema::ContentBlock;
    use serde_json::Value;

    /// A v1 agent (Copilot CLI, Gemini CLI…) over fixture JSON-RPC: the
    /// client asks for v1, creates a session, and the turn's updates stream
    /// in before the `session/prompt` response, which carries the stop
    /// reason that ends it.
    #[tokio::test]
    async fn a_v1_turn_ends_with_the_prompt_response() {
        for (stop, cancelled) in [("end_turn", false), ("cancelled", true)] {
            let (transport, agent) = fixture::agent(move |method, _: &Value| match method {
                "initialize" => vec![Reply::Result(json!({
                    "protocolVersion": 1,
                    "agentCapabilities": { "loadSession": true },
                    "authMethods": [],
                }))],
                "session/new" => vec![Reply::Result(json!({ "sessionId": "s1" }))],
                "session/prompt" => vec![
                    update(
                        "s1",
                        json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "Hello" } }),
                    ),
                    update(
                        "s1",
                        json!({ "sessionUpdate": "tool_call", "toolCallId": "c1", "title": "ls", "kind": "execute", "status": "pending" }),
                    ),
                    update(
                        "s1",
                        json!({ "sessionUpdate": "tool_call_update", "toolCallId": "c1", "status": "completed", "content": [{ "type": "content", "content": { "type": "text", "text": "a.rs" } }] }),
                    ),
                    Reply::Result(json!({ "stopReason": stop })),
                ],
                _ => vec![],
            });
            let agent = tokio::spawn(agent);
            let mapper: Arc<StdMutex<TurnMapper>> = Arc::default();
            let rows: Arc<StdMutex<Vec<String>>> = Arc::default();
            let (notif_mapper, notif_rows) = (mapper.clone(), rows.clone());
            let end = Client
                .v1()
                .on_receive_notification(
                    async move |n: SessionNotification, _cx| {
                        for effect in notif_mapper.lock().unwrap().map(&n.update) {
                            notif_rows.lock().unwrap().push(match effect {
                                Effect::Text { text, .. } => text,
                                Effect::ToolCall(call) => format!("call: {}", call.name),
                                Effect::ToolResult { result, .. } => format!("result: {result}"),
                                _ => continue,
                            });
                        }
                        Ok(())
                    },
                    agent_client_protocol::on_receive_notification!(),
                )
                .connect_with(transport, async move |cx: ConnectionTo<Agent>| {
                    cx.send_request(InitializeRequest::new(ProtocolVersion::V1))
                        .block_task()
                        .await?;
                    let session = cx
                        .send_request(NewSessionRequest::new("/p"))
                        .block_task()
                        .await?;
                    let response = cx
                        .send_request(PromptRequest::new(
                            session.session_id,
                            vec![ContentBlock::from("hi".to_string())],
                        ))
                        .block_task()
                        .await?;
                    Ok(turn_end(&response))
                })
                .await
                .unwrap();
            assert_eq!(matches!(end, TurnEnd::Cancelled), cancelled, "{stop}");
            assert_eq!(
                *rows.lock().unwrap(),
                vec!["Hello", "call: ls", "result: a.rs"]
            );
            assert_eq!(
                agent.await.unwrap(),
                vec!["initialize", "session/new", "session/prompt"]
            );
        }
    }
}
