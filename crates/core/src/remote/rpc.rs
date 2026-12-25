//! What a phone asks for, and what it follows (`ai_leash_protocol::rpc`). One
//! `Rpc` per connection: whatever still runs or is followed ends with it.
//!
//! A method is a line in `route`, a topic one in `Topic` and `needed_for`, with
//! its events from `event_for` or `events`. Each says what the phone has to be allowed (`Access`), and a
//! method calls what the window's own command calls, turned into the
//! protocol's shapes. The user says how much that is, for each phone
//! (`Remote::access`), and can change it while the phone is connected.

use super::board;
use super::compose::{self, Uploads};
use super::drafts;
use super::files;
use super::git;
use super::hub::{follow, Following, TopicEvent, TopicPayload};
use super::new_thread;
use super::preferences;
use super::review;
use super::thread_actions;
use super::transcript;
use super::usage_limits;
use crate::app_context::AppContext;
use crate::db;
use crate::state::{blocking, AppState};
use ai_leash_protocol::remote::{feature, AccessLevel, Agreed, HostMessage, RemoteAccess};
use ai_leash_protocol::rpc::{
    feature_of, method, ErrorCode, Request, RpcError, RunningTerminal, SideThread, SubAgent,
    SubAgentState, ThreadTopicEvent, ThreadsDoneParams, ThreadsDoneResult, ThreadsGetParams,
    ThreadsGetResult, ThreadsHistoryParams, ThreadsRelatedParams, ThreadsRelatedResult,
    ThreadsStatusParams, ThreadsStatusResult, Topic, MAX_MESSAGE_BYTES,
};
use futures_util::future::BoxFuture;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::future::Future;
use std::time::Duration;
use tokio::sync::broadcast::{self, error::TryRecvError};
use tokio::task::JoinSet;
use tokio::time::timeout;

/// As the MCP SDK's default (`DEFAULT_REQUEST_TIMEOUT_MSEC`). The phone waits
/// a little longer (`hostClient.ts`), so it hears of this one.
const ANSWER_WITHIN: Duration = Duration::from_secs(60);

/// Of a background terminal's name, which can be a whole script: more than a
/// row shows.
const TERMINAL_NAME_BYTES: usize = 1000;

/// Requests under way, and topics followed, per connection. What HTTP/2 says
/// to allow at least (RFC 9113, `SETTINGS_MAX_CONCURRENT_STREAMS`).
pub(super) const AT_ONCE: usize = 100;

/// What a phone may do on this computer, least first: each includes those
/// before it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Access {
    /// What every paired phone can: see the list, read a thread, be notified,
    /// answer.
    Read,
    /// Everything else, also what runs commands of one's own: terminals,
    /// `!command`, and adding or editing Actions.
    ReadWrite,
}

impl From<AccessLevel> for Access {
    fn from(level: AccessLevel) -> Self {
        match level {
            AccessLevel::ReadWrite => Self::ReadWrite,
            AccessLevel::Read | AccessLevel::Unknown => Self::Read,
        }
    }
}

/// What the user lets this phone do. Asked again for every request, new
/// subscription and event, so a change counts at once.
fn access_of(state: &AppState, phone_id: &str) -> Access {
    state.remote.access.of(phone_id).unwrap_or_default().into()
}

/// The one check of whether a phone may do something.
fn authorize(state: &AppState, caller: &Caller, needs: Access) -> Result<(), RpcError> {
    if access_of(state, &caller.phone_id) >= needs {
        return Ok(());
    }
    Err(error(
        ErrorCode::NotAllowed,
        "Give this phone Read & write on the computer, in Settings > Connectivity.",
    ))
}

/// Who asks.
#[derive(Clone)]
pub struct Caller {
    /// `pairing::phone_id`: the paired phone's row.
    pub phone_id: String,
    pub agreed: Agreed,
    /// Without it anyone on the network can read along, or pretend to be the
    /// phone: it gets nothing here, whatever its `Access`.
    pub is_encrypted: bool,
}

