//! A native provider (Ollama, OpenAI-compatible) driven by our own agent
//! loop — `chat/agent_loop.rs` calls the provider's `ModelClient` turn by
//! turn and runs the tools itself.

use super::{Backend, BackgroundResult, BoxFuture, Capabilities};
use crate::attachments::Attachment;
use crate::chat;
use crate::provider::ProviderConfig;
use crate::state::AppState;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::{AppHandle, Manager};

#[derive(Clone)]
pub struct NativeBackend {
    /// Its id in the backend registry (`registry::resolve`): what a native
    /// sub-agent saves to be continued on after a restart. Empty for the
    /// placeholder `Registry::default_native` returns with none configured.
    pub id: String,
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
            // `@chat:` references and `@path` mentions ride along inside
            // the message (see `board::chat_refs` and `mentions`).
            let from = crate::commands::top_level_session_id(&state, session_id);
            let refs = crate::board::chat_refs::resolve(&state, &from, &message);
            let files = crate::commands::get_session_root(&state, session_id)
                .map(|root| crate::mentions::resolve(&root, &message))
                .unwrap_or_default();
            let content = crate::mentions::attach_contents(
                &crate::board::chat_refs::attach_context(&message, &refs),
                &files,
            );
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

    fn run_task<'a>(
        &'a self,
        app: &'a AppHandle,
        parent_session_id: &'a str,
        sub_session_id: &'a str,
        prompt: &'a str,
        cancel_flag: &'a Arc<AtomicBool>,
    ) -> BoxFuture<'a, Result<String, String>> {
        Box::pin(async move {
            let state = app.state::<AppState>();
            chat::run_sub_agent(
                app,
                &state,
                parent_session_id,
                sub_session_id,
                prompt,
                self,
                cancel_flag,
            )
            .await
        })
    }

    fn deliver_background_result<'a>(
        &'a self,
        app: &'a AppHandle,
        session_id: &'a str,
        result: BackgroundResult,
    ) -> BoxFuture<'a, ()> {
        Box::pin(async move {
            let state = app.state::<AppState>();
            chat::await_idle(&state, session_id).await;
            chat::open_background_turn(app, session_id, &result);
            // Nobody typed this turn — the model reacting to the result on
            // its own — so it's `autonomous`, and a failure has already been
            // shown on the conversation's error event.
            let _ = chat::run_turn(app, &state, session_id, self, true).await;
        })
    }
}
