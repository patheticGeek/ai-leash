//! The message box: what's picked and queued there, what it sends, and what it
//! offers.

use crate::agents::Choices;
use crate::board::TaskSize;
use crate::checkouts::CheckoutRef;
use crate::threads::{Permission, Thread, ThreadPick};
use crate::transcript::Attachment;
use serde::{Deserialize, Serialize};
use std::ops::Not;

/// Whose message box it is: a thread's, or a new one's, which has no id yet.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ComposerParams {
    /// The rest is ignored then: the host has what's picked for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    /// The new thread's project. Left out: none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// What the user picked for the new thread so far. The rest is what new
    /// threads start with.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pick: Option<ThreadPick>,
    /// In the place of a new thread's box: who would work on a task, were it
    /// started with `pick` (`board.start_task`). The project is ignored then,
    /// and there's no queue.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task: Option<TaskTarget>,
}

/// The task that `ComposerParams` asks about, on the board or still being
/// written.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct TaskTarget {
    /// Its size, which sets the effort of the app's own agent where none is
    /// picked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<TaskSize>,
    /// What's picked for it (`BoardTask.pick`). The rest is as Settings >
    /// Threads has it for tasks.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pick: Option<ThreadPick>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ComposerState {
    pub options: ComposerOptions,
    /// What waits for the turn to end, the next to go first.
    pub queue: Vec<QueuedMessage>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum ComposerEvent {
    /// All of them, as they are now.
    Options { options: Box<ComposerOptions> },
    /// All that's queued now.
    Queue { queue: Vec<QueuedMessage> },
    #[serde(other)]
    Unknown,
}

/// Who answers the next message, and what can be picked for it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ComposerOptions {
    pub agent: AgentRef,
    /// Why nothing can be sent as it is, for the user: the agent is turned
    /// off, or no model is picked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocked: Option<String>,
    /// The one that's picked, or that the agent starts with. Left out: it
    /// hasn't said which that is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// What the agent calls it, if it lists it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_name: Option<String>,
    /// How much of a thread the model takes, in tokens, if that's known before
    /// its first turn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_length: Option<u64>,
    /// Left out: the agent has none to pick, or hasn't said yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<Choices>,
    /// The agent's own modes, which go in the place of `permission`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<Choices>,
    /// Left out: the agent has modes of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission: Option<Permission>,
    /// The agent's own, besides the app's. Left out: it hasn't said yet, as it
    /// only does once it runs (`threads.connect`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commands: Option<Vec<SlashCommand>>,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub can_retry: bool,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub can_compact: bool,
    /// The agent said it doesn't take images.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub refuses_images: bool,
    /// The agent is starting, and takes what's picked once it has.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_loading: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AgentRef {
    pub id: String,
    /// As the user named it. Its id, for one that was deleted.
    pub name: String,
    /// A program of its own, which reads its own instructions.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_external: bool,
}

/// What `/` offers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct SlashCommand {
    /// Without the `/`.
    pub name: String,
    pub description: String,
    /// What can follow it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct QueuedMessage {
    pub id: i64,
    /// `SendParams.clientId`. Left out for one from before the host kept it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_id: Option<String>,
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<Attachment>>"))]
    pub attachments: Vec<Attachment>,
    /// Why it couldn't be sent, if that was tried.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// `text` is only its beginning, as the rest is too long for this client:
    /// it can't be edited from this.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_cut: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct SendParams {
    pub thread_id: String,
    /// The client's own: a new UUID. The same one again is the same message.
    pub client_id: String,
    /// `@path` and `@thread:<start of an id>` in it are mentions. With
    /// `commentIds` it's what is said besides, if anything.
    pub text: String,
    /// The ids of files that were uploaded, or attached on the computer.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<String>>"))]
    pub attachments: Vec<String>,
    /// The review comments that go along: the host writes them into the
    /// message, before `text`. They're gone once it's sent or queued.
    /// `not_found`, and nothing is sent, when one is gone already: somebody else
    /// sent it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<String>>"))]
    pub comment_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RunCommandParams {
    pub thread_id: String,
    /// A shell's. That the user wrote it is all the approval it needs.
    pub command: String,
}

/// A new thread, with what's first said in it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct StartThreadParams {
    /// The client's own: a new UUID. The same one again is the same thread.
    pub thread_id: String,
    /// Left out: in no project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// One of the project's worktrees. Without it and `newWorktree`: its main
    /// checkout.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub new_worktree: Option<NewWorktree>,
    /// The rest is what new threads start with.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pick: Option<ThreadPick>,
    /// As `SendParams` has it, and so the next two.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<String>>"))]
    pub attachments: Vec<String>,
    /// To run in place of a message (`RunCommandParams`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct NewWorktree {
    pub branch: String,
    /// `branch` is new, and starts from this one. Left out: there is one
    /// already, checked out nowhere.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<String>,
}

/// One that waits in a thread's queue. `not_found` once it was sent or
/// removed.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct QueuedMessageParams {
    pub thread_id: String,
    /// `QueuedMessage.id`.
    pub message_id: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct EditQueuedParams {
    pub thread_id: String,
    pub message_id: i64,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct MoveQueuedParams {
    pub thread_id: String,
    pub message_id: i64,
    /// Its new place, 0 for the next to go.
    pub index: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct MentionableFilesParams {
    pub checkout: CheckoutRef,
    /// Part of a path. Empty: whatever there is.
    pub query: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct MentionableFiles {
    /// The best match first.
    pub files: Vec<MentionableFile>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct MentionableFile {
    /// From the checkout on, with `/` in it on every system.
    pub path: String,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_dir: bool,
}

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
