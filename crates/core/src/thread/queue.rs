//! The message queue (#122): what the user typed while a thread's
//! turn was running, sent by the backend itself once it's over — whether or
//! not that thread is on screen, native or ACP alike.
//!
//! The rows live in the DB (`db::queued_messages`), each with its files and
//! the agent/model/effort it was queued with, so the queue survives
//! switching threads and restarts. The mode is the thread's own when it goes
//! (`mode_now`). Every message goes through it, also one for
//! an idle thread, which is sent at once (`send`): a client doesn't have to
//! know which it is. The topic `composer` has a thread's queue.
//!
//! **When it drains.** Every turn end, native (`agent_loop`) or ACP
//! (`acp::process`), goes through `board::messaging::on_turn_end`, which
//! calls `on_turn_end` here first. `/compact`, `/clear` and `!commands` don't
//! run a turn: they hold a `Claim` meanwhile, whose end drains it. Nothing is
//! sent on launch: what's still queued after a restart waits for the next turn
//! end, a message or Send now.
//!
//! **What goes together.** What's queued goes as one message, in one turn
//! (`run_length`): from the head on, everything for the head's agent, model,
//! effort and mode, the texts a blank line apart, with all their files. One
//! queued for something else ends that run and waits for its own turn. A slash
//! command goes by itself, as it would take what follows for its arguments, and
//! so does what Send now picked from behind the head. Messages from other
//! agents aren't queued here.
//!
//! **Once only.** `drain` takes that run off the table in one step under
//! the DB lock, and `QueueGate` lets only one send per thread be
//! on its way at a time: from being taken until its turn starts
//! (`thread::turn_started`), any further trigger is a no-op. Only its own turn
//! counts: an ACP agent can get to another one first (its own, or a background
//! result's), during which the message still waits
//! (`thread::turn_started_ahead`). A client that asks twice, as an answer can
//! get lost, says so by the message's own id (`has`): a message that went with
//! others keeps all their ids.
//!
//! **Stop holds it.** Stopping a turn (`threads.stop`) holds the queue at
//! that turn's end instead of sending it; it stays queued for
//! Send now or the next turn end. Send now on a busy thread stops the
//! running turn *without* holding, moving the message to the head first, so
//! it's what goes out when that turn ends, however it does.
//!
//! **Failures hold it.** A turn that ends in an error, a usage limit too, or
//! a send that fails before its turn started (the agent was turned off, an
//! attachment is gone, the agent process died): what's queued would mostly
//! only fail the same way, so it waits until the user presses Send now or
//! sends another message, or a later turn ends without failing
//! (`thread::turn_ended`). Nothing else sends it meanwhile, a `Claim`'s end
//! neither. A usage limit's resume (`acp::rate_limit`) is such a later turn.
//!
//! A message sent to a thread with nothing running there, or with a stopped
//! turn still ending, goes now: together with what was held, in the order
//! written, or if they can't all go as one, by itself and ahead of them.
//!
//! A send that failed puts its messages back at the head as they were, each
//! with the error, shown on it in the queue. A turn that fails once running
//! already saved the message, so it isn't put back; the error goes to the
//! thread as any turn's would. So does that of an agent that takes a message
//! and ends before its turn could start.

use super::{selection, transcript};
use crate::app_context::AppContext;
use crate::backend::{self, registry};
use crate::db::{self, Enqueued, NewQueuedMessage, QueuedMessage};
use crate::host::Answer;
use crate::state::AppState;
use ai_leash_protocol::composer::{self as wire, ComposerEvent};
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::registry::ComposerTopic;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

/// In-memory send state, in `AppState::message_queue`.
#[derive(Default)]
pub struct QueueGate {
    /// By thread, what's on its way.
    on_the_way: Mutex<HashMap<String, OnTheWay>>,
    /// Thread → the clients' ids of what went last. Its row may not be there
    /// yet.
    went: Mutex<HashMap<String, Vec<String>>>,
    /// What was last said about a thread's queue going on by itself.
    held: Mutex<HashMap<String, Hold>>,
    /// Thread → the queued message that goes by itself (`go_alone`).
    alone: Mutex<HashMap<String, i64>>,
    next_token: AtomicU64,
    /// Held while the queue is read and told, so that an older one can't follow
    /// a newer one.
    telling: Mutex<()>,
}

#[derive(Clone, Copy, PartialEq)]
enum Hold {
    /// The turn was stopped: its end sends nothing.
    Stopped,
    /// A turn or a send failed: nothing goes until the user says so, or a turn
    /// ends without failing.
    Failed,
    /// Not a hold: Send now stops the running turn, whose end sends the head
    /// even if it then fails.
    SendNow,
}

/// A send whose turn hasn't started yet, or something else that no turn
/// may come between (`Claim`).
struct OnTheWay {
    token: u64,
    /// The clients' ids of the messages in it.
    client_ids: Vec<String>,
}

impl QueueGate {
    /// Claims the right to send `thread_id`'s next messages, which `take` gives
    /// with their clients' ids. None if something is on its way already, or
    /// there's nothing.
    fn begin<T>(
        &self,
        thread_id: &str,
        take: impl FnOnce() -> Option<(T, Vec<String>)>,
    ) -> Option<(T, u64)> {
        let mut on_the_way = self.on_the_way.lock().unwrap();
        if on_the_way.contains_key(thread_id) {
            return None;
        }
        // Taken under the lock: it's always in the queue or here (`has`).
        let (taken, client_ids) = take()?;
        let token = self.next_token.fetch_add(1, Ordering::Relaxed);
        on_the_way.insert(thread_id.to_string(), OnTheWay { token, client_ids });
        Some((taken, token))
    }

