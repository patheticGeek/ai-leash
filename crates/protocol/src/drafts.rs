//! What's written in a message box and isn't sent yet, shared by the computer's
//! window and every phone: what the `drafts.…` methods (`rpc.rs`) take and
//! give, and what's said on the topics `drafts:thread:<id>`,
//! `drafts:project:<id>` and `drafts:no_project`. All of it takes Read & write,
//! as a message box does.
//!
//! A thread has one, and so has a project for the next thread in it. Whoever
//! writes shows it at once and says it here a little later; the last one
//! written wins.
//!
//! Shapes of their own, under the rules in this crate's `AGENTS.md`.
//! `packages/core/src/remote/drafts.ts` mirrors it.

use crate::transcript::Attachment;
use serde::{Deserialize, Serialize};

/// Whose message box it's in, as a topic names it.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum DraftPlace {
    Thread(String),
    /// The next thread of a project.
    Project(String),
    /// The next thread without a project.
    NoProject,
}

impl DraftPlace {
    /// None: this build doesn't have it.
    pub fn parse(place: &str) -> Option<Self> {
        match place.split_once(':') {
            None => (place == "no_project").then_some(Self::NoProject),
            Some((_, "")) => None,
            Some(("thread", id)) => Some(Self::Thread(id.to_string())),
            Some(("project", id)) => Some(Self::Project(id.to_string())),
            Some(_) => None,
        }
    }
}

/// The thread's, or without one the project's next; without either, that of
/// the next thread without a project.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftsGetParams {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DraftsGetResult {
    /// None: nothing was written there yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub draft: Option<Draft>,
}

/// One that was sent or emptied is there too, with nothing in it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<Attachment>,
    /// Epoch milliseconds.
    pub updated_at: i64,
}

/// The place as in `DraftsGetParams`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftsSetParams {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    pub text: String,
    /// Ids of files that were sent up (`compose.upload_…`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<String>,
    /// When it was written, in epoch milliseconds, and later than any
    /// `updatedAt` the phone knows of it. Later than the computer's clock
    /// counts as now.
    pub updated_at: i64,
}

/// The draft that's there now: another one, if that was written later.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DraftsSetResult {
    pub draft: Draft,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum DraftsTopicEvent {
    /// By anyone: whoever knows a draft of that time wrote it.
    Changed { updated_at: i64 },
    /// A newer computer's.
    #[serde(other)]
    Unknown,
}
