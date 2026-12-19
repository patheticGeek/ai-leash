use crate::chat_context::AgentBackend;
use crate::db;
use crate::state::AppState;
use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

/// What a permission prompt is about, which decides how its `detail`
/// shows: a shell command, a file change (a unified diff), or anything else
/// an ACP agent asks about (plain text).
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub(crate) enum PermissionKind {
    Shell,
    Edit,
    Acp,
    /// A plan-mode proposal waiting on approval (an ACP agent asking about a
    /// `switch_mode` tool call, with the plan as its text): the frontend
    /// answers it from the chat's Plan tab, not the generic prompt, and a
    /// rejection can carry feedback.
    Plan,
}

/// The user's answer to a permission prompt: yes or no, and (for a
/// rejected plan) what to change.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) struct PermissionAnswer {
    pub approved: bool,
    pub feedback: Option<String>,
}

impl PermissionAnswer {
    pub fn approved() -> Self {
        Self {
            approved: true,
            feedback: None,
        }
    }
}

/// `permission://request`: a tool call waiting on the user.
#[derive(Serialize, Clone)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub(crate) struct PermissionRequest {
    id: String,
    /// Which project (or sub-agent — see `permissionForSession` in
    /// `store.ts`) this came from, so the frontend can route the popover to
    /// the right `ChatPanel` and glow the right sidebar row instead of
    /// showing one global modal for every project at once.
    session_id: String,
    /// The top-level conversation `session_id` was spawned by, when it's a
    /// sub-agent — a sub-agent has no textarea of its own, so its request is
    /// shown above (and glows the sidebar row of) this conversation instead.
    /// Resolved here, backend-side, because the frontend can't reliably: it
    /// only hears a conversation's `subtask_start` while that conversation
    /// is the one mounted.
    parent_session_id: Option<String>,
    kind: PermissionKind,
    title: String,
    detail: String,
    /// Why the agent wants this, when it said (an ACP tool call's own text
    /// next to its command); shown as a muted line under the detail.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    reason: Option<String>,
}

/// Whether a tool call from `caller` waits on the user's answer. Only our
/// own native loop asks: an ACP agent calls AI Leash's tools through the MCP
/// bridge, and its own permission mode (or its own prompt) already gated that
/// call, so asking again would ask twice, or ask after the user set the agent
/// to bypass. `bypassed` is the native session's Ask/Bypass choice.
pub(crate) fn needs_prompt(caller: AgentBackend, bypassed: bool) -> bool {
    match caller {
        AgentBackend::Acp => false,
        AgentBackend::Native => !bypassed,
    }
}

/// Asks the user to approve one of AI Leash's own tool calls; see
/// `needs_prompt` for when it approves without asking.
pub(crate) async fn request_permission(
    app: &AppHandle,
    state: &State<'_, AppState>,
    caller: AgentBackend,
    session_id: &str,
    kind: PermissionKind,
    title: String,
    detail: String,
) -> bool {
    let bypassed = state.permission_bypass.lock().unwrap().contains(session_id);
    if !needs_prompt(caller, bypassed) {
        return true;
    }
    prompt(app, state, session_id, kind, title, detail, None)
        .await
        .approved
}

/// An ACP agent's own `session/request_permission` (`acp::permissions`),
/// with the agent's reason for it. Unlike `request_permission`, this is the
/// agent asking the user, so it always prompts, bar the session's Bypass.
pub(crate) async fn request_permission_with_reason(
    app: &AppHandle,
    state: &State<'_, AppState>,
    session_id: &str,
    kind: PermissionKind,
    title: String,
    detail: String,
    reason: Option<String>,
) -> PermissionAnswer {
    if state.permission_bypass.lock().unwrap().contains(session_id) {
        return PermissionAnswer::approved();
    }
    prompt(app, state, session_id, kind, title, detail, reason).await
}

