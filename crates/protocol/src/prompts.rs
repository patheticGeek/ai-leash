//! What the user is asked while an agent waits: a permission prompt, or a
//! form an agent wants filled in.

use serde::Serialize;

/// `permission://request`: a tool call waiting on the user.
#[derive(Serialize, Clone)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PermissionRequest {
    pub id: String,
    /// Which project (or sub-agent — see `permissionForThread` in
    /// `store.ts`) this came from, so the frontend can route the popover to
    /// the right `ThreadView` and glow the matching nav panel row instead of
    /// showing one global modal for every project at once.
    pub thread_id: String,
    /// The top-level thread `thread_id` was spawned by, when it's a
    /// sub-agent — a sub-agent has no textarea of its own, so its request is
    /// shown above (and glows the nav panel row of) this thread instead.
    /// Resolved here, backend-side, because the frontend can't reliably: it
    /// only hears a thread's `sub_agent_start` while that thread
    /// is the one mounted.
    pub owner_thread_id: Option<String>,
    pub kind: PermissionKind,
    pub title: String,
    pub detail: String,
    /// Why the agent wants this, when it said (an ACP tool call's own text
    /// next to its command); shown as a muted line under the detail.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub reason: Option<String>,
}

/// What a permission prompt is about, which decides how its `detail`
/// shows: a shell command, a file change (a unified diff), or anything else
/// an ACP agent asks about (plain text).
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum PermissionKind {
    Shell,
    Edit,
    Acp,
    /// A plan-mode proposal waiting on approval (an ACP agent asking about a
    /// `switch_mode` tool call, with the plan as its text): the frontend
    /// answers it from the thread's Plan tab, not the generic prompt, and a
    /// rejection can carry feedback.
    Plan,
}

/// `elicitation://request`: a form an agent wants filled in. `schema` is
/// the request's `requestedSchema` passed through as-is (it already
/// serializes to the JSON Schema subset the wire format defines), so the
/// frontend types it once (`ElicitationSchema` in `@ai-leash/core/types`)
/// instead of us mirroring every property kind in a second Rust struct.
#[derive(Serialize, Clone)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ElicitationRequest {
    pub id: String,
    pub thread_id: String,
    /// As `PermissionRequest`'s: the thread a sub-agent works for, which is
    /// where the user is asked. Left out for any other thread.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub owner_thread_id: Option<String>,
    /// Who asks, as the user named the agent in Settings > Agents. Left out
    /// when it isn't known.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub agent_label: Option<String>,
    pub message: String,
    #[cfg_attr(test, ts(type = "unknown"))]
    pub schema: serde_json::Value,
}
