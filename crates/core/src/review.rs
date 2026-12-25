//! Review comments: notes left on a checkout's code, in the Diff tab, an open
//! file or on the phone, which are drafts until they're sent to their thread's
//! agent as one message. They're kept here so every app shows the same ones.
//!
//! The message is written by the app that sends it (`formatReview` in
//! `packages/core/src/workspace/reviewComments.ts`).

use crate::app_context::AppContext;
use crate::db;
use crate::state::blocking;
use serde_json::json;

pub use crate::db::ReviewComment;

/// Every window and phone reads the thread's comments again.
fn emit_changed(ctx: &AppContext, thread_id: &str) {
    let _ = ctx.emit("review://changed", json!({ "threadId": thread_id }));
}

/// A thread's, in the order they were left.
pub async fn list_review_comments(
    ctx: &AppContext,
    thread_id: String,
) -> Result<Vec<ReviewComment>, String> {
    let ctx = ctx.clone();
    blocking(move || Ok(db::list_review_comments(ctx.db(), &thread_id))).await
}

/// Added twice (its answer got lost), it's there once.
pub async fn add_review_comment(
    ctx: &AppContext,
    thread_id: String,
    comment: ReviewComment,
) -> Result<(), String> {
    let ctx = ctx.clone();
    blocking(move || {
        if db::get_thread(ctx.db(), &thread_id).is_none() {
            return Err("That thread is gone.".into());
        }
        db::add_review_comment(ctx.db(), &thread_id, &comment)?;
        emit_changed(&ctx, &thread_id);
        Ok(())
    })
    .await
}

pub async fn edit_review_comment(
    ctx: &AppContext,
    thread_id: String,
    comment_id: String,
    body: String,
) -> Result<(), String> {
    let ctx = ctx.clone();
    blocking(move || {
        if !db::edit_review_comment(ctx.db(), &thread_id, &comment_id, &body)? {
            return Err("That comment was sent or deleted.".into());
        }
        emit_changed(&ctx, &thread_id);
        Ok(())
    })
    .await
}

/// Those that are gone already are fine.
pub async fn delete_review_comments(
    ctx: &AppContext,
    thread_id: String,
    comment_ids: Vec<String>,
) -> Result<(), String> {
    let ctx = ctx.clone();
    blocking(move || delete_comments(&ctx, &thread_id, &comment_ids)).await
}

pub(crate) fn delete_comments(
    ctx: &AppContext,
    thread_id: &str,
    comment_ids: &[String],
) -> Result<(), String> {
    db::delete_review_comments(ctx.db(), thread_id, comment_ids)?;
    emit_changed(ctx, thread_id);
    Ok(())
}

/// Where a comment's lines are in the file as it is now.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Anchor {
    pub start_line: u32,
    pub end_line: u32,
    /// They're nowhere in it any more.
    pub is_outdated: bool,
}

/// `anchorComment` of `reviewComments.ts`, for an app that doesn't have the
/// file: where the lines were if they're still there, else the nearest place
/// that has them. `text`: None if the file is gone.
pub(crate) fn anchor(comment: &ReviewComment, text: Option<&str>) -> Anchor {
    let (start, end) = (comment.start_line, comment.end_line);
    let at = |start_line, end_line, is_outdated| Anchor {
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;

    fn comment(start_line: u32, end_line: u32, snippet: &str) -> ReviewComment {
        ReviewComment {
            id: format!("c{start_line}"),
            path: "/code/a.ts".into(),
            start_line,
            end_line,
            snippet: snippet.into(),
            body: "Why?".into(),
            is_removed: false,
            created_at: start_line.into(),
        }
    }

    #[test]
    fn a_comment_follows_its_lines() {
        let at = |comment: &ReviewComment, text| {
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
        let removed = ReviewComment {
            is_removed: true,
            ..comment(7, 8, "gone")
        };
        assert_eq!(at(&removed, Some("a")), (7, 8, false));
    }

    #[tokio::test]
    async fn comments_are_kept_until_they_or_their_thread_go() {
        let t = test_context();
        let message = crate::thread::ChatMessage {
            role: "user".into(),
            content: "Hi".into(),
            tool_calls: None,
            attachments: vec![],
        };
        db::save_message(t.ctx.db(), "t1", "/code", &message);
        let list = || async { list_review_comments(&t.ctx, "t1".into()).await.unwrap() };
        let add = |c: ReviewComment| add_review_comment(&t.ctx, "t1".into(), c);

        let (one, two) = (comment(1, 1, "a"), comment(2, 3, "b\nc"));
        add(two.clone()).await.unwrap();
        add(one.clone()).await.unwrap();
        add(one.clone()).await.unwrap();
        assert_eq!(list().await, [one.clone(), two.clone()]);
        let changed = t.events.take();
        assert_eq!(
            changed.last().unwrap(),
            &("review://changed".to_string(), json!({ "threadId": "t1" }))
        );
        let lost = add_review_comment(&t.ctx, "nope".into(), one.clone());
        assert!(lost.await.is_err());

        let edit = |thread: &str, id: &str| {
            edit_review_comment(&t.ctx, thread.into(), id.into(), "Because".into())
        };
        edit("t1", &one.id).await.unwrap();
        assert!(edit("t1", "gone").await.is_err());
        assert!(edit("t2", &one.id).await.is_err());
        assert_eq!(list().await[0].body, "Because");
        for _ in 0..2 {
            let ids = vec![one.id.clone()];
            delete_review_comments(&t.ctx, "t1".into(), ids)
                .await
                .unwrap();
        }
        assert_eq!(list().await, [two]);
        db::delete_thread(t.ctx.db(), "t1");
        assert!(list().await.is_empty());
    }
}
