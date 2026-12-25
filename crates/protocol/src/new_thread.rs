//! Starting a thread from the phone: what the `new_thread.…` methods
//! (`rpc.rs`) take and give. All of it needs Read & write.
//!
//! There's no thread until its first message is sent, so the phone keeps what
//! the user picks for it, and says it each time.
//!
//! Shapes of their own, under the rules in this crate's `AGENTS.md`.
//! `packages/core/src/remote/newThread.ts` mirrors it.

use crate::compose::PermissionLevel;
use serde::{Deserialize, Serialize};

/// Those the computer lists. A phone can't add one.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NewThreadProjectsResult {
    pub projects: Vec<NewThreadProject>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewThreadProject {
    /// `RemoteProject::id`.
    pub id: String,
    pub name: String,
    /// Its folder, for the user to read: the home folder is `~`.
    #[serde(default)]
    pub path: String,
    /// 0: never.
    #[serde(default)]
    pub last_opened_at: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewThreadProjectParams {
    /// None: a thread without one, in the user's home folder. So everywhere
    /// here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
}

/// What the user picked. The rest is as it would be on the computer: what's
/// set there for new threads, or what the project's last thread was on.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct NewThreadPicks {
    /// An agent's id. Another one than the default has its own defaults.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission: Option<PermissionLevel>,
}

/// Who would answer, as a `ComposeOptionsResult`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewThreadOptionsParams {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(flatten)]
    pub picks: NewThreadPicks,
}

/// Where a thread of the project can work.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewThreadCheckoutsResult {
    /// None: the project doesn't use git, and its folder is all there is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub main: Option<MainCheckout>,
    /// Besides the main checkout.
    #[serde(default)]
    pub worktrees: Vec<Worktree>,
    /// The ones checked out last come first.
    #[serde(default)]
    pub branches: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MainCheckout {
    /// None: no branch is checked out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    /// Files with changes that aren't committed.
    #[serde(default)]
    pub changed_files: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Worktree {
    /// Its folder, by which it's picked.
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
}

/// A checkout there is. Without `worktree` it's the main one.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewThreadCheckoutParams {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree: Option<String>,
}

/// What an agent is given there before it's asked anything. One with
/// `ComposeOptionsResult::is_external` only gets the skills and Actions.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewThreadStartsWithResult {
    /// The names of the instruction files.
    #[serde(default)]
    pub agents_md: Vec<String>,
    #[serde(default)]
    pub global_memory: bool,
    #[serde(default)]
    pub project_memory: bool,
    #[serde(default)]
    pub skills: usize,
    #[serde(default)]
    pub actions: usize,
}

/// `ComposeFilesParams`, for a thread there isn't yet.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewThreadFilesParams {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree: Option<String>,
    pub query: String,
}

/// Creates the thread and sends its first message. Nothing is created when it
/// fails. Said again with the same `thread_id`, it's done once: an answer can
/// get lost on the way.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewThreadStartParams {
    /// A UUID the phone makes up.
    pub thread_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// One there is. Without it and `new_worktree`: the main checkout.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub new_worktree: Option<NewWorktree>,
    #[serde(flatten)]
    pub picks: NewThreadPicks,
    /// As `ComposeSendParams` has them.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<String>,
    /// To run in place of a message (`ComposeRunCommandParams`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NewWorktree {
    pub branch: String,
    /// `branch` is new, and starts from this one. None: there is one already,
    /// checked out nowhere.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<String>,
}

/// The agent has the message, or the command has started.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewThreadStartResult {
    pub thread_id: String,
}