    /// The turn of whatever was on its way to `thread_id` started: it has
    /// arrived, and a Stop before it is no longer the latest word.
    pub(crate) fn turn_started(&self, thread_id: &str) {
        let mut on_the_way = self.on_the_way.lock().unwrap();
        let arrived = on_the_way.remove(thread_id);
        let client_ids = arrived.map(|it| it.client_ids).unwrap_or_default();
        if !client_ids.is_empty() {
            let mut went = self.went.lock().unwrap();
            went.insert(thread_id.to_string(), client_ids);
        }
        self.held.lock().unwrap().remove(thread_id);
    }

    /// As if the app had been restarted: only the database knows what went.
    #[cfg(test)]
    pub(super) fn forget_what_went(&self) {
        self.went.lock().unwrap().clear();
    }

    #[cfg(test)]
    pub(super) fn has_any(&self, thread_id: &str) -> bool {
        self.on_the_way.lock().unwrap().contains_key(thread_id)
    }

    /// Gives up a claim. True when it was still ours — its turn never
    /// started, so the message was never delivered.
    fn abandon(&self, thread_id: &str, token: u64) -> bool {
        self.put_back(thread_id, token, || ())
    }

    /// `abandon`, which has `put` the message back in the queue in the same
    /// step.
    fn put_back(&self, thread_id: &str, token: u64, put: impl FnOnce()) -> bool {
        let mut on_the_way = self.on_the_way.lock().unwrap();
        let is_ours = |it: &OnTheWay| it.token == token;
        if !on_the_way.get(thread_id).is_some_and(is_ours) {
            return false;
        }
        put();
        on_the_way.remove(thread_id);
        true
    }

    /// Stop.
    pub(crate) fn hold(&self, thread_id: &str) {
        self.say(thread_id, Hold::Stopped);
        // What Send now picked waits with the rest.
        self.alone.lock().unwrap().remove(thread_id);
    }

    /// Queued message `id` goes by itself when it's at the head: Send now
    /// picked it, or it was sent past what's held.
    fn go_alone(&self, thread_id: &str, id: i64) {
        let mut alone = self.alone.lock().unwrap();
        alone.insert(thread_id.to_string(), id);
    }

    fn alone(&self, thread_id: &str) -> Option<i64> {
        self.alone.lock().unwrap().get(thread_id).copied()
    }

    fn say(&self, thread_id: &str, hold: Hold) {
        let mut held = self.held.lock().unwrap();
        held.insert(thread_id.to_string(), hold);
    }

    /// Lets the queue go on again.
    pub(super) fn release(&self, thread_id: &str) {
        self.held.lock().unwrap().remove(thread_id);
    }

    /// A turn on `thread_id` ended, `failed` or not.
    pub(super) fn turn_ended(&self, thread_id: &str, failed: bool) {
        let mut held = self.held.lock().unwrap();
        match held.get(thread_id) {
            Some(Hold::SendNow) => {}
            _ if failed => {
                held.insert(thread_id.to_string(), Hold::Failed);
            }
            Some(Hold::Failed) => {
                held.remove(thread_id);
            }
            _ => {}
        }
    }

    /// Whether the turn that ends was stopped. A Stop, like a Send now, is
    /// over with it.
    fn take_stop(&self, thread_id: &str) -> bool {
        let mut held = self.held.lock().unwrap();
        let said = held.get(thread_id).copied();
        if matches!(said, Some(Hold::Stopped | Hold::SendNow)) {
            held.remove(thread_id);
        }
        said == Some(Hold::Stopped)
    }

    fn is_held_by_failure(&self, thread_id: &str) -> bool {
        self.held.lock().unwrap().get(thread_id) == Some(&Hold::Failed)
    }

    /// The user sent a message, so a held queue goes on. True if it was held
    /// by a Stop.
    fn user_sent(&self, thread_id: &str) -> bool {
        let mut held = self.held.lock().unwrap();
        if held.get(thread_id) == Some(&Hold::SendNow) {
            return false;
        }
        held.remove(thread_id) == Some(Hold::Stopped)
    }
}

/// `QueueGate::begin` on a thread without a turn. None can start in between:
/// `thread::turn_started` holds the same lock.
fn begin_if_idle<T>(
    state: &AppState,
    thread_id: &str,
    take: impl FnOnce() -> Option<(T, Vec<String>)>,
) -> Option<(T, u64)> {
    let generating = state.generating.lock().unwrap();
    if generating.contains(thread_id) {
        return None;
    }
    state.message_queue.begin(thread_id, take)
}

/// Holds an idle thread's queue while something runs there that isn't a turn.
pub(super) struct Claim {
    ctx: AppContext,
    thread_id: String,
    token: u64,
}

impl Claim {
    /// `None`: the thread is busy.
    pub fn of(ctx: &AppContext, thread_id: &str) -> Option<Self> {
        let nothing = || Some(((), Vec::new()));
        let ((), token) = begin_if_idle(&ctx.state, thread_id, nothing)?;
        Some(Self {
            ctx: ctx.clone(),
            thread_id: thread_id.to_string(),
            token,
        })
    }

