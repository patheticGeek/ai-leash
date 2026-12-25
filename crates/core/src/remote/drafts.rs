//! Drafts on a phone (`ai_leash_protocol::drafts`): the `drafts.…` methods.
//! `rpc` has checked by then that the phone may write.

use super::compose::{failed, Outcome};
use super::new_thread::root_of;
use super::rpc::{read, write, Answer};
use super::transcript;
use crate::app_context::AppContext;
use crate::db;
use crate::drafts::{self, Draft, DraftOf};
use crate::state::blocking;
use ai_leash_protocol::drafts::{
    self as phone, DraftPlace, DraftsGetParams, DraftsGetResult, DraftsSetParams, DraftsSetResult,
};
use ai_leash_protocol::rpc::method;
use futures_util::future::BoxFuture;
use serde_json::Value;

/// The work of a method. None: there's no such method.
pub fn route(ctx: &AppContext, name: &str, params: Value) -> Option<BoxFuture<'static, Answer>> {
    let ctx = ctx.clone();
    Some(match name {
        method::DRAFTS_GET => Box::pin(get(ctx, params)),
        method::DRAFTS_SET => Box::pin(set(ctx, params)),
        _ => return None,
    })
}

/// A project has to be one the phone lists.
async fn draft_of(
    ctx: &AppContext,
    thread_id: Option<String>,
    project_id: Option<String>,
) -> Outcome<DraftOf> {
    if let Some(id) = thread_id {
        return Ok(DraftOf::Thread(id));
    }
    if project_id.is_none() {
        return Ok(DraftOf::NewThread(None));
    }
    let root = root_of(ctx, project_id).await?;
    let ctx = ctx.clone();
    let id = blocking(move || Ok(db::ensure_project(ctx.db(), &root)));
    Ok(DraftOf::NewThread(Some(id.await.map_err(failed)?)))
}

async fn get(ctx: AppContext, params: Value) -> Answer {
    let params: DraftsGetParams = read(params)?;
    let of = draft_of(&ctx, params.thread_id, params.project_id).await?;
    let draft = drafts::get_draft(&ctx, of).await.map_err(failed)?;
    write(DraftsGetResult {
        draft: draft.map(for_phone),
    })
}

async fn set(ctx: AppContext, params: Value) -> Answer {
    let DraftsSetParams {
        thread_id,
        project_id,
        text,
        attachments,
        updated_at,
    } = read(params)?;
    let of = draft_of(&ctx, thread_id, project_id).await?;
    let now = drafts::set_draft(&ctx, of, text, attachments, updated_at).await;
    write(DraftsSetResult {
        draft: for_phone(now.map_err(failed)?),
    })
}

fn for_phone(draft: Draft) -> phone::Draft {
    let attachments = draft.attachments.into_iter();
    phone::Draft {
        text: draft.text,
        attachments: attachments.map(transcript::attachment).collect(),
        updated_at: draft.updated_at,
    }
}

/// Which draft a `drafts://changed` is about, and since when it is so.
pub fn changed(payload: &str) -> Option<(DraftPlace, i64)> {
    let payload: Value = serde_json::from_str(payload).ok()?;
    let id = |key: &str| payload[key].as_str().map(str::to_string);
    let place = match (id("threadId"), id("projectId")) {
        (Some(id), _) => DraftPlace::Thread(id),
        (None, Some(id)) => DraftPlace::Project(id),
        (None, None) => DraftPlace::NoProject,
    };
    Some((place, payload["updatedAt"].as_i64()?))
}
