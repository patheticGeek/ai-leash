//! Drafts: what's written in a message box and isn't sent yet. They're kept
//! here so every window and phone goes on where another left off. An app shows
//! its own at once and saves it here a little later
//! (`packages/client/src/drafts/`), so the last one written wins.

use crate::app_context::AppContext;
use crate::attachments::{self, Attachment};
use crate::db;
use crate::state::blocking;
use serde_json::json;
use std::time::{SystemTime, UNIX_EPOCH};

pub use crate::db::{Draft, DraftOf};

fn now_ms() -> i64 {
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    now.map_or(0, |d| d.as_millis() as i64)
}

/// None: nothing was written there yet.
pub async fn get_draft(ctx: &AppContext, of: DraftOf) -> Result<Option<Draft>, String> {
    let ctx = ctx.clone();
    blocking(move || Ok(db::get_draft(ctx.db(), &of))).await
}

/// Saves it, unless there's a later one, and gives the one that's there then.
/// `attachments`: ids; one that's gone is left out.
pub async fn set_draft(
    ctx: &AppContext,
    of: DraftOf,
    text: String,
    attachments: Vec<String>,
    updated_at: i64,
) -> Result<Draft, String> {
    let ctx = ctx.clone();
    blocking(move || {
        if let DraftOf::Thread(id) = &of {
            if db::get_thread(ctx.db(), id).is_none() {
                return Err("That thread is gone.".into());
            }
        }
        let root = attachments::root(&ctx.paths);
        let load = |id: &String| attachments::load_all(&root, std::slice::from_ref(id)).ok();
        let attachments: Vec<Attachment> = attachments.iter().filter_map(load).flatten().collect();
        let draft = Draft {
            text,
            attachments,
            // A device whose clock is ahead would win until that time comes.
            updated_at: updated_at.min(now_ms()),
        };
        if db::save_draft(ctx.db(), &of, &draft)? {
            emit_changed(&ctx, &of, draft.updated_at);
            return Ok(draft);
        }
        Ok(db::get_draft(ctx.db(), &of).unwrap_or(draft))
    })
    .await
}

/// Every window and phone with that message box open reads it again, but the
/// one that wrote it, which knows it by its time.
fn emit_changed(ctx: &AppContext, of: &DraftOf, updated_at: i64) {
    let (thread_id, project_id) = match of {
        DraftOf::Thread(id) => (Some(id), None),
        DraftOf::NewThread(project) => (None, project.as_ref()),
    };
    let changed = json!({
        "threadId": thread_id,
        "projectId": project_id,
        "updatedAt": updated_at,
    });
    let _ = ctx.emit("drafts://changed", changed);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;

    #[tokio::test]
    async fn a_clock_that_is_ahead_does_not_win_for_good() {
        let t = test_context();
        let of = DraftOf::NewThread(None);
        let ahead = now_ms() + 60 * 60 * 1000;
        let set = |text: &str, at| set_draft(&t.ctx, of.clone(), text.into(), vec![], at);
        let saved = set("From the phone", ahead).await.unwrap();
        assert!(saved.updated_at <= now_ms());
        std::thread::sleep(std::time::Duration::from_millis(5));
        let next = set("From the window", saved.updated_at + 1).await.unwrap();
        assert_eq!(next.text, "From the window");
        // The one that's there, not the one that came too late.
        let late = set("Late", saved.updated_at).await.unwrap();
        assert_eq!(late, next);
        assert_eq!(get_draft(&t.ctx, of.clone()).await.unwrap(), Some(next));
    }

    #[tokio::test]
    async fn a_thread_that_is_gone_gets_no_draft_and_a_file_that_is_gone_is_left_out() {
        let t = test_context();
        let gone = DraftOf::Thread("t1".into());
        let refused = set_draft(&t.ctx, gone, "Hi".into(), vec![], 5).await;
        assert_eq!(refused.unwrap_err(), "That thread is gone.");
        let id = uuid::Uuid::new_v4().to_string();
        let saved = set_draft(&t.ctx, DraftOf::NewThread(None), "Hi".into(), vec![id], 5);
        assert_eq!(saved.await.unwrap().attachments, []);
    }
}
