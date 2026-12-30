use crate::app_context::AppContext;
use crate::prompts;
use crate::state::AppState;
use crate::thread_context::BackendKind;
pub use ai_leash_protocol::prompts::{PermissionKind, PermissionRequest};
use uuid::Uuid;

/// The user's answer to a permission prompt: yes or no, and (for a
/// rejected plan) what to change.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PermissionAnswer {
    pub approved: bool,
    /// Not only this once, where that was offered.
    pub is_always: bool,
    pub feedback: Option<String>,
}

impl PermissionAnswer {
    pub fn approved() -> Self {
        Self {
            approved: true,
            ..Self::default()
        }
    }
}

/// AI Leash's own agent's permission levels, least access first. The same
/// three, with the same ids, as our ACP adapters' `permission-level` option
/// (`packages/acp-core/src/permission-levels.ts`), so a thread's level reads
/// the same whichever agent runs it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum PermissionLevel {
    /// Asks before every action that needs approval.
    #[default]
    AskFirst,
    /// File edits inside the project, and what's done in the agent's browser on
    /// sites the user allowed, run without asking; shell commands, memory and
    /// Actions still ask.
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
/// that call, so asking again would ask twice. `in_auto_review`: the call is of
/// the kind Auto-review runs.
pub(crate) fn needs_prompt(
    caller: BackendKind,
    level: PermissionLevel,
    in_auto_review: bool,
) -> bool {
    match caller {
        BackendKind::Acp => false,
        BackendKind::Native => match level {
            PermissionLevel::AskFirst => true,
            PermissionLevel::AutoReview => !in_auto_review,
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
    in_auto_review: bool,
    title: String,
    detail: String,
) -> bool {
    let state = &ctx.state;
    if !needs_prompt(caller, level_of(state, thread_id), in_auto_review) {
        return true;
    }
    let request = request(ctx, thread_id, kind, title, detail);
    prompt(ctx, request).await.approved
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
    let request = PermissionRequest {
        reason,
        ..request(ctx, thread_id, kind, title, detail)
    };
    prompt(ctx, request).await
}

pub(crate) enum SiteAnswer {
    Once,
    Always,
    No,
}

/// Asks whether the agent's browser may open a site that isn't on the user's
/// list. It always asks: that list is the user's own, and says nothing about
/// what an agent may do otherwise.
pub(crate) async fn ask_for_site(
    ctx: &AppContext,
    thread_id: &str,
    host: &str,
    url: &str,
) -> SiteAnswer {
    let title = format!("Open {host}");
    let request = PermissionRequest {
        can_always_allow: true,
        ..request(ctx, thread_id, PermissionKind::Site, title, url.into())
    };
    match prompt(ctx, request).await {
        PermissionAnswer {
            approved: false, ..
        } => SiteAnswer::No,
        PermissionAnswer {
            is_always: true, ..
        } => SiteAnswer::Always,
        _ => SiteAnswer::Once,
    }
}

fn request(
    ctx: &AppContext,
    thread_id: &str,
    kind: PermissionKind,
    title: String,
    detail: String,
) -> PermissionRequest {
    PermissionRequest {
        id: Uuid::new_v4().to_string(),
        thread_id: thread_id.to_string(),
        owner_thread_id: crate::commands::owner_thread_id(&ctx.state, thread_id),
        kind,
        title,
        detail,
        reason: None,
        can_always_allow: false,
    }
}

/// Shows the prompt and waits for its answer. Without one it's a no.
async fn prompt(ctx: &AppContext, request: PermissionRequest) -> PermissionAnswer {
    crate::notifications::on_permission(ctx, &request.thread_id, &request.title);
    let answer = prompts::ask_permission(ctx, request).await;
    answer.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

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
