//! Review comments.

use ai_leash_core::{
    app_context::AppContext,
    review::{self, ReviewComment},
};
use tauri::State;

#[tauri::command]
pub async fn list_review_comments(
    ctx: State<'_, AppContext>,
    thread_id: String,
) -> Result<Vec<ReviewComment>, String> {
    review::list_review_comments(&ctx, thread_id).await
}

#[tauri::command]
pub async fn add_review_comment(
    ctx: State<'_, AppContext>,
    thread_id: String,
    comment: ReviewComment,
) -> Result<(), String> {
    review::add_review_comment(&ctx, thread_id, comment).await
}

#[tauri::command]
pub async fn edit_review_comment(
    ctx: State<'_, AppContext>,
    thread_id: String,
    comment_id: String,
    body: String,
) -> Result<(), String> {
    review::edit_review_comment(&ctx, thread_id, comment_id, body).await
}

#[tauri::command]
pub async fn delete_review_comments(
    ctx: State<'_, AppContext>,
    thread_id: String,
    comment_ids: Vec<String>,
) -> Result<(), String> {
    review::delete_review_comments(&ctx, thread_id, comment_ids).await
}
