//! What a phone asks for, and what it follows (`ai_leash_protocol::rpc`). One
//! `Rpc` per connection: whatever still runs or is followed ends with it.
//!
//! A method is a line in `route`, a topic one in `Rpc::subscribe` and
//! `event_for`. Each says what the phone has to be allowed (`Access`), and a
//! method calls what the window's own command calls, turned into the
//! protocol's shapes.

use crate::app_context::AppContext;
use crate::state::{blocking, AppState};
use ai_leash_protocol::remote::{Agreed, HostMessage};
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

/// What a phone may do on this computer, least first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Access {
    /// What every paired phone can: see the list, be notified, answer.
    NotifyAndAnswer,
    /// Everything. No method needs it yet.
    #[allow(dead_code)]
    Full,
}

/// What the user lets this phone do. Asked again for every request, new
/// subscription and event, so a change counts at once.
///
/// TODO(Task 178): read the phone's level (`paired_phones`, by `phone_id`,
/// `NotifyAndAnswer` for those already there). Keep it in memory: this runs on
/// the connection's task, which mustn't wait for the database.
fn access_of(_state: &AppState, _phone_id: &str) -> Access {
    Access::NotifyAndAnswer
}

/// The one check of whether a phone may do something.
fn authorize(state: &AppState, caller: &Caller, needs: Access) -> Result<(), RpcError> {
    if access_of(state, &caller.phone_id) >= needs {
        return Ok(());
    }
    Err(error(
        ErrorCode::NotAllowed,
        "This phone isn't allowed to do that. Change it on the computer, in Settings > Connectivity.",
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
    topics: HashMap<String, Topic>,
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
                    match authorize(&self.ctx.state, &self.caller, needed_for(&topic)) {
                        Err(refused) => refused,
                        Ok(()) => {
                            self.topics.insert(name, topic);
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
        let (name, topic) = self
            .topics
            .iter()
            .find(|(_, topic)| matches!(topic, Topic::Thread(id) if *id == thread.id))?;
        let (name, needs) = (name.clone(), needed_for(topic));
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
    /// with every topic.
    pub fn fell_behind(&mut self) -> Vec<HostMessage> {
        self.topics
            .drain()
            .map(|(topic, _)| HostMessage::Unsubscribed {
                topic,
                error: error(ErrorCode::Lagged, "The phone fell behind."),
            })
            .collect()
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
    use crate::app_context::tests::test_context;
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

    /// Until Task 178, no phone gets past what they all could before.
    #[test]
    fn more_than_answering_needs_the_users_leave() {
        let t = test_context();
        assert!(authorize(&t.ctx.state, &caller(), Access::NotifyAndAnswer).is_ok());
        let refused = authorize(&t.ctx.state, &caller(), Access::Full).unwrap_err();
        assert_eq!(refused.code, ErrorCode::NotAllowed);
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

        let ended = rpc.fell_behind();
        assert_eq!(ended.len(), AT_ONCE);
        assert!(ended.iter().all(|m| code(m) == Some(ErrorCode::Lagged)));
        assert_eq!(rpc.subscribe("thread:x".into()), None);
    }
}
