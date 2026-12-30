//! What changed in a checkout, and the comments left on it until they're sent
//! to their thread's agent as one message: the `review.…` methods and the topic
//! `review_comments`.
//!
//! `threads.send` writes the message (`written`), from the comments as they're
//! saved: a client may only have their beginnings. `formatReview` of
//! `packages/core/src/workspace/reviewComments.ts` does the same, to show it
//! until it's there.

use crate::app_context::AppContext;
use crate::checkouts::for_files;
use crate::db::{self, SavedComment};
use crate::file_context::rel_string;
use crate::files::{check_open, is_private, rel_of};
use crate::git_diff::{self, DiffHunk, FileDiff, GitDiff};
use crate::host::paging::{cost, cut, page, read_cursor, size};
use crate::host::{blocking, Answer, Caller, Follow, Handle, Held, Join};
use crate::state::AppState;
use crate::watch::{self, Change};
use ai_leash_protocol::checkouts::CheckoutRef;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::{Access, Empty, Topic};
use ai_leash_protocol::registry::*;
use ai_leash_protocol::review::*;
use ai_leash_protocol::transcript::ThreadParams;
use std::collections::{BTreeSet, HashMap};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// What was last read of a checkout's changes, by what it was compared with.
/// Its files are asked for one by one after that, all of them at times.
pub(crate) type Reviewed = HashMap<ReviewSource, GitDiff>;

// ---- What changed -----------------------------------------------------------

/// `diff`'s file as `caller` gets it. A page has whole lines, so one that's too
/// long for a message makes its file too large.
fn file_for(caller: &Caller, diff: &FileDiff) -> ReviewFile {
    let most = caller.max_bytes();
    let is_long = |line: &str| cost(most, &line) > most;
    let mut hunks = diff.hunks.iter();
    let has_long_line = hunks.any(|hunk| hunk.text.split('\n').any(is_long));
    let mut file = diff.file.clone();
    file.is_too_large |= has_long_line;
    file
}

impl Handle for ReviewGetFiles {
    async fn handle(
        ctx: &AppContext,
        caller: &Caller,
        p: ReviewFilesParams,
    ) -> Answer<ReviewFiles> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = for_files(&ctx.state, &caller, &p.checkout)?;
            let Some(diff) = git_diff::read(&root, p.source)? else {
                return Ok(ReviewFiles {
                    is_not_a_repository: true,
                    ..Default::default()
                });
            };
            let files = diff.files.iter().map(|diff| file_for(&caller, diff));
            let is_left = |f: &ReviewFile| p.cursor.as_ref().is_none_or(|last| f.path > *last);
            let (files, has_more) = page(&caller, files.filter(is_left));
            let found = ReviewFiles {
                next_cursor: files.last().filter(|_| has_more).map(|f| f.path.clone()),
                files,
                base: diff.base.clone(),
                is_not_a_repository: false,
            };
            if let Some(shown) = watch::shown(&ctx.state, &root) {
                shown.reviewed.lock().unwrap().insert(p.source, diff);
            }
            Ok(found)
        })
        .await
    }
}

/// `path` as it was when `review.files` said it had this version.
fn reviewed(state: &AppState, root: &Path, p: &ReviewFileParams, path: &str) -> Option<FileDiff> {
    let version = p.version.as_ref()?;
    let shown = watch::shown(state, root)?;
    let reviewed = shown.reviewed.lock().unwrap();
    let mut files = reviewed.get(&p.source)?.files.iter();
    let is_it = |diff: &&FileDiff| diff.file.path == path && diff.file.version == *version;
    files.find(is_it).cloned()
}

impl Handle for ReviewGetFile {
    async fn handle(ctx: &AppContext, caller: &Caller, p: ReviewFileParams) -> Answer<ReviewLines> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = for_files(&ctx.state, &caller, &p.checkout)?;
            let path = rel_of(&root, &p.path)?;
            let orig_path = p.orig_path.as_ref().map(|path| rel_of(&root, path));
            let orig_path = orig_path.transpose()?;
            let diff = match reviewed(&ctx.state, &root, &p, &path) {
                Some(diff) => diff,
                None => git_diff::read_file(&root, p.source, &path, orig_path.as_deref())?
                    .ok_or_else(|| {
                        HostError::not_found("Nothing in that file changed any more.")
                    })?,
            };
            // It may have been tracked before git was told to ignore it, or be a
            // link to one that's ignored.
            check_open(&caller, &root, &diff.file.path)?;
            if let Some(path) = &diff.file.orig_path {
                check_open(&caller, &root, path)?;
            }
            let file = file_for(&caller, &diff);
            let had = read_cursor(p.cursor.as_deref())?;
            let (hunks, next) = match file.is_too_large {
                true => (vec![], None),
                false => hunks_after(diff.hunks, had, caller.max_bytes()),
            };
            Ok(ReviewLines {
                file,
                hunks,
                next_cursor: next.map(|next| next.to_string()),
            })
        })
        .await
    }
}

