//! What's written in a message box and isn't sent yet. A thread has one, and so
//! has a project for the next thread in it. Whoever writes shows it at once and
//! saves it here a little later; of two, the one written last is there on both.
//! All of it takes Read & write, as a message box does.

use crate::composer::NewWorktree;
use crate::transcript::Attachment;
use serde::{Deserialize, Serialize};
use std::ops::Not;

/// Whose message box: the thread's, or without one that of the project's next
/// thread; without either, that of the next thread without a project.
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct DraftOf {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct DraftState {
    /// Left out: nothing was written there yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub draft: Option<Draft>,
}

/// One that was sent or emptied is there too, with nothing in it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<Attachment>>"))]
    pub attachments: Vec<Attachment>,
    /// A new thread's: the worktree it's to have, which is made when it
    /// starts (`threads.start`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub new_worktree: Option<NewWorktree>,
    /// When it was written, in epoch milliseconds.
    pub updated_at_ms: i64,
    /// `text` is only its beginning, as the rest is too long for this client:
    /// writing on from this would lose that.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_cut: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum DraftEvent {
    /// By anyone, whoever hears this too.
    Changed { draft: Draft },
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct SaveDraftParams {
    /// As in `DraftOf`, and so the next.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    pub text: String,
    /// The ids of files that were uploaded, or attached on the computer. One
    /// that's gone is left out.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<String>>"))]
    pub attachments: Vec<String>,
    /// As in `Draft`. Left out: none is chosen.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub new_worktree: Option<NewWorktree>,
    /// When it was written, in epoch milliseconds, and later than any the
    /// client knows of it. Later than the computer's clock counts as now.
    pub updated_at_ms: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SavedDraft {
    /// The one that's there now: another, if that was written later.
    pub draft: Draft,
}