    /// It's done, and what was queued behind it goes: no turn ends that would
    /// send it.
    pub fn end_and_go_on(self) {
        let (ctx, thread_id) = (self.ctx.clone(), self.thread_id.clone());
        drop(self);
        drain(&ctx, &thread_id);
    }
}

impl Drop for Claim {
    fn drop(&mut self) {
        let gate = &self.ctx.state.message_queue;
        gate.abandon(&self.thread_id, self.token);
    }
}

/// A thread's queue, as clients know it.
pub(super) fn list(state: &AppState, thread_id: &str) -> Vec<wire::QueuedMessage> {
    let queue = db::list_queued_messages(&state.db, thread_id).into_iter();
    let queue = queue.map(|message| wire::QueuedMessage {
        id: message.id,
        client_id: message.client_id,
        text: message.text,
        attachments: message
            .attachments
            .into_iter()
            .map(transcript::attachment)
            .collect(),
        error: message.error,
        is_cut: false,
    });
    queue.collect()
}

/// A thread's queue isn't what it was.
pub(super) fn changed(ctx: &AppContext, thread_id: &str) {
    let state = &ctx.state;
    if !state.topics.is_followed::<ComposerTopic>(thread_id) {
        return;
    }
    let _telling = state.message_queue.telling.lock().unwrap();
    let queue = list(state, thread_id);
    let event = ComposerEvent::Queue { queue };
    state.topics.tell::<ComposerTopic>(thread_id, event);
}

/// Whether the message a client names was sent already, waits, or is on its
/// way.
pub(super) fn has(state: &AppState, thread_id: &str, client_id: &str) -> bool {
    let on_the_way = state.message_queue.on_the_way.lock().unwrap();
    is_known(state, &on_the_way, thread_id, client_id)
}

/// `has`, for whoever holds the gate.
fn is_known(
    state: &AppState,
    on_the_way: &HashMap<String, OnTheWay>,
    thread_id: &str,
    client_id: &str,
) -> bool {
    let gate = &state.message_queue;
    let is_in =
        |ids: Option<&Vec<String>>| ids.is_some_and(|ids| ids.iter().any(|id| id == client_id));
    is_in(on_the_way.get(thread_id).map(|it| &it.client_ids))
        || is_in(gate.went.lock().unwrap().get(thread_id))
        || db::has_message_of_client(&state.db, thread_id, client_id)
}

/// Whether `next` can go in the same message as `first`: it's for the same
/// agent, as picked when they were queued.
fn goes_with(first: &QueuedMessage, next: &QueuedMessage) -> bool {
    first.backend_id == next.backend_id
        && first.model == next.model
        && first.effort == next.effort
        && first.agent_mode == next.agent_mode
}

/// Whether `text` opens with a slash command ("/review 12", not
/// "/home/me/notes").
fn is_command(text: &str) -> bool {
    let rest = text.strip_prefix('/').unwrap_or_default();
    let name = rest.split(char::is_whitespace).next().unwrap_or_default();
    !name.is_empty() && !name.contains('/')
}

/// How many messages from the head of `queue` go as one. `alone`: the one that
/// goes by itself.
fn run_length(queue: &[QueuedMessage], alone: Option<i64>) -> usize {
    let Some((head, rest)) = queue.split_first() else {
        return 0;
    };
    let by_itself = |m: &QueuedMessage| alone == Some(m.id) || is_command(&m.text);
    if by_itself(head) {
        return 1;
    }
    let joins = |m: &&QueuedMessage| goes_with(head, m) && !by_itself(m);
    1 + rest.iter().take_while(joins).count()
}

/// The one message that `run` goes as.
fn joined_text(run: &[QueuedMessage]) -> String {
    // One that's only files has no text.
    let texts = run
        .iter()
        .map(|m| m.text.as_str())
        .filter(|t| !t.is_empty());
    texts.collect::<Vec<_>>().join("\n\n")
}

fn client_ids(run: &[QueuedMessage]) -> Vec<String> {
    run.iter().filter_map(|m| m.client_id.clone()).collect()
}

/// What's taken from the queue to go as one message, with the gate's token.
type Taken = (Vec<QueuedMessage>, u64);

/// Takes what `thread_id` is sent next, if it's idle, has something queued,
/// nothing is on its way already, and no failure holds it. The caller sends it
/// with the token.
fn take_next(state: &AppState, thread_id: &str) -> Option<Taken> {
    begin_if_idle(state, thread_id, || {
        let gate = &state.message_queue;
        if gate.is_held_by_failure(thread_id) {
            return None;
        }
        let alone = gate.alone(thread_id);
        let count = |queue: &[QueuedMessage]| run_length(queue, alone);
        let run = db::take_queued_messages(&state.db, thread_id, count);
        let client_ids = client_ids(&run);
        (!run.is_empty()).then_some((run, client_ids))
    })
}

/// What a turn end does with the queue: nothing if that turn was stopped,
/// else take what goes next.
fn take_at_turn_end(state: &AppState, thread_id: &str) -> Option<Taken> {
    if state.message_queue.take_stop(thread_id) {
        return None;
    }
    take_next(state, thread_id)
}