impl Caller {
    fn check_encrypted(&self) -> Result<(), RpcError> {
        if self.is_encrypted {
            return Ok(());
        }
        Err(error(
            ErrorCode::NotAllowed,
            "That needs an encrypted connection. Update AI Leash on your phone.",
        ))
    }
}

pub(super) type Answer = Result<Value, RpcError>;

pub(super) fn error(code: ErrorCode, message: impl Into<String>) -> RpcError {
    RpcError {
        code,
        message: message.into(),
    }
}

/// What a method needs, and its work, which doesn't start before it's
/// awaited. None: there's no such method.
fn route(
    ctx: &AppContext,
    caller: &Caller,
    uploads: &Uploads,
    request: Request,
) -> Option<(Access, BoxFuture<'static, Answer>)> {
    let feature = feature_of(&request.method);
    if !caller.agreed.has(feature) {
        return None;
    }
    // For what's answered to some phones only.
    let access = || access_of(&ctx.state, &caller.phone_id);
    if feature == feature::COMPOSE {
        let work = compose::route(ctx, uploads, &request.method, request.params)?;
        return Some((Access::ReadWrite, work));
    }
    if feature == feature::NEW_THREAD {
        let work = new_thread::route(ctx, &request.method, request.params)?;
        return Some((Access::ReadWrite, work));
    }
    if feature == feature::THREAD_ACTIONS {
        let work = thread_actions::route(ctx, &request.method, request.params)?;
        return Some((Access::ReadWrite, work));
    }
    if feature == feature::USAGE {
        return usage_limits::route(ctx, &request.method, request.params);
    }
    if feature == feature::BOARD {
        return board::route(ctx, &request.method, request.params);
    }
    if feature == feature::REVIEW {
        return review::route(ctx, access(), &request.method, request.params);
    }
    if feature == feature::FILES {
        return files::route(ctx, access(), &request.method, request.params);
    }
    if feature == feature::GIT {
        return git::route(ctx, &request.method, request.params);
    }
    if feature == feature::PREFERENCES {
        return preferences::route(ctx, &request.method, request.params);
    }
    if feature == feature::DRAFTS {
        let work = drafts::route(ctx, &request.method, request.params)?;
        return Some((Access::ReadWrite, work));
    }
    let (ctx, caller, params) = (ctx.clone(), caller.clone(), request.params);
    Some(match request.method.as_str() {
        // The phone has the list already, and answers better for having read
        // what it's about.
        method::THREADS_GET => (Access::Read, Box::pin(threads_get(ctx, caller, params))),
        method::THREADS_HISTORY => (Access::Read, Box::pin(threads_history(ctx, params))),
        method::THREADS_STATUS => (Access::Read, Box::pin(threads_status(ctx, params))),
        method::THREADS_RELATED => (Access::Read, Box::pin(threads_related(ctx, params))),
        method::THREADS_DONE => (Access::Read, Box::pin(threads_done(ctx, caller, params))),
        _ => return None,
    })
}

async fn threads_get(ctx: AppContext, caller: Caller, params: Value) -> Answer {
    let ThreadsGetParams { thread_id } = read(params)?;
    let state = ctx.state.clone();
    let thread = blocking(move || Ok(state.remote.hub.thread(&state, &thread_id)))
        .await
        .map_err(|e| error(ErrorCode::Failed, e))?
        .ok_or_else(|| error(ErrorCode::NotFound, "That thread isn't in the list."))?;
    write(ThreadsGetResult {
        thread: thread.limited_to(&caller.agreed),
    })
}

async fn threads_done(ctx: AppContext, caller: Caller, params: Value) -> Answer {
    let params: ThreadsDoneParams = read(params)?;
    let state = ctx.state.clone();
    let page = blocking(move || Ok(state.remote.hub.done_page(&state, params)))
        .await
        .map_err(|e| error(ErrorCode::Failed, e))?;
    let threads = page.threads.into_iter();
    write(ThreadsDoneResult {
        threads: threads.map(|t| t.limited_to(&caller.agreed)).collect(),
        ..page
    })
}

