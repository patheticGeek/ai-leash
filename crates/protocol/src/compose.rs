//! Writing in a thread from the phone: what the `compose.…` methods (`rpc.rs`)
//! take and give, and what `compose:<thread id>` tells. All of it needs Read &
//! write.
//!
//! Shapes of their own, under the rules in this crate's `AGENTS.md`.
//! `packages/core/src/remote/compose.ts` mirrors it.

use crate::transcript::Attachment;
use serde::{Deserialize, Serialize};

/// What most of it is about: one thread, and nothing more to say.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeThreadParams {
    pub thread_id: String,
}

/// It's done, or has started. What came of it comes as events.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ComposeDone {}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeSeesImagesResult {
    /// None: its provider doesn't say, or it's an agent of its own, which
    /// says in `ComposeOptionsResult::refuses_images`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sees_images: Option<bool>,
}

/// The thread's agent gets it with what's picked for the thread. While a turn
/// runs it's queued behind it instead, so the phone needn't know which.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeSendParams {
    pub thread_id: String,
    /// `@path` and `@thread:<start of an id>` in it are mentions.
    pub text: String,
    /// Of `ComposeUploadFinishResult`s.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<String>,
}

/// Runs in the thread's folder, and its output becomes part of the thread. Not
/// while a turn runs.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeRunCommandParams {
    pub thread_id: String,
    pub command: String,
}

/// What waits for the turn to end, next to go first.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ComposeQueueResult {
    pub messages: Vec<QueuedMessage>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueuedMessage {
    pub id: i64,
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<Attachment>,
    /// Why it couldn't be sent, if that was tried.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// `text` is only its beginning, the rest was too long to send: it can't
    /// be edited from this.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_cut: bool,
}

/// `NotFound` for one that was sent or removed meanwhile, as the next ones.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeQueueItemParams {
    pub thread_id: String,
    pub message_id: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeQueueEditParams {
    pub thread_id: String,
    pub message_id: i64,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeQueueMoveParams {
    pub thread_id: String,
    pub message_id: i64,
    /// Its new place, 0 for the next to go.
    pub index: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeOptionsParams {
    pub thread_id: String,
    /// The user began a message: an agent that isn't running is started, and
    /// then has more to say (`commands`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_writing: bool,
}

/// Who answers the thread, and what can be picked for it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeOptionsResult {
    pub agent: Agent,
    /// Why nothing can be sent as it is, for the user: the agent is turned
    /// off, or no model is picked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocked: Option<String>,
    /// Empty: the agent's own default.
    #[serde(default)]
    pub model: String,
    /// What the agent calls it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_name: Option<String>,
    /// None: the agent has none, or hasn't said yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<Choices>,
    /// The agent's own modes, which go in the place of `permission`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<Choices>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission: Option<PermissionLevel>,
    /// What `/` offers, besides the app's own.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub commands: Vec<Command>,
    #[serde(default)]
    pub can_retry: bool,
    #[serde(default)]
    pub can_compact: bool,
    /// The agent said it doesn't take images.
    #[serde(default)]
    pub refuses_images: bool,
    /// A program of its own, which reads its own instructions.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_external: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Agent {
    pub id: String,
    pub name: String,
}

/// One of `options` is picked. None: whatever the agent starts with.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Choices {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    pub options: Vec<Choice>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Choice {
    pub value: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PermissionLevel {
    /// Asks before all that needs approval.
    AskFirst,
    /// Edits the project's files without asking.
    AutoReview,
    /// Never asks.
    FullAccess,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Command {
    /// Without the `/`.
    pub name: String,
    #[serde(default)]
    pub description: String,
    /// What can follow it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
}

/// Apart from the options, since an agent may have to be asked.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ComposeModelsResult {
    /// Those that can answer, in the order of the computer's settings.
    pub agents: Vec<AgentModels>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentModels {
    #[serde(flatten)]
    pub agent: Agent,
    /// None that are known: the agent itself can still be picked.
    #[serde(default)]
    pub models: Vec<Choice>,
    /// It takes a model by any name, and doesn't list them.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub takes_any_model: bool,
}

/// Changes what's there, and leaves the rest. It counts from the next message
/// on, and for a connected agent at once.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposePickParams {
    pub thread_id: String,
    /// An agent's id. Another one than now starts with its own defaults.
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

/// Files and folders of the thread's checkout whose path is like `query`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeFilesParams {
    pub thread_id: String,
    pub query: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ComposeFilesResult {
    /// The best match first.
    pub files: Vec<MentionedFile>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MentionedFile {
    /// From the checkout on, with `/` in it on every system.
    pub path: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_dir: bool,
}

/// All that can be mentioned in the thread: its project's and its own side
/// threads. Not all of them are in the phone's list.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ComposeThreadsResult {
    pub threads: Vec<MentionedThread>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MentionedThread {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_number: Option<i64>,
    /// The project's own thread.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_board: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_side: bool,
}

/// A file on the phone that goes to the computer in pieces, one after the
/// other, since a message only holds so much (`MAX_MESSAGE_BYTES`). It's gone
/// when the connection is, unless it's finished.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ComposeUploadStartParams {
    pub name: String,
    /// All of it, in bytes.
    pub size: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeUploadStartResult {
    pub upload_id: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeUploadPieceParams {
    pub upload_id: String,
    /// How many bytes came before it.
    pub offset: u64,
    /// In base64, with its padding.
    pub data: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeUploadFinishParams {
    pub upload_id: String,
}

/// It lies on the computer now, for `ComposeSendParams::attachments`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ComposeUploadFinishResult {
    pub attachment: Attachment,
}

/// An upload that's called off, or an attachment that won't be sent.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ComposeUploadDiscardParams {
    /// An upload's or an attachment's.
    pub id: String,
}

/// What changes around the message box of a thread.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum ComposeTopicEvent {
    /// All that's queued now.
    Queue { messages: Vec<QueuedMessage> },
    /// `compose.options` may say something else now.
    OptionsChanged,
    /// A newer computer's.
    #[serde(other)]
    Unknown,
}