/// Sends what's next in `thread_id`'s queue if it's idle. True if it went.
pub(crate) fn drain(ctx: &AppContext, thread_id: &str) -> bool {
    let next = take_next(&ctx.state, thread_id);
    dispatch(ctx, thread_id, next)
}

/// A turn on `thread_id` just ended. True if what was queued went, which
/// starts the next turn.
pub(crate) fn on_turn_end(ctx: &AppContext, thread_id: &str) -> bool {
    let next = take_at_turn_end(&ctx.state, thread_id);
    dispatch(ctx, thread_id, next)
}

fn dispatch(ctx: &AppContext, thread_id: &str, next: Option<Taken>) -> bool {
    let Some((run, token)) = next else {
        return false;
    };
    changed(ctx, thread_id);
    let task_ctx = ctx.clone();
    ctx.spawn(async move { deliver(&task_ctx, run, token).await });
    true
}

/// The agent's own mode for a message that goes now. Like a permission level
/// (`composer::enforce_level`) it's the one the thread has by now: the user may
/// have picked a stricter one since the message was queued, or the agent have
/// left plan mode. Queued for another agent, it has the mode picked for that.
fn mode_now(state: &AppState, message: &QueuedMessage) -> Option<String> {
    let row = db::get_thread(&state.db, &message.thread_id);
    let now = row.map(|row| selection::of_row(state, &row));
    match now.filter(|now| now.agent == message.backend_id) {
        Some(now) => now.mode,
        None => message.agent_mode.clone(),
    }
}

/// Sends `run` as one message. `take_next` gives at least one, and they're all
/// for whoever the first is.
async fn deliver(ctx: &AppContext, run: Vec<QueuedMessage>, token: u64) {
    let state = &ctx.state;
    let message = &run[0];
    let thread_id = message.thread_id.clone();
    let result = async {
        let files = run.iter().flat_map(|m| &m.attachments);
        let ids: Vec<String> = files.map(|a| a.id.clone()).collect();
        let attachments =
            crate::attachments::load_all(&crate::attachments::root(&ctx.paths), &ids)?;
        let backend = registry::resolve(
            state,
            &message.backend_id,
            &message.model,
            message.effort.as_deref(),
            mode_now(state, message).as_deref(),
        )?;
        registry::remember_model(ctx, &message.backend_id, &message.model);
        super::agent_switch::note(ctx, &thread_id, &message.backend_id, &message.model);
        let text = joined_text(&run);
        let client_ids = client_ids(&run);
        backend
            .send(ctx, &thread_id, text, attachments, &client_ids)
            .await
    }
    .await;
    let gate = &state.message_queue;
    let Err(error) = result else {
        // Its agent may have ended before the turn could start. The message is in
        // the thread, and nothing is on its way any more: a send that failed,
        // so what's behind it is held. An agent that can't start would take what's
        // queued one send after the other, each only to fail in the thread, and one
        // that lost its session would go on without it before the user has read
        // that.
        gate.put_back(&thread_id, token, || gate.say(&thread_id, Hold::Failed));
        return;
    };
    let put_back = || {
        db::requeue_at_head(&state.db, &run, &error);
        gate.say(&thread_id, Hold::Failed);
    };
    if gate.put_back(&thread_id, token, put_back) {
        changed(ctx, &thread_id);
    } else {
        super::live::failed(state, &thread_id, error);
    }
}

/// Puts a message where it goes in the queue: at the head if it can be sent at
/// once, before whatever is queued there from earlier on, or else behind the
/// rest. `Known` when it's there already: the same one, asked for twice at once.
fn enqueue(
    state: &AppState,
    thread_id: &str,
    message: NewQueuedMessage,
) -> Result<Enqueued, String> {
    let gate = &state.message_queue;
    // All in one step: meanwhile the same message can't get on its way, nor a
    // turn start. Locked in the order that `thread::turn_started` does.
    let generating = state.generating.lock().unwrap();
    let on_the_way = gate.on_the_way.lock().unwrap();
    let client_id = message.client_id;
    if client_id.is_some_and(|id| is_known(state, &on_the_way, thread_id, id)) {
        return Ok(Enqueued::Known);
    }
    let enqueued = db::enqueue_message(&state.db, thread_id, message)?;
    let Enqueued::Queued(id) = enqueued else {
        return Ok(enqueued);
    };
    // While a stopped turn still ends, this is the user's latest word: it goes
    // as that turn ends, whatever the Stop held.
    let was_stopped = gate.user_sent(thread_id);
    // One that's on its way has no turn yet, and what's sent since then goes
    // after it, in order.
    let is_free = !generating.contains(thread_id) && !on_the_way.contains_key(thread_id);
    if was_stopped || is_free {
        // With what waited, in the order written, if that all goes as one. Or
        // else by itself, ahead of it.
        let queue = db::list_queued_messages(&state.db, thread_id);
        if run_length(&queue, gate.alone(thread_id)) < queue.len() {
            db::move_queued_message(&state.db, id, 0);
            gate.go_alone(thread_id, id);
        }
    }
    Ok(enqueued)
}

