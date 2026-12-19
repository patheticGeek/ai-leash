//! Each conversation's latest context usage — how many tokens it has used of
//! its model's context window — kept in `AppState::context_usage` for the
//! app's lifetime (never on disk). Both backends report it here (native:
//! `agent_loop`, ACP: `acp/events.rs`'s `UsageUpdate`), so a chat that isn't
//! on screen (a background task chat, a queued send) still has a figure when
//! it's opened: the composer reads it with `get_context_usage` on mount and
//! then follows `chat://{id}/usage`.

use crate::state::AppState;
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

/// `chat://{id}/usage` (and `get_context_usage`).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ContextUsage {
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
    /// The context window it's measured against, when the backend reports
    /// one (ACP does; the native loop leaves it to the model list).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub context_length: Option<u64>,
    /// The session's cumulative cost so far, when an ACP agent reports one
    /// (`usage_update.cost`). An estimate from the agent, in its currency.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub cost: Option<UsageCost>,
}

/// ACP `usage_update.cost`: a cumulative amount in an ISO 4217 currency.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UsageCost {
    pub amount: f64,
    pub currency: String,
}

fn emit(app: &AppHandle, session_id: &str, usage: Option<&ContextUsage>) {
    let _ = app.emit(&format!("chat://{session_id}/usage"), usage);
}

/// Stores `usage` as `session_id`'s latest figure and tells its chat.
pub fn record(app: &AppHandle, state: &AppState, session_id: &str, usage: ContextUsage) {
    emit(app, session_id, Some(&usage));
    state
        .context_usage
        .lock()
        .unwrap()
        .insert(session_id.to_string(), usage);
}

/// Drops `session_id`'s figure (cleared or deleted) and tells its chat,
/// which hides the indicator until the next turn reports one.
pub fn forget(app: &AppHandle, state: &AppState, session_id: &str) {
    if state
        .context_usage
        .lock()
        .unwrap()
        .remove(session_id)
        .is_some()
    {
        emit(app, session_id, None);
    }
}

/// After a model switch the used-token count still holds, but the window it
/// was measured against may not: keep the count, drop the stale size (the
/// composer falls back to the model's own) until the agent reports again.
pub fn forget_context_length(app: &AppHandle, state: &AppState, session_id: &str) {
    let updated = {
        let mut all = state.context_usage.lock().unwrap();
        all.get_mut(session_id).and_then(|u| {
            u.context_length.take()?;
            Some(u.clone())
        })
    };
    if let Some(usage) = updated {
        emit(app, session_id, Some(&usage));
    }
}

/// `session_id`'s latest context usage, if any turn has reported one since
/// the app started (and it hasn't been cleared since).
#[tauri::command]
pub fn get_context_usage(state: State<AppState>, session_id: String) -> Option<ContextUsage> {
    state
        .context_usage
        .lock()
        .unwrap()
        .get(&session_id)
        .cloned()
}
