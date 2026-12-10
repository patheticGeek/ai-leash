//! An external ACP agent (Claude Code, Copilot CLI, …) as a `Backend`. It
//! runs its own agent loop in a subprocess; each conversation holds one
//! connection to it in `AppState::acp_sessions` (see `process.rs`).

use super::discovery::ConfigKind;
use super::process::{ensure_acp_session, session_ready, AcpCommand};
use super::rate_limit;
use crate::attachments::Attachment;
use crate::backend::{Backend, BoxFuture, Capabilities, NativeBackend};
use crate::chat::{self, ChatMessage};
use crate::state::AppState;
use tauri::{AppHandle, Manager};

#[derive(Clone)]
pub struct AcpBackend {
    pub launch_command: String,
    /// The agent's own model/effort/mode config values to select — a
    /// conversation's (or helper's) remembered picks, applied only when the
    /// connection isn't up yet (a live one picks them via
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
}