/// `work` on `thread_id`, if there is such a thread, off the async runtime.
pub(super) async fn with_thread<T: Send + 'static>(
    ctx: AppContext,
    thread_id: String,
    work: impl FnOnce(&AppContext, String) -> T + Send + 'static,
) -> Result<T, RpcError> {
    blocking(move || Ok(db::get_thread(&ctx.state.db, &thread_id).map(|_| work(&ctx, thread_id))))
        .await
        .map_err(|e| error(ErrorCode::Failed, e))?
        .ok_or_else(|| error(ErrorCode::NotFound, "That thread is gone."))
}

async fn threads_history(ctx: AppContext, params: Value) -> Answer {
    let ThreadsHistoryParams {
        thread_id,
        before,
        limit,
    } = read(params)?;
    let page = with_thread(ctx, thread_id, move |ctx, id| {
        transcript::page(db::load_messages(&ctx.state.db, &id), before, limit)
    });
    write(page.await?)
}

async fn threads_status(ctx: AppContext, params: Value) -> Answer {
    let ThreadsStatusParams { thread_id } = read(params)?;
    let status = with_thread(ctx, thread_id, |ctx, id| {
        let limit = crate::acp::rate_limit::get_rate_limit_resume(ctx, id.clone());
        ThreadsStatusResult {
            usage: crate::thread::usage::get_context_usage(ctx, id).map(transcript::context_usage),
            rate_limit: limit.map(transcript::rate_limit),
        }
    });
    write(status.await?)
}

async fn threads_related(ctx: AppContext, params: Value) -> Answer {
    let ThreadsRelatedParams { thread_id } = read(params)?;
    let related = with_thread(ctx, thread_id, |ctx, id| {
        let db = &ctx.state.db;
        let sub_agents = db::list_sub_agents_for_parent(db, &id, usize::MAX);
        let side_threads = db::side_threads_of(db, &id);
        ThreadsRelatedResult {
            sub_agents: sub_agents.into_iter().map(sub_agent).collect(),
            side_threads: side_threads
                .iter()
                .filter_map(|id| db::get_thread(db, id))
                // One nothing was written in has none.
                .filter(|thread| thread.title.is_some())
                .map(|thread| side_thread(ctx, thread))
                .collect(),
            terminals: running_terminals(ctx, &id),
        }
    });
    write(related.await?)
}

pub(super) fn side_thread(ctx: &AppContext, thread: db::ThreadSummary) -> SideThread {
    SideThread {
        running_since: ctx.state.remote.hub.running_since(&thread.id),
        id: thread.id,
        title: thread.title,
        updated_at: thread.updated_at,
    }
}

/// The background terminals that run under a thread, named as in the window.
fn running_terminals(ctx: &AppContext, thread_id: &str) -> Vec<RunningTerminal> {
    let all = ctx.state.bg_terminals.for_owner(thread_id);
    let running = all.iter().filter_map(|term| {
        let started_at = {
            let run = term.run.lock().unwrap();
            run.is_running().then_some(run.started_at)?
        };
        let mut name = term.title.as_ref().unwrap_or(&term.command).clone();
        review::cut(&mut name, TERMINAL_NAME_BYTES);
        Some(RunningTerminal {
            id: term.id.clone(),
            thread_id: term.thread_id.clone(),
            name,
            started_at,
        })
    });
    running.collect()
}

fn sub_agent(agent: db::SubAgentSummary) -> SubAgent {
    SubAgent {
        id: agent.id,
        description: agent.description,
        state: match agent.status.as_str() {
            "running" => SubAgentState::Running,
            "done" => SubAgentState::Finished,
            _ => SubAgentState::Failed,
        },
        model: agent.model,
        effort: agent.effort,
        started_at: agent.started_at,
        finished_at: agent.finished_at,
        limit_resets_at: agent.rate_limit_reset_at.map(|at| at / 1000),
    }
}