/// The lines after the first `after`, counted through all hunks, as many as
/// take `most` bytes, and how many the caller has with them if there are more.
fn hunks_after(
    hunks: Vec<DiffHunk>,
    after: usize,
    most: usize,
) -> (Vec<ReviewHunk>, Option<usize>) {
    let mut taken: Vec<ReviewHunk> = Vec::new();
    let (mut line_number, mut bytes) = (0, 0);
    for hunk in hunks {
        let mut is_open = false;
        for (i, line) in hunk.text.split('\n').enumerate() {
            line_number += 1;
            if line_number <= after {
                continue;
            }
            bytes += cost(most, &line) + if is_open { 0 } else { cost(most, &hunk.header) };
            if bytes > most && !taken.is_empty() {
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

/// Where a comment's lines are in the file's `text` as it's now: where they
/// were if they're still there, else the nearest place that has them.
/// `anchorComment` of `reviewComments.ts` does the same for what's being
/// edited. `None`: the file is gone.
fn anchor(comment: &SavedComment, text: Option<&str>) -> ReviewAnchor {
    let (start, end) = (comment.start_line, comment.end_line);
    let at = |start_line, end_line, is_outdated| ReviewAnchor {
        start_line,
        end_line,
        is_outdated,
    };
    // The numbers are the old file's.
    if comment.is_removed {
        return at(start, end, false);
    }
    let Some(text) = text else {
        return at(start, end, true);
    };
    let lines: Vec<&str> = text.split('\n').map(str::trim_end).collect();
    let wanted: Vec<&str> = comment.snippet.split('\n').map(str::trim_end).collect();
    let span = end.saturating_sub(start);
    let was = start.saturating_sub(1) as usize;
    if lines.get(was..was + wanted.len()) == Some(&wanted[..]) {
        return at(start, end, false);
    }
    // Blank lines are everywhere: those don't move.
    if !comment.snippet.trim().is_empty() {
        let found = lines.windows(wanted.len()).enumerate();
        let found = found.filter(|(_, lines)| *lines == wanted);
        // The first of two that are as near, as `min_by_key` has it.
        if let Some((line, _)) = found.min_by_key(|(line, _)| line.abs_diff(was)) {
            let start = line as u32 + 1;
            return at(start, start + span, false);
        }
    }
    let last = lines.len() as u32;
    let start = start.min(last);
    at(start, (start + span).min(last), true)
}

fn of_thread(thread_id: &str) -> CheckoutRef {
    CheckoutRef {
        thread_id: Some(thread_id.into()),
        ..Default::default()
    }
}

/// A thread's comments, whose checkout is at `root`.
fn comments(state: &AppState, root: &Path, thread_id: &str) -> Vec<ReviewComment> {
    placed(root, db::list_review_comments(&state.db, thread_id))
}

/// `saved`, with where their lines are now.
fn placed(root: &Path, saved: Vec<SavedComment>) -> Vec<ReviewComment> {
    /// What several comments on one file need once.
    struct Commented {
        text: Option<String>,
        is_private: bool,
    }
    let mut files = HashMap::<String, Commented>::new();
    let comments = saved.into_iter().map(|comment| {
        let path = rel_string(root, Path::new(&comment.path));
        let file = files.entry(path.clone()).or_insert_with(|| {
            let bytes = std::fs::read(&comment.path).ok();
            Commented {
                text: bytes.map(|bytes| String::from_utf8_lossy(&bytes).into_owned()),
                // One that nobody can tell of is.
                is_private: is_private(root, &path).unwrap_or(true),
            }
        });
        ReviewComment {
            anchor: anchor(&comment, file.text.as_deref()),
            is_private: file.is_private,
            path,
            id: comment.id,
            start_line: comment.start_line,
            end_line: comment.end_line,
            snippet: comment.snippet,
            body: comment.body,
            is_removed: comment.is_removed,
            is_cut: false,
            is_snippet_cut: false,
            created_at_ms: comment.created_at_ms,
        }
    });
    comments.collect()
}

/// As `caller` gets them. For a phone they're one message, however many there
/// are and however long.
fn comments_for(caller: &Caller, mut comments: Vec<ReviewComment>) -> Vec<ReviewComment> {
    if *caller == Caller::Window {
        return comments;
    }
    let most = caller.max_bytes() / comments.len().max(1);
    let sees_all = caller.access() >= Access::ReadWrite;
    for comment in &mut comments {
        if comment.is_private && !sees_all {
            // The file's own lines.
            comment.snippet.clear();
        }
        if size(comment) <= most {
            continue;
        }
        // JSON writes a byte as six at most.
        let snippet = std::mem::take(&mut comment.snippet);
        if size(comment) > most {
            comment.is_cut = cut(&mut comment.body, most / 12);
        }
        let room = most.saturating_sub(size(comment)) / 6;
        comment.snippet = snippet;
        comment.is_snippet_cut = cut(&mut comment.snippet, room);
    }
    comments
}

/// Tells the followers of a thread's comments how they are now.
pub(crate) fn changed(state: &AppState, thread_id: &str) {
    if !state.topics.is_followed::<ReviewCommentsTopic>(thread_id) {
        return;
    }
    // Held while reading, so that older ones can't follow newer ones.
    let _telling = state.comments_told.lock().unwrap();
    if let Ok(root) = for_files(state, &Caller::Window, &of_thread(thread_id)) {
        let comments = comments(state, &root, thread_id);
        let event = ReviewCommentsEvent::Changed { comments };
        state.topics.tell::<ReviewCommentsTopic>(thread_id, event);
    }
}

/// The comments a message is to have, as they are now, and that message: them,
/// and then `note`, if it says anything.
pub(crate) fn written(
    state: &AppState,
    thread_id: &str,
    ids: &[String],
    note: &str,
) -> Answer<(Vec<SavedComment>, String)> {
    let mut saved = db::list_review_comments(&state.db, thread_id);
    saved.retain(|comment| ids.contains(&comment.id));
    if saved.len() < ids.iter().collect::<BTreeSet<_>>().len() {
        let sent = "Some of those comments were sent or deleted already.";
        return Err(HostError::not_found(sent));
    }
    let root = for_files(state, &Caller::Window, &of_thread(thread_id))?;
    let text = message(&placed(&root, saved.clone()), note);
    Ok((saved, text))
}

/// Each comment as `@path:lines` and what it says, by file in the order they
/// were left, and then `note`. The mention attaches the whole file once
/// (`mentions.rs` drops the lines), so the code itself isn't quoted, unless it
/// isn't there: the lines have changed or were removed, or the file is outside
/// the checkout.
fn message(comments: &[ReviewComment], note: &str) -> String {
    let is_attached = |c: &ReviewComment| !c.is_removed && !Path::new(&c.path).has_root();
    let count = comments.len();
    let plural = if count == 1 { "" } else { "s" };
    let files = match comments.iter().any(is_attached) {
        true => " The files are attached; line numbers are the file's current lines.",
        false => "",
    };
    let mut parts = vec![format!(
        "Code review: {count} comment{plural}. Please address each one.{files}"
    )];
    let first_on = |path: &str| comments.iter().position(|c| c.path == path);
    let mut by_file: Vec<&ReviewComment> = comments.iter().collect();
    by_file.sort_by_key(|comment| first_on(&comment.path));
    for (i, comment) in by_file.into_iter().enumerate() {
        let (path, anchor) = (&comment.path, comment.anchor);
        let (start, end) = (anchor.start_line, anchor.end_line);
        let is_attached = is_attached(comment);
        let place = if is_attached {
            let lines = match start == end {
                true => start.to_string(),
                false => format!("{start}-{end}"),
            };
            format!("{}:{lines}", crate::mentions::token(path))
        } else {
            let removed = if comment.is_removed { "removed " } else { "" };
            let lines = match start == end {
                true => format!("line {start}"),
                false => format!("lines {start}–{end}"),
            };
            format!("`{path}` {removed}{lines}")
        };
        let why = match (anchor.is_outdated, comment.is_removed) {
            (true, _) => " (outdated: these lines have changed since; the quote is what they said)",
            (_, true) => " (no longer in the file; the quote is what was removed)",
            _ => "",
        };
        let mut part = format!("### {}. {place}{why}\n", i + 1);
        if anchor.is_outdated || !is_attached {
            part += &quoted(&comment.snippet);
            part.push('\n');
        }
        part += comment.body.trim();
        parts.push(part);
    }
    if !note.trim().is_empty() {
        parts.push(format!("### Overall\n{}", note.trim()));
    }
    parts.join("\n\n")
}

/// In a fence longer than any run of backticks in it, so that none closes it.
fn quoted(code: &str) -> String {
    let runs = code.split(|c| c != '`').map(str::len);
    let fence = "`".repeat(runs.max().unwrap_or(0).max(2) + 1);
    format!("{fence}\n{code}\n{fence}")
}

impl Follow for ReviewCommentsTopic {
    fn stream(p: &ThreadParams) -> String {
        p.thread_id.clone()
    }

    /// Their lines move with what happens to the files.
    async fn hold(ctx: &AppContext, p: &ThreadParams) -> Answer<Held> {
        let (state, id) = (ctx.state.clone(), p.thread_id.clone());
        blocking(move || {
            let root = for_files(&state, &Caller::Window, &of_thread(&id))?;
            let who = format!("{} {id}", Self::NAME);
            let (telling, about) = (state.downgrade(), root.clone());
            let hearing = watch::hear(&state, &root, who, move |change| {
                let Some(state) = telling.upgrade() else {
                    return;
                };
                if touches(&state, &about, &id, change) {
                    changed(&state, &id);
                }
            });
            Ok(Some(Box::new(hearing) as Box<_>))
        })
        .await
    }

    async fn state(ctx: &AppContext, caller: &Caller, p: &ThreadParams) -> Answer<ReviewComments> {
        let (ctx, caller, id) = (ctx.clone(), caller.clone(), p.thread_id.clone());
        blocking(move || {
            let root = for_files(&ctx.state, &caller, &of_thread(&id))?;
            let _telling = ctx.state.comments_told.lock().unwrap();
            let comments = comments(&ctx.state, &root, &id);
            Ok(ReviewComments {
                comments: comments_for(&caller, comments),
            })
        })
        .await
    }

    /// Each has all of them.
    fn join(
        waiting: &mut ReviewCommentsEvent,
        next: ReviewCommentsEvent,
    ) -> Join<ReviewCommentsEvent> {
        *waiting = next;
        Join::Joined
    }

    fn told_to(caller: &Caller, event: ReviewCommentsEvent) -> Option<ReviewCommentsEvent> {
        Some(match event {
            ReviewCommentsEvent::Changed { comments } => ReviewCommentsEvent::Changed {
                comments: comments_for(caller, comments),
            },
            unknown => unknown,
        })
    }
}

/// Whether a file that the thread has comments on may have changed.
fn touches(state: &AppState, root: &Path, thread_id: &str, change: &Change) -> bool {
    let Change::Files(folders) = change else {
        return false;
    };
    let is_in = |folders: &BTreeSet<String>, comment: &SavedComment| {
        let folder = Path::new(&comment.path).parent();
        folder.is_some_and(|folder| folders.contains(&rel_string(root, folder)))
    };
    let comments = db::list_review_comments(&state.db, thread_id);
    let mut comments = comments.iter().filter(|comment| !comment.is_removed);
    comments.any(|comment| folders.as_ref().is_none_or(|all| is_in(all, comment)))
}

fn check_body(body: &str) -> Answer<()> {
    match body.trim().is_empty() {
        true => Err(HostError::invalid_params("Write a comment first.")),
        false => Ok(()),
    }
}

fn now_ms() -> i64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH);
    since.map_or(0, |since| since.as_millis() as i64)
}

impl Handle for ReviewAddComment {
    async fn handle(ctx: &AppContext, caller: &Caller, p: AddCommentParams) -> Answer<Empty> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let id = p.comment_id;
            if !uuid::Uuid::try_parse(&id).is_ok_and(|uuid| uuid.to_string() == id) {
                return Err(HostError::invalid_params("A comment's id is a UUID."));
            }
            if p.start_line == 0 || p.end_line < p.start_line {
                return Err(HostError::invalid_params("Those aren't lines."));
            }
            check_body(&p.body)?;
            let root = for_files(&ctx.state, &caller, &of_thread(&p.thread_id))?;
            let path = root.join(rel_of(&root, &p.path)?);
            let comment = SavedComment {
                id,
                path: path.display().to_string(),
                start_line: p.start_line,
                end_line: p.end_line,
                snippet: p.snippet,
                body: p.body,
                is_removed: p.is_removed,
                created_at_ms: now_ms(),
            };
            db::add_review_comment(ctx.db(), &p.thread_id, &comment)?;
            changed(&ctx.state, &p.thread_id);
            Ok(Empty {})
        })
        .await
    }
}

