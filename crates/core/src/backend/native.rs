//! The native agent: a provider (Ollama, OpenAI-compatible) driven by our own agent
//! loop — `thread/agent_loop.rs` calls the provider's `ModelClient` turn by
//! turn and runs the tools itself.

use super::{Backend, BackgroundResult, BoxFuture, Capabilities};
use crate::app_context::AppContext;
use crate::attachments::Attachment;
use crate::db::Beside;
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
        client_ids: &'a [String],
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let state = &ctx.state;
            // `@thread:`, `@task:`, `@terminal:`, `@browser:` and `@path`
            // mentions ride along inside the message (see
            // `board::thread_mentions`, `board::task_mentions`, `tab_mentions`
            // and `mentions`).
            let from = crate::commands::top_level_thread_id(state, thread_id);
            let refs = crate::board::thread_mentions::resolve(state, &from, &message);
            let tasks = crate::board::task_mentions::resolve(state, &from, &message);
            let tabs = crate::tab_mentions::resolve(state, thread_id, &message);
            let files = crate::commands::get_thread_cwd(state, thread_id)
                .map(|root| crate::mentions::resolve(&root, &message))
                .unwrap_or_default();
            let content = crate::mentions::attach_contents(
                &crate::tab_mentions::attach_context(
                    &crate::board::task_mentions::attach_context(
                        &crate::board::thread_mentions::attach_context(&message, &refs),
                        &tasks,
                    ),
                    &tabs,
                ),
                &files,
            );
            thread::push_message_with(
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
                Beside::of_clients(client_ids),
            );
            thread::run_turn(ctx, thread_id, self, false).await
        })
    }

    fn continue_turn<'a>(
        &'a self,
        ctx: &'a AppContext,
        thread_id: &'a str,
        _prompt: String,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move { thread::run_turn(ctx, thread_id, self, true).await })
    }

    fn retry<'a>(
        &'a self,
        ctx: &'a AppContext,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move { thread::retry(ctx, thread_id, self).await })
    }

    fn compact<'a>(
        &'a self,
        ctx: &'a AppContext,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move { thread::compact(&ctx.state, thread_id, self).await })
    }

    fn run_task<'a>(
        &'a self,
        ctx: &'a AppContext,
        owner_thread_id: &'a str,
        sub_thread_id: &'a str,
        prompt: &'a str,
        cancel_flag: &'a Arc<AtomicBool>,
    ) -> BoxFuture<'a, Result<String, String>> {
        Box::pin(async move {
            thread::run_sub_agent(
                ctx,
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
            let _ = thread::run_turn(ctx, thread_id, self, true).await;
        })
    }
}