/// Shows the prompt and waits for `respond_permission`.
async fn prompt(
    app: &AppHandle,
    state: &State<'_, AppState>,
    session_id: &str,
    kind: PermissionKind,
    title: String,
    detail: String,
    reason: Option<String>,
) -> PermissionAnswer {
    let id = Uuid::new_v4().to_string();
    let parent_session_id = state
        .sub_agent_parents
        .lock()
        .unwrap()
        .get(session_id)
        .cloned();
    let (tx, rx) = tokio::sync::oneshot::channel();
    state
        .pending_permissions
        .lock()
        .unwrap()
        .insert(id.clone(), tx);
    crate::notifications::on_permission(app, session_id, &title);
    let _ = app.emit(
        "permission://request",
        PermissionRequest {
            id,
            session_id: session_id.to_string(),
            parent_session_id,
            kind,
            title,
            detail,
            reason,
        },
    );
    rx.await.unwrap_or_default()
}

/// Resolves a pending request and lets every subscriber (not just whichever
/// `ChatPanel`/popover instance happened to call this — a sub-agent's
/// request is answered from its *parent* project's popover, see
/// `permissionForSession` in `store.ts`) know it's no longer pending, via
/// `permission://resolved`. Frontend state (`pendingPermissions` in
/// `store.ts`) is keyed by `sessionId`, not `id`, so the event only needs to
/// carry `id` — the store already knows how to find which session's entry
/// that belongs to. `feedback`: what to change, with a rejected plan (blank
/// is none); an ACP agent gets it in the response's `_meta`.
#[tauri::command]
pub fn respond_permission(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    approved: bool,
    feedback: Option<String>,
) -> Result<(), String> {
    if let Some(tx) = state.pending_permissions.lock().unwrap().remove(&id) {
        let feedback = feedback
            .map(|f| f.trim().to_string())
            .filter(|f| !f.is_empty());
        let _ = tx.send(PermissionAnswer { approved, feedback });
        let _ = app.emit("permission://resolved", json!({ "id": id }));
        Ok(())
    } else {
        Err("no such permission request".into())
    }
}

/// Flips a session between "ask" (the default — every edit/shell/ACP
/// permission request goes through `request_permission`'s popover) and
/// "bypass" (auto-approved, no prompt at all) — see the Ask/Bypass selector
/// in `ChatPanel.tsx`, next to the model picker. The bypass flag itself is
/// in-memory only (enforcement has to be instant, so it can't round-trip
/// through SQLite) and always flips, regardless of `persist`.
///
/// The choice is also persisted to `conversations.permission_mode`, but only
/// when `persist` is true — the frontend passes `false` when it's only
/// forcing the flag off without touching the saved choice (the agent's own
/// modes are in charge — see `useSessionPermissions.ts`). A still-unsent new
/// thread never calls this at all: it has no session id until its first
/// message, when `conversationSlice.promoteDraft` flushes its pick.
#[tauri::command]
pub fn set_permission_mode(
    app: AppHandle,
    state: State<AppState>,
    session_id: String,
    project_root: String,
    bypass: bool,
    persist: bool,
) -> Result<(), String> {
    let mut bypass_set = state.permission_bypass.lock().unwrap();
    if bypass {
        bypass_set.insert(session_id.clone());
    } else {
        bypass_set.remove(&session_id);
    }
    drop(bypass_set);
    if persist {
        db::set_conversation_permission_mode(
            &state.db,
            &session_id,
            &project_root,
            if bypass { "bypass" } else { "ask" },
        );
        // See `chat::history::emit_conversation_changed`'s doc comment — same
        // event, inlined rather than shared across the module boundary for
        // one call site.
        let _ = app.emit(
            "conversation://changed",
            json!({ "conversationId": session_id, "reason": "permission" }),
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::needs_prompt;
    use crate::chat_context::AgentBackend;

    #[test]
    fn native_caller_is_prompted_unless_bypassed() {
        assert!(needs_prompt(AgentBackend::Native, false));
        assert!(!needs_prompt(AgentBackend::Native, true));
    }

    #[test]
    fn acp_caller_is_never_prompted() {
        assert!(!needs_prompt(AgentBackend::Acp, false));
        assert!(!needs_prompt(AgentBackend::Acp, true));
    }
}
