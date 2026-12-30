//! A checkout's branches, and its project's worktrees. A branch or worktree
//! that's named has to be one the host lists. What git refuses is `failed`,
//! with git's own words.

use crate::checkouts::CheckoutRef;
use serde::{Deserialize, Serialize};
use std::ops::Not;

/// The branches on the computer, not those that are only on a remote.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct GitBranches {
    /// The one that's checked out, then those that were last.
    pub branches: Vec<GitBranch>,
    /// Left out: there are no more.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
    /// Then there are none.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_not_a_repository: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct GitBranch {
    pub name: String,
    /// It's checked out in this checkout.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_current: bool,
}

/// Every checkout of the project's.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct GitWorktrees {
    /// The main checkout first.
    pub worktrees: Vec<GitWorktree>,
    /// Then there are none.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_not_a_repository: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct GitWorktree {
    /// Its folder, as `CheckoutRef.worktreePath` takes it.
    pub path: String,
    /// Left out: no branch is checked out there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    /// The main checkout, which can't be deleted.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_primary: bool,
    /// The checkout that was asked about, which can't be either.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_current: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct SwitchBranchParams {
    pub checkout: CheckoutRef,
    pub branch: String,
    /// The branch is new, and made off this one. Left out: it's there already.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct CreateWorktreeParams {
    /// Any of the project's.
    pub checkout: CheckoutRef,
    pub branch: String,
    /// As in `SwitchBranchParams`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct CreatedWorktree {
    /// As in `GitWorktree`.
    pub path: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct DeleteWorktreeParams {
    /// Any of the project's but this one.
    pub checkout: CheckoutRef,
    /// As in `GitWorktree`.
    pub path: String,
    /// With the changes in it that aren't committed. Without this git refuses
    /// when there are any.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_forced: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct DeleteBranchParams {
    pub checkout: CheckoutRef,
    pub branch: String,
    /// With commits that are nowhere else. Without this git refuses when there
    /// are any.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_forced: bool,
}