pub(super) fn read<T: DeserializeOwned>(params: Value) -> Result<T, RpcError> {
    serde_json::from_value(params).map_err(|e| error(ErrorCode::InvalidParams, e.to_string()))
}

pub(super) fn write(result: impl Serialize) -> Answer {
    serde_json::to_value(result).map_err(|e| error(ErrorCode::Failed, e.to_string()))
}

/// The answer as it's sent: what went wrong instead, if it took too long or
/// is too long.
async fn respond(id: String, within: Duration, work: impl Future<Output = Answer>) -> HostMessage {
    let answer = timeout(within, work)
        .await
        .unwrap_or_else(|_| Err(error(ErrorCode::Timeout, "The computer took too long.")));
    let response = response(id.clone(), answer);
    let length = serde_json::to_string(&response).map_or(0, |text| text.len());
    if length <= MAX_MESSAGE_BYTES {
        return response;
    }
    let too_large = error(ErrorCode::TooLarge, "That's too much to send to a phone.");
    self::response(id, Err(too_large))
}

fn response(id: String, answer: Answer) -> HostMessage {
    let (result, error) = match answer {
        Ok(result) => (Some(result), None),
        Err(error) => (None, Some(error)),
    };
    HostMessage::Response { id, result, error }
}

/// One phone's requests and subscriptions, for as long as it's connected.
pub struct Rpc {
    ctx: AppContext,
    caller: Caller,
    /// Dropping it stops them.
    under_way: JoinSet<HostMessage>,
    /// By the name the phone gave each.
    topics: HashMap<String, Followed>,
    /// What happens on every topic a phone follows, this one or another.
    topic_events: broadcast::Receiver<TopicEvent>,
    /// Files it's sending, which go with it.
    uploads: Uploads,
}

struct Followed {
    topic: Topic,
    needs: Access,
    /// Its events are told while this is here.
    _following: Following,
}

impl Rpc {
    pub fn new(ctx: &AppContext, caller: Caller) -> Self {
        Self {
            ctx: ctx.clone(),
            caller,
            under_way: JoinSet::new(),
            topics: HashMap::new(),
            topic_events: ctx.state.remote.hub.topic_events(),
            uploads: Uploads::default(),
        }
    }

    /// What the phone is told it may do: over an unencrypted connection that's
    /// the least, whatever the user chose.
    pub fn access(&self) -> RemoteAccess {
        if !self.caller.is_encrypted {
            return RemoteAccess::default();
        }
        let level = self.ctx.state.remote.access.of(&self.caller.phone_id);
        RemoteAccess {
            level: level.unwrap_or_default(),
        }
    }

    fn access_message(&self) -> Option<HostMessage> {
        let access = self.access();
        HostMessage::Access { access }.limited_to(&self.caller.agreed)
    }

    /// The user changed what the phone may do: that, and the topics it can no
    /// longer follow.
    pub fn on_access_changed(&mut self) -> Vec<HostMessage> {
        let mut messages = Vec::from_iter(self.access_message());
        let (state, caller) = (&self.ctx.state, &self.caller);
        self.topics.retain(|name, followed| {
            let Err(error) = authorize(state, caller, followed.needs) else {
                return true;
            };
            let topic = name.clone();
            messages.push(HostMessage::Unsubscribed { topic, error });
            false
        });
        messages
    }

    /// Starts on a request: its answer comes from `next_response`, or here
    /// when there's nothing to do for it.
    pub fn request(&mut self, request: Request) -> Option<HostMessage> {
        let id = request.id.clone();
        let refused = if let Err(refused) = self.caller.check_encrypted() {
            refused
        } else if self.under_way.len() >= AT_ONCE {
            error(ErrorCode::Busy, "The phone asked for too much at once.")
        } else {
            match route(&self.ctx, &self.caller, &self.uploads, request) {
                None => error(
                    ErrorCode::UnknownMethod,
                    "AI Leash on the computer can't do that. Update it there.",
                ),
                Some((needs, work)) => match authorize(&self.ctx.state, &self.caller, needs) {
                    Err(refused) => refused,
                    Ok(()) => {
                        self.under_way.spawn(respond(id, ANSWER_WITHIN, work));
                        return None;
                    }
                },
            }
        };
        Some(response(id, Err(refused)))
    }

