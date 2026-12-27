//! What changed in a checkout, and the comments on it. Paths are as in
//! `files.rs`, and so is what a phone doesn't get.

use crate::checkouts::CheckoutRef;
use crate::files::FileChange;
use serde::{Deserialize, Serialize};
use std::ops::Not;

/// What the checkout is compared with.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum ReviewSource {
    /// Its last commit, staged or not, with the files git doesn't know yet.
    Uncommitted,
    /// Where its branch left the default one, uncommitted changes included.
    Branch,
    #[serde(other)]
    Unknown,
}

/// Whether a change is staged. Only of what's uncommitted.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum FileStaging {
    Staged,
    Unstaged,
    Partly,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct ReviewFilesParams {
    pub checkout: CheckoutRef,
    pub source: ReviewSource,
    /// The `nextCursor` of the page before this one. Left out: from the start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ReviewFiles {
    /// By path.
    pub files: Vec<ReviewFile>,
    /// Left out: there are no more.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
    /// Of `ReviewSource::Branch`: what it's compared with, as `origin/main`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<String>,
    /// Then there's nothing to compare.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_not_a_repository: bool,
}

/// A file that changed, without its lines: `review.file` has those.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ReviewFile {
    pub path: String,
    /// Where a renamed one was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orig_path: Option<String>,
    pub change: FileChange,
    pub additions: u32,
    pub deletions: u32,
    /// What git calls binary: it has no lines.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_binary: bool,
    /// It has too many.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_too_large: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub staging: Option<FileStaging>,
    /// Another once what changed in it is.
    pub version: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ReviewFileParams {
    pub checkout: CheckoutRef,
    pub source: ReviewSource,
    pub path: String,
    /// `ReviewFile.origPath`, if it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orig_path: Option<String>,
    /// `ReviewFile.version`. The host may still have the lines of that one,
    /// which saves it asking git.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// The `nextCursor` of the page before this one. Left out: from the first
    /// line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
}

/// What changed in one file.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ReviewLines {
    /// The file the lines are of. With another `version` than the page before
    /// this one, that one is out of date.
    pub file: ReviewFile,
    pub hunks: Vec<ReviewHunk>,
    /// Left out: that was all.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ReviewHunk {
    /// `@@ -a,b +c,d @@`, and what comes after it.
    pub header: String,
    /// Its lines, each after a ` `, `+` or `-`.
    pub text: String,
    /// The page before this one ended in the middle of it: these lines go on
    /// from there.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_continued: bool,
}

/// The comments that wait to be sent to a thread's agent, on whatever is in the
/// thread's checkout.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ReviewComments {
    /// In the order they were left.
    pub comments: Vec<ReviewComment>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ReviewComment {
    /// The client's that left it: a UUID.
    pub id: String,
    /// A whole one if the file isn't in the checkout.
    pub path: String,
    /// Where its lines were when it was left, from 1, the last one included.
    pub start_line: u32,
    pub end_line: u32,
    /// Those lines then. Empty for a phone that may not see what's in the file.
    pub snippet: String,
    pub body: String,
    /// It's on lines the change removed: the numbers are the old file's.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_removed: bool,
    /// `body` is only its beginning, as the rest is too long for this client:
    /// it can't be edited from this. All of it is sent to the agent.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_cut: bool,
    /// So is `snippet`, which goes first.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_snippet_cut: bool,
    pub created_at_ms: i64,
    pub anchor: ReviewAnchor,
    /// The host's own note, which isn't sent: what's in the file is only for
    /// those who may write.
    #[serde(skip)]
    #[cfg_attr(test, ts(skip))]
    pub is_private: bool,
}

/// Where a comment's lines are in the file as it's saved now.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ReviewAnchor {
    pub start_line: u32,
    pub end_line: u32,
    /// They're nowhere in it any more.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_outdated: bool,
}

/// What happens to a thread's comments, or to the files they're on.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ReviewCommentsEvent {
    /// These are all there are now.
    Changed { comments: Vec<ReviewComment> },
    #[serde(other)]
    Unknown,
}

/// Fine to say again: there's one comment with an id, and none once it was sent
/// or deleted.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AddCommentParams {
    pub thread_id: String,
    /// A new UUID.
    pub comment_id: String,
    pub path: String,
    /// As in `ReviewComment`, as are the next four.
    pub start_line: u32,
    pub end_line: u32,
    pub snippet: String,
    pub body: String,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_removed: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct EditCommentParams {
    pub thread_id: String,
    pub comment_id: String,
    pub body: String,
}

/// Those that are gone already are fine.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct DeleteCommentsParams {
    pub thread_id: String,
    pub comment_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ImportCommentsParams {
    pub comments: Vec<ImportedComment>,
}

/// One that a window kept itself.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ImportedComment {
    pub thread_id: String,
    pub id: String,
    /// Whole.
    pub path: String,
    pub start_line: u32,
    pub end_line: u32,
    pub snippet: String,
    pub body: String,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_removed: bool,
    pub created_at_ms: i64,
}
