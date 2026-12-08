//! The chat commands, one per operation rather than one per backend kind:
//! each resolves `backend_id` through the registry and calls the `Backend`.

use super::registry;
use crate::state::AppState;
use tauri::{AppHandle, State};

/// Runs the user's `message` on `session_id` with backend `backend_id`.
/// `model`/`effort`/`agent_mode` are the conversation's choice — an ACP
/// agent applies them itself if this send is what starts its connection
/// (see `AcpBackend::send`); a native backend also remembers `model` as the
/// one to start with next time. `attachments`: ids of files staged in the
/// composer (see `crate::attachments`), sent with the message. `take_over`: the user chose to take this
/// chat over from the project chat, if it's a task it follows (see
/// `board::messaging::on_user_message`); otherwise it stays followed.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn send_prompt(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    backend_id: String,
    model: String,
    effort: Option<String>,
    agent_mode: Option<String>,
    message: String,
    attachments: Option<Vec<String>>,
    take_over: bool,
) -> Result<(), String> {
    let attachments = crate::attachments::load_all(
        &crate::attachments::root(),
        &attachments.unwrap_or_default(),
    )?;
    let backend = registry::resolve(
        &state,
        &backend_id,
        &model,
        effort.as_deref(),
        agent_mode.as_deref(),
    )?;
    registry::remember_model(&app, &backend_id, &model);
    if take_over {
        crate::board::messaging::on_user_message(&app, &session_id);
    }
    backend.send(&app, &session_id, message, attachments).await
}

/// Answers the last user message again from scratch — see
/// `Backend::retry`.
#[tauri::command]
pub async fn retry_last(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    backend_id: String,
    model: String,
    effort: Option<String>,
) -> Result<(), String> {
    let backend = registry::resolve(&state, &backend_id, &model, effort.as_deref(), None)?;
    backend.retry(&app, &session_id).await
}

/// The local "/compact" command — see `Backend::compact`. Resolves to the
/// summary so the frontend can show it without reloading the transcript.
#[tauri::command]
pub async fn compact_conversation(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    backend_id: String,
    model: String,
) -> Result<String, String> {
    let backend = registry::resolve(&state, &backend_id, &model, None, None)?;
    let summary = backend.compact(&app, &session_id).await;
    // No turn ran, so no turn end sends what was queued behind it.
    crate::chat::queue::drain(&app, &session_id);
    summary
}

/// Gets `backend_id` ready for `session_id` ahead of the first message — see
/// `Backend::warm`. `async` so it runs on the async runtime: a sync command
/// runs on the main thread, where there's none to spawn the connection on.
#[tauri::command]
pub async fn warm_session(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    backend_id: String,
) -> Result<(), String> {
    registry::resolve(&state, &backend_id, "", None, None)?.warm(&app, &session_id);
    Ok(())
}
