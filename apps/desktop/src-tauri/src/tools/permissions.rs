use crate::app_context::AppContext;
use crate::db;
use crate::state::AppState;
use crate::thread_context::BackendKind;
use serde::Serialize;
use serde_json::json;
use tauri::State;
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
    /// answers it from the thread's Plan tab, not the generic prompt, and a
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
    /// Which project (or sub-agent — see `permissionForThread` in
    /// `store.ts`) this came from, so the frontend can route the popover to
    /// the right `ThreadView` and glow the matching nav panel row instead of
    /// showing one global modal for every project at once.
    thread_id: String,
    /// The top-level thread `thread_id` was spawned by, when it's a
    /// sub-agent — a sub-agent has no textarea of its own, so its request is
    /// shown above (and glows the nav panel row of) this thread instead.
    /// Resolved here, backend-side, because the frontend can't reliably: it
    /// only hears a thread's `sub_agent_start` while that thread
    /// is the one mounted.
    owner_thread_id: Option<String>,
    kind: PermissionKind,
    title: String,
    detail: String,
    /// Why the agent wants this, when it said (an ACP tool call's own text
    /// next to its command); shown as a muted line under the detail.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    reason: Option<String>,
}

/// AI Leash's own agent's permission levels, least access first. The same
/// three, with the same ids, as our ACP adapters' `permission-level` option
/// (`packages/acp-core/src/permission-levels.ts`), so a thread's level reads
/// the same whichever agent runs it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum PermissionLevel {
    /// Asks before every action that needs approval.
    #[default]
    AskFirst,
    /// File edits inside the project run without asking; shell commands,
    /// memory and Actions still ask.
    AutoReview,
    /// Runs everything without asking.
    FullAccess,
}

impl PermissionLevel {
    pub const ALL: [Self; 3] = [Self::AskFirst, Self::AutoReview, Self::FullAccess];

    pub fn id(self) -> &'static str {
        match self {
            Self::AskFirst => "ask-first",
            Self::AutoReview => "auto-review",
            Self::FullAccess => "full-access",
        }
    }

    pub fn parse(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|l| l.id() == id)
    }

    pub fn index(self) -> usize {
        Self::ALL.iter().position(|l| *l == self).unwrap_or(0)
    }
}

/// Maps position `index` in a list of `from` levels (least access first) to
/// a position in a list of `to`, rounding down so the result never gives
/// more access than the original. The first and last always map to the
/// first and last.
pub(crate) fn map_level(index: usize, from: usize, to: usize) -> usize {
    if from <= 1 || to == 0 {
        return 0;
    }
    (index.min(from - 1) * (to - 1)) / (from - 1)
}

/// A thread's level; one never set is Ask first.
pub(crate) fn level_of(state: &AppState, thread_id: &str) -> PermissionLevel {
    state
        .permission_levels
        .lock()
        .unwrap()
        .get(thread_id)
        .copied()
        .unwrap_or_default()
}

pub(crate) fn set_level(state: &AppState, thread_id: &str, level: PermissionLevel) {
    state
        .permission_levels
        .lock()
        .unwrap()
        .insert(thread_id.to_string(), level);
}

/// Whether a tool call from `caller` waits on the user's answer. Only our
/// own native loop asks: an ACP agent calls AI Leash's tools through the MCP
/// bridge, and its own permission level (or its own prompt) already gated
/// that call, so asking again would ask twice. `project_edit`: the call only
/// changes a file inside the project, which Auto-review runs.
pub(crate) fn needs_prompt(
    caller: BackendKind,
    level: PermissionLevel,
    project_edit: bool,
) -> bool {
    match caller {
        BackendKind::Acp => false,
        BackendKind::Native => match level {
            PermissionLevel::AskFirst => true,
            PermissionLevel::AutoReview => !project_edit,
            PermissionLevel::FullAccess => false,
        },
    }
}

/// Asks the user to approve one of AI Leash's own tool calls; see
/// `needs_prompt` for when it approves without asking.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn request_permission(
    ctx: &AppContext,
    caller: BackendKind,
    thread_id: &str,
    kind: PermissionKind,
    project_edit: bool,
    title: String,
    detail: String,
) -> bool {
    let state = &ctx.state;
    if !needs_prompt(caller, level_of(state, thread_id), project_edit) {
        return true;
    }
    prompt(ctx, thread_id, kind, title, detail, None)
        .await
        .approved
}

