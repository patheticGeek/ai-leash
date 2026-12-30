//! What an agent's connection says happened in its thread (`acp/mapping.rs`),
//! and what the `plan` and `agent_switch` rows of a transcript hold, as JSON.
//! What clients get is made from the rows (`thread::transcript`).

use ai_leash_protocol::transcript::{AgentSide, Handoff, Plan};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A tool call started. `name` is the title the row shows: a native tool's
/// name, or an ACP agent's own title for the call ("Read src/a.rs").
#[derive(Clone, Debug, PartialEq)]
pub struct ToolCallEvent {
    pub id: String,
    pub name: String,
    pub arguments: Value,
    /// ACP's tool kind (`read`, `edit`, `execute`, …); `None` for native
    /// tools, whose `name` says what they are.
    pub kind: Option<String>,
    /// The files the call is about (ACP `locations`), absolute.
    pub locations: Vec<String>,
}

/// An ACP agent told us more about a call it already started (a proper title,
/// its input, where it works). Only what changed is set.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct ToolCallUpdateEvent {
    pub id: String,
    pub name: Option<String>,
    pub arguments: Option<Value>,
    pub kind: Option<String>,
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

/// The thread's context was compacted by the agent itself. `summary` is what
/// it kept in place of the earlier thread, when it says. A later event with
/// the same `compaction_id` replaces it (a summary that came after the
/// compaction finished). A `compaction` transcript row holds the summary as
/// its content (empty when there is none).
#[derive(Clone, Debug, PartialEq)]
pub struct CompactionEvent {
    pub compaction_id: String,
    pub summary: Option<String>,
}

/// The thread's next turn runs on another agent than its last one
/// (`thread::agent_switch`): what an `agent_switch` transcript row holds.
/// `handoff` changes on that row as the history is handed over.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentSwitchEvent {
    pub from: AgentSide,
    pub to: AgentSide,
    /// How the new agent got the earlier thread, once known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handoff: Option<Handoff>,
    /// The handoff note the previous agent wrote (`HandedOff`), as the new
    /// agent got it: the transcript shows it on request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// Why no handoff note could be had (`Failed`): the previous agent's
    /// error, shown on hover.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// The agent's plan changed: what a `plan` transcript row holds. Without a
/// plan it's gone.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanEvent {
    pub plan_id: String,
    pub plan: Option<Plan>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Rows from before v27 have the names of then.
    #[test]
    fn older_rows_are_read() {
        let row = json!({ "planId": "p", "plan": { "kind": "items",
            "entries": [{ "content": "Fix it", "status": "in_progress" }] } });
        let event: PlanEvent = serde_json::from_value(row).unwrap();
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            json!({ "planId": "p", "plan": { "kind": "items",
                "items": [{ "text": "Fix it", "status": "in_progress" }] } })
        );
        let row =
            json!({ "planId": "p", "plan": { "kind": "text", "text": "Do", "approval": null } });
        let event: PlanEvent = serde_json::from_value(row).unwrap();
        assert!(matches!(
            event.plan,
            Some(Plan::Text { approval: None, .. })
        ));

        let row =
            json!({ "from": { "agent": "A" }, "to": { "agent": "B" }, "handoff": "handedOff" });
        let event: AgentSwitchEvent = serde_json::from_value(row).unwrap();
        assert_eq!(event.handoff, Some(Handoff::HandedOff));
    }
}
