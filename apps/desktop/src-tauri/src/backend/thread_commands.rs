//! The thread commands, one per operation rather than one per backend kind:
//! each resolves `backend_id` through the registry and calls the `Backend`.

use super::registry;
use crate::shell::AppHandleExt;
use crate::state::AppState;
use tauri::{AppHandle, State};

/// Runs the user's `message` on `thread_id` with backend `backend_id`.
/// `model`/`effort`/`agent_mode` are the thread's choice — an ACP
/// agent applies them itself if this send is what starts its connection
/// (see `AcpBackend::send`); a native backend also remembers `model` as the
/// one to start with next time. `attachments`: ids of files staged in the
/// composer (see `crate::attachments`), sent with the message.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn send_prompt(
    app: AppHandle,
    state: State<'_, AppState>,
    thread_id: String,
    backend_id: String,
    model: String,
    effort: Option<String>,
    agent_mode: Option<String>,
    message: String,
    attachments: Option<Vec<String>>,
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
    crate::thread::agent_switch::note(&app, &thread_id, &backend_id, &model);
    backend
        .send(app.ctx(), &thread_id, message, attachments)
        .await
}

/// Answers the last user message again from scratch — see
/// `Backend::retry`.
#[tauri::command]
pub async fn retry_last(
    app: AppHandle,
    state: State<'_, AppState>,
    thread_id: String,
    backend_id: String,
    model: String,
    effort: Option<String>,
) -> Result<(), String> {
    let backend = registry::resolve(&state, &backend_id, &model, effort.as_deref(), None)?;
    backend.retry(app.ctx(), &thread_id).await
}

/// The local "/compact" command — see `Backend::compact`. Resolves to the
/// summary so the frontend can show it without reloading the transcript.
#[tauri::command]
pub async fn compact_thread(
    app: AppHandle,
    state: State<'_, AppState>,
    thread_id: String,
    backend_id: String,
    model: String,
) -> Result<String, String> {
    let backend = registry::resolve(&state, &backend_id, &model, None, None)?;
    let summary = backend.compact(app.ctx(), &thread_id).await;
    // No turn ran, so no turn end sends what was queued behind it.
    crate::thread::queue::drain(app.ctx(), &thread_id);
    summary
}

/// Gets `backend_id` ready for `thread_id` ahead of the first message — see
/// `Backend::warm`. `async` so it runs on the async runtime: a sync command
/// runs on the main thread, where there's none to spawn the connection on.
#[tauri::command]
pub async fn warm_thread(
    app: AppHandle,
    state: State<'_, AppState>,
    thread_id: String,
    backend_id: String,
) -> Result<(), String> {
    registry::resolve(&state, &backend_id, "", None, None)?.warm(app.ctx(), &thread_id);
    Ok(())
}
