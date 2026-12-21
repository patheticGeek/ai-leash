//! An external ACP agent (Claude Code, Copilot CLI, …) as a `Backend`. It
//! runs its own agent loop in a subprocess; each conversation holds one
//! connection to it in `AppState::acp_sessions` (see `process.rs`).

use super::discovery::ConfigKind;
use super::process::{ensure_acp_session, session_ready, AcpCommand};
use super::rate_limit;
use crate::attachments::Attachment;
use crate::backend::{Backend, BackgroundResult, BoxFuture, Capabilities, NativeBackend};
use crate::chat::{self, ChatMessage};
use crate::db;
use crate::state::AppState;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::{AppHandle, Manager};
use tokio::sync::oneshot;

#[derive(Clone)]
pub struct AcpBackend {
    pub launch_command: String,
    /// The agent's own model/effort/mode config values to select — for a
    /// sub-agent's task, whatever `spawn_sub_agent` asked for; for a
    /// top-level conversation, its remembered picks, applied by `send` only
    /// when the connection isn't up yet (a live one picks them via
    /// `set_session_model`/`set_session_effort`/`set_session_mode` instead).
    pub model_value: Option<String>,
    pub effort_value: Option<String>,
    pub mode_value: Option<String>,
    /// See `Backend::native`.
    pub native: NativeBackend,
}

impl AcpBackend {
    /// `connect`, plus the conversation's remembered model/effort/mode when
    /// that starts a new connection — a new thread's first message, or the
    /// first one after an agent switch, `/clear` or a restart. The frontend
    /// applies picks only to a live connection, so this one would otherwise
    /// answer its first prompt on the agent's defaults.
    fn connect_with_picks(
        &self,
        app: &AppHandle,
        session_id: &str,
    ) -> tokio::sync::mpsc::UnboundedSender<AcpCommand> {
        let fresh = !session_ready(&app.state::<AppState>(), session_id);
        let sender = self.connect(app, session_id);
        if fresh {
            let picks: Vec<_> = [
                (ConfigKind::Model, &self.model_value),
                (ConfigKind::Effort, &self.effort_value),
                (ConfigKind::Mode, &self.mode_value),
            ]
            .into_iter()
            .filter_map(|(kind, value)| Some((kind, value.clone()?)))
            .collect();
            if !picks.is_empty() {
                let _ = sender.send(AcpCommand::ApplyPicks(picks));
            }
        }
        sender
    }

    fn connect(
        &self,
        app: &AppHandle,
        session_id: &str,
    ) -> tokio::sync::mpsc::UnboundedSender<AcpCommand> {
        let state = app.state::<AppState>();
        ensure_acp_session(
            app,
            &state,
            session_id,
            &self.launch_command,
            self.native.clone(),
        )
    }
}

