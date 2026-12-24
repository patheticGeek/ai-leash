//! What a phone asks for, and what it follows (`ai_leash_protocol::rpc`). One
//! `Rpc` per connection: whatever still runs or is followed ends with it.
//!
//! A method is a line in `route`, a topic one in `Rpc::subscribe` and
//! `event_for`. Each says what the phone has to be allowed (`Access`), and a
//! method calls what the window's own command calls, turned into the
//! protocol's shapes. The user says how much that is, for each phone
//! (`Remote::access`), and can change it while the phone is connected.

use crate::app_context::AppContext;
use crate::state::{blocking, AppState};
use ai_leash_protocol::remote::{AccessLevel, Agreed, HostMessage, RemoteAccess};
use ai_leash_protocol::rpc::{
    feature_of, method, ErrorCode, Request, RpcError, ThreadTopicEvent, ThreadsGetParams,
    ThreadsGetResult, Topic, MAX_MESSAGE_BYTES,
};
use futures_util::future::BoxFuture;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::future::Future;
use std::time::Duration;
use tokio::task::JoinSet;
use tokio::time::timeout;

/// As the MCP SDK's default (`DEFAULT_REQUEST_TIMEOUT_MSEC`). The phone waits
/// a little longer (`hostClient.ts`), so it hears of this one.
const ANSWER_WITHIN: Duration = Duration::from_secs(60);

/// Requests under way, and topics followed, per connection. What HTTP/2 says
/// to allow at least (RFC 9113, `SETTINGS_MAX_CONCURRENT_STREAMS`).
const AT_ONCE: usize = 100;

/// What a phone may do on this computer, least first: each includes those
/// before it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Access {
    /// What every paired phone can: see the list, be notified, answer.
    NotifyAndAnswer,
    /// Full control: everything but the next.
    Full,
    /// Full control and Terminal access: to run commands of one's own. For
    /// terminals, `!command`, and adding or editing Actions; running and
    /// stopping the Actions there are takes only `Full`.
    Terminal,
}

