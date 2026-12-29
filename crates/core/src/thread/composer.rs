//! The message box of a thread: the topic `composer`, what's sent from there,
//! and what else is done to the thread that isn't about its row
//! (`actions.rs`). `queue.rs` has the messages that wait, `start.rs` a new
//! thread's first.
//!
//! Nobody has to say who answers: it's what's picked for the thread
//! (`selection.rs`). A thread may never have been opened in this run of the
//! app, so whatever its next turn needs is seen to here.

use super::actions::{gone, save_pick, thread_with, whole_pick, WRITABLE};
use super::selection::{self, Selection};
use super::{list, queue};
use crate::acp::AcpSessionOptions;
use crate::app_context::AppContext;
use crate::attachments;
use crate::backend::registry::{self, BackendConfig, BackendKind};
use crate::backend::{offers, Backend};
use crate::board::{self, messaging};
use crate::checkouts;
use crate::db::{self, NewQueuedMessage, SavedComment, ThreadSummary};
use crate::host::paging::{cut_written, MAX_BYTES};
use crate::host::{blocking, Answer, Caller, Follow, Handle, Join};
use crate::review;
use crate::state::{AcpAgentCatalogEntry, AppState};
use crate::tools::{self, PermissionLevel};
use ai_leash_protocol::agents::Choices;
use ai_leash_protocol::composer::*;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::transcript::ThreadParams;
use serde::Deserialize;
use serde_json::Value;
use std::sync::Arc;

// ---- Who answers ------------------------------------------------------------

/// What's picked for a thread, with what's known of the agent that is.
pub(super) struct Picked {
    pub selection: Selection,
    /// `None`: it was deleted.
    agent: Option<BackendConfig>,
    /// Why the agent can't answer, whatever is picked besides.
    refusal: Option<String>,
    /// What its running session offers, if the thread has one with this agent.
    live: Option<AcpSessionOptions>,
    /// What the agent offered when it was last asked.
    known: Option<AcpAgentCatalogEntry>,
}

impl Picked {
    fn of(ctx: &AppContext, row: &ThreadSummary) -> Self {
        Self::new(ctx, selection::of_row(&ctx.state, row), Some(&row.id))
    }

    /// Without `thread_id` for a thread there isn't yet: nothing runs for it.
    pub fn new(ctx: &AppContext, mut selection: Selection, thread_id: Option<&str>) -> Self {
        let state = &ctx.state;
        let (agent, refusal) = {
            let registry = state.backends.lock().unwrap();
            let agent = registry.get(&selection.agent).cloned();
            (agent, registry.refusal(&selection.agent))
        };
        if let Some(agent) = &agent {
            offers::want(ctx, agent);
            if selection.model.is_empty() {
                // None was ever used on it.
                let listed = offers::models(state, agent).unwrap_or_default();
                let first = listed.into_iter().next();
                selection.model = first.map(|model| model.name).unwrap_or_default();
            }
        }
        let launch = agent.as_ref().and_then(launch_command);
        let live = thread_id.map(|id| crate::acp::session_options(state, id));
        let live = live.filter(|o| launch.is_some() && o.launch_command.as_deref() == launch);
        let catalog = state.acp_agent_catalog.lock().unwrap();
        let known = catalog.iter().find(|e| e.id == selection.agent).cloned();
        Self {
            selection,
            refusal,
            live,
            known,
            agent,
        }
    }

    fn is_native(&self) -> bool {
        let agent = self.agent.as_ref();
        agent.is_some_and(|agent| launch_command(agent).is_none())
    }

    fn is_external(&self) -> bool {
        self.agent.is_some() && !self.is_native()
    }

    fn name(&self) -> &str {
        let label = self.agent.as_ref().map(|agent| agent.label.as_str());
        label.unwrap_or(&self.selection.agent)
    }

    /// One of the agent's options, as it is or was last known.
    fn option(
        &self,
        live: fn(&AcpSessionOptions) -> &Option<Value>,
        known: fn(&AcpAgentCatalogEntry) -> &Option<Value>,
    ) -> Option<Choices> {
        let live = self.live.as_ref().and_then(|o| live(o).as_ref());
        let option = live.or_else(|| self.known.as_ref().and_then(|e| known(e).as_ref()));
        option.map(offers::choices)
    }

    fn mode(&self) -> Option<Choices> {
        self.option(|o| &o.mode, |e| &e.mode_options)
    }

    fn effort(&self) -> Option<Choices> {
        if self.is_native() {
            return Some(offers::own_efforts());
        }
        self.option(|o| &o.effort, |e| &e.effort_options)
    }

    /// The models of the app's own agent, if its server told.
    fn listed(&self, state: &AppState) -> Vec<crate::provider::ModelSummary> {
        let agent = self.agent.as_ref().filter(|_| self.is_native());
        let listed = agent.and_then(|agent| offers::models(state, agent));
        listed.unwrap_or_default()
    }

    /// Why nothing can be sent, if so.
    pub fn blocked(&self, state: &AppState) -> Option<String> {
        if self.refusal.is_some() {
            return self.refusal.clone();
        }
        let model = &self.selection.model;
        if model.is_empty() {
            let unpicked = "Pick a model first.";
            return self.is_native().then(|| unpicked.to_string());
        }
        // Only what a running agent says counts: the last list can be old.
        let live = self.live.as_ref().filter(|o| o.ready);
        let offered: Vec<String> = match live.and_then(|o| o.model.as_ref()) {
            Some(option) => {
                let options = offers::choices(option).options.into_iter();
                options.map(|choice| choice.value).collect()
            }
            None => {
                let listed = self.listed(state).into_iter();
                listed.map(|model| model.name).collect()
            }
        };
        let is_gone = !offered.is_empty() && !offered.contains(model);
        is_gone.then(|| {
            let name = self.name();
            format!("{model} is no longer offered by {name}. Pick another model.")
        })
    }

    /// Has the thread's level be the one that's picked. With modes of the
    /// agent's own in charge, ours mustn't answer for the user.
    fn apply_level(&self, state: &AppState, thread_id: &str) {
        let level = match self.mode() {
            Some(_) => PermissionLevel::AskFirst,
            None => self.selection.level,
        };
        tools::set_level(state, thread_id, level);
    }

