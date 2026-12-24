//! A thread's transcript as a phone reads it: what's saved, a page at a time
//! (`rpc::ThreadsHistoryResult`), and what changes while it follows the thread
//! (`rpc::ThreadTopicEvent`).
//!
//! Shapes of their own, under the rules in this crate's `AGENTS.md`: what the
//! desktop's window hears (`thread_events`) and what the database holds change
//! freely, and `ai-leash-core`'s `remote/transcript.rs` makes these of them.
//! `packages/core/src/remote/transcript.ts` mirrors it.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// One thing in a thread's saved transcript.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptItem {
    #[serde(flatten)]
    pub entry: TranscriptEntry,
    /// Its message's. A message can be several items, with the same one.
    /// Later messages have greater ones.
    pub id: i64,
    /// When, in epoch seconds.
    pub at: i64,
    /// How long the turn took that ended with this, in seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn_seconds: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum TranscriptEntry {
    User {
        #[serde(flatten)]
        message: UserMessage,
        /// What the turn it opened added up to.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        report: Option<TurnReport>,
    },
    /// Markdown, as all the agent writes.
    Reply {
        text: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        attachments: Vec<Attachment>,
    },
    Thinking {
        text: String,
    },
    Tool {
        call: ToolCall,
        /// None: it runs, or never finished.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        result: Option<String>,
    },
    /// Another thread left it, without starting a turn.
    Note(Note),
    /// What the agent said it's doing.
    Status {
        text: String,
    },
    Plan(PlanChange),
    /// The agent started a turn by itself.
    TurnStart {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        report: Option<TurnReport>,
    },
    Compaction(Compaction),
    AgentSwitch(AgentSwitch),
    /// A newer computer's.
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserMessage {
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<Attachment>,
    /// The threads it mentions (`@thread:<start of the id>`), whole.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub threads: Vec<String>,
    /// The thread it came from. None: the user wrote it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from_thread_id: Option<String>,
}

/// A file with a message. Only what it is: neither its contents nor where it
/// lies on the computer.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub id: String,
    pub kind: AttachmentKind,
    pub name: String,
    pub mime: String,
    /// In bytes.
    pub size: u64,
    /// An image's, in pixels.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AttachmentKind {
    Image,
    Text,
    File,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCall {
    /// Tells it from the thread's other calls. Older threads have some without.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub call_id: Option<String>,
    /// A tool's name, or the agent's own title for the call.
    pub name: String,
    #[serde(default)]
    pub arguments: Value,
    /// ACP's tool kind (`read`, `edit`, `execute`, …), of an agent that says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// The files it's about.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub locations: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from_thread_id: Option<String>,
}

/// The agent's plan is this now.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanChange {
    pub plan_id: String,
    /// None: it's gone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<Plan>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Plan {
    /// A to-do list the agent works through.
    Items { items: Vec<PlanItem> },
    /// Written out, in Markdown.
    Text {
        text: String,
        /// None: one to read, that asks for nothing.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        approval: Option<PlanApproval>,
    },
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanItem {
    pub text: String,
    pub status: PlanItemStatus,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanItemStatus {
    Pending,
    InProgress,
    Completed,
    Cancelled,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanApproval {
    Pending,
    Approved,
    Rejected,
    #[serde(other)]
    Unknown,
}

/// The agent keeps a summary in place of the thread so far.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Compaction {
    /// The same one again has more to say about it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub compaction_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
}

/// The thread goes on with another agent, or another of its models.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSwitch {
    pub from: AgentSide,
    pub to: AgentSide,
    /// How the new one got the thread so far, once that's known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handoff: Option<Handoff>,
    /// What the one before wrote for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// Why there's no such note.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSide {
    pub agent: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Handoff {
    /// It's in the new one's session.
    Seeded,
    /// The one before is writing a note.
    Generating,
    HandedOff,
    /// It starts without.
    Failed,
    #[serde(other)]
    Unknown,
}

/// What a turn added up to, of what the agent reports.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnReport {
    /// Each in its own unit, never added up.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub costs: Vec<Amount>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission_denials: Option<u64>,
    #[serde(default)]
    pub compactions: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<TurnModel>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Amount {
    pub amount: f64,
    /// An ISO 4217 currency, `premium_requests`, `ai_credits`, or the agent's
    /// own.
    pub unit: String,
}

/// The model that replied.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnModel {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Who served it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    /// None: the agent chose the effort.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub picked_effort: Option<String>,
    /// The agent chose the model.
    #[serde(default)]
    pub auto: bool,
}

/// How full the thread's context is.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextUsage {
    pub prompt_tokens: u64,
    #[serde(default)]
    pub completion_tokens: u64,
    /// What there's room for, if the agent says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_length: Option<u64>,
}

/// The usage limit a thread waits on.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RateLimit {
    /// The agent's own words.
    pub message: String,
    /// Epoch seconds.
    pub resets_at: i64,
    /// The turn goes on by itself then.
    #[serde(default)]
    pub resumes: bool,
}
