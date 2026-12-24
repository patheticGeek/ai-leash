//! What a phone can ask the computer for (`ClientMessage::Request`) and follow
//! (`ClientMessage::Subscribe`), once connected: the methods and topics, with
//! what goes in and comes out. `packages/core/src/remote/rpc.ts` mirrors it.
//!
//! These are shapes of their own, under the rules in this crate's `AGENTS.md`,
//! not those of the commands the computer's own window calls.
//!
//! - A method's name is `<feature>.<what>`: only a side that lists the feature
//!   knows it.
//! - What goes in and comes out is always an object, so either can get more
//!   fields.

use crate::remote::{feature, RemoteThread};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The longest message either side takes. A longer one ends the connection,
/// so neither sends it: a phone's request isn't made, and the computer's
/// answer is `ErrorCode::TooLarge`.
pub const MAX_MESSAGE_BYTES: usize = 1024 * 1024;

pub mod method {
    /// `ThreadsGetParams` to `ThreadsGetResult`.
    pub const THREADS_GET: &str = "threads.get";
}

/// The feature a method belongs to.
pub fn feature_of(method: &str) -> &str {
    method.split_once('.').map_or("", |(feature, _)| feature)
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Request {
    /// The phone's own, for telling the answers apart. They come in any order.
    pub id: String,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RpcError {
    pub code: ErrorCode,
    /// For the phone's user.
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    /// This computer doesn't have it, or the phone didn't list its feature.
    UnknownMethod,
    UnknownTopic,
    InvalidParams,
    /// The computer's user doesn't let this phone do it.
    NotAllowed,
    /// What it's about isn't there (any more).
    NotFound,
    /// The answer is over `MAX_MESSAGE_BYTES`.
    TooLarge,
    /// The phone already waits for, or follows, too much at once.
    Busy,
    /// It took too long. It may still have been done.
    Timeout,
    /// Of a subscription: the phone fell behind and missed some.
    Lagged,
    /// It was tried, and didn't work.
    Failed,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadsGetParams {
    pub thread_id: String,
}

/// `NotFound` for one that isn't in the phone's list.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ThreadsGetResult {
    pub thread: RemoteThread,
}

/// Something to follow. Written as text, such as `thread:<id>`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Topic {
    /// One thread, with `ThreadTopicEvent`s.
    Thread(String),
}

impl Topic {
    /// None: this build doesn't have it.
    pub fn parse(topic: &str) -> Option<Self> {
        match topic.split_once(':')? {
            ("thread", id) if !id.is_empty() => Some(Self::Thread(id.to_string())),
            _ => None,
        }
    }

    pub fn feature(&self) -> &'static str {
        match self {
            Self::Thread(_) => feature::THREADS,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ThreadTopicEvent {
    /// How it's listed changed.
    Thread { thread: RemoteThread },
    /// A newer computer's.
    #[serde(other)]
    Unknown,
}