impl From<RemoteAccess> for Access {
    fn from(access: RemoteAccess) -> Self {
        match access.level {
            AccessLevel::Full if access.terminal => Self::Terminal,
            AccessLevel::Full => Self::Full,
            AccessLevel::NotifyAndAnswer | AccessLevel::Unknown => Self::NotifyAndAnswer,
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
    let switch = match needs {
        Access::Terminal => "Terminal access",
        Access::Full | Access::NotifyAndAnswer => "Full control",
    };
    Err(error(
        ErrorCode::NotAllowed,
        format!("Turn on {switch} for this phone on the computer, in Settings > Connectivity."),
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

type Answer = Result<Value, RpcError>;

fn error(code: ErrorCode, message: impl Into<String>) -> RpcError {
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
    request: Request,
) -> Option<(Access, BoxFuture<'static, Answer>)> {
    if !caller.agreed.has(feature_of(&request.method)) {
        return None;
    }
    let (ctx, caller, params) = (ctx.clone(), caller.clone(), request.params);
    Some(match request.method.as_str() {
        // The phone has the list already.
        method::THREADS_GET => (
            Access::NotifyAndAnswer,
            Box::pin(threads_get(ctx, caller, params)),
        ),
        // Until there are methods that need as much, for the tests.
        #[cfg(test)]
        "threads.needs_full" => (Access::Full, Box::pin(async { write(()) })),
        #[cfg(test)]
        "threads.needs_terminal" => (Access::Terminal, Box::pin(async { write(()) })),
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

fn read<T: DeserializeOwned>(params: Value) -> Result<T, RpcError> {
    serde_json::from_value(params).map_err(|e| error(ErrorCode::InvalidParams, e.to_string()))
}

fn write(result: impl Serialize) -> Answer {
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
}

struct Followed {
    topic: Topic,
    needs: Access,
}

impl Rpc {
    pub fn new(ctx: &AppContext, caller: Caller) -> Self {
        Self {
            ctx: ctx.clone(),
            caller,
            under_way: JoinSet::new(),
            topics: HashMap::new(),
        }
    }

    /// What the phone is told it may do: over an unencrypted connection that's
    /// the least, whatever the user chose.
    pub fn access(&self) -> RemoteAccess {
        if !self.caller.is_encrypted {
            return RemoteAccess::default();
        }
        let access = self.ctx.state.remote.access.of(&self.caller.phone_id);
        access.unwrap_or_default()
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
            match route(&self.ctx, &self.caller, request) {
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

    /// The next answer that's ready. None: nothing is under way. A request
    /// that panicked has none, and the phone stops waiting by itself.
    pub async fn next_response(&mut self) -> Option<HostMessage> {
        loop {
            if let Ok(response) = self.under_way.join_next().await? {
                return Some(response);
            }
        }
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
                            self.topics.insert(name, Followed { topic, needs });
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

    pub fn unsubscribe(&mut self, name: &str) {
        self.topics.remove(name);
    }

    /// What `message`, which goes to every phone, is on a topic this one
    /// follows. If it may no longer, that's what it's told.
    pub fn event_for(&mut self, message: &HostMessage) -> Option<HostMessage> {
        let HostMessage::Thread { thread } = message else {
            return None;
        };
        let (name, followed) = self
            .topics
            .iter()
            .find(|(_, f)| matches!(&f.topic, Topic::Thread(id) if *id == thread.id))?;
        let (name, needs) = (name.clone(), followed.needs);
        if let Err(error) = authorize(&self.ctx.state, &self.caller, needs) {
            self.topics.remove(&name);
            return Some(HostMessage::Unsubscribed { topic: name, error });
        }
        let thread = thread.clone().limited_to(&self.caller.agreed);
        Some(HostMessage::Event {
            topic: name,
            payload: serde_json::to_value(ThreadTopicEvent::Thread { thread }).ok()?,
        })
    }

    /// The phone missed some events, there's no telling which: it starts over
    /// with every topic. What it may do can be among what it missed.
    pub fn fell_behind(&mut self) -> Vec<HostMessage> {
        let mut messages = Vec::from_iter(self.access_message());
        let ended = self
            .topics
            .drain()
            .map(|(topic, _)| HostMessage::Unsubscribed {
                topic,
                error: error(ErrorCode::Lagged, "The phone fell behind."),
            });
        messages.extend(ended);
        messages
    }
}

fn needed_for(topic: &Topic) -> Access {
    match topic {
        // Every phone is told these changes anyway.
        Topic::Thread(_) => Access::NotifyAndAnswer,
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

    fn allow(t: &TestContext, level: AccessLevel, terminal: bool) {
        let access = RemoteAccess { level, terminal };
        let saved = t.ctx.state.remote.access.after("p1", || Ok(Some(access)));
        assert_eq!(saved, Ok(Some(access)));
    }

    #[test]
    fn more_than_answering_needs_the_users_leave() {
        let t = test_context();
        let allowed = || {
            let all = [Access::NotifyAndAnswer, Access::Full, Access::Terminal];
            all.map(|needs| authorize(&t.ctx.state, &caller(), needs).is_ok())
        };
        assert_eq!(allowed(), [true, false, false]);
        allow(&t, AccessLevel::Full, false);
        assert_eq!(allowed(), [true, true, false]);
        let refused = authorize(&t.ctx.state, &caller(), Access::Terminal).unwrap_err();
        assert_eq!(refused.code, ErrorCode::NotAllowed);
        assert!(refused.message.contains("Terminal access"));
        allow(&t, AccessLevel::Full, true);
        assert_eq!(allowed(), [true, true, true]);
        // Terminal access is nothing by itself.
        allow(&t, AccessLevel::NotifyAndAnswer, true);
        assert_eq!(allowed(), [true, false, false]);
    }

    #[test]
    fn a_phone_that_may_do_less_stops_following_what_takes_more() {
        let t = test_context();
        allow(&t, AccessLevel::Full, true);
        let mut rpc = Rpc::new(&t.ctx, caller());
        for (name, needs) in [
            ("all", Access::NotifyAndAnswer),
            ("full", Access::Full),
            ("terminal", Access::Terminal),
        ] {
            let topic = Topic::Thread(name.into());
            rpc.topics.insert(name.into(), Followed { topic, needs });
        }
        let mut change = |level, terminal| {
            allow(&t, level, terminal);
            let messages = rpc.on_access_changed();
            let access = RemoteAccess { level, terminal };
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
        assert_eq!(change(AccessLevel::Full, false), ["terminal"]);
        assert_eq!(change(AccessLevel::NotifyAndAnswer, false), ["full"]);
        // Allowed again, it has to subscribe again.
        assert!(change(AccessLevel::Full, true).is_empty());
        assert_eq!(Vec::from_iter(rpc.topics.keys()), ["all"]);
    }

    #[test]
    fn an_unencrypted_phone_is_told_it_can_do_the_least() {
        let t = test_context();
        allow(&t, AccessLevel::Full, true);
        let mut caller = caller();
        assert!(Rpc::new(&t.ctx, caller.clone()).access().terminal);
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