/// An ACP agent's own `session/request_permission` (`acp::permissions`),
/// with the agent's reason for it. Unlike `request_permission`, this is the
/// agent asking the user, so it always prompts, bar a thread at Full access
/// (a sub-agent given it by `spawn_sub_agent`).
pub(crate) async fn request_permission_with_reason(
    ctx: &AppContext,
    thread_id: &str,
    kind: PermissionKind,
    title: String,
    detail: String,
    reason: Option<String>,
) -> PermissionAnswer {
    let state = &ctx.state;
    if level_of(state, thread_id) == PermissionLevel::FullAccess {
        return PermissionAnswer::approved();
    }
    prompt(ctx, thread_id, kind, title, detail, reason).await
}

/// Shows the prompt and waits for `respond_permission`.
async fn prompt(
    ctx: &AppContext,
    thread_id: &str,
    kind: PermissionKind,
    title: String,
    detail: String,
    reason: Option<String>,
) -> PermissionAnswer {
    let state = &ctx.state;
    let id = Uuid::new_v4().to_string();
    let owner_thread_id = state
        .sub_agent_parents
        .lock()
        .unwrap()
        .get(thread_id)
        .cloned();
    let (tx, rx) = tokio::sync::oneshot::channel();
    state
        .pending_permissions
        .lock()
        .unwrap()
        .insert(id.clone(), (thread_id.to_string(), tx));
    crate::notifications::on_permission(ctx, thread_id, &title);
    let _ = ctx.emit(
        "permission://request",
        PermissionRequest {
            id,
            thread_id: thread_id.to_string(),
            owner_thread_id,
            kind,
            title,
            detail,
            reason,
        },
    );
    rx.await.unwrap_or_default()
}

/// Rejects every prompt `thread_ids` wait on, for threads being deleted: a
/// stopped native turn is still held by an open one.
pub(crate) fn reject_pending(ctx: &AppContext, thread_ids: &[String]) {
    let state = &ctx.state;
    let rejected: Vec<_> = {
        let mut pending = state.pending_permissions.lock().unwrap();
        let ids: Vec<String> = pending
            .iter()
            .filter(|(_, (thread, _))| thread_ids.contains(thread))
            .map(|(id, _)| id.clone())
            .collect();
        ids.into_iter()
            .filter_map(|id| Some((pending.remove(&id)?.1, id)))
            .collect()
    };
    for (tx, id) in rejected {
        let _ = tx.send(PermissionAnswer::default());
        let _ = ctx.emit("permission://resolved", json!({ "id": id }));
    }
}

/// Resolves a pending request and lets every subscriber (not just whichever
/// `ThreadView`/popover instance happened to call this — a sub-agent's
/// request is answered from its *parent* project's popover, see
/// `permissionForThread` in `store.ts`) know it's no longer pending, via
/// `permission://resolved`. Frontend state (`pendingPermissions` in
/// `store.ts`) is keyed by `threadId`, not `id`, so the event only needs to
/// carry `id` — the store already knows how to find which thread's entry
/// that belongs to. `feedback`: what to change, with a rejected plan (blank
/// is none); an ACP agent gets it in the response's `_meta`.
pub(crate) fn respond(
    ctx: &AppContext,
    id: &str,
    approved: bool,
    feedback: Option<String>,
) -> Result<(), String> {
    let state = &ctx.state;
    if let Some((_, tx)) = state.pending_permissions.lock().unwrap().remove(id) {
        let feedback = feedback
            .map(|f| f.trim().to_string())
            .filter(|f| !f.is_empty());
        let _ = tx.send(PermissionAnswer { approved, feedback });
        let _ = ctx.emit("permission://resolved", json!({ "id": id }));
        Ok(())
    } else {
        Err("no such permission request".into())
    }
}

#[tauri::command]
pub fn respond_permission(
    ctx: State<'_, AppContext>,
    id: String,
    approved: bool,
    feedback: Option<String>,
) -> Result<(), String> {
    respond(&ctx, &id, approved, feedback)
}

