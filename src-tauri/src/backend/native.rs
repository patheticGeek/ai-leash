//! A native provider (Ollama, OpenAI-compatible) driven by our own agent
//! loop — `chat/agent_loop.rs` calls the provider's `ModelClient` turn by
//! turn and runs the tools itself.

use super::{Backend, BoxFuture, Capabilities};
use crate::attachments::Attachment;
use crate::chat;
use crate::provider::ProviderConfig;
use crate::state::AppState;
use tauri::{AppHandle, Manager};

#[derive(Clone)]
pub struct NativeBackend {
    pub provider: ProviderConfig,
    pub model: String,
    pub effort: Option<String>,
    pub settings: super::registry::NativeSettings,
}

impl Backend for NativeBackend {
    fn capabilities(&self) -> Capabilities {
        self.provider.client().capabilities()
    }

    fn native(&self) -> &NativeBackend {
        self
    }

    fn send<'a>(
        &'a self,
        app: &'a AppHandle,
        session_id: &'a str,
        message: String,
        attachments: Vec<Attachment>,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let state = app.state::<AppState>();
            // `@path` mentions ride along inside the message (see `mentions`).
            let content = match crate::commands::get_session_root(&state, session_id) {
                Ok(root) => crate::mentions::attach_contents(
                    &message,
                    &crate::mentions::resolve(&root, &message),
                ),
                Err(_) => message,
            };
            chat::push_message(
                &state,
                session_id,
                chat::ChatMessage {
                    role: "user".into(),
                    content,
                    tool_calls: None,
                    // Stored with the message (and kept in history); each
                    // provider turns them into its own content parts (#74).
                    attachments,
                },
            );
            chat::run_turn(app, &state, session_id, self, false).await
        })
    }

    fn continue_turn<'a>(
        &'a self,
        app: &'a AppHandle,
        session_id: &'a str,
        _prompt: String,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let state = app.state::<AppState>();
            chat::run_turn(app, &state, session_id, self, true).await
        })
    }

    fn retry<'a>(
        &'a self,
        app: &'a AppHandle,
        session_id: &'a str,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let state = app.state::<AppState>();
            chat::retry(app, &state, session_id, self).await
        })
    }

    fn compact<'a>(
        &'a self,
        app: &'a AppHandle,
        session_id: &'a str,
    ) -> BoxFuture<'a, Result<String, String>> {
        Box::pin(async move {
            let state = app.state::<AppState>();
            chat::compact(&state, session_id, self).await
        })
    }
}
