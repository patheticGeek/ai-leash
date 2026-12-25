//! What changed in a checkout, and the comments on it, on a phone
//! (`ai_leash_protocol::review`): the `review.…` methods.
//!
//! The diff is the Diff tab's (`crate::git_diff`), in pages: the files first,
//! then one file's lines at a time. The comments are the window's too
//! (`crate::review`). A phone doesn't have the files, so where a comment's
//! lines are now is found here.

use super::compose::{self, failed, Outcome};
use super::files::check_open;
use super::new_thread::root_of;
use super::rpc::{error, read, with_thread, write, Access, Answer};
use super::transcript::MAX_BYTES;
use crate::app_context::AppContext;
use crate::db;
use crate::git_diff::{self, DiffFile, DiffHunk, DiffSource, Staging};
use crate::git_status;
use crate::review::{self, ReviewComment};
use crate::state::blocking;
use ai_leash_protocol::compose::ComposeSendParams;
use ai_leash_protocol::review::{
    FileChange, FileStaging, ReviewAddCommentParams, ReviewAnchor, ReviewCommentsParams,
    ReviewCommentsResult, ReviewDeleteCommentsParams, ReviewDone, ReviewEditCommentParams,
    ReviewFile, ReviewFileParams, ReviewFileResult, ReviewFilesParams, ReviewFilesResult,
    ReviewHunk, ReviewSendParams, ReviewSource,
};
use ai_leash_protocol::rpc::{method, ErrorCode, RpcError};
use futures_util::future::BoxFuture;
use serde::Serialize;
use serde_json::Value;
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::path::{Component, Path, PathBuf};

/// What a method needs, and its work. None: there's no such method.
pub fn route(
    ctx: &AppContext,
    access: Access,
    name: &str,
    params: Value,
) -> Option<(Access, BoxFuture<'static, Answer>)> {
    let ctx = ctx.clone();
    let needs = match name {
        method::REVIEW_FILES | method::REVIEW_FILE | method::REVIEW_COMMENTS => Access::Read,
        _ => Access::ReadWrite,
    };
    let work: BoxFuture<'static, Answer> = match name {
        method::REVIEW_FILES => Box::pin(files(ctx, params)),
        method::REVIEW_FILE => Box::pin(file(ctx, access, params)),
        method::REVIEW_COMMENTS => Box::pin(comments(ctx, access, params)),
        method::REVIEW_ADD_COMMENT => Box::pin(add_comment(ctx, params)),
        method::REVIEW_EDIT_COMMENT => Box::pin(edit_comment(ctx, params)),
        method::REVIEW_DELETE_COMMENTS => Box::pin(delete_comments(ctx, params)),
        method::REVIEW_SEND => Box::pin(send(ctx, params)),
        _ => return None,
    };
    Some((needs, work))
}

// ---- The checkout -----------------------------------------------------------

pub(super) struct Checkout {
    pub root: PathBuf,
    /// Whose comments are on it.
    pub thread_id: Option<String>,
}

pub(super) async fn checkout_of(
    ctx: &AppContext,
    thread_id: Option<String>,
    project_id: Option<String>,
) -> Outcome<Checkout> {
    let checkout = match (thread_id, project_id) {
        (Some(id), _) => {
            let root = with_thread(ctx.clone(), id.clone(), |ctx, id| {
                crate::commands::get_thread_cwd(&ctx.state, &id)
            });
            Checkout {
                root: root.await?.map_err(failed)?,
                thread_id: Some(id),
            }
        }
        (None, Some(id)) => {
            let root = root_of(ctx, Some(id)).await?;
            let (ctx, of) = (ctx.clone(), root.clone());
            let own = blocking(move || Ok(db::project_thread(ctx.db(), &of)));
            Checkout {
                root: root.into(),
                thread_id: own.await.map_err(failed)?,
            }
        }
        (None, None) => {
            let whose = "It takes a thread's or a project's id.";
            return Err(error(ErrorCode::InvalidParams, whose));
        }
    };
    if !checkout.root.is_dir() {
        let gone = "Its folder isn't on the computer any more.";
        return Err(error(ErrorCode::NotFound, gone));
    }
    Ok(checkout)
}

