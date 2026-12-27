//! What's written in a message box and isn't sent yet: the method
//! `drafts.save` and the topic `draft`. It's kept here so that every window
//! and phone goes on where another left off. A client shows its own at once
//! and saves it a little later, so the last one written wins.

use crate::app_context::AppContext;
use crate::attachments;
use crate::db::{self, SavedDraft as Saved};
use crate::host::paging::cut_written;
use crate::host::{blocking, Answer, Caller, Follow, Handle, Join};
use crate::thread::transcript::attachment;
use ai_leash_protocol::drafts::*;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::registry::*;

/// `saved` as `caller` gets it.
fn draft_for(caller: &Caller, saved: Saved) -> Draft {
    let draft = Draft {
        text: saved.text,
        attachments: saved.attachments.into_iter().map(attachment).collect(),
        new_worktree: saved.new_worktree,
        updated_at_ms: saved.updated_at_ms,
        is_cut: false,
    };
    cut_for(caller, draft)
}

fn cut_for(caller: &Caller, mut draft: Draft) -> Draft {
    draft.is_cut |= cut_written(&mut draft.text, caller.max_bytes());
    draft
}

fn stream(of: &DraftOf) -> String {
    match (&of.thread_id, &of.project_id) {
        (Some(id), _) => format!("thread {id}"),
        (None, Some(id)) => format!("project {id}"),
        (None, None) => String::new(),
    }
}

impl Handle for DraftsSave {
    async fn handle(ctx: &AppContext, caller: &Caller, p: SaveDraftParams) -> Answer<SavedDraft> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let of = DraftOf {
                thread_id: p.thread_id,
                project_id: p.project_id,
            };
            let is_gone = match (&of.thread_id, &of.project_id) {
                (Some(id), _) => db::get_thread(ctx.db(), id).is_none(),
                (None, Some(id)) => db::get_project(ctx.db(), id).is_none(),
                (None, None) => false,
            };
            if is_gone {
                return Err(HostError::not_found("That message box is gone."));
            }
            let root = attachments::root(&ctx.paths);
            let files = p.attachments.iter();
            let saved = Saved {
                text: p.text,
                attachments: files
                    .filter_map(|id| attachments::load(&root, id))
                    .collect(),
                new_worktree: p.new_worktree,
                // A device whose clock is ahead would win until that time comes.
                updated_at_ms: p.updated_at_ms.min(db::now_ms()),
            };
            let _telling = ctx.state.drafts_told.lock().unwrap();
            if db::save_draft(ctx.db(), &of, &saved)? {
                let draft = draft_for(&Caller::Window, saved.clone());
                let changed = DraftEvent::Changed { draft };
                ctx.state.topics.tell::<DraftTopic>(&stream(&of), changed);
            }
            let now = db::get_draft(ctx.db(), &of).unwrap_or(saved);
            Ok(SavedDraft {
                draft: draft_for(&caller, now),
            })
        })
        .await
    }
}

impl Follow for DraftTopic {
    fn stream(of: &DraftOf) -> String {
        stream(of)
    }

    async fn state(ctx: &AppContext, caller: &Caller, of: &DraftOf) -> Answer<DraftState> {
        let (ctx, caller, of) = (ctx.clone(), caller.clone(), of.clone());
        blocking(move || {
            let _telling = ctx.state.drafts_told.lock().unwrap();
            let saved = db::get_draft(ctx.db(), &of);
            Ok(DraftState {
                draft: saved.map(|saved| draft_for(&caller, saved)),
            })
        })
        .await
    }

    /// Each has all of it.
    fn join(waiting: &mut DraftEvent, next: DraftEvent) -> Join<DraftEvent> {
        *waiting = next;
        Join::Joined
    }

