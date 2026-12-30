//! What the user is asked while an agent waits: a permission prompt, or a
//! form an agent wants filled in.
//!
//! The two requests are released: phones get them as they are since protocol 1.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct PromptList {
    /// Those nobody answered yet, the oldest first.
    pub prompts: Vec<Prompt>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum PromptsEvent {
    Asked {
        prompt: Prompt,
    },
    /// Somebody answered it, or the agent no longer waits for that.
    Resolved {
        prompt_id: String,
    },
    #[serde(other)]
    Unknown,
}

/// An agent standing still until the user answers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Prompt {
    /// Whether it may do something.
    Permission { request: PermissionRequest },
    /// A form to fill in.
    Question { request: ElicitationRequest },
    #[serde(other)]
    Unknown,
}

impl Prompt {
    pub fn id(&self) -> &str {
        match self {
            Self::Permission { request } => &request.id,
            Self::Question { request } => &request.id,
            Self::Unknown => "",
        }
    }

    /// The thread that asks.
    pub fn asked_by(&self) -> &str {
        match self {
            Self::Permission { request } => &request.thread_id,
            Self::Question { request } => &request.thread_id,
            Self::Unknown => "",
        }
    }

    /// The thread it shows under: a sub-agent's is its owner's.
    pub fn thread_id(&self) -> &str {
        let owner = match self {
            Self::Permission { request } => &request.owner_thread_id,
            Self::Question { request } => &request.owner_thread_id,
            Self::Unknown => &None,
        };
        owner.as_deref().unwrap_or(self.asked_by())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct AnswerPermissionParams {
    /// `PermissionRequest.id`.
    pub prompt_id: String,
    pub is_approved: bool,
    /// Approved from now on, for a request with `can_always_allow`. Left out,
    /// it's only this once.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(test, ts(as = "Option<bool>"))]
    pub is_always: bool,
    /// What to change, with a plan that isn't approved.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feedback: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AnswerQuestionParams {
    /// `ElicitationRequest.id`.
    pub prompt_id: String,
    pub answer: QuestionAnswer,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum QuestionAnswer {
    Accept {
        /// By the schema's property: a text, a number, a yes or no, or a list
        /// of texts.
        #[cfg_attr(test, ts(type = "{ [key in string]: unknown }"))]
        content: Map<String, Value>,
    },
    /// The user won't say.
    Decline,
    /// The user closed the form.
    Cancel,
    #[serde(other)]
    Unknown,
}

/// A tool call waiting on the user.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PermissionRequest {
    pub id: String,
    /// Which project (or sub-agent — see `permissionForThread` in
    /// `store.ts`) this came from, so the frontend can route the popover to
    /// the right `ThreadView` and glow the matching nav panel row instead of
    /// showing one global modal for every project at once.
    pub thread_id: String,
    /// The top-level thread `thread_id` was spawned by, when it's a
    /// sub-agent — a sub-agent has no textarea of its own, so its request is
    /// shown above (and glows the nav panel row of) this thread instead.
    /// Resolved here, backend-side, because the frontend can't reliably: it
    /// only follows the threads that are open.
    pub owner_thread_id: Option<String>,
    pub kind: PermissionKind,
    pub title: String,
    pub detail: String,
    /// Why the agent wants this, when it said (an ACP tool call's own text
    /// next to its command); shown as a muted line under the detail.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub reason: Option<String>,
    /// It can be approved for good (`AnswerPermissionParams::is_always`), too.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub can_always_allow: bool,
}

/// What a permission prompt is about, which decides how its `detail`
/// shows: a shell command, a file change (a unified diff), or anything else
/// an agent asks about (plain text).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum PermissionKind {
    Shell,
    Edit,
    Acp,
    /// A plan-mode proposal waiting on approval (an ACP agent asking about a
    /// `switch_mode` tool call, with the plan as its text): the frontend
    /// answers it from the thread's Plan tab, not the generic prompt, and a
    /// rejection can carry feedback.
    Plan,
    /// A website the agent's browser would open, with its address.
    Site,
    /// A newer host's.
    #[serde(other)]
    Unknown,
}

/// A form an agent wants filled in. `schema` is the request's `requestedSchema` passed through
/// as-is (it already serializes to the JSON Schema subset the wire format
/// defines), so the frontend types it once (`ElicitationSchema` in
/// `@ai-leash/core/types`) instead of us mirroring every property kind in a
/// second Rust struct.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ElicitationRequest {
    pub id: String,
    pub thread_id: String,
    /// As `PermissionRequest`'s: the thread a sub-agent works for, which is
    /// where the user is asked. Left out for any other thread.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub owner_thread_id: Option<String>,
    /// Who asks, as the user named the agent in Settings > Agents. Left out
    /// when it isn't known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub agent_label: Option<String>,
    pub message: String,
    #[cfg_attr(test, ts(type = "unknown"))]
    pub schema: serde_json::Value,
}
