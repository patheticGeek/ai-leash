//! The payloads of a thread's `thread://{id}/…` events. Native turns and
//! every ACP agent, v1 or v2, ours or third-party, emit these same shapes.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// `thread://{id}/tool_call`: a tool call started. `name` is the title the
/// row shows: a native tool's name, or an ACP agent's own title for the
/// call ("Read src/a.rs").
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ToolCallEvent {
    pub id: Option<String>,
    pub name: String,
    #[cfg_attr(test, ts(type = "unknown"))]
    pub arguments: Value,
    /// ACP's tool kind (`read`, `edit`, `execute`, …); `null` for native
    /// tools, whose `name` says what they are.
    pub kind: Option<String>,
    /// The files the call is about (ACP `locations`), absolute.
    pub locations: Vec<String>,
}

impl ToolCallEvent {
    /// A native tool's call: its name says what it is, it has no ACP kind
    /// or locations.
    pub fn native(id: impl Into<String>, name: impl Into<String>, arguments: Value) -> Self {
        Self {
            id: Some(id.into()),
            name: name.into(),
            arguments,
            kind: None,
            locations: Vec::new(),
        }
    }
}

/// `thread://{id}/tool_call_update`: an ACP agent told us more about a call
/// it already started (a proper title, its input, where it works). Only
/// what changed is set.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ToolCallUpdateEvent {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional, type = "unknown"))]
    pub arguments: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub locations: Option<Vec<String>>,
}

impl ToolCallUpdateEvent {
    /// Whether it changes nothing.
    pub fn is_empty(&self) -> bool {
        self.name.is_none()
            && self.arguments.is_none()
            && self.kind.is_none()
            && self.locations.is_none()
    }
}

/// `thread://{id}/tool_result`: a call finished. A result starting `Error:`
/// is a failure.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ToolResultEvent {
    pub id: Option<String>,
    pub result: String,
}

/// `thread://{id}/tool_output`: what a call still running has output so
/// far, whole each time (an ACP agent's streamed tool content). Not
/// stored: its `tool_result` replaces it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ToolOutputEvent {
    pub id: String,
    pub output: String,
}

impl ToolResultEvent {
    pub fn new(id: impl Into<String>, result: impl Into<String>) -> Self {
        Self {
            id: Some(id.into()),
            result: result.into(),
        }
    }
}

/// `thread://{id}/compaction`: the thread's context was compacted (an
/// agent's own compaction, or the native `/compact`). `summary` is what
/// the agent kept in place of the earlier thread, when it says.
/// `compactionId` is the agent's id for it: a later event with the same id
/// replaces the entry (a summary that came after the compaction finished);
/// `null` for the native `/compact`. A `compaction` transcript row holds
/// the summary as its content (empty when there is none).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct CompactionEvent {
    pub compaction_id: Option<String>,
    pub summary: Option<String>,
}

/// `thread://{id}/agent_switch`: the thread's next turn runs on another
/// agent than its last one (`thread::agent_switch`). Also what an
/// `agent_switch` transcript row holds (as JSON), so a reload shows the
/// same divider; `handoff` changes on that row as the history is handed
/// over, and the event is sent again with it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AgentSwitchEvent {
    pub from: AgentSide,
    pub to: AgentSide,
    /// How the new agent got the earlier thread, once known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub handoff: Option<Handoff>,
    /// The handoff note the previous agent wrote (`handedOff`), as the new
    /// agent got it: the transcript shows it on request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub note: Option<String>,
    /// Why no handoff note could be had (`failed`): the previous agent's
    /// error, shown on hover.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub error: Option<String>,
}

/// One side of an agent switch: the agent's name and its model's, as they
/// were then.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AgentSide {
    pub agent: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub model: Option<String>,
}

/// How the earlier thread reached the new agent: `seeded`, imported into
/// its new session; `generating` while the previous agent writes a handoff
/// note for it, then `handedOff`; `failed` when neither worked, so the new
/// agent starts without it.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum Handoff {
    Seeded,
    Generating,
    HandedOff,
    Failed,
}

/// `thread://{id}/plan`: the agent's plan changed. `plan: null` removes it.
/// Also what a `plan` transcript row holds (as JSON), so a reload shows
/// the same.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PlanEvent {
    pub plan_id: String,
    pub plan: Option<Plan>,
}

/// A plan, in one of its two kinds.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Plan {
    /// A to-do list: the agent works through it, ticking items off.
    Items { entries: Vec<PlanItem> },
    /// A plan written out (Markdown), e.g. a plan-mode proposal. `approval`
    /// is where the proposal stands when the agent says (`null` when it
    /// doesn't: a plan to read, not one waiting on the user).
    Text {
        text: String,
        approval: Option<PlanApproval>,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PlanItem {
    pub content: String,
    pub status: PlanItemStatus,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum PlanItemStatus {
    Pending,
    InProgress,
    Completed,
    Cancelled,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum PlanApproval {
    Pending,
    Approved,
    Rejected,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_plan_serializes_in_the_shape_the_frontend_reads() {
        let event = PlanEvent {
            plan_id: "todos".into(),
            plan: Some(Plan::Items {
                entries: vec![PlanItem {
                    content: "Fix it".into(),
                    status: PlanItemStatus::InProgress,
                }],
            }),
        };
        assert_eq!(
            serde_json::to_value(&event).unwrap(),
            serde_json::json!({
                "planId": "todos",
                "plan": { "kind": "items", "entries": [{ "content": "Fix it", "status": "in_progress" }] },
            })
        );
        let text = Plan::Text {
            text: "Do it".into(),
            approval: Some(PlanApproval::Pending),
        };
        assert_eq!(
            serde_json::to_value(&text).unwrap(),
            serde_json::json!({ "kind": "text", "text": "Do it", "approval": "pending" })
        );
    }
}