/// Sets a thread's permission level (`PermissionLevel`), from the level
/// picker next to the model picker (`ComposerToolbar.tsx`). The level itself is
/// in memory (`AppState::permission_levels`: enforcement has to be instant,
/// so it can't round-trip through SQLite) and always changes, regardless of
/// `persist`.
///
/// The choice is also persisted to `threads.permission_mode`, but only
/// when `persist` is true — the frontend passes `false` when it's only
/// forcing the level back to Ask first without touching the saved choice
/// (the agent's own levels are in charge — see `useThreadPermissions.ts`).
/// A still-unsent new thread never calls this at all: it has no thread id
/// until its first message, when `threadSlice.promoteDraft` flushes
/// its pick.
pub(crate) fn choose_level(
    ctx: &AppContext,
    thread_id: &str,
    project_root: &str,
    level: &str,
    persist: bool,
) -> Result<(), String> {
    let state = &ctx.state;
    let level = PermissionLevel::parse(level)
        .ok_or_else(|| format!("unknown permission level {level:?}"))?;
    set_level(state, thread_id, level);
    if persist {
        db::set_thread_permission_mode(&state.db, thread_id, project_root, level.id());
        // See `thread::history::emit_thread_changed`'s doc comment — same
        // event, inlined rather than shared across the module boundary for
        // one call site.
        let _ = ctx.emit(
            "thread://changed",
            json!({ "threadId": thread_id, "reason": "permission" }),
        );
    }
    Ok(())
}

#[tauri::command]
pub fn set_permission_mode(
    ctx: State<'_, AppContext>,
    thread_id: String,
    project_root: String,
    level: String,
    persist: bool,
) -> Result<(), String> {
    choose_level(&ctx, &thread_id, &project_root, &level, persist)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;

    #[test]
    fn an_answer_reaches_who_asked_and_closes_the_prompt() {
        let t = test_context();
        let (tx, mut rx) = tokio::sync::oneshot::channel();
        t.ctx
            .state
            .pending_permissions
            .lock()
            .unwrap()
            .insert("p1".into(), ("t1".into(), tx));

        respond(&t.ctx, "p1", false, Some(" smaller steps ".into())).unwrap();
        let answer = rx.try_recv().unwrap();
        assert!(!answer.approved);
        assert_eq!(answer.feedback.as_deref(), Some("smaller steps"));
        assert_eq!(
            t.events.take(),
            [("permission://resolved".into(), json!({ "id": "p1" }))]
        );

        // Answered already: nothing to resolve a second time.
        assert!(respond(&t.ctx, "p1", true, None).is_err());
        assert!(t.events.take().is_empty());
    }

    #[test]
    fn only_a_saved_level_is_announced() {
        let t = test_context();
        choose_level(&t.ctx, "t1", "/proj", "full-access", false).unwrap();
        assert_eq!(level_of(&t.ctx.state, "t1"), PermissionLevel::FullAccess);
        assert!(t.events.take().is_empty());

        choose_level(&t.ctx, "t1", "/proj", "auto-review", true).unwrap();
        assert_eq!(level_of(&t.ctx.state, "t1"), PermissionLevel::AutoReview);
        assert_eq!(
            t.events.take(),
            [(
                "thread://changed".into(),
                json!({ "threadId": "t1", "reason": "permission" })
            )]
        );
    }

    #[test]
    fn native_caller_is_prompted_by_level() {
        use PermissionLevel::*;
        assert!(needs_prompt(BackendKind::Native, AskFirst, true));
        assert!(needs_prompt(BackendKind::Native, AskFirst, false));
        assert!(!needs_prompt(BackendKind::Native, AutoReview, true));
        assert!(needs_prompt(BackendKind::Native, AutoReview, false));
        assert!(!needs_prompt(BackendKind::Native, FullAccess, false));
    }

    #[test]
    fn acp_caller_is_never_prompted() {
        for level in PermissionLevel::ALL {
            assert!(!needs_prompt(BackendKind::Acp, level, false));
        }
    }

    #[test]
    fn levels_round_trip_by_id() {
        for level in PermissionLevel::ALL {
            assert_eq!(PermissionLevel::parse(level.id()), Some(level));
        }
        assert_eq!(PermissionLevel::parse("bypass"), None);
    }

    #[test]
    fn levels_map_by_position_rounding_down() {
        // Three onto five: the ends stay the ends, the middle rounds down.
        assert_eq!(map_level(0, 3, 5), 0);
        assert_eq!(map_level(1, 3, 5), 2);
        assert_eq!(map_level(2, 3, 5), 4);
        // Five onto three: never more access than the original.
        assert_eq!(map_level(1, 5, 3), 0);
        assert_eq!(map_level(3, 5, 3), 1);
        assert_eq!(map_level(4, 5, 3), 2);
        // Four onto three, and degenerate lists.
        assert_eq!(map_level(2, 4, 3), 1);
        assert_eq!(map_level(0, 1, 3), 0);
        assert_eq!(map_level(2, 3, 1), 0);
        assert_eq!(map_level(2, 3, 0), 0);
    }
}