    fn backend(&self, state: &AppState) -> Answer<Arc<dyn Backend>> {
        let Selection {
            agent,
            model,
            effort,
            mode,
            ..
        } = &self.selection;
        let backend = registry::resolve(state, agent, model, effort.as_deref(), mode.as_deref());
        backend.map_err(HostError::from)
    }

    pub fn options(&self, state: &AppState) -> ComposerOptions {
        let selection = &self.selection;
        let listed = self.listed(state);
        let native = listed.iter().find(|model| model.name == selection.model);
        let offered = self.option(|o| &o.model, |e| &e.model_options);
        let offered = offered.unwrap_or_default();
        let model = Some(selection.model.clone()).filter(|model| !model.is_empty());
        let model = model.or(offered.value);
        let named = |value: &String| {
            let mut options = offered.options.iter();
            options.find(|choice| choice.value == *value)
        };
        let named = model.as_ref().and_then(named);
        let named = named.map(|choice| choice.name.clone());
        // One that the agent doesn't have isn't what it does.
        let picked = |choices: Option<Choices>, picked: &Option<String>| {
            let mut choices = choices?;
            if let Some(picked) = picked {
                if choices.options.iter().any(|choice| choice.value == *picked) {
                    choices.value = Some(picked.clone());
                }
            }
            Some(choices)
        };
        let mode = picked(self.mode(), &selection.mode);
        let agent = self.agent.as_ref();
        let live = self.live.as_ref();
        let has_none = agent.filter(|_| self.is_native() && selection.model.is_empty());
        ComposerOptions {
            agent: AgentRef {
                id: selection.agent.clone(),
                name: self.name().to_string(),
                is_external: self.is_external(),
            },
            blocked: self.blocked(state),
            model_name: named.or_else(|| native.map(|model| model.name.clone())),
            model,
            context_length: agent
                .and_then(|agent| agent.native_settings.context_size)
                .filter(|_| self.is_native())
                .map(u64::from)
                .or_else(|| native?.context_length),
            effort: picked(self.effort(), &selection.effort),
            permission: match mode {
                Some(_) => None,
                None => Some(list::permission(selection.level)),
            },
            mode,
            commands: match self.is_external() {
                false => Some(Vec::new()),
                true => live.and_then(|o| o.commands.as_ref()).map(commands),
            },
            can_retry: self.is_native(),
            can_compact: self.is_native(),
            refuses_images: live.is_some_and(|o| o.ready && !o.images),
            is_loading: live.is_some_and(|o| !o.ready)
                || has_none.is_some_and(|agent| offers::is_loading(state, agent)),
        }
    }
}

fn launch_command(agent: &BackendConfig) -> Option<&str> {
    match &agent.kind {
        BackendKind::Acp { launch_command } => Some(launch_command),
        _ => None,
    }
}

/// `AcpSessionOptions::commands`.
fn commands(commands: &Value) -> Vec<SlashCommand> {
    #[derive(Deserialize)]
    struct Command {
        name: String,
        description: Option<String>,
        hint: Option<String>,
    }
    let commands = commands.as_array().into_iter().flatten();
    let commands = commands.filter_map(|command| Command::deserialize(command).ok());
    let commands = commands.map(|command| SlashCommand {
        name: command.name,
        description: command.description.unwrap_or_default(),
        hint: command.hint,
    });
    commands.collect()
}

// ---- What changes -----------------------------------------------------------

fn options_changed(ctx: &AppContext, thread_id: &str) {
    let state = &ctx.state;
    if !state.topics.is_followed::<ComposerTopic>(thread_id) {
        return;
    }
    // Held while reading, so that older options can't follow newer ones.
    let _telling = state.composers_told.lock().unwrap();
    if let Some(row) = db::get_thread(&state.db, thread_id) {
        let options = Box::new(Picked::of(ctx, &row).options(state));
        let event = ComposerEvent::Options { options };
        state.topics.tell::<ComposerTopic>(thread_id, event);
    }
}

/// Something that any thread's options come from is different: the agents, what
/// they offer, or what threads start with.
pub(crate) fn all_changed(ctx: &AppContext) {
    let topics = &ctx.state.topics;
    for thread_id in topics.streams::<ComposerTopic>() {
        match thread_id.as_str() {
            // Each new thread has picks of its own.
            "" => topics.start_over::<ComposerTopic>(""),
            id => options_changed(ctx, id),
        }
    }
}

/// `thread_id`'s session with its agent began, ended or offers something else,
/// or the agent itself picked something.
pub(crate) fn session_changed(ctx: &AppContext, thread_id: &str) {
    enforce_level(ctx, thread_id);
    options_changed(ctx, thread_id);
}

/// Has a thread's turns run with the level that's picked for it: levels are
/// only in memory. A sub-agent got its own when it was started.
pub(crate) fn enforce_level(ctx: &AppContext, thread_id: &str) {
    let row = db::get_thread(ctx.db(), thread_id);
    let row = row.filter(|row| row.role.as_deref() != Some("sub-agent"));
    if let Some(row) = row {
        Picked::of(ctx, &row).apply_level(&ctx.state, thread_id);
    }
}

/// Something else was picked than `before`: an agent that runs hears what.
pub(super) fn picked_anew(ctx: &AppContext, thread_id: &str, before: &Selection) {
    let state = &ctx.state;
    let Some(row) = db::get_thread(&state.db, thread_id) else {
        return;
    };
    let picked = Picked::of(ctx, &row);
    picked.apply_level(state, thread_id);
    let now = &picked.selection;
    if now.agent != before.agent {
        // Only the one somebody is about to write to. It starts with its picks.
        let is_open = state.topics.is_followed::<ComposerTopic>(thread_id);
        if is_open && picked.is_external() {
            if let Ok(backend) = picked.backend(state) {
                backend.warm(ctx, thread_id);
            }
        }
    } else if picked.live.is_some() {
        crate::acp::apply_picks(ctx, thread_id, before, now);
    }
    options_changed(ctx, thread_id);
}

/// The queue as `caller` gets it. For a phone it's one message, however long
/// the texts are.
fn queue_for(caller: &Caller, mut queue: Vec<QueuedMessage>) -> Vec<QueuedMessage> {
    if *caller == Caller::Window {
        return queue;
    }
    let longest = MAX_BYTES / queue.len().max(1);
    for message in &mut queue {
        message.is_cut = cut_written(&mut message.text, longest);
    }
    queue
}

impl Follow for ComposerTopic {
    fn stream(params: &ComposerParams) -> String {
        params.thread_id.clone().unwrap_or_default()
    }

