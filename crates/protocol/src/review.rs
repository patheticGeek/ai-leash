//! What changed in a checkout, and the comments on it, on the phone: what the
//! `review.…` methods (`rpc.rs`) take and give, and what's said on the topic
//! `review:<thread id>`. Looking takes Read; commenting, and sending the
//! comments to the thread's agent, Read & write.
//!
//! A checkout is that of a thread, or a project's main one. Paths are relative
//! to it. A comment belongs to a thread: in a project's main checkout to the
//! project's own.
//!
//! Shapes of their own, under the rules in this crate's `AGENTS.md`.
//! `packages/core/src/remote/review.ts` mirrors it.

use serde::{Deserialize, Serialize};

/// Nothing, for now: it was done.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ReviewDone {}

/// What the checkout is compared with.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewSource {
    /// Its last commit, staged or not, with the files git doesn't know yet.
    Uncommitted,
    /// Where its branch left the default one, uncommitted changes included.
    Branch,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileChange {
    Modified,
    Added,
    /// Git doesn't know it yet.
    Untracked,
    Deleted,
    Renamed,
    Conflicted,
    #[serde(other)]
    Unknown,
}

/// Whether a change is staged. Only of what's uncommitted.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileStaging {
    Staged,
    Unstaged,
    Partly,
    #[serde(other)]
    Unknown,
}

/// The files that changed, without their lines: those are `method::REVIEW_FILE`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFilesParams {
    /// The checkout: this thread's, or else `project_id`'s main one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    pub source: ReviewSource,
    /// `ReviewFilesResult::after` of the page before this one. None: from the
    /// first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFilesResult {
    /// By path.
    #[serde(default)]
    pub files: Vec<ReviewFile>,
    /// For the page after this one. None: there are no more.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,
    /// Of `ReviewSource::Branch`: what it's compared with, as `origin/main`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<String>,
    /// Then there's nothing to compare.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_not_a_repository: bool,
    /// The thread the comments here belong to. None for a project whose own
    /// thread isn't there yet: `method::BOARD_OPEN_THREAD` makes it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFile {
    pub path: String,
    /// Where a renamed one was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orig_path: Option<String>,
    pub change: FileChange,
    #[serde(default)]
    pub additions: u32,
    #[serde(default)]
    pub deletions: u32,
    /// It has no lines to show.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_binary: bool,
    /// It has too many.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_too_large: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub staging: Option<FileStaging>,
    /// Another once what changed in it is.
    pub version: String,
}

/// What changed in one file. `NotFound` once nothing has.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFileParams {
    /// As in `ReviewFilesParams`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    pub source: ReviewSource,
    pub path: String,
    /// `ReviewFile::orig_path`, if it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orig_path: Option<String>,
    /// `ReviewFileResult::after` of the page before this one. None: from the
    /// first line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<usize>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ReviewFileResult {
    /// As it is now. With another `version` than the page before this one, that
    /// one is out of date.
    pub file: ReviewFile,
    #[serde(default)]
    pub hunks: Vec<ReviewHunk>,
    /// For the page after this one. None: that was all.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<usize>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewHunk {
    /// `@@ -a,b +c,d @@`, and what comes after it.
    pub header: String,
    /// Its lines, each after a ` `, `+` or `-`.
    pub text: String,
    /// The page before this one ended in the middle of it: these lines go on
    /// from there.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_continued: bool,
}

/// The comments that wait to be sent to a thread's agent.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewCommentsParams {
    pub thread_id: String,
    /// `ReviewCommentsResult::after` of the page before this one. None: from
    /// the first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ReviewCommentsResult {
    /// In the order they were left.
    #[serde(default)]
    pub comments: Vec<ReviewComment>,
    /// For the page after this one. None: there are no more.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewComment {
    pub id: String,
    /// The whole path of a file that isn't in the checkout.
    pub path: String,
    /// Where its lines were when it was left, from 1, the last one included.
    pub start_line: u32,
    pub end_line: u32,
    /// Those lines then. Empty for a phone on Read when git ignores the file.
    pub snippet: String,
    pub body: String,
    /// It's on lines the change removed: the numbers are the old file's.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_removed: bool,
    /// Epoch milliseconds.
    pub created_at: i64,
    /// Where the lines are in the file as it is now.
    pub anchor: ReviewAnchor,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewAnchor {
    pub start_line: u32,
    pub end_line: u32,
    /// They're nowhere in it any more.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_outdated: bool,
}

/// Fine to say again: one with that id is there once.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewAddCommentParams {
    pub thread_id: String,
    /// The phone's own: a UUID.
    pub comment_id: String,
    pub path: String,
    /// As in `ReviewComment`, as are the next four.
    pub start_line: u32,
    pub end_line: u32,
    pub snippet: String,
    pub body: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_removed: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewEditCommentParams {
    pub thread_id: String,
    pub comment_id: String,
    pub body: String,
}

/// Those that are gone already are fine.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewDeleteCommentsParams {
    pub thread_id: String,
    pub comment_ids: Vec<String>,
}

/// A message, as `compose::ComposeSendParams`, with comments in it. They're
/// gone once it's sent, or queued behind a turn that runs. `NotFound`, and
/// nothing is sent, if one of them is gone already: someone else sent it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewSendParams {
    pub thread_id: String,
    /// The comments and what else there is to say, as the agent reads it.
    pub text: String,
    /// Those in it.
    pub comment_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<String>,
}

/// What happens to a thread's comments.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ReviewTopicEvent {
    /// They aren't as they were: read them again. What changed in the checkout
    /// isn't told.
    CommentsChanged,
    /// A newer computer's.
    #[serde(other)]
    Unknown,
}
