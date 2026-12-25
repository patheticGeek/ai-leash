//! Files attached to a message.

use ai_leash_core::{app_context::AppContext, attachments};
use ai_leash_protocol::transcript::Attachment;
use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, State,
};

#[tauri::command]
pub async fn stage_attachment_path(
    ctx: State<'_, AppContext>,
    path: String,
) -> Result<Attachment, String> {
    attachments::stage_attachment_path(&ctx, path).await
}

#[tauri::command]
pub fn discard_attachment(ctx: State<'_, AppContext>, id: String) {
    attachments::discard_attachment(&ctx, id)
}

/// Stages pasted bytes — the request body is the raw file, its name in the
/// `x-attachment-name` header (URI-encoded).
#[tauri::command]
pub async fn stage_attachment_bytes(
    ctx: State<'_, AppContext>,
    request: Request<'_>,
) -> Result<Attachment, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected the file's bytes as the request body.".into());
    };
    let name = request
        .headers()
        .get("x-attachment-name")
        .and_then(|v| v.to_str().ok())
        .map(attachments::percent_decode)
        .unwrap_or_else(|| "attachment".into());
    attachments::stage_attachment_bytes(&ctx, name, bytes.clone()).await
}

/// Opens an attachment with the OS's default app, or (`reveal`) shows it in
/// the file manager.
#[tauri::command]
pub fn open_attachment(
    app: AppHandle,
    ctx: State<'_, AppContext>,
    id: String,
    reveal: bool,
) -> Result<(), String> {
    let file = attachments::attachment_file(&ctx, &id, reveal)?;
    if reveal {
        super::reveal(&app, &file)
    } else {
        super::open(&app, &file)
    }
}
