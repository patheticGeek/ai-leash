//! An external ACP agent (Claude Code, Copilot CLI, …) as a `Backend`. It
//! runs its own agent loop in a subprocess; each thread holds one
//! connection to it in `AppState::acp_sessions` (see `process.rs`).

use super::discovery::ConfigKind;
use super::process::{ensure_acp_session, session_ready, AcpCommand, PromptFor};
use super::rate_limit;
use crate::app_context::AppContext;
use crate::attachments::Attachment;
use crate::backend::{Backend, BackgroundResult, BoxFuture, Capabilities, NativeBackend};
use crate::db::{self, Beside};
use crate::thread::{self, ChatMessage};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tokio::sync::oneshot;

#[derive(Clone)]
pub struct AcpBackend {
    pub launch_command: String,
    /// The agent's own model/effort/mode config values to select — for a
    /// sub-agent's task, whatever `spawn_sub_agent` asked for; for a
    /// top-level thread, what's picked for it (`connect_with_picks`).
    pub model_value: Option<String>,
    pub effort_value: Option<String>,
    pub mode_value: Option<String>,
    /// See `Backend::native`.
    pub native: NativeBackend,
}

impl AcpBackend {
    /// `connect`, and has the agent go on with what's picked. A connection
    /// that's up hears of each pick by itself (`acp::apply_picks`), but not of
    /// those made while the thread was on another agent. What's so already isn't
    /// set again (`process::apply_configs`).
    fn connect_with_picks(
        &self,
        ctx: &AppContext,
        thread_id: &str,
    ) -> tokio::sync::mpsc::UnboundedSender<AcpCommand> {
        let sender = self.connect(ctx, thread_id);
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
        sender
    }