    /// What the phone is told next: an answer that's ready, or what happened
    /// on a topic it follows. A request that panicked has no answer, and the
    /// phone stops waiting by itself.
    pub async fn next(&mut self) -> Vec<HostMessage> {
        tokio::select! {
            Some(answered) = self.under_way.join_next() => {
                // Before it, what it may already count on: whatever comes
                // after an answer happened after it, too.
                let mut messages = self.events(None);
                messages.extend(answered);
                messages
            }
            event = self.topic_events.recv() => match event {
                Ok(event) => self.events(Some(event)),
                Err(_) => self.lagged(),
            },
        }
    }

    /// `first` and all that waits after it, as this phone follows it.
    fn events(&mut self, first: Option<TopicEvent>) -> Vec<HostMessage> {
        let mut events: Vec<TopicEvent> = Vec::new();
        let mut next = first.map_or_else(|| self.topic_events.try_recv(), Ok);
        loop {
            match next {
                Ok((topic, event)) => {
                    let is_joined = events
                        .last_mut()
                        .is_some_and(|(last, so_far)| *last == topic && join(so_far, &event));
                    if !is_joined {
                        events.push((topic, event));
                    }
                }
                Err(TryRecvError::Lagged(_)) => return self.lagged(),
                Err(TryRecvError::Empty | TryRecvError::Closed) => break,
            }
            next = self.topic_events.try_recv();
        }
        let told = events
            .into_iter()
            .filter_map(|(topic, event)| self.on_topic(&topic, event));
        told.collect()
    }

    /// `event` as an event of `topic` as this phone named it, if it follows it.
    /// If it may no longer, that's what it's told.
    fn on_topic(&mut self, topic: &Topic, event: TopicPayload) -> Option<HostMessage> {
        let (name, followed) = self.topics.iter().find(|(_, f)| f.topic == *topic)?;
        let (name, needs) = (name.clone(), followed.needs);
        if let Err(error) = authorize(&self.ctx.state, &self.caller, needs) {
            self.topics.remove(&name);
            return Some(HostMessage::Unsubscribed { topic: name, error });
        }
        Some(HostMessage::Event {
            topic: name,
            payload: serde_json::to_value(event).ok()?,
        })
    }

    /// Follows a topic from here on. Says so only if it can't.
    pub fn subscribe(&mut self, name: String) -> Option<HostMessage> {
        if let Err(error) = self.caller.check_encrypted() {
            return Some(HostMessage::Unsubscribed { topic: name, error });
        }
        let refused = match Topic::parse(&name) {
            Some(topic) if self.caller.agreed.has(topic.feature()) => {
                if self.topics.len() >= AT_ONCE && !self.topics.contains_key(&name) {
                    error(ErrorCode::Busy, "The phone follows too much at once.")
                } else {
                    let needs = needed_for(&topic);
                    match authorize(&self.ctx.state, &self.caller, needs) {
                        Err(refused) => refused,
                        Ok(()) => {
                            self.follow(name, topic, needs);
                            return None;
                        }
                    }
                }
            }
            _ => error(
                ErrorCode::UnknownTopic,
                "AI Leash on the computer can't do that. Update it there.",
            ),
        };
        self.topics.remove(&name);
        Some(HostMessage::Unsubscribed {
            topic: name,
            error: refused,
        })
    }

    fn follow(&mut self, name: String, topic: Topic, needs: Access) {
        let followed = Followed {
            _following: follow(&self.ctx.state, &topic),
            topic,
            needs,
        };
        self.topics.insert(name, followed);
    }