    fn told_to(caller: &Caller, event: DraftEvent) -> Option<DraftEvent> {
        Some(match event {
            DraftEvent::Changed { draft } => DraftEvent::Changed {
                draft: cut_for(caller, draft),
            },
            unknown => unknown,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::{test_context, TestContext};
    use crate::host::paging::{size, MAX_BYTES};
    use crate::test_support::{ask, follow, phone};
    use ai_leash_protocol::envelope::ErrorCode;
    use ai_leash_protocol::host::Access;
    use serde_json::{json, Value};

    async fn save(t: &TestContext, caller: &Caller, params: Value) -> Answer<Value> {
        ask(&t.ctx, caller, "drafts.save", params).await
    }

    #[tokio::test]
    async fn the_last_one_written_is_there_for_everyone() {
        let t = test_context();
        let (window, phone) = (Caller::Window, phone(Access::ReadWrite));
        let mut heard = follow(&t.ctx, phone.clone(), "draft", json!({}));
        assert_eq!(heard.next().await.0, json!({}));

        // One from a clock that's ahead doesn't win for good.
        let ahead = db::now_ms() + 60 * 60 * 1000;
        let written = json!({ "text": "From the phone", "updatedAtMs": ahead });
        let saved = save(&t, &phone, written).await.unwrap()["draft"].clone();
        let at = saved["updatedAtMs"].as_i64().unwrap();
        assert!(at <= db::now_ms());
        let told = json!({ "type": "changed", "draft": saved });
        assert_eq!(heard.until(|_| true).await, told);

        while db::now_ms() <= at {
            tokio::time::sleep(std::time::Duration::from_millis(1)).await;
        }
        let written = json!({ "text": "From the window", "updatedAtMs": at + 1 });
        let next = save(&t, &window, written).await.unwrap();
        assert_eq!(next["draft"]["text"], "From the window");
        assert_eq!(heard.until(|_| true).await["draft"], next["draft"]);
        // The one that's there, not the one that came too late.
        let written = json!({ "text": "Late", "updatedAtMs": at });
        assert_eq!(save(&t, &phone, written).await.unwrap(), next);
    }

    #[tokio::test]
    async fn a_new_threads_draft_keeps_the_worktree_it_is_to_have() {
        let t = test_context();
        let choice = json!({ "branch": "fix/build", "base": "main" });
        let written = json!({ "text": "", "newWorktree": choice, "updatedAtMs": 5 });
        let saved = save(&t, &Caller::Window, written).await.unwrap();
        assert_eq!(saved["draft"]["newWorktree"], choice);
        let mut heard = follow(&t.ctx, phone(Access::ReadWrite), "draft", json!({}));
        assert_eq!(heard.next().await.0["draft"], saved["draft"]);
        // Written again without one, it has none.
        let written = json!({ "text": "Hi", "updatedAtMs": 6 });
        let saved = save(&t, &Caller::Window, written).await.unwrap();
        assert_eq!(saved["draft"], json!({ "text": "Hi", "updatedAtMs": 6 }));
    }

    #[tokio::test]
    async fn what_is_gone_gets_no_draft_and_a_file_that_is_gone_is_left_out() {
        let t = test_context();
        for of in ["threadId", "projectId"] {
            let written = json!({ of: "gone", "text": "Hi", "updatedAtMs": 5 });
            let refused = save(&t, &Caller::Window, written).await;
            assert_eq!(refused.unwrap_err().code, ErrorCode::NotFound);
        }
        let gone = uuid::Uuid::new_v4().to_string();
        let written = json!({ "text": "Hi", "attachments": [gone], "updatedAtMs": 5 });
        let saved = save(&t, &Caller::Window, written).await.unwrap();
        assert_eq!(saved["draft"], json!({ "text": "Hi", "updatedAtMs": 5 }));
    }

    #[tokio::test]
    async fn a_phone_is_told_when_it_does_not_have_all_of_it() {
        let t = test_context();
        let long = "\"é".repeat(MAX_BYTES / 2);
        let written = json!({ "text": long, "updatedAtMs": 5 });
        let whole = save(&t, &Caller::Window, written).await.unwrap();
        assert_eq!(whole["draft"]["text"], long);
        let mut heard = follow(&t.ctx, phone(Access::ReadWrite), "draft", json!({}));
        let (state, _) = heard.next().await;
        assert_eq!(state["draft"]["isCut"], true);
        assert!(size(&state) < MAX_BYTES + 1024);

        let looks = phone(Access::Read);
        let written = json!({ "text": "Hi", "updatedAtMs": 9 });
        let refused = save(&t, &looks, written).await.unwrap_err();
        assert_eq!(refused.code, ErrorCode::NotAllowed);
    }
}