/// As git writes it, and inside the checkout.
fn check_path(path: &str) -> Outcome<()> {
    let is_plain = |part| matches!(part, Component::Normal(_));
    if path.is_empty() || !Path::new(path).components().all(is_plain) {
        let outside = "That isn't a file in the checkout.";
        return Err(error(ErrorCode::InvalidParams, outside));
    }
    Ok(())
}

// ---- What changed -----------------------------------------------------------

fn diff_source(source: ReviewSource) -> Outcome<DiffSource> {
    match source {
        ReviewSource::Uncommitted => Ok(DiffSource::Uncommitted),
        ReviewSource::Branch => Ok(DiffSource::Branch),
        ReviewSource::Unknown => {
            let unknown = "AI Leash on the computer can't compare with that. Update it there.";
            Err(error(ErrorCode::InvalidParams, unknown))
        }
    }
}

/// Bytes it takes in a message.
pub(super) fn size(value: &impl Serialize) -> usize {
    serde_json::to_string(value).map_or(0, |text| text.len())
}

/// As many of `items` as go in a message, at least one if there is one, and
/// whether there are more.
pub(super) fn page<T: Serialize>(items: impl Iterator<Item = T>) -> (Vec<T>, bool) {
    let mut taken = Vec::new();
    let mut bytes = 0;
    for item in items {
        bytes += size(&item);
        if bytes > MAX_BYTES && !taken.is_empty() {
            return (taken, true);
        }
        taken.push(item);
    }
    (taken, false)
}

pub(super) fn phone_change(change: git_status::FileChange) -> FileChange {
    use git_status::FileChange as Change;
    match change {
        Change::Modified => FileChange::Modified,
        Change::Added => FileChange::Added,
        Change::Untracked => FileChange::Untracked,
        Change::Deleted => FileChange::Deleted,
        Change::Renamed => FileChange::Renamed,
        Change::Conflicted => FileChange::Conflicted,
    }
}

fn phone_file(root: &Path, file: &DiffFile) -> ReviewFile {
    let mut version = DefaultHasher::new();
    for DiffHunk { header, text } in &file.hunks {
        (header, text).hash(&mut version);
    }
    // All there is to tell by of one without lines.
    (file.additions, file.deletions).hash(&mut version);
    // A page has whole lines.
    let is_long = |line: &str| size(&line) > MAX_BYTES;
    let has_long_line = file.hunks.iter().any(|h| h.text.split('\n').any(is_long));
    ReviewFile {
        path: git_diff::rel_of(root, &file.path),
        orig_path: file.orig_path.as_deref().map(|p| git_diff::rel_of(root, p)),
        change: phone_change(file.change),
        additions: file.additions,
        deletions: file.deletions,
        is_binary: file.is_binary,
        is_too_large: file.is_too_large || has_long_line,
        staging: file.staging.map(|staging| match staging {
            Staging::Staged => FileStaging::Staged,
            Staging::Unstaged => FileStaging::Unstaged,
            Staging::Partly => FileStaging::Partly,
        }),
        version: format!("{:016x}", version.finish()),
    }
}

