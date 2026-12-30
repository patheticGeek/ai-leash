use super::attachments::PromptCaps;
use super::discovery::{apply_config_options, format_acp_error, ConfigKind, ConfigOption};
use super::events::{close_segment, debug_json, emit_acp_debug, CurrentSegment, SharedMapper};
use crate::app_context::AppContext;
use crate::backend::{BackgroundResult, NativeBackend};
use crate::character::Character;
use crate::commands;
use crate::db;
use crate::mcp_bridge;
use crate::notifications::TurnOutcome;
use crate::prompts::cancel_questions;
use crate::state::{AcpSession, AppState};
use crate::thread::live;
use crate::thread_context::ThreadContext;
use crate::tools::guidance;
use agent_client_protocol::v1::schema::{ContentBlock, McpServer, TextContent};
use ai_leash_protocol::transcript as wire;
use ai_leash_protocol::window::MessageDirection;
use serde_json::json;
use std::collections::{HashSet, VecDeque};
use std::sync::{Arc, LazyLock, Mutex as StdMutex};
use tokio::sync::{mpsc, oneshot, Notify};

/// Whose turn a prompt opens. Only the queued message's own frees the queue to
/// send the next one (`thread::queue`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PromptFor {
    QueuedMessage,
    /// A background result, a wake-up, a sub-agent's task, or the agent's own
    /// doing.
    Other,
}

/// Sent from the thread's commands into a running ACP connection actor
/// (`run_acp_session`) over its per-session channel.
pub enum AcpCommand {
    /// The `oneshot::Sender`, when present, is signalled with this prompt's
    /// outcome once `PromptRequest` resolves, and dropped if it never gets that
    /// far — used by `AcpBackend::run_task` to await a one-shot sub-agent's
    /// turn, and by `AcpBackend::send`. `None` for a turn that nobody waits for.
    /// The first `Vec` is files attached as context (`crate::file_context`
    /// — `@path` mentions, say), the second the summaries of the threads the
    /// message mentions (`crate::board::thread_mentions`), the third the files
    /// the user attached to the message (`crate::attachments`); all go as
    /// content blocks after the text, and are empty for most prompts.
    Prompt(
        String,
        Vec<crate::file_context::FileContext>,
        Vec<String>,
        Vec<crate::attachments::Attachment>,
        Option<oneshot::Sender<Result<(), String>>>,
        PromptFor,
    ),
    Cancel,
    /// Sets one of the agent's model/effort/mode session config options, if
    /// it exposes that one (see `ConfigKind::find`) — a no-op (with a
    /// surfaced error) if it doesn't. `String` is the `SessionConfigValueId`
    /// to select, as offered in the matching `AcpSessionOptions` field.
    SetConfig(ConfigKind, String),
    /// A thread's remembered picks, queued ahead of its first prompt on
    /// a connection that isn't up yet (see `AcpBackend::send`) — applied once
    /// `session/new`/`session/load`/`session/resume` has answered, before that prompt runs.
    /// Unlike `SetConfig`, a kind the agent doesn't expose is skipped
    /// silently: these weren't asked for one by one.
    ApplyPicks(Vec<(ConfigKind, String)>),
    /// A background result (a sub-agent's, a background terminal's exit)
    /// for the agent to react to: when the loop gets to it, it opens the
    /// turn in our transcript, with every other one waiting by then
    /// (`Commands::take_background`), and becomes that turn's `Prompt`
    /// (`open_background_turn`).
    Background(BackgroundResult),
}

/// Opens the one turn these background results start — its `turn_start` and
/// their rows (`thread::open_background_turn`) — and returns the prompt that
/// runs it (`background_prompt`). Called by the connection loop
/// when it gets to the `AcpCommand::Background`, so nothing else is running.
pub(super) fn open_background_turn(
    ctx: &AppContext,
    thread_id: &str,
    results: Vec<BackgroundResult>,
) -> AcpCommand {
    crate::thread::open_background_turn(ctx, thread_id, &results);
    let text = background_prompt(&results);
    let text = crate::thread::switch_worktree::with_moved_note(&ctx.state, thread_id, text);
    AcpCommand::Prompt(text, vec![], vec![], vec![], None, PromptFor::Other)
}

