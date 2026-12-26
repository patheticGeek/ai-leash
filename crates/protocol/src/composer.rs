//! What the message box offers, and what a new thread's screen says.

use crate::threads::Thread;
use serde::{Deserialize, Serialize};
use std::ops::Not;

/// Whose `@` picker it is: a thread's, or a new one's, which has no id yet.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct MentionableThreadsParams {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    /// Without a `threadId`: the new thread's project. Left out: none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct MentionableThreads {
    /// The latest first.
    pub threads: Vec<Thread>,
}

/// What an agent is given at the start of a thread.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StartingContext {
    /// `Global AGENTS.md` if there's one, then those of the checkout.
    pub agents_md: Vec<String>,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub has_global_memory: bool,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub has_project_memory: bool,
    pub skill_count: usize,
    pub action_count: usize,
}
