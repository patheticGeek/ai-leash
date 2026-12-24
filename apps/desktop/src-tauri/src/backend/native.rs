//! The native agent: a provider (Ollama, OpenAI-compatible) driven by our own agent
//! loop — `thread/agent_loop.rs` calls the provider's `ModelClient` turn by
//! turn and runs the tools itself.

use super::{Backend, BackgroundResult, BoxFuture, Capabilities};
use crate::app_context::AppContext;
use crate::attachments::Attachment;
use crate::legacy_app::LegacyApp;
use crate::provider::ProviderConfig;
use crate::thread;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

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
        ctx: &'a AppContext,
        thread_id: &'a str,
        message: String,
        attachments: Vec<Attachment>,
    ) -> BoxFuture<'a, Result<(), String>> {
        let app = ctx.legacy_app();
        Box::pin(async move {
            let state = &ctx.state;
            // `@thread:` mentions and `@path` mentions ride along inside
            // the message (see `board::thread_mentions` and `mentions`).
            let from = crate::commands::top_level_thread_id(state, thread_id);
            let refs = crate::board::thread_mentions::resolve(state, &from, &message);
            let files = crate::commands::get_thread_cwd(state, thread_id)
                .map(|root| crate::mentions::resolve(&root, &message))
                .unwrap_or_default();
            let content = crate::mentions::attach_contents(
                &crate::board::thread_mentions::attach_context(&message, &refs),
                &files,
            );
            thread::push_message(
                state,
                thread_id,
                thread::ChatMessage {
                    role: "user".into(),
                    content,
                    tool_calls: None,
                    // Stored with the message (and kept in history); each
                    // provider turns them into its own content parts (#74).
                    attachments,
                },
            );
            thread::run_turn(app, state, thread_id, self, false).await
        })
    }

    fn continue_turn<'a>(
        &'a self,
        ctx: &'a AppContext,
        thread_id: &'a str,
        _prompt: String,
    ) -> BoxFuture<'a, Result<(), String>> {
        let app = ctx.legacy_app();
        Box::pin(async move {
            let state = &ctx.state;
            thread::run_turn(app, state, thread_id, self, true).await
        })
    }

    fn retry<'a>(
        &'a self,
        ctx: &'a AppContext,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<(), String>> {
        let app = ctx.legacy_app();
        Box::pin(async move {
            let state = &ctx.state;
            thread::retry(app, state, thread_id, self).await
        })
    }

    fn compact<'a>(
        &'a self,
        ctx: &'a AppContext,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<String, String>> {
        Box::pin(async move {
            let state = &ctx.state;
            thread::compact(state, thread_id, self).await
        })
    }

    fn run_task<'a>(
        &'a self,
        ctx: &'a AppContext,
        owner_thread_id: &'a str,
        sub_thread_id: &'a str,
        prompt: &'a str,
        cancel_flag: &'a Arc<AtomicBool>,
    ) -> BoxFuture<'a, Result<String, String>> {
        let app = ctx.legacy_app();
        Box::pin(async move {
            let state = &ctx.state;
            thread::run_sub_agent(
                app,
                state,
                owner_thread_id,
                sub_thread_id,
                prompt,
                self,
                cancel_flag,
            )
            .await
        })
    }

    fn deliver_background_result<'a>(
        &'a self,
        ctx: &'a AppContext,
        thread_id: &'a str,
        result: BackgroundResult,
    ) -> BoxFuture<'a, ()> {
        let app = ctx.legacy_app();
        Box::pin(async move {
            let state = &ctx.state;
            state.background_results.push(thread_id, result);
            thread::await_idle(state, thread_id).await;
            // Whichever was waiting first takes every result that came in
            // meanwhile, so one turn reacts to them all.
            let results = state.background_results.take(thread_id);
            if results.is_empty() {
                return;
            }
            thread::open_background_turn(ctx, thread_id, &results);
            // Nobody typed this turn — the model reacting to the result on
            // its own — so it's `autonomous`, and a failure has already been
            // shown on the thread's error event.
            let _ = thread::run_turn(app, state, thread_id, self, true).await;
        })
    }
}