/// Sends a message: at once if the thread is idle, or else in its turn. False:
/// it isn't, as a review comment in it isn't so any more.
pub(super) fn send(ctx: &AppContext, thread_id: &str, message: NewQueuedMessage) -> Answer<bool> {
    let enqueued = enqueue(&ctx.state, thread_id, message)?;
    if matches!(enqueued, Enqueued::Queued(_)) && !drain(ctx, thread_id) {
        changed(ctx, thread_id);
    }
    Ok(enqueued != Enqueued::Outdated)
}

fn told(ctx: &AppContext, thread_id: &str, is_there: bool) -> Answer<()> {
    if !is_there {
        let gone = "That message isn't in the queue any more.";
        return Err(HostError::not_found(gone));
    }
    changed(ctx, thread_id);
    Ok(())
}

pub(super) fn edit(ctx: &AppContext, thread_id: &str, id: i64, text: &str) -> Answer<()> {
    let is_there = db::edit_queued_message(ctx.db(), thread_id, id, text);
    told(ctx, thread_id, is_there)
}

pub(super) fn remove(ctx: &AppContext, thread_id: &str, id: i64) -> Answer<()> {
    let is_there = db::remove_queued_message(ctx.db(), thread_id, id);
    told(ctx, thread_id, is_there)
}

/// Moves a queued message to `index` (0 = next to go).
pub(super) fn move_to(ctx: &AppContext, thread_id: &str, id: i64, index: usize) -> Answer<()> {
    let is_there = is_queued(ctx, thread_id, id);
    if is_there {
        db::move_queued_message(ctx.db(), id, index);
    }
    told(ctx, thread_id, is_there)
}

fn is_queued(ctx: &AppContext, thread_id: &str, id: i64) -> bool {
    let queue = db::list_queued_messages(ctx.db(), thread_id);
    queue.iter().any(|message| message.id == id)
}

/// Moves the message Send now picked to the head; from behind it, it goes by
/// itself. Whether it's there.
fn pick(state: &AppState, thread_id: &str, id: i64) -> bool {
    let queue = db::list_queued_messages(&state.db, thread_id);
    let Some(at) = queue.iter().position(|message| message.id == id) else {
        return false;
    };
    if at > 0 {
        db::move_queued_message(&state.db, id, 0);
        state.message_queue.go_alone(thread_id, id);
    }
    true
}

/// Send now: moves the message to the head, then sends it at once if the
/// thread is idle, or stops the running turn so it goes as that turn
/// ends.
pub(super) fn send_now(ctx: &AppContext, thread_id: &str, id: i64) -> Answer<()> {
    told(ctx, thread_id, pick(&ctx.state, thread_id, id))?;
    if send_now_stops_turn(&ctx.state, thread_id) {
        backend::cancel(&ctx.state, thread_id);
    } else {
        drain(ctx, thread_id);
    }
    Ok(())
}

