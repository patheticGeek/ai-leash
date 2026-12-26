//! The files of a checkout. A path is from the checkout on, with `/` in it on
//! every system; as a parameter a whole path will do too, as agents write
//! them. One that leads out of the checkout is `invalid_params`, and
//! `not_found` one that isn't there.
//!
//! A phone doesn't get at the home folder, where a thread without a project
//! runs. One that may only look is told the names of what git ignores, and not
//! what's in it: `not_allowed`.

use crate::checkouts::CheckoutRef;
use serde::{Deserialize, Serialize};
use std::ops::Not;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct ListFolderParams {
    pub checkout: CheckoutRef,
    /// Left out: the checkout itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    /// The `nextCursor` of the page before this one. Left out: from the start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    /// Folders first, each by name. Git's own isn't there, nor those that hold
    /// what was installed or built.
    pub entries: Vec<FolderEntry>,
    /// Left out: there are no more.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct FolderEntry {
    pub name: String,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_dir: bool,
    /// It's neither text nor an image or a PDF: there's nothing to show of it.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub cannot_open: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SearchFilesParams {
    pub checkout: CheckoutRef,
    /// Words, which all have to be in the path.
    pub query: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct FoundFiles {
    /// By path.
    pub files: Vec<FoundFile>,
    /// There are more: only so many are looked for, as a query that finds that
    /// many is too short to be of use.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_cut: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct FoundFile {
    pub path: String,
    /// As in `FolderEntry`.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub cannot_open: bool,
}

/// What git says of the files.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct FileChanges {
    /// By path. Any other is as it was committed.
    pub files: Vec<ChangedFile>,
    /// Left out: there are no more.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
    /// Then git says nothing.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_not_a_repository: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    /// A folder with all that's in it.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_dir: bool,
    /// Left out: nothing, as git ignores it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub change: Option<FileChange>,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_ignored: bool,
    /// Some of the change at least.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_staged: bool,
    /// Where a renamed one was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orig_path: Option<String>,
}

/// The most that happened to a file: one that was added and then written again
/// is added.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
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

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct ReadTextParams {
    pub checkout: CheckoutRef,
    pub path: String,
    /// From 0. Left out: the one with `line` on it, or else the first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<usize>,
    /// From 1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<usize>,
}

/// A page of a file's lines. All of them, one after the other, are the file.
/// The host's own window gets it in one.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct FileText {
    pub path: String,
    /// The lines with their ends, as they are in the file.
    pub text: String,
    /// Which page it is, from 0: the last one, if the file has become shorter.
    pub page: usize,
    pub page_count: usize,
    /// The number of the first line here, from 1.
    pub first_line: usize,
    /// The whole file's.
    pub line_count: usize,
    /// Another once the file is: then the pages read before are out of date.
    pub version: String,
    /// A line here was too long for a message, and is cut.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_cut: bool,
    /// Then there are no lines. An image isn't text either.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_not_text: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct ReadBytesParams {
    pub checkout: CheckoutRef,
    pub path: String,
    /// Where the piece begins. Left out: at the start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct FileBytes {
    /// In base64. Empty past the file's end.
    pub data: String,
    /// The whole file's, in bytes.
    pub size: u64,
    /// As in `FileText`.
    pub version: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct WriteFileParams {
    pub checkout: CheckoutRef,
    pub path: String,
    /// All that's in it from then on.
    pub text: String,
    /// The one `text` was made from: `FileText.version`, or what the last save
    /// answered. Left out: whatever is there is written over.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum WriteFileResult {
    /// It's saved.
    Written {
        /// The file's from now on.
        version: String,
    },
    /// Nothing happened, as the file isn't the one `version` names any more.
    /// Once the user agrees to write over it, ask again with this one's.
    Changed {
        /// Left out: it's gone. Then ask again without.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        version: Option<String>,
    },
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct CreateFileParams {
    pub checkout: CheckoutRef,
    /// What it goes in. Left out: the checkout itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    /// One that's taken there is refused.
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct CreatedFile {
    pub path: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct RenameFileParams {
    pub checkout: CheckoutRef,
    pub path: String,
    /// Its new one. It stays in its folder.
    pub name: String,
    /// The user agreed that this one, as `MoveFileResult::Taken` has it, makes
    /// way for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmed_path: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct MoveFileParams {
    pub checkout: CheckoutRef,
    pub path: String,
    /// Where it goes. Left out: into the checkout itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    /// As in `RenameFileParams`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmed_path: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum MoveFileResult {
    /// It's done.
    Moved {
        /// Where it is now.
        path: String,
    },
    /// Nothing happened, as something has that name there. Once the user
    /// agrees, ask again with its path as `confirmedPath`: it goes to the trash.
    Taken { path: String },
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct DeleteFilesParams {
    pub checkout: CheckoutRef,
    pub paths: Vec<String>,
}