    pub fn unsubscribe(&mut self, name: &str) {
        self.topics.remove(name);
    }

    /// What `message`, which goes to every phone, is on a topic this one
    /// follows. If it may no longer, that's what it's told.
    pub fn event_for(&mut self, message: &HostMessage) -> Option<HostMessage> {
        let HostMessage::Thread { thread } = message else {
            return None;
        };
        let limited = thread.clone().limited_to(&self.caller.agreed);
        let topic = Topic::Thread(thread.id.clone());
        let event = ThreadTopicEvent::Thread { thread: limited };
        self.on_topic(&topic, TopicPayload::Thread(event))
    }

    /// The phone missed some events, there's no telling which: it starts over
    /// with every topic. What it may do can be among what it missed.
    pub fn fell_behind(&mut self) -> Vec<HostMessage> {
        let mut messages = Vec::from_iter(self.access_message());
        messages.extend(self.lagged());
        messages
    }

    /// The same, of what happened on the topics.
    fn lagged(&mut self) -> Vec<HostMessage> {
        // What's left of it is about topics that end here.
        self.topic_events = self.ctx.state.remote.hub.topic_events();
        let ended = self
            .topics
            .drain()
            .map(|(topic, _)| HostMessage::Unsubscribed {
                topic,
                error: error(ErrorCode::Lagged, "The phone fell behind."),
            });
        ended.collect()
    }
}

fn needed_for(topic: &Topic) -> Access {
    match topic {
        // Every phone is told these changes anyway.
        Topic::Thread(_) => Access::Read,
        Topic::Compose(_) | Topic::Drafts(_) => Access::ReadWrite,
        Topic::Board(_) | Topic::Review(_) => Access::Read,
    }
}