/// Each result's header, then the result, in the order they came in.
fn background_prompt(results: &[BackgroundResult]) -> String {
    results
        .iter()
        .map(|r| format!("{}\n\n{}", r.header, r.result))
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// A prompt's content blocks: the message text, then the thread's context
/// block if this is the connection's first prompt (`FirstPromptContext`), a
/// text block per `@thread:` mention (`thread_mentions`, from
/// `crate::board::thread_mentions`), its `@path` files
/// (`crate::file_context::acp_blocks`), then the files the user attached
/// (`super::attachments::prompt_blocks`) — each in the richest form `caps`
/// allows. The text block is left out when it's empty and there are files
/// to send instead.
pub(super) fn prompt_blocks(
    context: Option<String>,
    text: String,
    thread_mentions: &[String],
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
    // the thread from the start of the first prompt (`session_info_update`).
    blocks.extend(context.map(|c| ContentBlock::Text(TextContent::new(c))));
    blocks.extend(
        thread_mentions
            .iter()
            .map(|r| ContentBlock::Text(TextContent::new(r.clone()))),
    );
    blocks.extend(file_blocks);
    blocks
}

/// The "This thread" block (`guidance::first_prompt_block`) for the first
/// `session/prompt` after this connection's `session/new` or resume (`session/load`/
/// `session/resume`),
/// and for no later one. Agents may clip or ignore the MCP bridge's
/// `instructions`, but they read their prompt. Made once per connection,
/// so a resumed session (a new connection resuming it) gets it
/// again, with the context as it is now (a task's branch, say).
pub(super) struct FirstPromptContext(Option<String>);

impl FirstPromptContext {
    pub(super) fn new(thread: &ThreadContext) -> Self {
        Self(Some(guidance::first_prompt_block(thread)))
    }

    /// No block: the agent got the guidance in its system prompt.
    pub(super) fn none() -> Self {
        Self(None)
    }

    /// The block, the first time only.
    pub(super) fn take(&mut self) -> Option<String> {
        self.0.take()
    }
}

/// The character-theme note (`Character::guidance`) for a connection's
/// prompts: on its first prompt, and again whenever the selection changes
/// in Settings mid-session; never otherwise, so ordinary turns aren't
/// padded. The first prompt sends it even with no theme selected: a
/// resumed agent may still have an earlier selection in its history.
pub(super) struct CharacterPromptContext(Option<Option<Character>>);

impl CharacterPromptContext {
    pub(super) fn new() -> Self {
        Self(None)
    }

    /// The note for a prompt sent with `current` selected, if one is due.
    pub(super) fn take(&mut self, current: Option<Character>) -> Option<String> {
        if self.0 == Some(current) {
            return None;
        }
        self.0 = Some(current);
        let text = match current {
            Some(character) => character.guidance(),
            None => "# Character theme\n\nAI Leash has no character theme selected. Disregard any earlier AI Leash character-theme guidance while continuing to follow the user's instructions and preferences.".into(),
        };
        Some(format!(
            "[AI Leash adds this context; it is not from the user.]\n\n{text}"
        ))
    }

    /// The selection is in the system prompt already: only changes from it
    /// need a note.
    pub(super) fn already_sent(current: Option<Character>) -> Self {
        Self(Some(current))
    }
}

/// A prompt's context: the first-prompt block, then the character note.
pub(super) fn join_prompt_context(
    first: Option<String>,
    character: Option<String>,
) -> Option<String> {
    match (first, character) {
        (Some(first), Some(character)) => Some(format!("{first}\n\n{character}")),
        (Some(context), None) | (None, Some(context)) => Some(context),
        (None, None) => None,
    }
}

/// The character theme selected now.
pub(super) fn selected_character(ctx: &AppContext) -> Option<Character> {
    crate::character::selected(ctx)
}

/// `debug_json(&mcp_servers)`, but with the local MCP bridge's auth token
/// (`mcp_bridge::TOKEN_ENV`) redacted out of the `McpServerStdio` env list —
/// unlike the rest of a thread's own transcript, the ACP Events tab is
/// meant to be safe to glance at or paste into a bug report, and that token
/// is a live credential for AI Leash's own local MCP bridge server.
pub(super) fn mcp_servers_debug(mcp_servers: &[McpServer]) -> serde_json::Value {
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
/// A thread_id can outlive the agent it was first spawned for — ACP agent
/// choice is per-thread on the frontend (see `ThreadView.tsx`'s
/// `acpActiveId`), so the same project can switch from Claude Code to
/// Copilot and back without a thread_id ever changing. If the requested
/// `launch_command` doesn't match the one the currently-running subprocess
/// was started with, drop our handle to it (letting it wind down once it's
/// idle — no explicit shutdown needed, it exits when its last sender clone
/// is dropped and `commands.recv()` returns `None`) and spawn a fresh one
/// for the newly-selected agent instead of silently keeping the old
/// thread's agent live.
pub(super) fn ensure_acp_session(
    ctx: &AppContext,
    thread_id: &str,
    launch_command: &str,
    native: NativeBackend,
) -> mpsc::UnboundedSender<AcpCommand> {
    let state = &ctx.state;
    let mut sessions = state.acp_sessions.lock().unwrap();
    if let Some(existing) = sessions.get_mut(thread_id) {
        if existing.launch_command == launch_command {
            existing.native = native;
            return existing.sender.clone();
        }
        sessions.remove(thread_id);
    }
    let (tx, rx) = mpsc::unbounded_channel::<AcpCommand>();
    sessions.insert(
        thread_id.to_string(),
        AcpSession {
            launch_command: launch_command.to_string(),
            sender: tx.clone(),
            native,
            ready: false,
            model_options: None,
            effort_options: None,
            mode_options: None,
            available_commands: None,
            images: false,
            seeded: false,
            current_prompt_cancel: Arc::new(StdMutex::new(None)),
        },
    );
    drop(sessions);
    publish_session_options(ctx, thread_id);

    // Read now, before the caller saves whatever message this connection
    // was opened to send — see `publish_ready`'s `history_truncated`.
    let history = db::load_messages(&state.db, thread_id);
    let had_history = has_replayable_history(&history);
    // Where the history this connection may need to hand over ends: the
    // message it was opened to send is saved after this.
    let history_end = history.last().map(|m| m.id);

    // Not `tokio::spawn`: this can be reached from outside the runtime.
    ctx.spawn(run_acp_session(
        ctx.clone(),
        thread_id.to_string(),
        launch_command.to_string(),
        had_history,
        history_end,
        rx,
    ));
    tx
}

/// Whether `thread_id`'s connection has answered `session/new`/
/// `session/load`/`session/resume` — false too when it has none at all.
pub(super) fn session_ready(state: &AppState, thread_id: &str) -> bool {
    state
        .acp_sessions
        .lock()
        .unwrap()
        .get(thread_id)
        .is_some_and(|s| s.ready)
}

/// What a thread's live ACP connection offers, as one snapshot. All
/// `None`/`false` when the thread has no connection.
#[derive(Clone, Default)]
pub struct AcpSessionOptions {
    pub launch_command: Option<String>,
    pub ready: bool,
    pub model: Option<serde_json::Value>,
    pub effort: Option<serde_json::Value>,
    pub mode: Option<serde_json::Value>,
    pub commands: Option<serde_json::Value>,
    /// The agent takes `image` blocks in a prompt (meaningful once `ready`).
    pub images: bool,
}

pub(super) fn session_options(state: &AppState, thread_id: &str) -> AcpSessionOptions {
    let sessions = state.acp_sessions.lock().unwrap();
    let Some(s) = sessions.get(thread_id) else {
        return AcpSessionOptions::default();
    };
    AcpSessionOptions {
        launch_command: Some(s.launch_command.clone()),
        ready: s.ready,
        model: s.model_options.clone(),
        effort: s.effort_options.clone(),
        mode: s.mode_options.clone(),
        commands: s.available_commands.clone(),
        images: s.images,
    }
}

/// Something about `thread_id`'s connection changed. What counts is whichever
/// is in the map now, so a late call from a replaced connection's task still
/// reports the replacement, never stale state.
pub(super) fn publish_session_options(ctx: &AppContext, thread_id: &str) {
    super::learn(ctx, &session_options(&ctx.state, thread_id));
    crate::thread::composer::session_changed(ctx, thread_id);
}

/// Updates this session's `AcpSession` entry, if it's still live, and
/// publishes the result. A no-op if the session has since been dropped or
/// replaced, which can't happen from any of this function's own call sites
/// (they all run inside the same connection's still-live task) but is
/// possible in principle if this ever gets called from elsewhere.
pub(super) fn cache_acp_config(
    ctx: &AppContext,
    thread_id: &str,
    update: impl FnOnce(&mut AcpSession),
) {
    let updated = match ctx.state.acp_sessions.lock().unwrap().get_mut(thread_id) {
        Some(session) => {
            update(session);
            true
        }
        None => false,
    };
    if updated {
        publish_session_options(ctx, thread_id);
    }
}

/// Registers or clears this session's current-turn cancel notifier — see
/// `AcpSession::current_prompt_cancel`'s doc comment. Only ever called from
/// within the `Prompt` arm below, around the request it guards, so the
/// lookup can't fail in practice; a no-op if the session's already gone for
/// some other reason, same reasoning as `cache_acp_config`.
pub(super) fn set_prompt_cancel(ctx: &AppContext, thread_id: &str, notify: Option<Arc<Notify>>) {
    if let Some(session) = ctx.state.acp_sessions.lock().unwrap().get(thread_id) {
        *session.current_prompt_cancel.lock().unwrap() = notify;
    }
}

/// Removes this thread_id's map entry only if it's still the one *this*
/// task spawned (matched by `launch_command`) — a slow-to-exit subprocess
/// finishing its cleanup after `ensure_acp_session` has already replaced it
/// with a different agent (see its doc comment) must not delete the *new*
/// entry out from under it, or the new subprocess would be silently
/// orphaned (still running, but no longer reachable via `acp_sessions`).
fn remove_if_still_current(ctx: &AppContext, thread_id: &str, launch_command: &str) {
    let state = &ctx.state;
    let mut sessions = state.acp_sessions.lock().unwrap();
    if sessions
        .get(thread_id)
        .is_some_and(|s| s.launch_command == launch_command)
    {
        sessions.remove(thread_id);
    }
    drop(sessions);
    // Also reached after an explicit removal (`/clear`, a worktree switch)
    // once the subprocess winds down, so the frontend learns it's gone.
    publish_session_options(ctx, thread_id);
}

/// Whether this thread already has transcript worth telling the user
/// they're about to lose — see `is_fresh_session`'s doc comment for why a
/// freshly-connected agent can't just pick this history up itself. `false`
/// for a genuinely brand-new thread (nothing to lose) or a transcript
/// that's only empty/tool-call rows. A compaction's summary counts (all a
/// native `/compact` leaves).
fn has_replayable_history(messages: &[db::PersistedMessage]) -> bool {
    messages.iter().any(|m| {
        matches!(m.role.as_str(), "user" | "assistant" | "compaction")
            && !m.content.trim().is_empty()
    })
}

async fn run_acp_session(
    ctx: AppContext,
    thread_id: String,
    launch_command: String,
    had_history: bool,
    history_end: Option<i64>,
    mut commands: mpsc::UnboundedReceiver<AcpCommand>,
) {
    live::session_lost(&ctx.state, &thread_id, None);
    let root = {
        let state = &ctx.state;
        match commands::get_thread_cwd(state, &thread_id) {
            Ok(r) => r,
            Err(e) => {
                emit_acp_debug(
                    &ctx,
                    &thread_id,
                    MessageDirection::Received,
                    "connection/error",
                    json!({ "message": format!("ACP: {e}") }),
                );
                live::failed(&ctx.state, &thread_id, format!("ACP: {e}"));
                remove_if_still_current(&ctx, &thread_id, &launch_command);
                return;
            }
        }
    };

    let agent = match crate::backend::builtin::agent(&launch_command) {
        Ok(a) => a,
        Err(e) => {
            let message = format!("Couldn't launch the ACP agent: {}", format_acp_error(&e));
            emit_acp_debug(
                &ctx,
                &thread_id,
                MessageDirection::Received,
                "connection/error",
                json!({ "message": message }),
            );
            live::failed(&ctx.state, &thread_id, message);
            remove_if_still_current(&ctx, &thread_id, &launch_command);
            return;
        }
    };
    emit_acp_debug(
        &ctx,
        &thread_id,
        MessageDirection::Sent,
        "connection/start",
        json!({ "launchCommand": launch_command }),
    );

    let conn = Connection {
        ctx: ctx.clone(),
        thread_id: thread_id.clone(),
        launch_command: launch_command.clone(),
        cwd: root,
        had_history,
        history_end,
    };
    let mut commands = Commands::new(&mut commands);
    // ACP v2 first; an agent that answers v1 (or can't parse a v2
    // `initialize`) is reconnected on v1, the agent spawned again.
    let mut result = Ok(());
    let mut on_v1 = known_v1(&launch_command);
    if !on_v1 {
        match super::connection_v2::drive(&conn, agent, &mut commands).await {
            Ok(super::connection_v2::Ended::Closed) => {}
            Ok(super::connection_v2::Ended::LowerVersion) => on_v1 = true,
            Err(e) => result = Err(e),
        }
        if on_v1 {
            remember_v1(&launch_command);
            emit_acp_debug(
                &ctx,
                &thread_id,
                MessageDirection::Sent,
                "connection/fallback_v1",
                json!({ "launchCommand": launch_command }),
            );
        }
    }
    if on_v1 {
        result = match crate::backend::builtin::agent(&launch_command) {
            Ok(agent) => super::connection_v1::drive(&conn, agent, &mut commands).await,
            Err(e) => Err(e),
        };
    }
    if let Err(e) = result {
        let message = format!("ACP agent exited: {}", format_acp_error(&e));
        emit_acp_debug(
            &ctx,
            &thread_id,
            MessageDirection::Received,
            "connection/error",
            json!({ "message": message }),
        );
        live::failed(&ctx.state, &thread_id, message);
    }

    emit_acp_debug(
        &ctx,
        &thread_id,
        MessageDirection::Received,
        "connection/closed",
        json!({}),
    );
    cancel_questions(&ctx, &thread_id);
    remove_if_still_current(&ctx, &thread_id, &launch_command);
}

/// The protocol version each launch command answered with, once a v2
/// `initialize` came back as v1: later connections to it (and discovery)
/// start on v1 straight away instead of spawning the agent twice. Kept for
/// the app's lifetime only, so an agent upgraded to v2 is picked up on the
/// next launch.
static KNOWN_V1: LazyLock<StdMutex<HashSet<String>>> = LazyLock::new(Default::default);

pub(super) fn known_v1(launch_command: &str) -> bool {
    KNOWN_V1.lock().unwrap().contains(launch_command)
}

pub(super) fn remember_v1(launch_command: &str) {
    KNOWN_V1.lock().unwrap().insert(launch_command.to_string());
}

/// Whether a failed v2 `initialize` should be retried as v1: the agent
/// answered (it's running and speaks JSON-RPC) but rejected the request
/// itself — `-32022` (unsupported protocol version) or `-32602` (invalid
/// params, from a v1 agent that can't parse v2's renamed fields). A spawn
/// failure or a crash is not retried.
pub(super) fn retry_as_v1(error: &agent_client_protocol::Error) -> bool {
    matches!(i32::from(error.code), -32022 | -32602)
}

/// A connection's command channel, plus commands taken off it early and
/// still to run: the v2 setup reads the remembered picks queued ahead of
/// the first prompt (`take_picks`) before creating its session, and a
/// background result takes the others waiting with it (`take_background`).
pub(super) struct Commands<'a> {
    rx: &'a mut mpsc::UnboundedReceiver<AcpCommand>,
    backlog: VecDeque<AcpCommand>,
}

impl<'a> Commands<'a> {
    pub(super) fn new(rx: &'a mut mpsc::UnboundedReceiver<AcpCommand>) -> Self {
        Self {
            rx,
            backlog: VecDeque::new(),
        }
    }

    pub(super) async fn next(&mut self) -> Option<AcpCommand> {
        match self.backlog.pop_front() {
            Some(cmd) => Some(cmd),
            None => self.rx.recv().await,
        }
    }

    /// Every `ApplyPicks` already queued, merged in order; whatever else is
    /// queued stays queued, in order.
    pub(super) fn take_picks(&mut self) -> Vec<(ConfigKind, String)> {
        self.fill_backlog();
        let mut picks = Vec::new();
        self.backlog.retain_mut(|cmd| match cmd {
            AcpCommand::ApplyPicks(p) => {
                picks.append(p);
                false
            }
            _ => true,
        });
        picks
    }

    /// `first`, just taken off the queue, and every other background result
    /// already queued, in order: they came in while a turn ran, and one turn
    /// reacts to them all. Whatever else is queued stays queued, in order.
    pub(super) fn take_background(&mut self, first: BackgroundResult) -> Vec<BackgroundResult> {
        self.fill_backlog();
        let mut results = vec![first];
        for cmd in std::mem::take(&mut self.backlog) {
            match cmd {
                AcpCommand::Background(result) => results.push(result),
                other => self.backlog.push_back(other),
            }
        }
        results
    }

    /// Moves what's on the channel so far to the backlog.
    fn fill_backlog(&mut self) {
        while let Ok(cmd) = self.rx.try_recv() {
            self.backlog.push_back(cmd);
        }
    }

    /// Runs `cmd` before anything still queued.
    pub(super) fn push_front(&mut self, cmd: AcpCommand) {
        self.backlog.push_front(cmd);
    }
}

/// A prompt was sent: nothing of the last turn is still open.
pub(super) fn begin_turn(
    ctx: &AppContext,
    thread_id: &str,
    current_segment: &CurrentSegment,
    mapper: &SharedMapper,
    prompt_for: PromptFor,
) {
    *current_segment.lock().unwrap() = None;
    mapper.lock().unwrap().start_turn();
    match prompt_for {
        PromptFor::QueuedMessage => crate::thread::turn_started(ctx, thread_id, false),
        PromptFor::Other => crate::thread::turn_started_ahead(ctx, thread_id),
    }
}

/// How a prompt turn ended.
pub(super) enum TurnEnd {
    Completed,
    Cancelled,
    Failed(agent_client_protocol::Error),
}

/// The bookkeeping every ended turn gets, whichever protocol version ran it:
/// the open run closed and saved, the rate limit it hit or is free of, the
/// thread's followers, the waiting sub-agent call (`done_tx`), the board and
/// notifications.
pub(super) fn end_turn(
    ctx: &AppContext,
    thread_id: &str,
    current_segment: &CurrentSegment,
    end: TurnEnd,
    done_tx: Option<oneshot::Sender<Result<(), String>>>,
) {
    set_prompt_cancel(ctx, thread_id, None);
    cancel_questions(ctx, thread_id);
    // Whatever run was still open (reply or thinking) is done now that the
    // turn has ended — close it out so its bookkeeping (see `close_segment`)
    // isn't lost.
    close_segment(ctx, thread_id, current_segment);
    let ended = |outcome, error| crate::thread::turn_ended(ctx, thread_id, outcome, error);
    let outcome = match end {
        TurnEnd::Completed | TurnEnd::Cancelled => {
            super::rate_limit::on_turn_completed(ctx, thread_id);
            let (outcome, notified) = if matches!(end, TurnEnd::Cancelled) {
                (wire::TurnOutcome::Stopped, TurnOutcome::Cancelled)
            } else {
                (wire::TurnOutcome::Done, TurnOutcome::Completed)
            };
            ended(outcome, None);
            if let Some(tx) = done_tx {
                let _ = tx.send(Ok(()));
            }
            notified
        }
        TurnEnd::Failed(e) => {
            let message = format_acp_error(&e);
            let hit_limit = super::rate_limit::on_prompt_error(ctx, thread_id, &e);
            emit_acp_debug(
                ctx,
                thread_id,
                MessageDirection::Received,
                "session/prompt/error",
                json!({ "message": message }),
            );
            // A usage limit has its own banner (with the reset time and
            // resume), so there's no error to show as well.
            let error = (!hit_limit).then(|| message.clone());
            ended(wire::TurnOutcome::Failed, error);
            let limit = crate::db::get_pending_rate_limit(&ctx.state.db, thread_id);
            if let Some(tx) = done_tx {
                let _ = tx.send(Err(message.clone()));
            }
            match limit {
                Some(limit) => TurnOutcome::RateLimited {
                    reset_at_ms: limit.reset_at_ms,
                },
                None => TurnOutcome::Failed(message),
            }
        }
    };
    // After `close_segment` has saved the reply, which the board's
    // turn-ended update quotes.
    let continues = crate::board::messaging::on_turn_end(ctx, thread_id);
    crate::notifications::on_turn_end(ctx, thread_id, outcome, continues);
}

/// One `session/set_config_option` round trip, as each protocol version's
/// connection sends it: the config id and value in, the response (for the
/// ACP Events tab) and the agent's complete new option list out.
pub(super) type SetConfigResult =
    Result<(serde_json::Value, Vec<ConfigOption>), agent_client_protocol::Error>;

/// Sets config options one by one: `(kind, value, report_missing)`, the
/// option found by kind in the connection's cached snapshot. With
/// `report_missing` (the user picked it just now) a kind the agent doesn't
/// expose is an error; without (remembered picks), a kind it doesn't expose,
/// a value it no longer offers or one already current is skipped quietly.
/// Each response's option list replaces the cached one.
pub(super) async fn apply_configs<F, Fut>(
    ctx: &AppContext,
    thread_id: &str,
    configs: Vec<(ConfigKind, String, bool)>,
    mut send: F,
) where
    F: FnMut(String, String) -> Fut,
    Fut: std::future::Future<Output = SetConfigResult>,
{
    for (kind, value, report_missing) in configs {
        let cached = cached_option(ctx, thread_id, kind);
        if !report_missing {
            match &cached {
                Some(option) if option.offers(&value) && option.current_value != value => {}
                _ => continue,
            }
        }
        emit_acp_debug(
            ctx,
            thread_id,
            MessageDirection::Sent,
            kind.debug_method(),
            json!({ "value": value }),
        );
        let Some(option) = cached else {
            let kind = kind.label();
            let error = format!("This ACP agent doesn't expose a {kind} to select.");
            live::notice(&ctx.state, thread_id, error);
            continue;
        };
        match send(option.id, value).await {
            Ok((debug, options)) => {
                emit_acp_debug(
                    ctx,
                    thread_id,
                    MessageDirection::Received,
                    &format!("{}/response", kind.debug_method()),
                    debug,
                );
                // The full option list: a changed model can change what
                // effort levels are offered too.
                cache_acp_config(ctx, thread_id, |s| apply_config_options(s, &options));
            }
            Err(e) => {
                emit_acp_debug(
                    ctx,
                    thread_id,
                    MessageDirection::Received,
                    &format!("{}/error", kind.debug_method()),
                    json!({ "message": format_acp_error(&e) }),
                );
                let error = format!("Failed to set {}: {}", kind.label(), format_acp_error(&e));
                live::notice(&ctx.state, thread_id, error);
            }
        }
    }
}

/// Whether the thread's last turn before this connection opened ran on
/// another agent: this agent's saved session (if any) doesn't have it, so
/// resuming it would lose those turns. It starts a new session instead,
/// seeded with the whole thread where the agent takes that
/// (`thread::agent_switch`).
pub(super) fn ran_elsewhere_since(conn: &Connection) -> bool {
    let state = &conn.ctx.state;
    let mine = state
        .backends
        .lock()
        .unwrap()
        .backends
        .iter()
        .find(|b| match &b.kind {
            crate::backend::registry::BackendKind::Acp { launch_command } => {
                launch_command.trim() == conn.launch_command.trim()
            }
            _ => false,
        })
        .map(|b| b.id.clone());
    let Some(mine) = mine else { return false };
    let before = conn.history_end.map(|id| id + 1);
    db::last_turn(&state.db, &conn.thread_id, before)
        .and_then(|t| t.backend_id)
        .is_some_and(|last| last != mine)
}

/// Whether `thread_id`'s live connection runs `launch_command` and seeded
/// its new session with the thread's earlier history.
pub(super) fn seeded(ctx: &AppContext, thread_id: &str, launch_command: &str) -> bool {
    ctx.state
        .acp_sessions
        .lock()
        .unwrap()
        .get(thread_id)
        .is_some_and(|s| s.seeded && s.launch_command.trim() == launch_command.trim())
}

/// `acp::model_name`.
pub(super) fn model_name(
    ctx: &AppContext,
    thread_id: &str,
    launch_command: &str,
    value: &str,
) -> Option<String> {
    let same = ctx
        .state
        .acp_sessions
        .lock()
        .unwrap()
        .get(thread_id)
        .is_some_and(|s| s.launch_command.trim() == launch_command.trim());
    if !same {
        return None;
    }
    let option = cached_option(ctx, thread_id, ConfigKind::Model)?;
    option
        .choices
        .into_iter()
        .find(|(v, _, _)| v == value)
        .map(|(_, name, _)| name)
}

/// What the end of a turn knows about its model, from the connection's
/// model option: the pick's name, the concrete model it stands for, and the
/// model that `replied` (the agent's records, else the option's
/// `effectiveModel`) with its name when the agent lists it.
pub(super) fn turn_models(
    ctx: &AppContext,
    thread_id: &str,
    backend_id: Option<&str>,
    replied: super::ledger::Replied,
) -> crate::db::TurnModels {
    let agent_label = backend_id.map(|id| crate::thread::agent_switch::agent_label(&ctx.state, id));
    let super::ledger::Replied {
        model: replied,
        name: replied_name,
        provider: replied_provider,
        effort: replied_effort,
        auto: replied_auto,
    } = replied;
    let Some(option) = cached_option(ctx, thread_id, ConfigKind::Model) else {
        return crate::db::TurnModels {
            agent_label,
            replied_model: replied,
            replied_label: replied_name,
            replied_provider,
            replied_effort,
            replied_auto,
            ..Default::default()
        };
    };
    let name_of = |value: &str| {
        option
            .choices
            .iter()
            .find(|(v, _, _)| v == value)
            .map(|(_, name, _)| name.clone())
    };
    let resolved_of = |value: &str| {
        option
            .resolved
            .iter()
            .find(|(v, _)| v == value)
            .map(|(_, r)| r.clone())
    };
    let replied = replied.or_else(|| option.effective.clone());
    // The agent's own name for it, else a choice that is that model. Never
    // a choice that only stands for it: "Default (recommended)" names the
    // pick, not the model.
    let replied_label = replied_name.or_else(|| replied.as_deref().and_then(name_of));
    crate::db::TurnModels {
        agent_label,
        model_label: name_of(&option.current_value),
        selected_model: resolved_of(&option.current_value),
        replied_model: replied,
        replied_label,
        replied_provider,
        replied_effort,
        // A pick that lets the agent choose (Claude's Default) chose it.
        replied_auto: replied_auto || option.picks_model.contains(&option.current_value),
    }
}

/// `kind`'s option in the connection's cached snapshot, read back from its
/// picker payload (`model_options_payload`).
fn cached_option(ctx: &AppContext, thread_id: &str, kind: ConfigKind) -> Option<ConfigOption> {
    let state = &ctx.state;
    let sessions = state.acp_sessions.lock().unwrap();
    let session = sessions.get(thread_id)?;
    let payload = match kind {
        ConfigKind::Model => session.model_options.as_ref(),
        ConfigKind::Effort => session.effort_options.as_ref(),
        ConfigKind::Mode => session.mode_options.as_ref(),
    }?;
    Some(ConfigOption {
        id: payload["id"].as_str()?.to_string(),
        name: payload["name"].as_str().unwrap_or_default().to_string(),
        category: kind.category(),
        current_value: payload["currentValue"]
            .as_str()
            .unwrap_or_default()
            .to_string(),
        choices: payload["options"]
            .as_array()
            .map(|opts| {
                opts.iter()
                    .filter_map(|o| {
                        Some((
                            o["value"].as_str()?.to_string(),
                            o["name"].as_str().unwrap_or_default().to_string(),
                            o["description"].as_str().map(str::to_string),
                        ))
                    })
                    .collect()
            })
            .unwrap_or_default(),
        resolved: payload["options"]
            .as_array()
            .map(|opts| {
                opts.iter()
                    .filter_map(|o| {
                        Some((
                            o["value"].as_str()?.to_string(),
                            o["resolvedModel"].as_str()?.to_string(),
                        ))
                    })
                    .collect()
            })
            .unwrap_or_default(),
        effective: payload["effectiveModel"].as_str().map(str::to_string),
        picks_model: payload["options"]
            .as_array()
            .map(|opts| {
                opts.iter()
                    .filter(|o| o["picksModel"].as_bool() == Some(true))
                    .filter_map(|o| o["value"].as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default(),
    })
}

/// What `run_acp_session` hands each protocol version's driver.
pub(super) struct Connection {
    pub ctx: AppContext,
    pub thread_id: String,
    pub launch_command: String,
    pub cwd: std::path::PathBuf,
    pub had_history: bool,
    /// The thread's last message when the connection opened (before the
    /// one it was opened to send): the end of the history it may seed a
    /// new session with.
    pub history_end: Option<i64>,
}

/// The end of session setup that both versions share: the history banner
/// and the first `ready` snapshot with the agent's options.
pub(super) fn publish_ready(
    conn: &Connection,
    history_truncated: bool,
    options: &[ConfigOption],
    commands: Option<serde_json::Value>,
    images: bool,
) {
    let (ctx, thread_id) = (&conn.ctx, conn.thread_id.as_str());
    // On every connect, true or false, so switching back to an agent that
    // *can* resume natively clears a stale banner left over from an earlier
    // switch to one that couldn't.
    live::history_hidden(&ctx.state, thread_id, history_truncated);
    // The model, effort levels and modes this agent offers, if it exposes
    // them as config options (many don't — the thread toolbar then shows nothing
    // to pick, or Ask/Bypass for the mode). Published together with `ready`
    // so the frontend sees the connection come up in one snapshot.
    cache_acp_config(ctx, thread_id, |s| {
        apply_config_options(s, options);
        if let Some(commands) = commands {
            s.available_commands = Some(commands);
        }
        s.images = images;
        s.ready = true;
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::thread_context::{BackendKind, ThreadKind};

    fn background(id: &str) -> BackgroundResult {
        BackgroundResult {
            tool: "terminal_exited",
            arguments: json!({ "id": id }),
            header: format!("[{id} ended]"),
            result: format!("{id} output"),
        }
    }

    fn prompt(text: &str) -> AcpCommand {
        AcpCommand::Prompt(text.into(), vec![], vec![], vec![], None, PromptFor::Other)
    }

    #[tokio::test]
    async fn background_results_waiting_together_go_as_one_prompt() {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let mut commands = Commands::new(&mut rx);
        let _ = tx.send(AcpCommand::Background(background("t1")));
        let _ = tx.send(prompt("typed"));
        let _ = tx.send(AcpCommand::Background(background("t2")));
        let _ = tx.send(AcpCommand::Background(background("t3")));

        let Some(AcpCommand::Background(first)) = commands.next().await else {
            panic!("expected the first result");
        };
        let results = commands.take_background(first);
        assert_eq!(
            background_prompt(&results),
            "[t1 ended]\n\nt1 output\n\n[t2 ended]\n\nt2 output\n\n[t3 ended]\n\nt3 output"
        );

        // The message typed meanwhile is still next, and a later result
        // starts afresh.
        let _ = tx.send(AcpCommand::Background(background("t4")));
        assert!(matches!(
            commands.next().await,
            Some(AcpCommand::Prompt(text, ..)) if text == "typed"
        ));
        let Some(AcpCommand::Background(next)) = commands.next().await else {
            panic!("expected the later result");
        };
        assert_eq!(commands.take_background(next).len(), 1);
    }

    /// The agent has turns of its own, and ones for background results, which
    /// can start while a queued message still waits for it.
    #[tokio::test]
    async fn only_a_queued_messages_own_turn_lets_the_next_one_go() {
        let t = crate::app_context::tests::test_context();
        let (ctx, state) = (&t.ctx, &t.ctx.state);
        // For another agent each, so that each goes by itself.
        for (agent, text) in [("claude", "one"), ("copilot", "two"), ("claude", "three")] {
            crate::thread::queue::tests::queue_for(state, "t1", agent, text);
        }
        let waiting = || {
            let queue = db::list_queued_messages(&state.db, "t1").into_iter();
            queue.map(|message| message.text).collect::<Vec<_>>()
        };
        let turn = |prompt_for| {
            let (segment, mapper) = (CurrentSegment::default(), SharedMapper::default());
            begin_turn(ctx, "t1", &segment, &mapper, prompt_for);
            end_turn(ctx, "t1", &segment, TurnEnd::Completed, None);
        };
        // The turn they were queued behind ends: "one" is on its way. It's
        // never awaited, so it doesn't get further here.
        assert!(crate::thread::queue::on_turn_end(ctx, "t1"));
        // The agent has a background result to react to first.
        turn(PromptFor::Other);
        assert_eq!(waiting(), ["two", "three"]);
        // "one"'s turn.
        turn(PromptFor::QueuedMessage);
        assert_eq!(waiting(), ["three"]);
    }

    #[tokio::test]
    async fn a_usage_limit_holds_the_queue_until_the_resume_goes_well() {
        let t = crate::app_context::tests::test_context();
        let (ctx, state) = (&t.ctx, &t.ctx.state);
        let mut sent = super::super::rate_limit::tests::connected(state, "t1");
        for (agent, text) in [("claude", "one"), ("copilot", "two")] {
            crate::thread::queue::tests::queue_for(state, "t1", agent, text);
        }
        let waiting = || {
            let queue = db::list_queued_messages(&state.db, "t1").into_iter();
            queue.map(|message| message.text).collect::<Vec<_>>()
        };
        let turn = |prompt_for, end| {
            let (segment, mapper) = (CurrentSegment::default(), SharedMapper::default());
            begin_turn(ctx, "t1", &segment, &mapper, prompt_for);
            end_turn(ctx, "t1", &segment, end, None);
        };
        // A limit that has reset already.
        let limit = agent_client_protocol::Error::new(-32003, "Limit reached")
            .data(json!({ "resetsAt": "2000-01-01T00:00:00Z" }));
        turn(PromptFor::QueuedMessage, TurnEnd::Failed(limit));
        assert_eq!(waiting(), ["one", "two"]);
        // The resume, which is on unless the user turned it off, is still due.
        super::super::rate_limit::try_fire(ctx, "t1");
        let resume = sent.try_recv().ok();
        assert!(matches!(
            resume,
            Some(AcpCommand::Prompt(.., PromptFor::Other))
        ));
        turn(PromptFor::Other, TurnEnd::Completed);
        assert_eq!(waiting(), ["two"]);
    }

    fn task_thread() -> ThreadContext {
        ThreadContext {
            kind: ThreadKind::Task {
                name: "Task 7".into(),
                title: "Add dark mode".into(),
                started_by_project: false,
            },
            backend: BackendKind::Acp,
            project_name: "demo".into(),
            project_root: "/p/demo".into(),
            in_worktree: true,
            elsewhere: false,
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
    fn connection(thread: &ThreadContext, prompts: &[&str]) -> Vec<Vec<String>> {
        let mut first = FirstPromptContext::new(thread);
        prompts
            .iter()
            .map(|p| {
                texts(&prompt_blocks(
                    first.take(),
                    p.to_string(),
                    &[],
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
        let thread = task_thread();
        let block = guidance::first_prompt_block(&thread);
        // A `session/new` connection, then a later `session/load` one: each
        // starts with its own `FirstPromptContext`.
        for _ in ["new", "resumed"] {
            let sent = connection(&thread, &["Work on Task 7", "and again", "once more"]);
            assert_eq!(sent[0], vec!["Work on Task 7".to_string(), block.clone()]);
            assert!(sent[0][1].contains("This is the thread of Task 7, *Add dark mode*"));
            assert_eq!(sent[1], vec!["and again".to_string()]);
            assert_eq!(sent[2], vec!["once more".to_string()]);
        }
    }

    #[test]
    fn character_note_goes_first_and_on_change_only() {
        let mut ctx = CharacterPromptContext::new();
        let first = ctx.take(None).unwrap();
        assert!(first.contains("no character theme selected"));
        assert!(first.contains("not from the user"));
        assert_eq!(ctx.take(None), None);
        assert!(ctx
            .take(Some(Character::Kuromi))
            .unwrap()
            .contains("Kuromi"));
        assert_eq!(ctx.take(Some(Character::Kuromi)), None);
        assert!(ctx
            .take(None)
            .unwrap()
            .contains("Disregard any earlier AI Leash character-theme guidance"));

        let mut in_system = CharacterPromptContext::already_sent(Some(Character::MyMelody));
        assert_eq!(in_system.take(Some(Character::MyMelody)), None);
        assert!(in_system.take(Some(Character::Keroppi)).is_some());
    }

    #[test]
    fn prompt_context_joins_both_blocks() {
        assert_eq!(join_prompt_context(None, None), None);
        assert_eq!(
            join_prompt_context(Some("a".into()), Some("b".into())).as_deref(),
            Some("a\n\nb")
        );
        assert_eq!(
            join_prompt_context(None, Some("b".into())).as_deref(),
            Some("b")
        );
    }

    #[test]
    fn a_resumed_session_gets_the_context_as_it_is_now() {
        let mut thread = task_thread();
        let before = connection(&thread, &["hi"]);
        if let ThreadKind::Task { title, .. } = &mut thread.kind {
            *title = "Add a dark theme".into();
        }
        let after = connection(&thread, &["hi"]);
        assert!(before[0][1].contains("*Add dark mode*"));
        assert!(after[0][1].contains("*Add a dark theme*"));
    }

    #[test]
    fn an_attachments_only_message_sends_no_empty_text_block() {
        let root =
            crate::test_support::scratch_dir().join(format!("al-pb-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let a = crate::attachments::stage_bytes(&root, "notes.md", b"# hi".to_vec()).unwrap();
        let caps = PromptCaps {
            image: true,
            embedded_context: true,
        };
        let blocks = prompt_blocks(None, String::new(), &[], &[], &[a], caps);
        assert_eq!(blocks.len(), 1);
        assert!(matches!(blocks[0], ContentBlock::Resource(_)));
        // Nothing to send but the (empty) text: it still goes.
        let blocks = prompt_blocks(None, String::new(), &[], &[], &[], caps);
        assert!(matches!(blocks[..], [ContentBlock::Text(_)]));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn thread_mentions_go_as_text_blocks_after_the_context() {
        let caps = PromptCaps {
            image: true,
            embedded_context: true,
        };
        let refs = [
            "<thread-mention handle=\"a\">…".to_string(),
            "b".to_string(),
        ];
        let blocks = prompt_blocks(
            Some("context".into()),
            "see @thread:a and @thread:b".into(),
            &refs,
            &[],
            &[],
            caps,
        );
        assert_eq!(
            texts(&blocks),
            vec![
                "see @thread:a and @thread:b".to_string(),
                "context".to_string(),
                refs[0].clone(),
                refs[1].clone(),
            ]
        );
    }
}