async fn files(ctx: AppContext, params: Value) -> Answer {
    let ReviewFilesParams {
        thread_id,
        project_id,
        source,
        after,
    } = read(params)?;
    let source = diff_source(source)?;
    let Checkout { root, thread_id } = checkout_of(&ctx, thread_id, project_id).await?;
    let diff = git_diff::git_diff(root.to_string_lossy().into_owned(), source);
    let Some(diff) = diff.await.map_err(failed)? else {
        return write(ReviewFilesResult {
            is_not_a_repository: true,
            thread_id,
            ..Default::default()
        });
    };
    let mut files: Vec<ReviewFile> = diff.files.iter().map(|f| phone_file(&root, f)).collect();
    files.sort_by(|a, b| a.path.cmp(&b.path));
    let left = files
        .into_iter()
        .filter(|f| after.as_ref().is_none_or(|after| f.path > *after));
    let (files, has_more) = page(left);
    write(ReviewFilesResult {
        after: files.last().filter(|_| has_more).map(|f| f.path.clone()),
        files,
        base: diff.base,
        is_not_a_repository: false,
        thread_id,
    })
}

async fn file(ctx: AppContext, access: Access, params: Value) -> Answer {
    let ReviewFileParams {
        thread_id,
        project_id,
        source,
        path,
        orig_path,
        after,
    } = read(params)?;
    let source = diff_source(source)?;
    for path in [Some(&path), orig_path.as_ref()].into_iter().flatten() {
        check_path(path)?;
    }
    let Checkout { root, .. } = checkout_of(&ctx, thread_id, project_id).await?;
    let checkout = root.to_string_lossy().into_owned();
    let diff = git_diff::git_diff_file(checkout, source, path, orig_path);
    let unchanged = || {
        error(
            ErrorCode::NotFound,
            "Nothing in that file changed any more.",
        )
    };
    let diff = diff.await.map_err(failed)?.ok_or_else(unchanged)?;
    let file = phone_file(&root, &diff);
    // It may have been tracked before git was told to ignore it, or be a link
    // to one that's ignored.
    let paths = [Some(file.path.clone()), file.orig_path.clone()];
    let may_open = blocking(move || {
        let mut paths = paths.into_iter().flatten();
        Ok(paths.try_for_each(|path| check_open(access, &root, &path)))
    });
    may_open.await.map_err(failed)??;
    let (hunks, after) = if file.is_too_large {
        (vec![], None)
    } else {
        hunks_after(&diff.hunks, after.unwrap_or(0))
    };
    write(ReviewFileResult { file, hunks, after })
}

/// The lines after the first `after`, counted through all hunks, as many as go
/// in a message, and how many the phone has with them if there are more.
fn hunks_after(hunks: &[DiffHunk], after: usize) -> (Vec<ReviewHunk>, Option<usize>) {
    let mut taken: Vec<ReviewHunk> = Vec::new();
    let (mut line_number, mut bytes) = (0, 0);
    for hunk in hunks {
        let mut is_open = false;
        for (i, line) in hunk.text.split('\n').enumerate() {
            line_number += 1;
            if line_number <= after {
                continue;
            }
            bytes += size(&line) + if is_open { 0 } else { size(&hunk.header) };
            if bytes > MAX_BYTES && !taken.is_empty() {
                return (taken, Some(line_number - 1));
            }
            match taken.last_mut().filter(|_| is_open) {
                Some(last) => {
                    last.text.push('\n');
                    last.text.push_str(line);
                }
                None => taken.push(ReviewHunk {
                    header: hunk.header.clone(),
                    text: line.to_string(),
                    is_continued: i > 0,
                }),
            }
            is_open = true;
        }
    }
    (taken, None)
}

// ---- Comments ---------------------------------------------------------------

/// `text` without what's over `most` bytes.
pub(super) fn cut(text: &mut String, most: usize) {
    if text.len() > most {
        text.truncate(text.floor_char_boundary(most));
    }
}