/// Clears any hold, and says whether a turn is running that Send now must
/// stop first (its end then sends the head).
fn send_now_stops_turn(state: &AppState, thread_id: &str) -> bool {
    // Held throughout: the turn can't end in between.
    let generating = state.generating.lock().unwrap();
    let is_running = generating.contains(thread_id);
    if is_running {
        state.message_queue.say(thread_id, Hold::SendNow);
    } else {
        state.message_queue.release(thread_id);
    }
    is_running
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::app_context::tests::{test_context, TestContext};
    use crate::thread::tests::test_state;
    use ai_leash_protocol::transcript::TurnOutcome;

    pub(crate) fn queue(state: &AppState, thread: &str, text: &str) -> i64 {
        queue_for(state, thread, "claude", text)
    }

    /// Queued while `agent` was the thread's pick.
    pub(crate) fn queue_for(state: &AppState, thread: &str, agent: &str, text: &str) -> i64 {
        let message = NewQueuedMessage {
            backend_id: agent,
            client_id: None,
            ..message("", text)
        };
        push(state, thread, message)
    }

    fn push(state: &AppState, thread: &str, message: NewQueuedMessage) -> i64 {
        let queued = db::enqueue_message(&state.db, thread, message);
        match queued.unwrap() {
            Enqueued::Queued(id) => id,
            other => panic!("{other:?}"),
        }
    }

    fn generating(state: &AppState, thread: &str, active: bool) {
        let mut set = state.generating.lock().unwrap();
        if active {
            set.insert(thread.into());
        } else {
            set.remove(thread);
        }
    }

    /// A user turn: started (what `turn_started` reports), then ended.
    fn run_turn(state: &AppState, thread: &str) {
        generating(state, thread, true);
        state.message_queue.turn_started(thread);
        generating(state, thread, false);
    }

    /// The one message that goes.
    fn text(next: Option<Taken>) -> Option<String> {
        next.map(|(run, _)| joined_text(&run))
    }

    fn waiting(state: &AppState) -> Vec<String> {
        let queue = list(state, "s").into_iter();
        queue.map(|message| message.text).collect()
    }

    #[test]
    fn what_is_queued_goes_as_one_message_at_the_turns_end() {
        let state = test_state();
        for text in ["one", "two", "three"] {
            queue(&state, "s", text);
        }
        // Busy: nothing goes.
        generating(&state, "s", true);
        assert!(take_next(&state, "s").is_none());
        generating(&state, "s", false);

        let sent = text(take_at_turn_end(&state, "s"));
        assert_eq!(sent.as_deref(), Some("one\n\ntwo\n\nthree"));
        assert!(waiting(&state).is_empty());
        run_turn(&state, "s");
        assert!(take_at_turn_end(&state, "s").is_none());
    }

    #[test]
    fn what_is_queued_for_something_else_waits_for_its_own_turn() {
        let state = test_state();
        queue(&state, "s", "one");
        queue(&state, "s", "two");
        queue_for(&state, "s", "copilot", "three");
        queue(&state, "s", "four");
        for next in ["one\n\ntwo", "three", "four"] {
            assert_eq!(text(take_at_turn_end(&state, "s")).as_deref(), Some(next));
            run_turn(&state, "s");
        }
    }

    #[test]
    fn another_model_effort_or_mode_is_something_else() {
        let base = || message("", "x");
        let others = [
            NewQueuedMessage {
                model: "opus",
                ..base()
            },
            NewQueuedMessage {
                effort: Some("high"),
                ..base()
            },
            NewQueuedMessage {
                agent_mode: Some("plan"),
                ..base()
            },
        ];
        for other in others {
            let state = test_state();
            queue(&state, "s", "one");
            let other = NewQueuedMessage {
                client_id: None,
                ..other
            };
            push(&state, "s", other);
            assert_eq!(text(take_next(&state, "s")).as_deref(), Some("one"));
        }
    }

    #[test]
    fn a_slash_command_goes_by_itself() {
        let state = test_state();
        for text in ["one", "/review 12", "two", "/home/me/notes is new"] {
            queue(&state, "s", text);
        }
        for next in ["one", "/review 12", "two\n\n/home/me/notes is new"] {
            assert_eq!(text(take_at_turn_end(&state, "s")).as_deref(), Some(next));
            run_turn(&state, "s");
        }
    }

    #[test]
    fn never_sends_more_before_the_turn_of_what_went_starts() {
        let state = test_state();
        queue(&state, "s", "one");
        assert_eq!(text(take_at_turn_end(&state, "s")).as_deref(), Some("one"));
        queue(&state, "s", "two");
        // Another trigger for the same moment (`/compact` finishing, a
        // second turn-end path): "two" stays put.
        assert!(take_next(&state, "s").is_none());
        assert!(take_at_turn_end(&state, "s").is_none());
        assert_eq!(waiting(&state), ["two"]);
        // Other threads aren't held up by it.
        queue(&state, "other", "x");
        assert_eq!(text(take_next(&state, "other")).as_deref(), Some("x"));
    }

    #[test]
    fn a_send_that_failed_before_its_turn_started_can_go_back() {
        let state = test_state();
        queue(&state, "s", "one");
        let (run, token) = take_next(&state, "s").unwrap();
        // Never started: still ours, so it's put back, and the queue is
        // free again.
        assert!(state.message_queue.abandon("s", token));
        db::requeue_at_head(&state.db, &run, "agent is off");
        let (again, token) = take_next(&state, "s").unwrap();
        assert_eq!(again[0].text, "one");
        assert_eq!(again[0].error.as_deref(), Some("agent is off"));
        // Once its turn has started a failure isn't a lost message.
        state.message_queue.turn_started("s");
        assert!(!state.message_queue.abandon("s", token));
    }

    #[test]
    fn a_stopped_turn_holds_the_queue_and_send_now_releases_it() {
        let state = test_state();
        queue(&state, "s", "one");
        let two = queue(&state, "s", "two");
        generating(&state, "s", true);
        // Stop: the turn's end sends nothing.
        state.message_queue.hold("s");
        generating(&state, "s", false);
        assert!(take_at_turn_end(&state, "s").is_none());
        assert_eq!(db::list_queued_messages(&state.db, "s").len(), 2);

        // Send now on an idle thread: straight out, the picked one by itself.
        state.message_queue.hold("s");
        assert!(pick(&state, "s", two));
        assert!(!send_now_stops_turn(&state, "s"));
        assert_eq!(text(take_next(&state, "s")).as_deref(), Some("two"));
        run_turn(&state, "s");
        assert_eq!(text(take_at_turn_end(&state, "s")).as_deref(), Some("one"));
    }

    #[test]
    fn send_now_on_the_head_takes_along_what_goes_with_it() {
        let state = test_state();
        let one = queue(&state, "s", "one");
        queue(&state, "s", "two");
        state.message_queue.hold("s");
        assert!(pick(&state, "s", one));
        assert!(!send_now_stops_turn(&state, "s"));
        assert_eq!(text(take_next(&state, "s")).as_deref(), Some("one\n\ntwo"));
    }

    #[test]
    fn send_now_on_a_busy_thread_stops_the_turn_and_goes_at_its_end() {
        let state = test_state();
        queue(&state, "s", "one");
        let two = queue(&state, "s", "two");
        queue(&state, "s", "three");
        generating(&state, "s", true);
        assert!(pick(&state, "s", two));
        // Pressed twice, it's still the one.
        assert!(pick(&state, "s", two));
        assert!(send_now_stops_turn(&state, "s"));
        // The stopped turn ends: not held, so the picked message goes.
        generating(&state, "s", false);
        assert_eq!(text(take_at_turn_end(&state, "s")).as_deref(), Some("two"));
    }

    #[tokio::test]
    async fn what_is_sent_after_a_stop_takes_along_what_the_stop_holds() {
        let t = crate::app_context::tests::test_context();
        let state = &t.ctx.state;
        queue(state, "s", "one");
        generating(state, "s", true);
        state.message_queue.hold("s");
        send(&t.ctx, "s", message("c1", "two")).unwrap();
        assert_eq!(waiting(state), ["one", "two"]);
        generating(state, "s", false);
        let sent = text(take_at_turn_end(state, "s"));
        assert_eq!(sent.as_deref(), Some("one\n\ntwo"));
    }

    #[test]
    fn what_cant_go_with_what_is_held_goes_ahead_of_it() {
        let state = test_state();
        queue(&state, "s", "one");
        queue_for(&state, "s", "copilot", "two");
        state.message_queue.hold("s");
        assert!(is_queued_now(&state, message("a", "new")));
        assert_eq!(text(take_next(&state, "s")).as_deref(), Some("new"));
        assert_eq!(waiting(&state), ["one", "two"]);
    }

    #[test]
    fn a_retry_of_any_message_that_went_with_others_is_the_same_send() {
        let state = test_state();
        generating(&state, "s", true);
        for (id, text) in [("a", "A"), ("b", "B"), ("c", "C")] {
            assert!(is_queued_now(&state, message(id, text)));
        }
        generating(&state, "s", false);
        let asked_again = || {
            for id in ["a", "b", "c"] {
                assert!(!is_queued_now(&state, message(id, "again")), "{id}");
            }
            assert!(waiting(&state).is_empty());
        };
        // On their way, then in the thread.
        take_at_turn_end(&state, "s").unwrap();
        asked_again();
        run_turn(&state, "s");
        asked_again();
    }

    #[tokio::test]
    async fn a_joined_message_that_couldnt_be_sent_goes_back_as_it_was() {
        let t = test_context();
        let state = &t.ctx.state;
        for (id, text) in [("a", "A"), ("b", "B"), ("c", "C")] {
            push(state, "s", message(id, text));
        }
        queue_for(state, "s", "copilot", "D");
        let (run, token) = take_next(state, "s").unwrap();

        // No agent is set up in a test's context, so "claude" can't be found.
        deliver(&t.ctx, run, token).await;

        let queue = list(state, "s");
        let ids = queue.iter().map(|m| m.client_id.as_deref());
        assert_eq!(
            ids.collect::<Vec<_>>(),
            [Some("a"), Some("b"), Some("c"), None]
        );
        assert_eq!(waiting(state), ["A", "B", "C", "D"]);
        let failed = queue.iter().map(|m| m.error.is_some());
        assert_eq!(failed.collect::<Vec<_>>(), [true, true, true, false]);
        assert!(take_next(state, "s").is_none());
    }

    fn message<'a>(client_id: &'a str, text: &'a str) -> NewQueuedMessage<'a> {
        NewQueuedMessage {
            client_id: Some(client_id),
            text,
            attachments: &[],
            backend_id: "claude",
            model: "",
            effort: None,
            agent_mode: None,
            comments: &[],
        }
    }

    /// Whether it wasn't there yet.
    fn is_queued_now(state: &AppState, message: NewQueuedMessage) -> bool {
        matches!(enqueue(state, "s", message), Ok(Enqueued::Queued(_)))
    }

    #[test]
    fn a_queued_message_goes_in_the_mode_thats_picked_by_now() {
        let state = test_state();
        let pick = |agent: &str, mode: &str| {
            db::set_thread_backend(&state.db, "s", "/p", agent, None, None, Some(mode));
        };
        pick("claude", "bypass");
        let queued = NewQueuedMessage {
            agent_mode: Some("bypass"),
            ..message("a", "A")
        };
        assert!(is_queued_now(&state, queued));
        pick("claude", "ask");
        let (taken, _) = take_next(&state, "s").unwrap();
        assert_eq!(mode_now(&state, &taken[0]).as_deref(), Some("ask"));
        // Another agent's modes mean nothing to the one it's for.
        pick("copilot", "autopilot");
        assert_eq!(mode_now(&state, &taken[0]).as_deref(), Some("bypass"));
    }

    /// Its agent takes a while to start, and nothing runs until it has.
    #[test]
    fn what_is_sent_while_a_message_is_on_its_way_goes_after_it_in_order() {
        let state = test_state();
        queue_for(&state, "s", "copilot", "earlier");
        assert!(is_queued_now(&state, message("a", "A")));
        // The thread was idle, so it goes before what waited there for another.
        assert_eq!(text(take_next(&state, "s")).as_deref(), Some("A"));
        for (id, text) in [("b", "B"), ("c", "C")] {
            assert!(is_queued_now(&state, message(id, text)));
            assert!(take_next(&state, "s").is_none());
        }
        assert_eq!(waiting(&state), ["earlier", "B", "C"]);
        for next in ["earlier", "B\n\nC"] {
            run_turn(&state, "s");
            assert_eq!(text(take_at_turn_end(&state, "s")).as_deref(), Some(next));
        }
    }

    /// The first time it's asked for, the message can be anywhere by now.
    #[test]
    fn a_message_asked_for_twice_at_once_is_queued_once() {
        let state = test_state();
        assert!(is_queued_now(&state, message("a", "A")));
        assert!(!is_queued_now(&state, message("a", "A")));
        // On its way: it isn't in the queue, nor in the thread yet.
        take_next(&state, "s").unwrap();
        assert!(!is_queued_now(&state, message("a", "A")));
        run_turn(&state, "s");
        assert!(!is_queued_now(&state, message("a", "A")));
        assert!(list(&state, "s").is_empty());
    }

    #[test]
    fn a_claimed_thread_sends_nothing_until_that_is_over() {
        let t = crate::app_context::tests::test_context();
        let state = &t.ctx.state;
        generating(state, "s", true);
        assert!(Claim::of(&t.ctx, "s").is_none());
        generating(state, "s", false);
        let claim = Claim::of(&t.ctx, "s").unwrap();
        queue(state, "s", "one");
        assert!(take_next(state, "s").is_none());
        assert!(Claim::of(&t.ctx, "s").is_none());
        drop(claim);
        assert_eq!(text(take_next(state, "s")).as_deref(), Some("one"));
    }

    /// Wherever it is by then: in the queue, on its way, or in the thread.
    #[test]
    fn the_same_message_isnt_queued_twice() {
        let t = crate::app_context::tests::test_context();
        let state = &t.ctx.state;
        let message = || message("c1", "one");
        assert!(!has(state, "s", "c1"));
        let queue = || db::enqueue_message(&state.db, "s", message()).unwrap();
        assert!(matches!(queue(), Enqueued::Queued(_)));
        assert_eq!(queue(), Enqueued::Known);
        assert!(has(state, "s", "c1"));
        let (taken, token) = take_next(state, "s").unwrap();
        assert!(has(state, "s", "c1"));
        // It couldn't be sent.
        let put = || db::requeue_at_head(&state.db, &taken, "no");
        assert!(state.message_queue.put_back("s", token, put));
        assert!(has(state, "s", "c1"));
        take_next(state, "s").unwrap();
        run_turn(state, "s");
        assert!(has(state, "s", "c1"));
        assert!(!has(state, "s", "c2"));
        assert!(!has(state, "other", "c1"));
    }

    /// A turn of "s" from start to end, then what its end takes from the queue.
    fn turn(t: &TestContext, outcome: TurnOutcome) -> Option<String> {
        crate::thread::turn_started(&t.ctx, "s", false);
        crate::thread::turn_ended(&t.ctx, "s", outcome, None);
        text(take_at_turn_end(&t.ctx.state, "s"))
    }

    #[test]
    fn a_failed_turn_holds_the_queue_until_one_goes_well() {
        let t = test_context();
        queue(&t.ctx.state, "s", "one");
        queue(&t.ctx.state, "s", "two");
        assert_eq!(turn(&t, TurnOutcome::Failed), None);
        // Nothing else sends it either: a command that ends there, say.
        assert!(take_next(&t.ctx.state, "s").is_none());
        assert_eq!(turn(&t, TurnOutcome::Failed), None);
        let sent = turn(&t, TurnOutcome::Done);
        assert_eq!(sent.as_deref(), Some("one\n\ntwo"));
    }

    #[test]
    fn send_now_goes_on_after_a_failure() {
        let t = test_context();
        let state = &t.ctx.state;
        queue(state, "s", "one");
        let two = queue(state, "s", "two");
        assert_eq!(turn(&t, TurnOutcome::Failed), None);
        assert!(pick(state, "s", two));
        assert!(!send_now_stops_turn(state, "s"));
        assert_eq!(text(take_next(state, "s")).as_deref(), Some("two"));
        assert_eq!(turn(&t, TurnOutcome::Done).as_deref(), Some("one"));
    }

    #[test]
    fn another_message_goes_on_after_a_failure() {
        let t = test_context();
        let state = &t.ctx.state;
        queue(state, "s", "one");
        assert_eq!(turn(&t, TurnOutcome::Failed), None);
        assert!(is_queued_now(state, message("a", "new")));
        assert_eq!(text(take_next(state, "s")).as_deref(), Some("one\n\nnew"));
    }

    /// Also when the agent answers the stop with an error.
    #[test]
    fn send_now_on_a_busy_thread_goes_however_the_turn_ends() {
        let t = test_context();
        let state = &t.ctx.state;
        queue(state, "s", "one");
        let two = queue(state, "s", "two");
        crate::thread::turn_started(&t.ctx, "s", false);
        assert!(pick(state, "s", two));
        assert!(send_now_stops_turn(state, "s"));
        // Nor does another message undo it.
        assert!(is_queued_now(state, message("a", "new")));
        crate::thread::turn_ended(&t.ctx, "s", TurnOutcome::Failed, None);
        assert_eq!(text(take_at_turn_end(state, "s")).as_deref(), Some("two"));
    }

    #[tokio::test]
    async fn a_message_whose_agent_is_gone_goes_back_with_the_error() {
        let t = crate::app_context::tests::test_context();
        queue(&t.ctx.state, "s", "one");
        let (run, token) = take_next(&t.ctx.state, "s").unwrap();

        // No agent is set up in a test's context, so "claude" can't be found.
        deliver(&t.ctx, run, token).await;

        let queue = list(&t.ctx.state, "s");
        assert_eq!(queue[0].text, "one");
        assert!(queue[0].error.as_deref().unwrap().contains("was deleted"));
        // It waits for the user there.
        assert!(take_next(&t.ctx.state, "s").is_none());
    }
}
