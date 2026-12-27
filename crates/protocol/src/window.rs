//! What an agent shows the user, and what only the desktop's own window has
//! with its backend besides the settings.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Files agents show the user (their `open_file` tool), as they do. None of
/// them is kept.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum OpenedFilesEvent {
    Opened {
        /// The thread to show it next to: for a sub-agent, the one that
        /// started it.
        thread_id: String,
        /// The whole path. It's in that thread's checkout.
        path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        line: Option<u64>,
    },
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct VisibleThreadsParams {
    pub thread_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum AgentMessagesEvent {
    Messages { messages: Vec<AgentMessage> },
}

/// Something an agent program was told or said, as the protocol has it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AgentMessage {
    pub thread_id: String,
    pub direction: MessageDirection,
    /// Which message (`session/update`).
    pub event: String,
    #[cfg_attr(test, ts(type = "unknown"))]
    pub payload: Value,
}

/// Seen from AI Leash.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum MessageDirection {
    Received,
    Sent,
}
