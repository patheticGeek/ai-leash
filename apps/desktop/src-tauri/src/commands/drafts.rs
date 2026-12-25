//! Drafts of messages.

use ai_leash_core::{
    app_context::AppContext,
    drafts::{self, Draft, DraftOf},
};
use tauri::State;

/// A thread's, or without one that of the next thread of a project, or of one
/// without a project.
fn draft_of(thread_id: Option<String>, project_id: Option<String>) -> DraftOf {
    match thread_id {
        Some(id) => DraftOf::Thread(id),
        None => DraftOf::NewThread(project_id),
    }
}

#[tauri::command]
pub async fn get_draft(
    ctx: State<'_, AppContext>,
    thread_id: Option<String>,
    project_id: Option<String>,
) -> Result<Option<Draft>, String> {
    drafts::get_draft(&ctx, draft_of(thread_id, project_id)).await
}

#[tauri::command]
pub async fn set_draft(
    ctx: State<'_, AppContext>,
    thread_id: Option<String>,
    project_id: Option<String>,
    text: String,
    attachments: Vec<String>,
    updated_at: i64,
) -> Result<Draft, String> {
    let of = draft_of(thread_id, project_id);
    drafts::set_draft(&ctx, of, text, attachments, updated_at).await
}