/// Puts `next` into `last`, on the same topic, if one event can say both.
fn join(last: &mut TopicPayload, next: &TopicPayload) -> bool {
    match (last, next) {
        (TopicPayload::Thread(last), TopicPayload::Thread(next)) => transcript::join(last, next),
        (TopicPayload::Compose(last), TopicPayload::Compose(next)) => compose::join(last, next),
        (TopicPayload::Board(last), TopicPayload::Board(next)) => last == next,
        (TopicPayload::Review(last), TopicPayload::Review(next)) => last == next,
        // The latest says it.
        (TopicPayload::Drafts(last), TopicPayload::Drafts(next)) => {
            last.clone_from(next);
            true
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::{test_context, TestContext};
    use ai_leash_protocol::remote::Offer;
    use serde_json::json;

    fn caller() -> Caller {
        Caller {
            phone_id: "p1".into(),
            agreed: Offer::ours().agree(&Offer::ours()).unwrap(),
            is_encrypted: true,
        }
    }

    fn code(message: &HostMessage) -> Option<ErrorCode> {
        match message {
            HostMessage::Response { error, .. } => error.as_ref().map(|e| e.code),
            HostMessage::Unsubscribed { error, .. } => Some(error.code),
            _ => None,
        }
    }

    fn allow(t: &TestContext, level: AccessLevel) {
        let saved = t.ctx.state.remote.access.after("p1", || Ok(Some(level)));
        assert_eq!(saved, Ok(Some(level)));
    }

    #[test]
    fn more_than_reading_needs_the_users_leave() {
        let t = test_context();
        let may = |needs| authorize(&t.ctx.state, &caller(), needs);
        // One the user hasn't said anything about, and one from a newer build.
        assert!(may(Access::Read).is_ok());
        assert!(may(Access::ReadWrite).is_err());
        allow(&t, AccessLevel::Unknown);
        assert!(may(Access::ReadWrite).is_err());

        allow(&t, AccessLevel::ReadWrite);
        assert!(may(Access::Read).is_ok() && may(Access::ReadWrite).is_ok());
        allow(&t, AccessLevel::Read);
        assert!(may(Access::Read).is_ok());
        let refused = may(Access::ReadWrite).unwrap_err();
        assert_eq!(refused.code, ErrorCode::NotAllowed);
        assert!(refused.message.contains("Read & write"));
    }

    #[test]
    fn a_phone_that_may_do_less_stops_following_what_takes_more() {
        let t = test_context();
        allow(&t, AccessLevel::ReadWrite);
        let mut rpc = Rpc::new(&t.ctx, caller());
        for (name, needs) in [("read", Access::Read), ("write", Access::ReadWrite)] {
            let topic = Topic::Thread(name.into());
            rpc.follow(name.into(), topic, needs);
        }
        let mut change = |level| {
            allow(&t, level);
            let messages = rpc.on_access_changed();
            let access = RemoteAccess { level };
            assert_eq!(messages[0], HostMessage::Access { access });
            let ended = messages[1..].iter().map(|message| match message {
                HostMessage::Unsubscribed { topic, error } => {
                    assert_eq!(error.code, ErrorCode::NotAllowed);
                    topic.clone()
                }
                other => panic!("{other:?}"),
            });
            ended.collect::<Vec<_>>()
        };
        assert_eq!(change(AccessLevel::Read), ["write"]);
        // Allowed again, it has to subscribe again.
        assert!(change(AccessLevel::ReadWrite).is_empty());
        assert_eq!(Vec::from_iter(rpc.topics.keys()), ["read"]);
    }

    #[test]
    fn an_unencrypted_phone_is_told_it_can_do_the_least() {
        let t = test_context();
        allow(&t, AccessLevel::ReadWrite);
        let mut caller = caller();
        let access = Rpc::new(&t.ctx, caller.clone()).access();
        assert_eq!(access.level, AccessLevel::ReadWrite);
        caller.is_encrypted = false;
        let access = Rpc::new(&t.ctx, caller).access();
        assert_eq!(access, RemoteAccess::default());
    }

    #[tokio::test]
    async fn a_request_always_gets_an_answer() {
        let second = Duration::from_secs(1);
        let fine = respond("a".into(), second, async { Ok(json!({ "n": 1 })) }).await;
        assert_eq!(fine, response("a".into(), Ok(json!({ "n": 1 }))));
        let never = std::future::pending::<Answer>();
        let late = respond("b".into(), Duration::ZERO, never).await;
        assert_eq!(code(&late), Some(ErrorCode::Timeout));
        let long = async { Ok(json!({ "text": "x".repeat(MAX_MESSAGE_BYTES) })) };
        let long = respond("c".into(), second, long).await;
        assert_eq!(code(&long), Some(ErrorCode::TooLarge));
        assert!(matches!(long, HostMessage::Response { id, .. } if id == "c"));
    }

    #[tokio::test]
    async fn one_phone_can_only_ask_and_follow_so_much_at_once() {
        let t = test_context();
        let mut rpc = Rpc::new(&t.ctx, caller());
        for _ in 0..AT_ONCE {
            rpc.under_way.spawn(std::future::pending());
        }
        let request = Request {
            id: "a".into(),
            method: method::THREADS_GET.into(),
            params: json!({ "threadId": "t1" }),
        };
        let busy = rpc.request(request).unwrap();
        assert_eq!(code(&busy), Some(ErrorCode::Busy));

        for n in 0..AT_ONCE {
            assert_eq!(rpc.subscribe(format!("thread:{n}")), None);
        }
        // One it follows already is no more than before.
        assert_eq!(rpc.subscribe("thread:0".into()), None);
        let busy = rpc.subscribe("thread:x".into()).unwrap();
        assert_eq!(code(&busy), Some(ErrorCode::Busy));

        let mut ended = rpc.fell_behind();
        assert!(matches!(ended.remove(0), HostMessage::Access { .. }));
        assert_eq!(ended.len(), AT_ONCE);
        assert!(ended.iter().all(|m| code(m) == Some(ErrorCode::Lagged)));
        assert_eq!(rpc.subscribe("thread:x".into()), None);
    }
}
