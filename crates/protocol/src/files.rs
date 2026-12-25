//! A checkout's files on the phone, to look at: what the `files.…` methods
//! (`rpc.rs`) take and give. All of them take only Read, but with that, a file
//! that git ignores is listed and not opened: `files.text` and `files.bytes`
//! answer `NotAllowed`, and take Read & write.
//!
//! A checkout is that of a thread in a project, or a project's main one. Paths are relative
//! to it, with `/`. One that leads out of it is `InvalidParams`, and `NotFound`
//! one that isn't there.
//!
//! Shapes of their own, under the rules in this crate's `AGENTS.md`.
//! `packages/core/src/remote/files.ts` mirrors it.

use crate::review::FileChange;
use serde::{Deserialize, Serialize};

/// What's in a folder. Git's own and those that hold what was installed or
/// built aren't there, as in the desktop's Files tab.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilesListParams {
    /// The checkout: this thread's, or else `project_id`'s main one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// None: the checkout itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    /// `FilesListResult::after` of the page before this one. None: from the
    /// first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<usize>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct FilesListResult {
    /// Folders first, each by name.
    #[serde(default)]
    pub entries: Vec<FolderEntry>,
    /// For the page after this one. None: there are no more.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<usize>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderEntry {
    pub name: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_dir: bool,
    /// It's no text, image or PDF: there's nothing to show of it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_binary: bool,
}

/// The files whose path has every word of `query` in it. Those git ignores
/// aren't looked at.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilesSearchParams {
    /// As in `FilesListParams`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    pub query: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct FilesSearchResult {
    /// By path. Only so many: a query that finds more is too short to be of use.
    #[serde(default)]
    pub files: Vec<FoundFile>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundFile {
    pub path: String,
    /// As in `FolderEntry`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_binary: bool,
}

/// What git says of the checkout's files.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilesChangesParams {
    /// As in `FilesListParams`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// `FilesChangesResult::after` of the page before this one. None: from the
    /// first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilesChangesResult {
    /// By path. Any other is as it was committed.
    #[serde(default)]
    pub files: Vec<ChangedFile>,
    /// For the page after this one. None: there are no more.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,
    /// Then git says nothing.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_not_a_repository: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    /// A folder with all that's in it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_dir: bool,
    /// None: git ignores it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub change: Option<FileChange>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_staged: bool,
}

/// A file's lines, a page of them at a time.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilesTextParams {
    /// As in `FilesListParams`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// A whole path will do too, as agents write them.
    pub path: String,
    /// From 0. None: the one with `line` on it, or else the first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<usize>,
    /// From 1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<usize>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilesTextResult {
    /// The file's, from the checkout on.
    pub path: String,
    /// This page's lines.
    #[serde(default)]
    pub text: String,
    /// Which page it is, from 0: the last one, if the file has become shorter.
    #[serde(default)]
    pub page: usize,
    #[serde(default)]
    pub page_count: usize,
    /// The number of the first line here, from 1.
    #[serde(default)]
    pub first_line: usize,
    /// The whole file's.
    #[serde(default)]
    pub line_count: usize,
    /// A line here was too long for a message, and is cut.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_cut: bool,
    /// It isn't text: there are no lines.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_binary: bool,
}

/// A piece of a file as it is, for images and PDFs.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilesBytesParams {
    /// As in `FilesListParams`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// As in `FilesTextParams`.
    pub path: String,
    /// Where the piece begins.
    #[serde(default)]
    pub offset: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FilesBytesResult {
    /// In base64. Empty past the file's end.
    pub data: String,
    /// The whole file's, in bytes.
    pub size: u64,
    /// Another once the file is: then the pieces before this one are out of
    /// date.
    pub version: String,
}