impl Backend for AcpBackend {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            model_listing: true,
            owns_agent_loop: true,
            native_tools: false,
            thinking: true,
            resume: true,
            effort: true,
            // Its context lives in the subprocess — nothing to compact from
            // out here; an agent's own `/compact` goes through as a prompt.
            compaction: false,
            retry: false,
            slash_commands: true,
        }
    }

    fn native(&self) -> &NativeBackend {
        &self.native
    }

    fn warm(&self, app: &AppHandle, session_id: &str) {
        self.connect(app, session_id);
        rate_limit::try_fire(app, session_id);
    }

    fn send<'a>(
        &'a self,
        app: &'a AppHandle,
        session_id: &'a str,
        message: String,
        attachments: Vec<Attachment>,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let sender = self.connect_with_picks(app, session_id);
            // `@path` mentions go as content blocks after the text; the
            // stored message only names them (see `crate::mentions`).
            let mentions = crate::commands::get_session_root(&app.state::<AppState>(), session_id)
                .map(|root| crate::mentions::resolve(&root, &message))
                .unwrap_or_default();
            let stored = crate::mentions::with_paths_only(&message, &mentions);
            // Board notes that arrived since its last turn ride along with
            // this prompt; the transcript keeps them as their own rows.
            let prompt = crate::board::messaging::with_pending_notes(
                &app.state::<AppState>(),
                session_id,
                message.clone(),
            );
            // Before the prompt goes out, so a limit it hits again isn't
            // wiped by this.
            rate_limit::clear(app, session_id);
            sender
                .send(AcpCommand::Prompt(
                    prompt,
                    mentions,
                    attachments.clone(),
                    None,
                ))
                .map_err(|_| {
                    "ACP agent process is no longer running; send another message to restart it."
                        .to_string()
                })?;
            // Persist at command acceptance time so title lookup and
            // transcript updates do not race the ACP worker's asynchronous
            // prompt handling.
            let state = app.state::<AppState>();
            chat::push_message(
                &state,
                session_id,
                ChatMessage {
                    role: "user".into(),
                    content: stored,
                    tool_calls: None,
                    // Sent to the agent as content blocks too (see
                    // `acp::attachments`).
                    attachments,
                },
            );
            Ok(())
        })
    }

    fn continue_turn<'a>(
        &'a self,
        app: &'a AppHandle,
        session_id: &'a str,
        prompt: String,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let prompt = crate::board::messaging::with_pending_notes(
                &app.state::<AppState>(),
                session_id,
                prompt,
            );
            // A woken turn ends the pending limit (and its live banner).
            rate_limit::clear(app, session_id);
            self.connect_with_picks(app, session_id)
                .send(AcpCommand::Prompt(prompt, vec![], vec![], None))
                .map_err(|_| "ACP agent process is no longer running.".to_string())
        })
    }

    /// Registers a fresh connection under the sub-agent's own
    /// `sub_session_id` (its own `chat://{sub_session_id}/...` stream for the
    /// Sub Agents tab, and Stop works through `acp::cancel`), sends at most
    /// one model/effort `SetConfig` pair and the parent's mode, then exactly
    /// one prompt, and awaits
    /// its resolution via the `oneshot` threaded through
    /// `AcpCommand::Prompt`. `cancel_flag` isn't polled: the agent runs the
    /// loop, so Stop reaches it as an ACP cancel instead.
    fn run_task<'a>(
        &'a self,
        app: &'a AppHandle,
        _parent_session_id: &'a str,
        sub_session_id: &'a str,
        prompt: &'a str,
        _cancel_flag: &'a Arc<AtomicBool>,
    ) -> BoxFuture<'a, Result<String, String>> {
        Box::pin(async move {
            let state = app.state::<AppState>();
            // Where this run starts: a sub-agent the parent continues
            // (`message_sub_agent`) already has earlier runs, and its result
            // is only this one's reply.
            let start = db::load_messages(&state.db, sub_session_id).len();
            chat::push_message(
                &state,
                sub_session_id,
                ChatMessage {
                    role: "user".into(),
                    content: prompt.to_string(),
                    tool_calls: None,
                    attachments: Vec::new(),
                },
            );

            // A continued sub-agent resumes its agent's saved session; if the
            // agent rejects that, the connection drops it and closes, as a
            // chat's does (`acp_session_restore_failed`).
            let resuming =
                db::get_acp_agent_session_id(&state.db, sub_session_id, &self.launch_command)
                    .is_some();
            let sender = self.connect(app, sub_session_id);
            if let Some(value) = &self.model_value {
                let _ = sender.send(AcpCommand::SetConfig(ConfigKind::Model, value.clone()));
            }
            if let Some(value) = &self.effort_value {
                let _ = sender.send(AcpCommand::SetConfig(ConfigKind::Effort, value.clone()));
            }
            // The parent's level (`spawn_sub_agent`), applied quietly: an
            // agent that doesn't offer that value keeps its own default.
            if let Some(value) = &self.mode_value {
                let _ = sender.send(AcpCommand::ApplyPicks(vec![(
                    ConfigKind::Mode,
                    value.clone(),
                )]));
            }

            let (done_tx, done_rx) = oneshot::channel();
            sender
                .send(AcpCommand::Prompt(
                    prompt.to_string(),
                    vec![],
                    vec![],
                    Some(done_tx),
                ))
                .map_err(|_| "ACP agent process is no longer running.".to_string())?;
            // Dropping this sender clone (the map's own clone goes with
            // `disconnect` below) is what lets the connection actor's
            // `commands.recv()` see the channel closed and exit, tearing the
            // subprocess down — see `ensure_acp_session`'s doc comment.
            drop(sender);

            let turn_result = done_rx
                .await
                .map_err(|_| {
                    let lost = resuming
                        && db::get_acp_agent_session_id(
                            &state.db,
                            sub_session_id,
                            &self.launch_command,
                        )
                        .is_none();
                    if lost {
                        // Like a chat's "Start new session": the next message
                        // starts a fresh one.
                        "The agent couldn't restore this sub-agent's earlier session, so the message wasn't run. Message it again to carry on in a new session, without its earlier context (read_sub_agent shows what it did).".to_string()
                    } else {
                        "ACP sub-agent connection closed before finishing.".to_string()
                    }
                })
                .and_then(|r| r);

            // A sub-agent's connection isn't kept warm between runs the way
            // a top-level conversation's is: it's dropped as soon as this
            // prompt resolves, and `message_sub_agent` reconnects, resuming
            // the agent's stored session.
            crate::backend::disconnect(&state, sub_session_id);

            // A sub-agent's result is read as "its last message", so every
            // outcome leaves a real assistant message behind — same as the
            // native path (`chat::run_sub_agent`).
            if let Err(e) = &turn_result {
                chat::push_message(
                    &state,
                    sub_session_id,
                    ChatMessage {
                        role: "assistant".into(),
                        content: format!("Error: {e}"),
                        tool_calls: None,
                        attachments: Vec::new(),
                    },
                );
            }
            turn_result?;

            let final_text = db::load_messages(&state.db, sub_session_id)
                .into_iter()
                .skip(start)
                .rev()
                .find(|m| m.role == "assistant" && !m.content.trim().is_empty())
                .map(|m| m.content);
            Ok(match final_text {
                Some(text) => text,
                None => {
                    let text = "Subtask finished without a final response.".to_string();
                    chat::push_message(
                        &state,
                        sub_session_id,
                        ChatMessage {
                            role: "assistant".into(),
                            content: text.clone(),
                            tool_calls: None,
                            attachments: Vec::new(),
                        },
                    );
                    text
                }
            })
        })
    }

    /// The agent is a subprocess waiting on its own command channel, so the
    /// result reaches it the way a typed message does — as a plain-text
    /// prompt, since ACP can't inject a tool-call/result pair into the
    /// agent's own context. `record_sub_agent_result` gives our transcript
    /// the tool-call-shaped entry the native path gets, so the result shows
    /// as its own block before the agent's reaction streams in (otherwise
    /// the reaction is appended to the previous assistant bubble). If the
    /// connection was dropped meanwhile, this reconnects, like sending does.
    fn deliver_background_result<'a>(
        &'a self,
        app: &'a AppHandle,
        session_id: &'a str,
        result: BackgroundResult,
    ) -> BoxFuture<'a, ()> {
        Box::pin(async move {
            let state = app.state::<AppState>();
            // The result starts a turn of its own: once the one running now
            // has ended, it opens with a `turn_start` row, so this turn's
            // figures and time don't land on (and replace) the turn before's.
            while chat::is_generating(&state, session_id) {
                tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            }
            super::events::save_turn_start(app, session_id);
            chat::record_background_result(
                app,
                &state,
                session_id,
                result.tool,
                result.arguments,
                &result.result,
            );
            let _ = self.connect(app, session_id).send(AcpCommand::Prompt(
                format!("{}\n\n{}", result.header, result.result),
                vec![],
                vec![],
                None,
            ));
        })
    }
}