    async fn state(ctx: &AppContext, caller: &Caller, p: &ComposerParams) -> Answer<ComposerState> {
        let (ctx, caller, p) = (ctx.clone(), caller.clone(), p.clone());
        blocking(move || {
            let state = &ctx.state;
            let Some(id) = p.thread_id else {
                let pick = p.pick.unwrap_or_default();
                let selection = match p.task {
                    Some(task) => board::selection(state, pick, task)?,
                    None => selection::for_new(state, p.project_id.as_deref(), pick),
                };
                return Ok(ComposerState {
                    options: Picked::new(&ctx, selection, None).options(state),
                    queue: Vec::new(),
                });
            };
            let row = writable(state, &id)?;
            Ok(ComposerState {
                options: Picked::of(&ctx, &row).options(state),
                queue: queue_for(&caller, queue::list(state, &id)),
            })
        })
        .await
    }

    fn join(waiting: &mut ComposerEvent, next: ComposerEvent) -> Join<ComposerEvent> {
        use ComposerEvent::{Options, Queue};
        match (&waiting, &next) {
            (Options { .. }, Options { .. }) | (Queue { .. }, Queue { .. }) => {
                *waiting = next;
                Join::Joined
            }
            _ => Join::Unrelated(next),
        }
    }

    fn told_to(caller: &Caller, event: ComposerEvent) -> Option<ComposerEvent> {
        Some(match event {
            ComposerEvent::Queue { queue } => ComposerEvent::Queue {
                queue: queue_for(caller, queue),
            },
            event => event,
        })
    }
}

// ---- What's done there ------------------------------------------------------

fn writable(state: &AppState, thread_id: &str) -> Answer<ThreadSummary> {
    let refusal = "Only its thread can write to a sub-agent.";
    thread_with(state, thread_id, WRITABLE, refusal)
}

/// Gets a thread ready for its agent to go on in, and says who that is.
fn ready(ctx: &AppContext, row: &ThreadSummary) -> Answer<Picked> {
    let picked = Picked::of(ctx, row);
    if let Some(why) = picked.blocked(&ctx.state) {
        return Err(why.into());
    }
    messaging::prepare(&ctx.state, &row.id)?;
    Ok(picked)
}

/// Claims an idle thread for something a turn mustn't come between.
fn claim(ctx: &AppContext, thread_id: &str) -> Answer<queue::Claim> {
    let busy = || HostError::from("That works once the agent has finished.".to_string());
    queue::Claim::of(ctx, thread_id).ok_or_else(busy)
}

pub(super) fn check_client_id(id: &str) -> Answer<()> {
    if uuid::Uuid::try_parse(id).is_ok() {
        return Ok(());
    }
    Err(HostError::invalid_params("A message's id is a UUID."))
}

pub(super) fn send(ctx: &AppContext, p: SendParams) -> Answer<()> {
    let state = &ctx.state;
    let row = writable(state, &p.thread_id)?;
    check_client_id(&p.client_id)?;
    if p.text.trim().is_empty() && p.attachments.is_empty() && p.comment_ids.is_empty() {
        return Err(HostError::invalid_params("There's nothing to send."));
    }
    // Whatever has changed since, it's on its way.
    if queue::has(state, &row.id, &p.client_id) {
        return Ok(());
    }
    let Selection {
        agent,
        model,
        effort,
        mode,
        ..
    } = {
        let picked = ready(ctx, &row)?.selection;
        // From its first message on it doesn't change with the settings.
        if row.backend.is_none() {
            let pick = picked.pick(list::pick(&row).permission);
            save_pick(ctx, whole_pick(&row.id, pick))?;
            list::changed(ctx, &row.id);
        }
        picked
    };
    let attachments = attachments::load_all(&attachments::root(&ctx.paths), &p.attachments)?;
    let send = |text: &str, comments: &[SavedComment]| {
        let message = NewQueuedMessage {
            client_id: Some(&p.client_id),
            text,
            attachments: &attachments,
            backend_id: &agent,
            model: &model,
            effort: effort.as_deref(),
            agent_mode: mode.as_deref(),
            comments,
        };
        queue::send(ctx, &row.id, message)
    };
    if p.comment_ids.is_empty() {
        return send(&p.text, &[]).map(drop);
    }
    loop {
        let (comments, text) = match review::written(state, &row.id, &p.comment_ids, &p.text) {
            Ok(written) => written,
            // This same message took them, asked for twice at once.
            Err(_) if queue::has(state, &row.id, &p.client_id) => return Ok(()),
            Err(why) => return Err(why),
        };
        if send(&text, &comments)? {
            review::changed(state, &row.id);
            return Ok(());
        }
        // One was changed, sent or deleted since it was written.
    }
}

fn retry(ctx: &AppContext, thread_id: &str) -> Answer<()> {
    let row = writable(&ctx.state, thread_id)?;
    let picked = ready(ctx, &row)?;
    if !picked.is_native() {
        return Err(format!("{} can't answer a message anew.", picked.name()).into());
    }
    let backend = picked.backend(&ctx.state)?;
    let claim = claim(ctx, thread_id)?;
    let ctx = ctx.clone();
    ctx.clone().spawn(async move {
        if let Err(why) = backend.retry(&ctx, &row.id).await {
            super::live::failed(&ctx.state, &row.id, why);
        }
        // Its turn took the claim over, unless there was none.
        drop(claim);
    });
    Ok(())
}

pub(super) async fn run_command(ctx: &AppContext, p: RunCommandParams) -> Answer<()> {
    let task_ctx = ctx.clone();
    let id = p.thread_id.clone();
    let claim = blocking(move || {
        writable(&task_ctx.state, &id)?;
        messaging::prepare(&task_ctx.state, &id)?;
        claim(&task_ctx, &id)
    });
    let claim = claim.await?;
    let ran = tools::shell_tools::run_user_command(ctx, &p.thread_id, &p.command).await;
    claim.end_and_go_on();
    ran?;
    Ok(())
}