fn phone_comment(
    root: &Path,
    texts: &mut HashMap<String, Option<String>>,
    mut comment: ReviewComment,
) -> ai_leash_protocol::review::ReviewComment {
    let text = (!comment.is_removed).then(|| {
        let read = || {
            let bytes = std::fs::read(&comment.path).ok()?;
            Some(String::from_utf8_lossy(&bytes).into_owned())
        };
        let text = texts.entry(comment.path.clone()).or_insert_with(read);
        text.as_deref()
    });
    let anchor = review::anchor(&comment, text.flatten());
    if size(&comment) > MAX_BYTES {
        // JSON writes a byte as six at most.
        cut(&mut comment.snippet, MAX_BYTES / 12);
        cut(&mut comment.body, MAX_BYTES / 12);
    }
    ai_leash_protocol::review::ReviewComment {
        path: git_diff::rel_of(root, &comment.path),
        id: comment.id,
        start_line: comment.start_line,
        end_line: comment.end_line,
        snippet: comment.snippet,
        body: comment.body,
        is_removed: comment.is_removed,
        created_at: comment.created_at,
        anchor: ReviewAnchor {
            start_line: anchor.start_line,
            end_line: anchor.end_line,
            is_outdated: anchor.is_outdated,
        },
    }
}

async fn comments(ctx: AppContext, access: Access, params: Value) -> Answer {
    let ReviewCommentsParams { thread_id, after } = read(params)?;
    let comments = with_thread(ctx, thread_id, move |ctx, id| {
        let root = crate::commands::get_thread_cwd(&ctx.state, &id)?;
        let all = db::list_review_comments(ctx.db(), &id);
        // That one may have been sent meanwhile: from the first, then.
        let had = after.and_then(|after| all.iter().position(|c| c.id == after));
        let (mut texts, mut may_open) = (HashMap::new(), HashMap::new());
        let left = all.into_iter().skip(had.map_or(0, |at| at + 1));
        let (comments, has_more) = page(left.map(|comment| {
            let mut comment = phone_comment(&root, &mut texts, comment);
            let path = comment.path.clone();
            let may_open = may_open
                .entry(path)
                .or_insert_with_key(|path| check_open(access, &root, path).is_ok());
            if !*may_open {
                // The file's own lines.
                comment.snippet.clear();
            }
            comment
        }));
        Ok(ReviewCommentsResult {
            after: comments.last().filter(|_| has_more).map(|c| c.id.clone()),
            comments,
        })
    });
    write(comments.await?.map_err(|e: String| failed(e))?)
}

