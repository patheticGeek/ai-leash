//! How a caller and the host talk, whatever carries it: Tauri's IPC for the
//! desktop window, and the WebSocket for phones once they speak it.
//!
//! ```jsonc
//! // caller → host
//! {"type":"request","id":"…","method":"projects.open","params":{…}}
//! {"type":"subscribe","id":"…","topic":"projects","params":{}}
//! {"type":"unsubscribe","id":"…"}
//! // host → caller
//! {"type":"response","id":"…","result":{…}}     // or "error"
//! {"type":"event","id":"…","state":{…}}         // first, and when it starts over
//! {"type":"event","id":"…","events":[{…},{…}]}  // what happened since, in order
//! {"type":"event","id":"…","error":{…}}         // refused, or ended
//! ```
//!
//! `state` replaces what the caller holds, `events` apply on top of it, and
//! after `error` nothing more comes for that `id`.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Request {
    /// The caller's own, for telling the answers apart. They come in any order.
    pub id: String,
    pub method: String,
    /// An object.
    #[serde(default = "empty")]
    pub params: Value,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Subscribe {
    /// The caller's own: what comes of it has it, and `Unsubscribe` ends it.
    pub id: String,
    pub topic: String,
    /// An object.
    #[serde(default = "empty")]
    pub params: Value,
}

fn empty() -> Value {
    Value::Object(Map::new())
}

/// A caller's message.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ToHost {
    Request(Request),
    Subscribe(Subscribe),
    Unsubscribe {
        id: String,
    },
    /// A newer caller's.
    #[serde(other)]
    Unknown,
}

/// The host's message. The types are a topic's own where the host writes one.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(concrete(S = ts_rs::Dummy, E = ts_rs::Dummy)))]
#[serde(tag = "type", rename_all = "snake_case")]
// On its own: ts-rs can't read it, and skips what's beside it.
#[serde(bound(deserialize = "S: Deserialize<'de>, E: Deserialize<'de>"))]
pub enum FromHost<S = Value, E = Value> {
    /// Has one of the two.
    Response {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional, type = "unknown"))]
        result: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        error: Option<HostError>,
    },
    /// Has one of the three.
    Event {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional, type = "unknown"))]
        state: Option<S>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional, type = "Array<unknown>"))]
        events: Option<Vec<E>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        error: Option<HostError>,
    },
    /// A newer host's.
    #[serde(other)]
    Unknown,
}

impl FromHost {
    pub fn response(id: String, answer: Result<Value, HostError>) -> Self {
        let (result, error) = match answer {
            Ok(result) => (Some(result), None),
            Err(error) => (None, Some(error)),
        };
        Self::Response { id, result, error }
    }
}

/// Why something wasn't done.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct HostError {
    pub code: ErrorCode,
    /// For the user.
    pub message: String,
    /// What the caller needs to go on from here. Its shape is the method's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional, type = "unknown"))]
    pub data: Option<Value>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    /// The message itself can't be read.
    InvalidRequest,
    InvalidParams,
    /// This host doesn't have it.
    UnknownMethod,
    UnknownTopic,
    /// The user doesn't let this caller do it.
    NotAllowed,
    /// What it's about isn't there (any more).
    NotFound,
    /// It was tried, and didn't work.
    Failed,
    /// The host has a bug.
    Internal,
    /// A newer host's.
    #[serde(other)]
    Unknown,
}

impl HostError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            data: None,
        }
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::NotFound, message)
    }

    pub fn invalid_params(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::InvalidParams, message)
    }
}

/// Most of the backend says what went wrong in words.
impl From<String> for HostError {
    fn from(message: String) -> Self {
        Self::new(ErrorCode::Failed, message)
    }
}