/// Whether `caller` only got the beginning of what it says.
fn is_shown_cut(state: &AppState, caller: &Caller, thread_id: &str, id: &str) -> Answer<bool> {
    if *caller == Caller::Window {
        return Ok(false);
    }
    let root = for_files(state, caller, &of_thread(thread_id))?;
    let shown = comments_for(caller, comments(state, &root, thread_id));
    Ok(shown
        .iter()
        .any(|comment| comment.id == id && comment.is_cut))
}

impl Handle for ReviewEditComment {
    async fn handle(ctx: &AppContext, caller: &Caller, p: EditCommentParams) -> Answer<Empty> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            check_body(&p.body)?;
            if is_shown_cut(&ctx.state, &caller, &p.thread_id, &p.comment_id)? {
                let long = "That comment is too long to change from here. Do it on the computer.";
                return Err(HostError::invalid_params(long));
            }
            if !db::edit_review_comment(ctx.db(), &p.thread_id, &p.comment_id, &p.body)? {
                let gone = "That comment was sent or deleted.";
                return Err(HostError::not_found(gone));
            }
            changed(&ctx.state, &p.thread_id);
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for ReviewDeleteComments {
    async fn handle(ctx: &AppContext, _: &Caller, p: DeleteCommentsParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            db::delete_review_comments(ctx.db(), &p.thread_id, &p.comment_ids)?;
            changed(&ctx.state, &p.thread_id);
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for ReviewImportComments {
    async fn handle(ctx: &AppContext, _: &Caller, p: ImportCommentsParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            let mut threads = BTreeSet::new();
            for comment in p.comments {
                // Its thread may have been deleted from a phone.
                if db::get_thread(ctx.db(), &comment.thread_id).is_none() {
                    continue;
                }
                let saved = SavedComment {
                    id: comment.id,
                    path: comment.path,
                    start_line: comment.start_line,
                    end_line: comment.end_line,
                    snippet: comment.snippet,
                    body: comment.body,
                    is_removed: comment.is_removed,
                    created_at_ms: comment.created_at_ms,
                };
                db::add_review_comment(ctx.db(), &comment.thread_id, &saved)?;
                threads.insert(comment.thread_id);
            }
            for id in threads {
                changed(&ctx.state, &id);
            }
            Ok(Empty {})
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::{test_context, TestContext};
    use crate::host::paging::MAX_BYTES;
    use crate::test_support::{ask, follow, git, phone, temp_repo};
    use ai_leash_protocol::envelope::ErrorCode;
    use ai_leash_protocol::files::FileChange;
    use serde_json::{json, Value};
    use std::path::PathBuf;
    use uuid::Uuid;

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
        let hunks = vec![
            hunk("@@ -1 +1 @@", " a\n+b"),
            hunk("@@ -9 +9,7 @@", vec![line; 7].join("\n")),
            hunk("@@ -90 +97 @@", " c"),
        ];
        let mut whole: Vec<DiffHunk> = Vec::new();
        let (mut after, mut pages) = (0, 0);
        loop {
            let (page, next) = hunks_after(hunks.clone(), after, MAX_BYTES);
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
        // The window gets it in one.
        let (all, next) = hunks_after(hunks, 0, usize::MAX);
        assert_eq!((all.len(), next), (3, None));
    }

    #[test]
    fn a_line_no_message_can_hold_makes_a_file_too_large() {
        let diff = FileDiff {
            file: ReviewFile {
                path: "min.js".into(),
                orig_path: None,
                change: FileChange::Modified,
                additions: 1,
                deletions: 0,
                is_binary: false,
                is_too_large: false,
                staging: None,
                version: "1".into(),
            },
            hunks: vec![hunk("@@ -1 +1 @@", format!("+{}", "x".repeat(MAX_BYTES)))],
        };
        assert!(file_for(&phone(Access::Read), &diff).is_too_large);
        assert!(!file_for(&Caller::Window, &diff).is_too_large);
    }

    fn comment(start_line: u32, end_line: u32, snippet: &str) -> SavedComment {
        SavedComment {
            id: format!("c{start_line}"),
            path: "/code/a.ts".into(),
            start_line,
            end_line,
            snippet: snippet.into(),
            body: "Why?".into(),
            is_removed: false,
            created_at_ms: start_line.into(),
        }
    }

    #[test]
    fn a_comment_follows_its_lines() {
        let at = |comment: &SavedComment, text| {
            let anchor = anchor(comment, text);
            (anchor.start_line, anchor.end_line, anchor.is_outdated)
        };
        let two = comment(2, 3, "b\nc");
        assert_eq!(at(&two, Some("a\nb  \nc\nd")), (2, 3, false));
        assert_eq!(at(&two, Some("x\ny\na\nb\nc")), (4, 5, false));
        // The nearest one, and the first of two that are as near.
        let far = comment(5, 5, "b");
        assert_eq!(at(&far, Some("b\n\nb\n\n\n\nb")), (3, 3, false));
        // Gone, it stays in the file.
        assert_eq!(at(&two, Some("a")), (1, 1, true));
        assert_eq!(at(&two, None), (2, 3, true));
        assert_eq!(at(&comment(9, 9, " "), Some("a\n\nb")), (3, 3, true));
        let removed = SavedComment {
            is_removed: true,
            ..comment(7, 8, "gone")
        };
        assert_eq!(at(&removed, Some("a")), (7, 8, false));
    }

    /// A thread in a project that's a repository, where `a.ts` changed and git
    /// ignores `.env`.
    fn thread(t: &TestContext) -> PathBuf {
        let root = temp_repo();
        std::fs::write(root.join("a.ts"), "one\ntwo\n").unwrap();
        std::fs::write(root.join(".gitignore"), ".env\n").unwrap();
        std::fs::write(root.join(".env"), "KEY=1\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-q", "-m", "a"]);
        std::fs::write(root.join("a.ts"), "one\n2\n").unwrap();
        assert!(db::create_thread(
            t.ctx.db(),
            "t1",
            root.to_str().unwrap(),
            None
        ));
        root
    }

    #[tokio::test]
    async fn a_file_s_lines_are_those_of_the_version_that_was_listed() {
        let t = test_context();
        let root = thread(&t);
        let at = json!({ "threadId": "t1" });
        let mut shown = follow(&t.ctx, Caller::Window, "checkout", at.clone());
        shown.next().await;
        let files = json!({ "checkout": at, "source": "uncommitted" });
        let files = ask(&t.ctx, &Caller::Window, "review.files", files).await;
        let file = files.unwrap()["files"][0].clone();
        assert_eq!(
            (&file["path"], &file["additions"]),
            (&json!("a.ts"), &json!(1))
        );

        let lines = async |version: &Value| {
            let params = json!({
                "checkout": at, "source": "uncommitted", "path": "a.ts", "version": version,
            });
            let lines = ask(&t.ctx, &Caller::Window, "review.file", params).await;
            let lines = lines.map_err(|e| e.code)?;
            let text = lines["hunks"][0]["text"].as_str().unwrap().to_string();
            Ok::<_, ErrorCode>((lines["file"]["version"].clone(), text))
        };
        let listed = (file["version"].clone(), " one\n-two\n+2".to_string());
        assert_eq!(lines(&file["version"]).await.unwrap(), listed);
        std::fs::write(root.join("a.ts"), "one\n3\n").unwrap();
        assert_eq!(lines(&file["version"]).await.unwrap(), listed);
        // Any other is as it's now.
        let now = lines(&Value::Null).await.unwrap();
        assert_eq!(now.1, " one\n-two\n+3");
        assert_ne!(now.0, listed.0);
        std::fs::write(root.join("a.ts"), "one\ntwo\n").unwrap();
        let unchanged = lines(&json!("other")).await;
        assert_eq!(unchanged.unwrap_err(), ErrorCode::NotFound);
    }

    #[tokio::test]
    async fn comments_are_told_with_where_their_lines_are_until_they_are_sent() {
        let t = test_context();
        let root = thread(&t);
        let looks = phone(Access::Read);
        let params = json!({ "threadId": "t1" });
        let mut window = follow(&t.ctx, Caller::Window, "review_comments", params.clone());
        let mut phone = follow(&t.ctx, looks.clone(), "review_comments", params);
        assert_eq!(window.next().await.0, json!({ "comments": [] }));
        phone.next().await;

        let (one, key) = (Uuid::new_v4().to_string(), Uuid::new_v4().to_string());
        let does = async |what: &str, mut params: Value| {
            params["threadId"] = "t1".into();
            let method = format!("review.{what}");
            ask(&t.ctx, &Caller::Window, &method, params).await
        };
        let add = |id: &str, path: &str, snippet: &str| {
            json!({
                "commentId": id, "path": path, "startLine": 1, "endLine": 1,
                "snippet": snippet, "body": "Why?",
            })
        };
        let whole = root.join("a.ts").display().to_string();
        for _ in 0..2 {
            does("add_comment", add(&one, &whole, "one")).await.unwrap();
        }
        does("add_comment", add(&key, ".env", "KEY=1"))
            .await
            .unwrap();
        for (id, path) in [("1", "a.ts"), (&*Uuid::new_v4().to_string(), "../a.ts")] {
            let refused = does("add_comment", add(id, path, "one")).await;
            assert_eq!(refused.unwrap_err().code, ErrorCode::InvalidParams);
        }
        let is_both = |event: &Value| event["comments"].as_array().unwrap().len() == 2;
        let both = window.until(is_both).await;
        assert_eq!(both["comments"][0]["path"], "a.ts");
        assert_eq!(both["comments"][1]["snippet"], "KEY=1");
        let both = phone.until(is_both).await;
        assert_eq!(both["comments"][0]["snippet"], "one");
        assert_eq!(both["comments"][1]["snippet"], "");

        std::fs::write(root.join("a.ts"), "zero\none\n").unwrap();
        let has_moved = |event: &Value| event["comments"][0]["anchor"]["startLine"] == 2;
        window.until(has_moved).await;

        let edit = |id: &str| json!({ "commentId": id, "body": "Because" });
        does("edit_comment", edit(&one)).await.unwrap();
        let gone = does("edit_comment", edit("gone")).await.unwrap_err();
        assert_eq!(gone.code, ErrorCode::NotFound);
        let now = window.until(|event| event["comments"][0]["body"] == "Because");
        assert_eq!(now.await["comments"][0]["id"], json!(one));

        // All of them or none.
        let written = |ids: &[&str]| {
            let ids: Vec<String> = ids.iter().map(|id| id.to_string()).collect();
            written(&t.ctx.state, "t1", &ids, "")
        };
        assert_eq!(
            written(&[&one, "gone"]).unwrap_err().code,
            ErrorCode::NotFound
        );
        let (taken, text) = written(&[&one, &one]).unwrap();
        assert_eq!(taken.len(), 1);
        assert!(text.ends_with("### 1. @a.ts:2\nBecause"), "{text}");
        for _ in 0..2 {
            let delete = json!({ "commentIds": [one, key] });
            does("delete_comments", delete).await.unwrap();
        }
        window.until(|event| event["comments"] == json!([])).await;
        // Said again after all: the answer got lost.
        does("add_comment", add(&key, ".env", "KEY=1"))
            .await
            .unwrap();
        assert!(db::list_review_comments(t.ctx.db(), "t1").is_empty());
    }

    fn placed_at(path: &str, start_line: u32, end_line: u32) -> ReviewComment {
        let saved = comment(2, 2, "old");
        ReviewComment {
            id: saved.id,
            path: path.into(),
            start_line: 2,
            end_line: 2,
            snippet: saved.snippet,
            body: " Keep this.\n".into(),
            is_removed: false,
            is_cut: false,
            is_snippet_cut: false,
            created_at_ms: 0,
            anchor: ReviewAnchor {
                start_line,
                end_line,
                is_outdated: false,
            },
            is_private: false,
        }
    }

    /// As `diffRows.test.ts` has it of `formatReview`.
    #[test]
    fn a_review_is_one_message_by_file() {
        let comments = [
            placed_at("a.ts", 5, 5),
            placed_at("my b.ts", 1, 1),
            placed_at("a.ts", 7, 9),
        ];
        let expected = "Code review: 3 comments. Please address each one. The files are attached; \
                        line numbers are the file's current lines.\n\n\
                        ### 1. @a.ts:5\nKeep this.\n\n\
                        ### 2. @a.ts:7-9\nKeep this.\n\n\
                        ### 3. @\"my b.ts\":1\nKeep this.\n\n\
                        ### Overall\nThanks";
        assert_eq!(message(&comments, " Thanks "), expected);
    }

    #[test]
    fn a_review_quotes_what_the_file_does_not_have() {
        let first = "Code review: 1 comment. Please address each one.";
        let mut outdated = placed_at("a.ts", 2, 2);
        outdated.anchor.is_outdated = true;
        outdated.snippet = "a ```` b".into();
        let text = message(&[outdated], "");
        assert!(text.starts_with(&format!("{first} The files are attached;")));
        let quote = "(outdated: these lines have changed since; the quote is what they said)\n\
                     `````\na ```` b\n`````\nKeep this.";
        assert!(text.ends_with(quote), "{text}");

        let removed = ReviewComment {
            is_removed: true,
            ..placed_at("a.ts", 2, 3)
        };
        let expected = "### 1. `a.ts` removed lines 2–3 (no longer in the file; \
                        the quote is what was removed)\n```\nold\n```\nKeep this.";
        assert_eq!(message(&[removed], ""), format!("{first}\n\n{expected}"));

        let outside = placed_at("/elsewhere/b.ts", 2, 2);
        let expected = "### 1. `/elsewhere/b.ts` line 2\n```\nold\n```\nKeep this.";
        assert_eq!(message(&[outside], ""), format!("{first}\n\n{expected}"));
    }

    /// The agent gets all of it, whoever sends it.
    #[tokio::test]
    async fn a_comment_that_a_phone_got_cut_cannot_be_changed_there() {
        let t = test_context();
        thread(&t);
        let long = SavedComment {
            body: "x".repeat(MAX_BYTES * 2),
            ..comment(1, 1, "one")
        };
        db::add_review_comment(t.ctx.db(), "t1", &long).unwrap();
        let phone = phone(Access::ReadWrite);
        let params = json!({ "threadId": "t1" });
        let mut shown = follow(&t.ctx, phone.clone(), "review_comments", params);
        let (state, _) = shown.next().await;
        assert_eq!(state["comments"][0]["isCut"], true);
        let edit = json!({ "threadId": "t1", "commentId": long.id, "body": "x" });
        let refused = ask(&t.ctx, &phone, "review.edit_comment", edit.clone()).await;
        assert_eq!(refused.unwrap_err().code, ErrorCode::InvalidParams);
        let (_, text) = written(&t.ctx.state, "t1", &[long.id], "").unwrap();
        assert!(text.ends_with(&long.body));
        let edited = ask(&t.ctx, &Caller::Window, "review.edit_comment", edit.clone());
        edited.await.unwrap();
        // It's short now.
        let edited = ask(&t.ctx, &phone, "review.edit_comment", edit);
        edited.await.unwrap();
    }

    #[tokio::test]
    async fn the_window_s_own_are_taken_over_once_and_go_with_their_thread() {
        let t = test_context();
        let root = thread(&t);
        let comment = |thread: &str, id: &str| {
            json!({
                "threadId": thread, "id": id, "path": root.join("a.ts"), "startLine": 1,
                "endLine": 1, "snippet": "one", "body": "Why?", "createdAtMs": 5,
            })
        };
        let own = json!({ "comments": [comment("t1", "a"), comment("gone", "b")] });
        for _ in 0..2 {
            let taken = ask(
                &t.ctx,
                &Caller::Window,
                "review.import_comments",
                own.clone(),
            );
            taken.await.unwrap();
        }
        let phone = phone(Access::ReadWrite);
        let refused = ask(&t.ctx, &phone, "review.import_comments", own).await;
        assert_eq!(refused.unwrap_err().code, ErrorCode::UnknownMethod);
        let saved = |id| db::list_review_comments(t.ctx.db(), id).len();
        assert_eq!((saved("t1"), saved("gone")), (1, 0));
        db::delete_thread(t.ctx.db(), "t1");
        assert_eq!(saved("t1"), 0);
    }

    /// What was said is cut last.
    #[test]
    fn a_phone_gets_all_comments_in_one_message() {
        let long = "\"é".repeat(MAX_BYTES / 4);
        let mut comments = vec![placed_at("a.ts", 1, 1); 5];
        for comment in &mut comments {
            comment.snippet = long.clone();
        }
        comments[4].body = long;
        let window = comments_for(&Caller::Window, comments.clone());
        assert_eq!(window, comments);
        let phone = comments_for(&phone(Access::Read), comments.clone());
        assert!(size(&phone) <= MAX_BYTES + 1000);
        assert!(phone.iter().all(|c| c.is_snippet_cut));
        let (whole, cut) = phone.split_at(4);
        let is_whole = |c: &ReviewComment| !c.is_cut && c.body == comments[0].body;
        assert!(whole.iter().all(|c| is_whole(c) && !c.snippet.is_empty()));
        assert!(cut[0].is_cut && !cut[0].body.is_empty());
    }
}
