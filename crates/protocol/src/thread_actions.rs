//! What the user does to a thread itself from the phone: what the
//! `thread_actions.…` methods (`rpc.rs`) take and give. All of it needs
//! Read & write. The list hears of it as of any change to a thread
//! (`HostMessage::Thread`, `HostMessage::ThreadRemoved`).
//!
//! Emptying and compacting one is in `compose.rs`, as picking its agent is.
//!
//! Shapes of their own, under the rules in this crate's `AGENTS.md`.
//! `packages/core/src/remote/threadActions.ts` mirrors it.

use crate::rpc::SideThread;
use serde::{Deserialize, Serialize};

/// Nothing, for now: it was done.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ThreadActionDone {}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadActionParams {
    pub thread_id: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadRenameParams {
    pub thread_id: String,
    pub title: String,
}

/// Done also finishes the board task it works on, if any, and removes its
/// worktree.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadSetDoneParams {
    pub thread_id: String,
    pub is_done: bool,
    /// The task the user said may lose what's in its worktree
    /// (`FinishConfirmation::task_id`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmed_task_id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadSetDoneResult {
    /// Nothing was done: the user has to say so first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs_confirmation: Option<FinishConfirmation>,
}

/// A worktree with work in it that's nowhere else.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FinishConfirmation {
    pub task_id: String,
    pub task_number: i64,
    /// `git status --porcelain` lines. Of these and the next, the first
    /// thousand.
    #[serde(default)]
    pub uncommitted: Vec<String>,
    /// `<short hash> <subject>` of each commit no other branch has.
    #[serde(default)]
    pub unmerged_commits: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenSideThreadParams {
    /// The thread it's opened from.
    pub thread_id: String,
    /// A new UUID, made by the phone: asked again with the same one after an
    /// answer that got lost, there's still one side thread.
    pub side_thread_id: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenSideThreadResult {
    /// Without a title, until something is written in it.
    pub side_thread: SideThread,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StopTerminalParams {
    /// `RunningTerminal::id`.
    pub terminal_id: String,
}
