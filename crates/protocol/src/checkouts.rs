//! Which folder something is about, and what happens in it.

use serde::{Deserialize, Serialize};
use std::ops::Not;

/// A thread's checkout, or that of a new thread, which has no id yet: a
/// project's main one or one of its worktrees. Nothing at all is the home
/// folder, where a thread without a project runs.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct CheckoutRef {
    /// Wherever this thread runs. The rest is ignored then.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// One of the project's worktrees, so not without `projectId`. Left out: its
    /// main checkout.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree_path: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct CheckoutParams {
    pub checkout: CheckoutRef,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct CheckoutPageParams {
    pub checkout: CheckoutRef,
    /// The `nextCursor` of the page before this one. Left out: from the start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
}

/// A checkout as it is. What's in it is asked for: `files.…`, `review.…`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct Checkout {
    /// Its folder.
    pub path: String,
    /// The branch that's checked out. Left out: none is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    /// Then there are no branches, worktrees or changes.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_not_a_repository: bool,
}

/// What was read of the checkout before may not be so any more, here or, for
/// what git says, after either of the two. Nothing comes of the home folder,
/// which is too large to watch.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum CheckoutEvent {
    /// Files came, went or were written.
    Files {
        /// The folders they're in, from the checkout on; an empty one is the
        /// checkout itself. Left out: it may be any.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        folders: Option<Vec<String>>,
    },
    /// Something was staged, committed or checked out.
    Git { checkout: Checkout },
    #[serde(other)]
    Unknown,
}