fn check_body(body: &str) -> Outcome<()> {
    if body.trim().is_empty() {
        return Err(error(ErrorCode::InvalidParams, "Write a comment first."));
    }
    Ok(())
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

async fn add_comment(ctx: AppContext, params: Value) -> Answer {
    let params: ReviewAddCommentParams = read(params)?;
    let id = params.comment_id;
    if !uuid::Uuid::try_parse(&id).is_ok_and(|uuid| uuid.to_string() == id) {
        return Err(error(ErrorCode::InvalidParams, "A comment's id is a UUID."));
    }
    if params.start_line == 0 || params.end_line < params.start_line {
        return Err(error(ErrorCode::InvalidParams, "Those aren't lines."));
    }
    check_path(&params.path)?;
    check_body(&params.body)?;
    let thread_id = params.thread_id;
    let Checkout { root, .. } = checkout_of(&ctx, Some(thread_id.clone()), None).await?;
    let comment = ReviewComment {
        id,
        path: root.join(params.path).display().to_string(),
        start_line: params.start_line,
        end_line: params.end_line,
        snippet: params.snippet,
        body: params.body,
        is_removed: params.is_removed,
        created_at: now_ms(),
    };
    let added = review::add_review_comment(&ctx, thread_id, comment);
    added.await.map_err(failed)?;
    write(ReviewDone {})
}

async fn edit_comment(ctx: AppContext, params: Value) -> Answer {
    let ReviewEditCommentParams {
        thread_id,
        comment_id,
        body,
    } = read(params)?;
    check_body(&body)?;
    let edited = review::edit_review_comment(&ctx, thread_id, comment_id, body);
    // All it can fail at, short of a broken database.
    let gone = |message: String| -> RpcError { error(ErrorCode::NotFound, message) };
    edited.await.map_err(gone)?;
    write(ReviewDone {})
}

async fn delete_comments(ctx: AppContext, params: Value) -> Answer {
    let ReviewDeleteCommentsParams {
        thread_id,
        comment_ids,
    } = read(params)?;
    let deleted = review::delete_review_comments(&ctx, thread_id, comment_ids);
    deleted.await.map_err(failed)?;
    write(ReviewDone {})
}

/// Both or neither, whatever becomes of the connection meanwhile.
async fn send(ctx: AppContext, params: Value) -> Answer {
    let ReviewSendParams {
        thread_id,
        text,
        comment_ids,
        attachments,
    } = read(params)?;
    let sent = with_thread(ctx, thread_id, move |ctx, id| {
        let gone = || error(ErrorCode::NotFound, "That thread is gone.");
        let row = db::get_thread(ctx.db(), &id).ok_or_else(gone)?;
        let there = db::list_review_comments(ctx.db(), &id);
        let is_there = |id: &String| there.iter().any(|c| c.id == *id);
        if !comment_ids.iter().all(is_there) {
            let sent = "Some of those comments were sent or deleted already.";
            return Err(error(ErrorCode::NotFound, sent));
        }
        let message = ComposeSendParams {
            thread_id: id.clone(),
            text,
            attachments,
        };
        compose::send(ctx, &row, message)?;
        review::delete_comments(ctx, &id, &comment_ids).map_err(failed)
    });
    sent.await??;
    write(ReviewDone {})
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hunk(header: &str, text: impl Into<String>) -> DiffHunk {
        DiffHunk {
            header: header.into(),
            text: text.into(),
        }
    }

    /// A file whose lines take more than one message is whole again once the
    /// pages are put together.
    #[test]
    fn a_long_file_comes_in_pages() {
        let line = format!("+{}", "\"x".repeat(MAX_BYTES / 10));
        let hunks = [
            hunk("@@ -1 +1 @@", " a\n+b"),
            hunk("@@ -9 +9,7 @@", vec![line; 7].join("\n")),
            hunk("@@ -90 +97 @@", " c"),
        ];
        let mut whole: Vec<DiffHunk> = Vec::new();
        let (mut after, mut pages) = (0, 0);
        loop {
            let (page, next) = hunks_after(&hunks, after);
            assert!(size(&page) < MAX_BYTES + 1000);
            pages += 1;
            for part in page {
                match whole.last_mut().filter(|_| part.is_continued) {
                    Some(last) => {
                        assert_eq!(last.header, part.header);
                        last.text += "\n";
                        last.text += &part.text;
                    }
                    None => whole.push(hunk(&part.header, part.text)),
                }
            }
            let Some(next) = next else { break };
            after = next;
        }
        assert_eq!(whole, hunks);
        assert_eq!(pages, 3);
    }

    #[test]
    fn a_line_no_message_can_hold_makes_a_file_too_large() {
        let mut file = DiffFile {
            path: "/code/min.js".into(),
            orig_path: None,
            change: git_status::FileChange::Modified,
            additions: 1,
            deletions: 0,
            is_binary: false,
            is_too_large: false,
            staging: None,
            hunks: vec![hunk("@@ -1 +1 @@", format!("+{}", "x".repeat(MAX_BYTES)))],
        };
        let long = phone_file(Path::new("/code"), &file);
        assert_eq!((&*long.path, long.is_too_large), ("min.js", true));
        file.hunks[0].text.truncate(10);
        let short = phone_file(Path::new("/code"), &file);
        assert!(!short.is_too_large);
        assert_ne!(short.version, long.version);
    }

    #[test]
    fn only_paths_in_the_checkout_are_fine() {
        for fine in ["a.ts", "src/a b.ts", ".env"] {
            assert!(check_path(fine).is_ok(), "{fine}");
        }
        for outside in ["", "..", "../a.ts", "src/../../a.ts", "/etc/passwd"] {
            assert!(check_path(outside).is_err(), "{outside}");
        }
    }
}
