//! A checkout's branches and its project's worktrees on the phone: what the
//! `git.…` methods (`rpc.rs`) take and give. Reading them takes only Read, and
//! the rest Read & write.
//!
//! Every one is about a checkout: a thread's, if it's in a project, or a
//! project's main one. A branch or worktree that's named has to be one the
//! computer lists. What git refuses is `Failed`, with git's own words.
//!
//! Shapes of their own, under the rules in this crate's `AGENTS.md`.
//! `packages/core/src/remote/git.ts` mirrors it.

use serde::{Deserialize, Serialize};
use std::ops::Not;

/// The branches on the computer, not those that are only on a remote.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchesParams {
    /// The checkout: this thread's, or else `project_id`'s main one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// `GitBranchesResult::after` of the page before this one. None: from the
    /// first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<usize>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchesResult {
    /// The checked out one, then those that were last.
    #[serde(default)]
    pub branches: Vec<Branch>,
    /// For the page after this one. None: there are no more.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<usize>,
    /// Then there are none.
    #[serde(default, skip_serializing_if = "Not::not")]
    pub is_not_a_repository: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    pub name: String,
    /// It's the one checked out in this checkout.
    #[serde(default, skip_serializing_if = "Not::not")]
    pub is_current: bool,
}

/// Every checkout of the project's.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitWorktreesParams {
    /// As in `GitBranchesParams`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitWorktreesResult {
    /// The main checkout first.
    #[serde(default)]
    pub worktrees: Vec<GitWorktree>,
    /// Then there are none.
    #[serde(default, skip_serializing_if = "Not::not")]
    pub is_not_a_repository: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitWorktree {
    /// Whole, as `new_thread.start` takes it.
    pub path: String,
    /// None: no branch is checked out there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    /// The main checkout, which can't be deleted.
    #[serde(default, skip_serializing_if = "Not::not")]
    pub is_primary: bool,
    /// The checkout that was asked about, which can't be either.
    #[serde(default, skip_serializing_if = "Not::not")]
    pub is_current: bool,
}

/// Checks a branch out in the checkout.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitSwitchParams {
    /// As in `GitBranchesParams`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// Another worktree of the project's, as `GitWorktree::path` has it. None:
    /// the checkout those two name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree_path: Option<String>,
    pub branch: String,
    /// The branch is new, and made off this one. None: it's there already.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<String>,
}

/// A new worktree of the project's, on a branch.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCreateWorktreeParams {
    /// As in `GitBranchesParams`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    pub branch: String,
    /// As in `GitSwitchParams`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GitCreateWorktreeResult {
    /// As in `GitWorktree`.
    pub path: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDeleteWorktreeParams {
    /// As in `GitBranchesParams`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// As in `GitWorktree`.
    pub path: String,
    /// With the changes in it that aren't committed. Without this git refuses
    /// when there are any.
    #[serde(default, skip_serializing_if = "Not::not")]
    pub is_forced: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDeleteBranchParams {
    /// As in `GitBranchesParams`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    pub branch: String,
    /// With commits that are nowhere else. Without this git refuses when there
    /// are any.
    #[serde(default, skip_serializing_if = "Not::not")]
    pub is_forced: bool,
}

/// It's done. What there is now is to be asked for.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GitDone {}