async fn compact(ctx: &AppContext, thread_id: String) -> Answer<()> {
    let task_ctx = ctx.clone();
    let id = thread_id.clone();
    let ready = blocking(move || {
        let row = writable(&task_ctx.state, &id)?;
        let picked = ready(&task_ctx, &row)?;
        if !picked.is_native() {
            let elsewhere = format!("{} sums up its threads by itself.", picked.name());
            return Err(elsewhere.into());
        }
        Ok((picked.backend(&task_ctx.state)?, claim(&task_ctx, &id)?))
    });
    let (backend, claim) = ready.await?;
    let compacted = backend.compact(ctx, &thread_id).await;
    claim.end_and_go_on();
    compacted?;
    Ok(())
}

async fn clear(ctx: &AppContext, thread_id: String) -> Answer<()> {
    let ctx = ctx.clone();
    blocking(move || {
        let state = &ctx.state;
        let row = writable(state, &thread_id)?;
        let claim = claim(&ctx, &thread_id)?;
        let had_session = Picked::of(&ctx, &row).live.is_some();
        super::clear(&ctx, &thread_id);
        queue::changed(&ctx, &thread_id);
        // Whoever has it open would be without the agent's commands.
        let connected = had_session.then(|| connect(&ctx, &thread_id));
        claim.end_and_go_on();
        connected.unwrap_or(Ok(()))
    })
    .await
}

/// Has the thread's agent running, if it's one that can be.
pub(crate) fn connect(ctx: &AppContext, thread_id: &str) -> Answer<()> {
    let state = &ctx.state;
    let row = writable(state, thread_id)?;
    let picked = Picked::of(ctx, &row);
    if picked.is_native() {
        return Ok(());
    }
    let backend = picked.backend(state)?;
    messaging::prepare(state, thread_id)?;
    picked.apply_level(state, thread_id);
    backend.warm(ctx, thread_id);
    Ok(())
}

/// Something that's done to a thread at once, off the async runtime.
macro_rules! at_once {
    ($($method:ident($params:ty) = $work:expr;)*) => {$(
        impl Handle for $method {
            async fn handle(ctx: &AppContext, _: &Caller, p: $params) -> Answer<Empty> {
                let ctx = ctx.clone();
                let work: fn(&AppContext, $params) -> Answer<()> = $work;
                blocking(move || {
                    work(&ctx, p)?;
                    Ok(Empty {})
                })
                .await
            }
        }
    )*};
}

at_once! {
    ThreadsSend(SendParams) = send;
    ThreadsRetry(ThreadParams) = |ctx, p| retry(ctx, &p.thread_id);
    ThreadsConnect(ThreadParams) = |ctx, p| connect(ctx, &p.thread_id);
    // A sub-agent's too.
    ThreadsStop(ThreadParams) = |ctx, p| {
        db::get_thread(ctx.db(), &p.thread_id).ok_or_else(gone)?;
        super::stop(&ctx.state, &p.thread_id);
        Ok(())
    };
    QueueEdit(EditQueuedParams) = |ctx, p| {
        queue::edit(ctx, &p.thread_id, p.message_id, &p.text)
    };
    QueueRemove(QueuedMessageParams) = |ctx, p| {
        queue::remove(ctx, &p.thread_id, p.message_id)
    };
    QueueMove(MoveQueuedParams) = |ctx, p| {
        queue::move_to(ctx, &p.thread_id, p.message_id, p.index)
    };
    // It goes with the agent it was queued for, which needn't be today's.
    QueueSendNow(QueuedMessageParams) = |ctx, p| {
        writable(&ctx.state, &p.thread_id)?;
        messaging::prepare(&ctx.state, &p.thread_id)?;
        queue::send_now(ctx, &p.thread_id, p.message_id)
    };
}

impl Handle for ThreadsRunCommand {
    async fn handle(ctx: &AppContext, _: &Caller, p: RunCommandParams) -> Answer<Empty> {
        run_command(ctx, p).await?;
        Ok(Empty {})
    }
}

impl Handle for ThreadsCompact {
    async fn handle(ctx: &AppContext, _: &Caller, p: ThreadParams) -> Answer<Empty> {
        compact(ctx, p.thread_id).await?;
        Ok(Empty {})
    }
}

impl Handle for ThreadsClear {
    async fn handle(ctx: &AppContext, _: &Caller, p: ThreadParams) -> Answer<Empty> {
        clear(ctx, p.thread_id).await?;
        Ok(Empty {})
    }
}