    fn connect(
        &self,
        ctx: &AppContext,
        thread_id: &str,
    ) -> tokio::sync::mpsc::UnboundedSender<AcpCommand> {
        ensure_acp_session(ctx, thread_id, &self.launch_command, self.native.clone())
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

    fn warm(&self, ctx: &AppContext, thread_id: &str) {
        let state = &ctx.state;
        if session_ready(state, thread_id) && thread::is_generating(state, thread_id) {
            // The picks would only get there once the turn is over, by when the
            // agent may have gone to another mode itself. The next message has
            // those of then.
            self.connect(ctx, thread_id);
        } else {
            self.connect_with_picks(ctx, thread_id);
        }
        rate_limit::try_fire(ctx, thread_id);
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
            let sender = self.connect_with_picks(ctx, thread_id);
            // `@thread:`, `@task:`, `@terminal:`, `@browser:` and `@path`
            // mentions go as content blocks after the text; the stored message
            // only names them (see `crate::board::thread_mentions`,
            // `crate::board::task_mentions`, `crate::tab_mentions` and
            // `crate::mentions`).
            let state = &ctx.state;
            let from = crate::commands::top_level_thread_id(state, thread_id);
            let refs = crate::board::thread_mentions::resolve(state, &from, &message);
            let tasks = crate::board::task_mentions::resolve(state, &from, &message);
            let tabs = crate::tab_mentions::resolve(state, thread_id, &message);
            let mentions = crate::commands::get_thread_cwd(state, thread_id)
                .map(|root| crate::mentions::resolve(&root, &message))
                .unwrap_or_default();
            let stored = crate::mentions::with_paths_only(
                &crate::tab_mentions::with_names_only(
                    &crate::board::task_mentions::with_names_only(
                        &crate::board::thread_mentions::with_ids_only(&message, &refs),
                        &tasks,
                    ),
                    &tabs,
                ),
                &mentions,
            );
            // The text blocks that say what was mentioned.
            let mut thread_mentions = crate::board::thread_mentions::acp_blocks(refs);
            thread_mentions.extend(crate::board::task_mentions::acp_blocks(tasks));
            thread_mentions.extend(crate::tab_mentions::acp_blocks(tabs));
            // Before the prompt goes out, so a limit it hits again isn't
            // wiped by this.
            rate_limit::clear(ctx, thread_id);
            let gone =
                "ACP agent process is no longer running; send another message to restart it.";
            if sender.is_closed() {
                return Err(gone.into());
            }
            // Board notes that arrived since its last turn ride along with
            // this prompt; the transcript keeps them as their own rows.
            let prompt =
                crate::board::messaging::with_pending_notes(&ctx.state, thread_id, message.clone());
            // Before the prompt goes out: the turn it starts is told of on
            // this message (`live::turn_started`), and a title is made of it.
            let sent = attachments.clone();
            thread::push_message_with(
                state,
                thread_id,
                ChatMessage {
                    role: "user".into(),
                    content: stored,
                    tool_calls: None,
                    // Sent to the agent as content blocks too (see
                    // `acp::attachments`).
                    attachments,
                },
                Beside::of_clients(client_ids),
            );
            let (done_tx, done_rx) = oneshot::channel();
            // Only the queue sends here.
            let prompt = AcpCommand::Prompt(
                prompt,
                mentions,
                thread_mentions,
                sent,
                Some(done_tx),
                PromptFor::QueuedMessage,
            );
            if sender.send(prompt).is_err() {
                // It ended just now. The message is in the thread already, so
                // it isn't handed back.
                thread::live::failed(state, thread_id, gone.into());
            }
            // It would keep the connection open.
            drop(sender);
            // What went wrong is told by the turn, or by the connection if that
            // ended before there was one.
            let _ = done_rx.await;
            Ok(())
        })
    }

    fn continue_turn<'a>(
        &'a self,
        ctx: &'a AppContext,
        thread_id: &'a str,
        prompt: String,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let prompt = crate::board::messaging::with_pending_notes(&ctx.state, thread_id, prompt);
            // A woken turn ends the pending limit (and its live banner).
            rate_limit::clear(ctx, thread_id);
            self.connect_with_picks(ctx, thread_id)
                .send(AcpCommand::Prompt(
                    prompt,
                    vec![],
                    vec![],
                    vec![],
                    None,
                    PromptFor::Other,
                ))
                .map_err(|_| "ACP agent process is no longer running.".to_string())
        })
    }

    /// Registers a fresh connection under the sub-agent's own
    /// `sub_thread_id` (which its tab follows as any thread, and Stop works
    /// through `acp::cancel`), sends at most
    /// one model/effort `SetConfig` pair and the parent's mode, then exactly
    /// one prompt, and awaits
    /// its resolution via the `oneshot` threaded through
    /// `AcpCommand::Prompt`. `cancel_flag` isn't polled: the agent runs the
    /// loop, so Stop reaches it as an ACP cancel instead.
    fn run_task<'a>(
        &'a self,
        ctx: &'a AppContext,
        _owner_thread_id: &'a str,
        sub_thread_id: &'a str,
        prompt: &'a str,
        _cancel_flag: &'a Arc<AtomicBool>,
    ) -> BoxFuture<'a, Result<String, String>> {
        Box::pin(async move {
            let state = &ctx.state;
            // Where this run starts: a sub-agent the parent continues
            // (`message_sub_agent`) already has earlier runs, and its result
            // is only this one's reply.
            let start = db::load_messages(&state.db, sub_thread_id).len();
            thread::push_message(
                state,
                sub_thread_id,
                ChatMessage {
                    role: "user".into(),
                    content: prompt.to_string(),
                    tool_calls: None,
                    attachments: Vec::new(),
                },
            );

            // A continued sub-agent resumes its agent's saved session; if the
            // agent rejects that, the connection drops it and closes, as a
            // thread's does (`live::session_lost`).
            let resuming =
                db::get_acp_agent_session_id(&state.db, sub_thread_id, &self.launch_command)
                    .is_some();
            let sender = self.connect(ctx, sub_thread_id);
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
                    vec![],
                    Some(done_tx),
                    PromptFor::Other,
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
                            sub_thread_id,
                            &self.launch_command,
                        )
                        .is_none();
                    if lost {
                        // Like a thread's "Start new session": the next message
                        // starts a fresh one.
                        "The agent couldn't restore this sub-agent's earlier session, so the message wasn't run. Message it again to carry on in a new session, without its earlier context (read_sub_agent shows what it did).".to_string()
                    } else {
                        "ACP sub-agent connection closed before finishing.".to_string()
                    }
                })
                .and_then(|r| r);

            // A sub-agent's connection isn't kept warm between runs the way
            // a top-level thread's is: it's dropped as soon as this
            // prompt resolves, and `message_sub_agent` reconnects, resuming
            // the agent's stored session.
            crate::backend::disconnect(state, sub_thread_id);

            // A sub-agent's result is read as "its last message", so every
            // outcome leaves a real assistant message behind — same as the
            // native path (`thread::run_sub_agent`).
            if let Err(e) = &turn_result {
                thread::push_message(
                    state,
                    sub_thread_id,
                    ChatMessage {
                        role: "assistant".into(),
                        content: format!("Error: {e}"),
                        tool_calls: None,
                        attachments: Vec::new(),
                    },
                );
            }
            turn_result?;

            let final_text = db::load_messages(&state.db, sub_thread_id)
                .into_iter()
                .skip(start)
                .rev()
                .find(|m| m.role == "assistant" && !m.content.trim().is_empty())
                .map(|m| m.content);
            Ok(match final_text {
                Some(text) => text,
                None => {
                    let text = "Subtask finished without a final response.".to_string();
                    thread::push_message(
                        state,
                        sub_thread_id,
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
    /// agent's own context. It goes on that channel as it is
    /// (`AcpCommand::Background`): the connection opens its turn
    /// (`process::open_background_turn`) only once it gets to it, after the
    /// turn running now and anything queued before it, so its `turn_start`
    /// and result rows can't land inside another turn. Results that came in
    /// while a turn ran open the next one together
    /// (`Commands::take_background`). If the connection was
    /// dropped meanwhile, this reconnects, like sending does.
    fn deliver_background_result<'a>(
        &'a self,
        ctx: &'a AppContext,
        thread_id: &'a str,
        result: BackgroundResult,
    ) -> BoxFuture<'a, ()> {
        Box::pin(async move {
            let _ = self
                .connect(ctx, thread_id)
                .send(AcpCommand::Background(result));
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::rate_limit::tests::connected;
    use super::*;
    use crate::app_context::tests::test_context;

    fn picked(ctx: &AppContext, model: &str, mode: &str) -> AcpBackend {
        AcpBackend {
            launch_command: String::new(),
            model_value: Some(model.into()),
            effort_value: None,
            mode_value: Some(mode.into()),
            native: ctx.state.backends.lock().unwrap().default_native(),
        }
    }

    fn picks(command: Option<AcpCommand>) -> Vec<String> {
        match command {
            Some(AcpCommand::ApplyPicks(picks)) => picks.into_iter().map(|(_, v)| v).collect(),
            _ => panic!("expected the picks"),
        }
    }

    /// The thread was on another agent for a while, and this one's connection is
    /// still up.
    #[tokio::test]
    async fn an_agent_that_still_runs_goes_on_with_whats_picked_by_now() {
        let t = test_context();
        let mut sent = connected(&t.ctx.state, "t1");
        picked(&t.ctx, "small", "ask").warm(&t.ctx, "t1");
        assert_eq!(picks(sent.try_recv().ok()), ["small", "ask"]);

        let ctx = t.ctx.clone();
        let backend = picked(&t.ctx, "big", "ask");
        let sending = tokio::spawn(async move {
            let message = "Go on".to_string();
            backend.send(&ctx, "t1", message, vec![], &[]).await
        });
        assert_eq!(picks(sent.recv().await), ["big", "ask"]);
        let Some(AcpCommand::Prompt(text, ..)) = sent.recv().await else {
            panic!("expected the message");
        };
        assert_eq!(text, "Go on");
        sending.await.unwrap().unwrap();
    }

    /// Whoever opens the thread meanwhile mustn't undo what the agent does.
    #[test]
    fn a_turn_that_runs_keeps_the_mode_its_agent_went_to() {
        let t = test_context();
        let mut sent = connected(&t.ctx.state, "t1");
        thread::turn_started(&t.ctx, "t1", false);
        picked(&t.ctx, "small", "plan").warm(&t.ctx, "t1");
        assert!(sent.try_recv().is_err());
    }
}
