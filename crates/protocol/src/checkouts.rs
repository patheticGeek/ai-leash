//! Which folder something is about.

use serde::{Deserialize, Serialize};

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
    /// One of the project's worktrees. Left out: its main checkout.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree_path: Option<String>,
}