impl Handle for ComposerMentionableFiles {
    async fn handle(
        ctx: &AppContext,
        _: &Caller,
        p: MentionableFilesParams,
    ) -> Answer<MentionableFiles> {
        let ctx = ctx.clone();
        blocking(move || {
            let checkout = checkouts::resolve(&ctx.state, &p.checkout)?;
            let found = crate::mentions::search(&checkout.cwd, &p.query);
            Ok(MentionableFiles { files: found })
        })
        .await
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::app_context::tests::{test_context, TestContext};
    use crate::backend::registry::NativeSettings;
    use crate::board::lifecycle;
    use crate::host::{answer, Connection};
    use crate::thread::{turn_ended, turn_started};
    use ai_leash_protocol::envelope::{ErrorCode, FromHost, Request, Subscribe};
    use ai_leash_protocol::host::Access;
    use ai_leash_protocol::threads::Permission;
    use ai_leash_protocol::transcript::TurnOutcome;
    use serde_json::json;
    use std::time::Duration;
    use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

    pub fn id() -> String {
        uuid::Uuid::new_v4().to_string()
    }

    pub async fn ask(t: &TestContext, method: &str, params: Value) -> Answer<Value> {
        let request = Request {
            id: "1".into(),
            method: method.into(),
            params,
        };
        answer(&t.ctx, &Caller::Window, request).await
    }

    fn agent(id: &str, kind: BackendKind) -> BackendConfig {
        BackendConfig {
            id: id.into(),
            label: id.to_uppercase(),
            enabled: true,
            native_settings: NativeSettings::default(),
            kind,
        }
    }

    /// `local` is the app's own, on a server that isn't there; `other` is a
    /// program that is never started here.
    pub fn agents(state: &AppState) {
        let local = BackendKind::Ollama {
            host: "127.0.0.1:1".into(),
            model: "qwen3".into(),
        };
        let other = BackendKind::Acp {
            launch_command: "other-acp".into(),
        };
        let mut registry = state.backends.lock().unwrap();
        registry.backends = vec![agent("local", local), agent("other", other)];
        registry.default_backend_id = "local".into();
        let option = |values: [&str; 2]| {
            let options = values.map(|v| json!({ "value": v, "name": v.to_uppercase() }));
            Some(json!({ "currentValue": values[0], "options": options }))
        };
        *state.acp_agent_catalog.lock().unwrap() = vec![AcpAgentCatalogEntry {
            id: "other".into(),
            label: "OTHER".into(),
            launch_command: "other-acp".into(),
            model_options: option(["big", "small"]),
            effort_options: option(["low", "high"]),
            mode_options: option(["ask", "plan"]),
            discovering: false,
        }];
    }

    async fn thread(t: &TestContext) -> String {
        agents(&t.ctx.state);
        let new = id();
        let params = json!({ "threadId": new });
        ask(t, "threads.start", params).await.unwrap();
        new
    }

    async fn state_of(t: &TestContext, params: Value) -> ComposerState {
        let params = serde_json::from_value(params).unwrap();
        let state = ComposerTopic::state(&t.ctx, &Caller::Window, &params).await;
        state.unwrap()
    }

    pub fn said(t: &TestContext, thread_id: &str) -> Vec<String> {
        let messages = db::load_messages(t.ctx.db(), thread_id).into_iter();
        let messages = messages.filter(|message| message.role == "user");
        messages.map(|message| message.content).collect()
    }

    /// Until `is_so`, which something in the background sees to.
    pub async fn wait_until(is_so: impl Fn() -> bool) {
        for _ in 0..500 {
            if is_so() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("it never came to that");
    }

    pub fn is_idle(t: &TestContext, thread_id: &str) -> bool {
        let gate = &t.ctx.state.message_queue;
        !crate::thread::is_generating(&t.ctx.state, thread_id) && !gate.has_any(thread_id)
    }

    type Heard = FromHost<ComposerState, ComposerEvent>;

    struct Follower {
        connection: Connection,
        messages: UnboundedReceiver<String>,
        taken: u64,
    }

    impl Follower {
        async fn new(t: &TestContext, caller: Caller, thread_id: &str) -> (Self, ComposerState) {
            let (send, messages) = unbounded_channel();
            let connection = Connection::new(&t.ctx, caller, move |message| {
                let _ = send.send(message);
            });
            connection.subscribe(Subscribe {
                id: "s1".into(),
                topic: "composer".into(),
                params: json!({ "threadId": thread_id }),
            });
            let mut follower = Self {
                connection,
                messages,
                taken: 0,
            };
            let FromHost::Event { state, .. } = follower.hear().await else {
                panic!("it isn't followed");
            };
            (follower, state.unwrap())
        }

        async fn hear(&mut self) -> Heard {
            let message = self.messages.recv().await.unwrap();
            self.taken += 1;
            self.connection.ack(self.taken);
            serde_json::from_str(&message).unwrap()
        }

        /// The next that `which` finds something in.
        async fn next<T>(&mut self, which: impl Fn(ComposerEvent) -> Option<T>) -> T {
            loop {
                let FromHost::Event { events, .. } = self.hear().await else {
                    continue;
                };
                let events = events.into_iter().flatten();
                if let Some(found) = events.filter_map(&which).last() {
                    return found;
                }
            }
        }

        async fn queue(&mut self) -> Vec<QueuedMessage> {
            let queue = |event| match event {
                ComposerEvent::Queue { queue } => Some(queue),
                _ => None,
            };
            self.next(queue).await
        }

        async fn options(&mut self) -> ComposerOptions {
            let options = |event| match event {
                ComposerEvent::Options { options } => Some(*options),
                _ => None,
            };
            self.next(options).await
        }
    }

    #[tokio::test]
    async fn a_message_asked_for_twice_is_sent_once() {
        let t = test_context();
        let thread = thread(&t).await;
        let message = json!({ "threadId": thread, "clientId": id(), "text": "Fix it" });
        for _ in 0..2 {
            ask(&t, "threads.send", message.clone()).await.unwrap();
        }
        wait_until(|| !said(&t, &thread).is_empty() && is_idle(&t, &thread)).await;
        ask(&t, "threads.send", message).await.unwrap();
        assert_eq!(said(&t, &thread), ["Fix it"]);
        assert!(queue::list(&t.ctx.state, &thread).is_empty());
        // From now on it's this agent's, whatever the settings say.
        let row = db::get_thread(t.ctx.db(), &thread).unwrap();
        let pick = list::pick(&row);
        assert_eq!(pick.agent.as_deref(), Some("local"));
        assert_eq!(pick.model.as_deref(), Some("qwen3"));
        assert_eq!(pick.permission, None);
    }

    #[tokio::test]
    async fn comments_go_with_the_first_message_they_are_in() {
        let t = test_context();
        let thread = thread(&t).await;
        let comment = db::SavedComment {
            id: id(),
            path: "/code/a.ts".into(),
            start_line: 1,
            end_line: 1,
            snippet: "one".into(),
            body: "Why?".into(),
            is_removed: false,
            created_at_ms: 1,
        };
        db::add_review_comment(t.ctx.db(), &thread, &comment).unwrap();
        let message = || {
            json!({
                "threadId": thread, "clientId": id(), "text": "Thanks",
                "commentIds": [comment.id],
            })
        };
        let first = message();
        let send = || ask(&t, "threads.send", first.clone());
        // However close together it's asked for, it's the same message.
        let (one, other, third) = tokio::join!(send(), send(), send());
        assert!(one.is_ok() && other.is_ok() && third.is_ok());
        send().await.unwrap();
        assert!(db::list_review_comments(t.ctx.db(), &thread).is_empty());
        let late = ask(&t, "threads.send", message()).await.unwrap_err();
        assert_eq!(late.code, ErrorCode::NotFound);
        wait_until(|| !said(&t, &thread).is_empty() && is_idle(&t, &thread)).await;
        let review = "Code review: 1 comment. Please address each one.\n\n\
                      ### 1. `/code/a.ts` line 1 (outdated: these lines have changed since; \
                      the quote is what they said)\n```\none\n```\nWhy?\n\n### Overall\nThanks";
        assert_eq!(said(&t, &thread), [review]);
        // The client that left it didn't get the answer.
        db::add_review_comment(t.ctx.db(), &thread, &comment).unwrap();
        assert!(db::list_review_comments(t.ctx.db(), &thread).is_empty());
    }

    /// It was written with what they said before.
    #[tokio::test]
    async fn a_message_whose_comments_changed_is_not_the_one_that_goes() {
        let t = test_context();
        let thread = thread(&t).await;
        let comment = |id: &str, body: &str| db::SavedComment {
            id: id.into(),
            path: "/code/a.ts".into(),
            start_line: 1,
            end_line: 1,
            snippet: "one".into(),
            body: body.into(),
            is_removed: false,
            created_at_ms: 1,
        };
        for id in ["a", "b"] {
            let saved = comment(id, "Why?");
            db::add_review_comment(t.ctx.db(), &thread, &saved).unwrap();
        }
        let send = |comments: &[SavedComment]| {
            let message = NewQueuedMessage {
                client_id: None,
                text: "Why?",
                attachments: &[],
                backend_id: "local",
                model: "",
                effort: None,
                agent_mode: None,
                comments,
            };
            queue::send(&t.ctx, &thread, message).unwrap()
        };
        assert!(!send(&[comment("a", "Why?"), comment("b", "Why not?")]));
        assert_eq!(db::list_review_comments(t.ctx.db(), &thread).len(), 2);
        assert!(queue::list(&t.ctx.state, &thread).is_empty());
    }

    #[tokio::test]
    async fn what_cant_be_sent_says_why() {
        let t = test_context();
        let thread = thread(&t).await;
        let send = |change: Value| {
            let mut message = json!({ "threadId": thread, "clientId": id(), "text": "Fix it" });
            let change = change.as_object().unwrap().clone();
            message.as_object_mut().unwrap().extend(change);
            let t = &t;
            async move { ask(t, "threads.send", message).await.unwrap_err() }
        };
        let empty = send(json!({ "text": " " })).await;
        assert_eq!(empty.code, ErrorCode::InvalidParams);
        let unnamed = send(json!({ "clientId": "1" })).await;
        assert_eq!(unnamed.code, ErrorCode::InvalidParams);
        let nowhere = send(json!({ "threadId": id() })).await;
        assert_eq!(nowhere.code, ErrorCode::NotFound);
        t.ctx.state.backends.lock().unwrap().backends[0].enabled = false;
        ask(
            &t,
            "threads.pick",
            json!({ "threadId": thread, "agent": "local" }),
        )
        .await
        .unwrap();
        let refused = send(json!({})).await;
        assert!(refused.message.contains("turned off"), "{refused:?}");
        let options = state_of(&t, json!({ "threadId": thread })).await.options;
        assert_eq!(options.blocked, Some(refused.message));
        assert!(said(&t, &thread).is_empty());
    }

    #[tokio::test]
    async fn the_queue_is_told_as_it_changes() {
        let t = test_context();
        let thread = thread(&t).await;
        turn_started(&t.ctx, &thread, false);
        let (mut window, state) = Follower::new(&t, Caller::Window, &thread).await;
        assert!(state.queue.is_empty());
        for text in ["one", "two"] {
            let message = json!({ "threadId": thread, "clientId": id(), "text": text });
            ask(&t, "threads.send", message).await.unwrap();
        }
        while window.queue().await.len() < 2 {}
        let ids = queue::list(&t.ctx.state, &thread);
        let two = ids[1].id;
        let texts = |queue: Vec<QueuedMessage>| -> Vec<String> {
            queue.into_iter().map(|message| message.text).collect()
        };
        let which = json!({ "threadId": thread, "messageId": two, "index": 0 });
        ask(&t, "queue.move", which).await.unwrap();
        assert_eq!(texts(window.queue().await), ["two", "one"]);
        let edit = json!({ "threadId": thread, "messageId": two, "text": "2" });
        ask(&t, "queue.edit", edit).await.unwrap();
        assert_eq!(texts(window.queue().await), ["2", "one"]);
        let which = json!({ "threadId": thread, "messageId": two });
        ask(&t, "queue.remove", which.clone()).await.unwrap();
        assert_eq!(texts(window.queue().await), ["one"]);
        let gone = ask(&t, "queue.remove", which).await.unwrap_err();
        assert_eq!(gone.code, ErrorCode::NotFound);
        assert!(said(&t, &thread).is_empty());
    }

    #[tokio::test]
    async fn a_phone_gets_a_queue_that_fits() {
        let t = test_context();
        let thread = thread(&t).await;
        turn_started(&t.ctx, &thread, false);
        let long = "\n\"é".repeat(MAX_BYTES / 4);
        for text in [long.as_str(), "short"] {
            let message = json!({ "threadId": thread, "clientId": id(), "text": text });
            ask(&t, "threads.send", message).await.unwrap();
        }
        let phone = Caller::Phone {
            id: "p1".into(),
            access: Access::Read,
        };
        let (_, state) = Follower::new(&t, phone, &thread).await;
        assert!(state.queue[0].is_cut && !state.queue[1].is_cut);
        assert!(!state.queue[0].text.is_empty());
        assert!(json!(state.queue).to_string().len() < MAX_BYTES + 1024);
        let (_, state) = Follower::new(&t, Caller::Window, &thread).await;
        assert_eq!(state.queue[0].text, long);
    }

    #[tokio::test]
    async fn the_options_are_of_whats_picked() {
        let t = test_context();
        let thread = thread(&t).await;
        let (mut window, state) = Follower::new(&t, Caller::Window, &thread).await;
        let options = state.options;
        assert_eq!(options.agent.name, "LOCAL");
        assert_eq!(options.model.as_deref(), Some("qwen3"));
        assert_eq!(options.permission, Some(Permission::AskFirst));
        assert_eq!(options.commands, Some(Vec::new()));
        assert!(options.can_retry && options.can_compact && !options.agent.is_external);
        // As the picker of agents has it.
        let caller = Caller::Window;
        let offered = AgentsTopic::state(&t.ctx, &caller, &Empty {}).await;
        let mut agents = offered.unwrap().agents.into_iter();
        let local = agents.find(|agent| agent.id == "local").unwrap();
        assert_eq!(options.effort, local.effort);
        assert_eq!(options.effort.unwrap().options.len(), 3);

        let pick = json!({ "threadId": thread, "agent": "other", "effort": "high" });
        // Followed, it would be started.
        t.ctx.state.backends.lock().unwrap().unavailable =
            [("other".to_string(), "Install it.".to_string())].into();
        ask(&t, "threads.pick", pick).await.unwrap();
        let mut options = window.options().await;
        while options.agent.id != "other" {
            options = window.options().await;
        }
        assert!(options.blocked.unwrap().contains("Install it."));
        assert!(options.agent.is_external && !options.can_retry);
        // Its own, as far as nothing else is picked.
        assert_eq!(options.model.as_deref(), Some("big"));
        assert_eq!(options.model_name.as_deref(), Some("BIG"));
        let effort = options.effort.unwrap();
        assert_eq!(effort.value.as_deref(), Some("high"));
        assert_eq!(effort.options.len(), 2);
        assert_eq!(options.mode.unwrap().value.as_deref(), Some("ask"));
        // It has modes of its own, and nobody knows yet what commands.
        assert_eq!((options.permission, options.commands), (None, None));

        // For a thread there isn't yet.
        let pick = json!({ "pick": { "agent": "local", "permission": "full_access" } });
        let options = state_of(&t, pick).await.options;
        assert_eq!(options.agent.id, "local");
        assert_eq!(options.permission, Some(Permission::FullAccess));
    }

    #[tokio::test]
    async fn a_task_is_told_who_would_work_on_it() {
        let t = test_context();
        agents(&t.ctx.state);
        let settings = json!({ "taskThreads": { "permission": "auto_review" } });
        crate::preferences::tests::set(&t.ctx, settings);
        let of = |params: Value| state_of(&t, params);
        let effort = |options: &ComposerOptions| options.effort.clone()?.value;

        // Its size sets how much effort the app's own agent puts in.
        let options = of(json!({ "task": { "size": "l" } })).await.options;
        assert_eq!(options.agent.id, "local");
        assert_eq!(options.model.as_deref(), Some("qwen3"));
        assert_eq!(effort(&options).as_deref(), Some("high"));
        assert_eq!(options.permission, Some(Permission::AutoReview));

        // What's picked as it starts goes over what's set for it.
        let task = json!({ "size": "l", "pick": { "effort": "low", "permission": "ask_first" } });
        let options = of(json!({ "task": task })).await.options;
        assert_eq!(effort(&options).as_deref(), Some("low"));
        assert_eq!(options.permission, Some(Permission::AskFirst));
        let pick = json!({ "permission": "full_access" });
        let options = of(json!({ "task": task, "pick": pick })).await.options;
        assert_eq!(options.permission, Some(Permission::FullAccess));

        // Another agent has its own, and nothing of what's set for this one.
        let task = json!({ "pick": { "agent": "local", "model": "tiny" } });
        let options = of(json!({ "task": task })).await.options;
        assert_eq!(options.model.as_deref(), Some("tiny"));
        let options = of(json!({ "task": task, "pick": { "agent": "other" } })).await;
        assert_eq!(options.options.agent.id, "other");
        assert_eq!(options.options.model.as_deref(), Some("big"));
    }

    #[tokio::test]
    async fn a_turn_runs_at_the_level_its_thread_has() {
        let t = test_context();
        let thread = thread(&t).await;
        let state = &t.ctx.state;
        let level = || tools::level_of(state, &thread);
        let turn = || {
            turn_started(&t.ctx, &thread, false);
            turn_ended(&t.ctx, &thread, TurnOutcome::Done, None);
        };
        // Nothing is picked, so it's what the settings say.
        let settings = json!({ "taskThreads": { "permission": "auto_review" } });
        crate::preferences::tests::set(&t.ctx, settings);
        turn();
        assert_eq!(level(), PermissionLevel::AutoReview);
        // In force at once.
        let pick = json!({ "threadId": thread, "permission": "full_access" });
        ask(&t, "threads.pick", pick).await.unwrap();
        assert_eq!(level(), PermissionLevel::FullAccess);
        // An agent with modes asks by these.
        let pick = json!({ "threadId": thread, "agent": "other" });
        ask(&t, "threads.pick", pick).await.unwrap();
        turn();
        assert_eq!(level(), PermissionLevel::AskFirst);
    }

    #[tokio::test]
    async fn a_task_told_to_ask_first_does_whatever_the_settings_say() {
        let t = test_context();
        agents(&t.ctx.state);
        let settings = json!({ "taskThreads": { "permission": "full_access" } });
        crate::preferences::tests::set(&t.ctx, settings);
        let root = crate::test_support::scratch_dir().join(id());
        std::fs::create_dir_all(&root).unwrap();
        let root = root.to_str().unwrap();
        for (picked, runs_at) in [
            (Some("ask-first"), PermissionLevel::AskFirst),
            (Some("auto-review"), PermissionLevel::AutoReview),
            // Nobody picked one: it goes along with the settings.
            (None, PermissionLevel::FullAccess),
        ] {
            let task = db::NewTask {
                title: "Fix it".into(),
                agent: db::AgentDefaults {
                    permission_mode: picked.map(str::to_string),
                    ..Default::default()
                },
                ..Default::default()
            };
            let task = db::create_task(t.ctx.db(), root, task).unwrap();
            let thread = lifecycle::start(&t.ctx, &task.id, Default::default()).unwrap();
            wait_until(|| !said(&t, &thread).is_empty()).await;
            turn_started(&t.ctx, &thread, false);
            assert_eq!(tools::level_of(&t.ctx.state, &thread), runs_at);
            let row = db::get_thread(t.ctx.db(), &thread).unwrap();
            assert_eq!(row.permission_mode.as_deref(), picked);
            // There's one checkout, for one task at a time.
            let finished =
                lifecycle::finish(&t.ctx, &task.id, db::DonePlace::default(), true, None, None);
            finished.await.unwrap();
        }
    }

    /// It's told to use no tools, and the user wouldn't see it use them.
    #[tokio::test]
    async fn a_handoff_asks_first_whatever_the_settings_say() {
        let t = test_context();
        let thread = thread(&t).await;
        let settings = json!({ "taskThreads": { "permission": "full_access" } });
        crate::preferences::tests::set(&t.ctx, settings);
        db::create_handoff_thread(t.ctx.db(), "h1", &thread, None, "local", None);
        for (id, runs_at) in [
            (thread.as_str(), PermissionLevel::FullAccess),
            ("h1", PermissionLevel::AskFirst),
        ] {
            turn_started(&t.ctx, id, false);
            assert_eq!(tools::level_of(&t.ctx.state, id), runs_at);
        }
    }

    #[tokio::test]
    async fn a_command_runs_between_turns_and_the_queue_goes_on() {
        let t = test_context();
        let thread = thread(&t).await;
        let run = json!({ "threadId": thread, "command": "echo hello" });
        turn_started(&t.ctx, &thread, false);
        assert!(ask(&t, "threads.run_command", run.clone()).await.is_err());
        assert!(ask(&t, "threads.clear", json!({ "threadId": thread }))
            .await
            .is_err());
        turn_ended(&t.ctx, &thread, TurnOutcome::Done, None);
        ask(&t, "threads.run_command", run).await.unwrap();
        let messages = db::load_messages(t.ctx.db(), &thread);
        assert!(messages.last().unwrap().content.contains("hello"));
        assert!(is_idle(&t, &thread));
        ask(&t, "threads.clear", json!({ "threadId": thread }))
            .await
            .unwrap();
        assert!(db::load_messages(t.ctx.db(), &thread).is_empty());
        // What waited behind it goes to the cleared thread.
        turn_started(&t.ctx, &thread, false);
        let message = json!({ "threadId": thread, "clientId": id(), "text": "Fix it" });
        ask(&t, "threads.send", message).await.unwrap();
        turn_ended(&t.ctx, &thread, TurnOutcome::Done, None);
        ask(&t, "threads.clear", json!({ "threadId": thread }))
            .await
            .unwrap();
        wait_until(|| said(&t, &thread) == ["Fix it"] && is_idle(&t, &thread)).await;
    }

    /// The agent is a server that isn't there, so every turn on it fails.
    #[tokio::test]
    async fn a_failed_turn_leaves_the_rest_of_the_queue() {
        let t = test_context();
        let thread = thread(&t).await;
        let send = |text: &str| {
            let message = json!({ "threadId": thread, "clientId": id(), "text": text });
            let t = &t;
            async move { ask(t, "threads.send", message).await.unwrap() }
        };
        // Those went, and nothing follows them.
        let went = |texts: &'static [&'static str]| {
            let (t, thread) = (&t, &thread);
            async move {
                wait_until(|| said(t, thread) == texts && is_idle(t, thread)).await;
                tokio::time::sleep(Duration::from_millis(100)).await;
                assert_eq!(said(t, thread), texts);
            }
        };
        let waiting = || {
            let queue = queue::list(&t.ctx.state, &thread).into_iter();
            queue.map(|message| message.text).collect::<Vec<_>>()
        };
        let turn_ends = |outcome| {
            turn_ended(&t.ctx, &thread, outcome, None);
            crate::board::messaging::on_turn_end(&t.ctx, &thread);
        };
        turn_started(&t.ctx, &thread, false);
        for text in ["one", "two", "three"] {
            send(text).await;
        }
        turn_ends(TurnOutcome::Failed);
        went(&[]).await;
        assert_eq!(waiting(), ["one", "two", "three"]);

        let three = queue::list(&t.ctx.state, &thread)[2].id;
        let which = json!({ "threadId": thread, "messageId": three });
        ask(&t, "queue.send_now", which).await.unwrap();
        went(&["three"]).await;
        assert_eq!(waiting(), ["one", "two"]);

        send("four").await;
        went(&["three", "one\n\ntwo\n\nfour"]).await;
        assert!(waiting().is_empty());

        turn_started(&t.ctx, &thread, false);
        for text in ["five", "six"] {
            send(text).await;
        }
        turn_ends(TurnOutcome::Failed);
        went(&["three", "one\n\ntwo\n\nfour"]).await;
        turn_started(&t.ctx, &thread, false);
        turn_ends(TurnOutcome::Done);
        went(&["three", "one\n\ntwo\n\nfour", "five\n\nsix"]).await;
        assert!(waiting().is_empty());
    }

    /// In the thread they're one message, with all the files, and each is
    /// still known by its own id.
    #[tokio::test]
    async fn queued_messages_go_as_one_with_their_files() {
        let t = test_context();
        let thread = thread(&t).await;
        let root = attachments::root(&t.ctx.paths);
        let file = |name: &str| {
            let bytes = name.as_bytes().to_vec();
            attachments::stage_bytes(&root, name, bytes).unwrap().id
        };
        let messages = [
            json!({ "text": "one", "attachments": [file("a.txt"), file("b.txt")] }),
            json!({ "text": "", "attachments": [file("c.txt")] }),
            json!({ "text": "two" }),
        ];
        let messages = messages.map(|mut message| {
            message["threadId"] = json!(thread);
            message["clientId"] = json!(id());
            message
        });
        turn_started(&t.ctx, &thread, false);
        for message in &messages {
            ask(&t, "threads.send", message.clone()).await.unwrap();
        }
        turn_ended(&t.ctx, &thread, TurnOutcome::Done, None);
        crate::board::messaging::on_turn_end(&t.ctx, &thread);
        wait_until(|| !said(&t, &thread).is_empty() && is_idle(&t, &thread)).await;

        assert_eq!(said(&t, &thread), ["one\n\ntwo"]);
        let mut saved = db::load_messages(t.ctx.db(), &thread).into_iter();
        let saved = saved.find(|m| m.role == "user").unwrap();
        let names = saved.attachments.iter().map(|file| file.name.as_str());
        assert_eq!(names.collect::<Vec<_>>(), ["a.txt", "b.txt", "c.txt"]);
        // The last one's, which its client may still show as on its way.
        assert_eq!(saved.client_id.as_deref(), messages[2]["clientId"].as_str());
        // Only the database knows by now, as after a restart.
        t.ctx.state.message_queue.forget_what_went();
        for message in &messages {
            ask(&t, "threads.send", message.clone()).await.unwrap();
        }
        assert!(queue::list(&t.ctx.state, &thread).is_empty());
        assert_eq!(said(&t, &thread), ["one\n\ntwo"]);
    }

    /// A message whose agent can't start never gets to its turn. The next one
    /// still goes.
    #[tokio::test]
    async fn an_agent_that_cant_start_holds_nothing_up() {
        let t = test_context();
        let new = thread(&t).await;
        let pick = json!({ "threadId": new, "agent": "other" });
        ask(&t, "threads.pick", pick).await.unwrap();
        for texts in [&["one"][..], &["one", "two"]] {
            let text = texts.last().unwrap();
            let message = json!({ "threadId": new, "clientId": id(), "text": text });
            ask(&t, "threads.send", message).await.unwrap();
            wait_until(|| said(&t, &new) == texts && is_idle(&t, &new)).await;
        }
        assert!(queue::list(&t.ctx.state, &new).is_empty());
    }
}
