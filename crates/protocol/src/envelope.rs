//! How a caller and the host talk, whatever carries it: Tauri's IPC for the
//! desktop window, and the WebSocket for phones, beside protocol 1 (`remote.rs`).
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
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "HostRequest"))]
pub struct Request {
    /// The caller's own, for telling the answers apart. They come in any order.
    /// A phone that says the same one again, as after it lost its connection,
    /// means the same request: it's not done twice.
    pub id: String,
    pub method: String,
    /// An object.
    #[serde(default = "empty")]
    #[cfg_attr(test, ts(type = "object"))]
    pub params: Value,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "HostSubscribe"))]
pub struct Subscribe {
    /// The caller's own: what comes of it has it, and `Unsubscribe` ends it.
    pub id: String,
    pub topic: String,
    /// An object.
    #[serde(default = "empty")]
    #[cfg_attr(test, ts(type = "object"))]
    pub params: Value,
}

fn empty() -> Value {
    Value::Object(Map::new())
}

/// A caller's message.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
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

impl ToHost {
    /// Reads a caller's message. What can't be read is refused with
    /// `invalid_request`, if it still says what it was for.
    pub fn read(text: &str) -> Result<Self, Option<Box<FromHost>>> {
        serde_json::from_str(text).map_err(|e| {
            let message: Value = serde_json::from_str(text).ok()?;
            let id = message["id"].as_str()?.to_string();
            let error = HostError::new(ErrorCode::InvalidRequest, e.to_string());
            Self::refusal(message["type"].as_str()?, id, error).map(Box::new)
        })
    }

    fn refusal(kind: &str, id: String, error: HostError) -> Option<FromHost> {
        match kind {
            "request" => Some(FromHost::response(id, Err(error))),
            "subscribe" => Some(FromHost::ended(id, error)),
            _ => None,
        }
    }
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

    /// The caller doesn't follow that, or no longer, and why.
    pub fn ended(id: String, error: HostError) -> Self {
        Self::Event {
            id,
            state: None,
            events: None,
            error: Some(error),
        }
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
