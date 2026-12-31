//! What's in a thread, and what changes in it: one shape for a transcript
//! that's read back and for one that's followed as it's written.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Names an item in its thread. Items are in the order of their ids: by
/// `message_id`, then by `part`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ItemId {
    pub message_id: i64,
    pub part: u32,
}

/// One thing in a thread.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ThreadItem {
    pub id: ItemId,
    /// When, in epoch seconds.
    pub at: i64,
    /// Its texts are only their start: all of it was too much for a message.
    /// No `text` events come for it.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_cut: bool,
    #[serde(flatten)]
    pub entry: ThreadEntry,
}

fn is_false(is_it: &bool) -> bool {
    !is_it
}

fn is_zero(count: &u64) -> bool {
    *count == 0
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum ThreadEntry {
    /// A message to the agent. It opens a turn.
    User {
        text: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(test, ts(optional, as = "Option<Vec<Attachment>>"))]
        attachments: Vec<Attachment>,
        /// The files and folders it mentions (`@path`).
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(test, ts(optional, as = "Option<Vec<String>>"))]
        files: Vec<String>,
        /// The threads it mentions (`@thread:<start of the id>`), whole.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(test, ts(optional, as = "Option<Vec<String>>"))]
        threads: Vec<String>,
        /// The terminals it mentions (`@terminal:<handle>`).
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(test, ts(optional, as = "Option<Vec<TabMention>>"))]
        terminals: Vec<TabMention>,
        /// The Browser tabs it mentions (`@browser:<handle>`).
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(test, ts(optional, as = "Option<Vec<TabMention>>"))]
        browsers: Vec<TabMention>,
        /// The tasks it mentions (`@task:<start of the id>`).
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(test, ts(optional, as = "Option<Vec<TabMention>>"))]
        tasks: Vec<TabMention>,
        /// The thread it came from. Left out: the user wrote it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        from_thread_id: Option<String>,
        /// What its sender calls it, who may show it already.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        client_id: Option<String>,
        /// What the turn added up to, and how long it took: both once it's
        /// over. They're here, not on its reply, because this is short: it's
        /// told again for them.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        report: Option<TurnReport>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        turn_seconds: Option<i64>,
    },
    /// The agent started a turn by itself.
    TurnStart {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        report: Option<TurnReport>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        turn_seconds: Option<i64>,
    },
    /// Markdown, as all the agent writes.
    Reply {
        text: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(test, ts(optional, as = "Option<Vec<Attachment>>"))]
        attachments: Vec<Attachment>,
    },
    Thinking {
        text: String,
    },
    Tool {
        call: ToolCall,
        /// Left out: it runs, or never finished. One that starts with
        /// `Error:` is a failure.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        result: Option<String>,
        /// All it has said so far, while it runs.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        output: Option<String>,
        /// The sub-agents it started.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(test, ts(optional, as = "Option<Vec<StartedSubAgent>>"))]
        sub_agents: Vec<StartedSubAgent>,
    },
    /// Another thread left it, without starting a turn.
    Note {
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        from_thread_id: Option<String>,
        /// What the note says happened to that thread's task. Only in threads
        /// from before this went away.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        notice: Option<TaskNotice>,
    },
    /// What the agent said it's doing.
    Status {
        text: String,
    },
    /// The agent's plan is this now.
    Plan {
        plan_id: String,
        /// Left out: it's gone. There's nothing to show then, but what an
        /// earlier item said of the plan is over.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        plan: Option<Plan>,
    },
    /// The agent keeps a summary in place of the thread so far.
    Compaction {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        summary: Option<String>,
    },
    /// The thread goes on with another agent, or another of its models.
    AgentSwitch {
        from: AgentSide,
        to: AgentSide,
        /// How the new one got the thread so far, once that's known.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        handoff: Option<Handoff>,
        /// What the one before wrote for it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        note: Option<String>,
        /// Why there's no such note.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        error: Option<String>,
    },
    /// A newer host's.
    #[serde(other)]
    Unknown,
}

/// A terminal, a Browser tab or a task a message mentions.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TabMention {
    /// As the message has it, after `@terminal:`, `@browser:` or `@task:`.
    pub handle: String,
    /// What it was called when the message was sent.
    pub title: String,
}

/// A file with a message.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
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
    /// An image that was made smaller to fit.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_downscaled: bool,
    /// A text that only its start was kept of.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_truncated: bool,
    /// Where on the host its copy is. Left out: it has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    /// Where on the host the user took it from. Left out for one that's from
    /// somewhere else, such as a pasted one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original_path: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum AttachmentKind {
    Image,
    Text,
    File,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ToolCall {
    /// The agent's own id for it. Older threads have some without.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub call_id: Option<String>,
    /// A tool's name, or the agent's own title for the call.
    pub name: String,
    #[serde(default)]
    #[cfg_attr(test, ts(type = "unknown"))]
    pub arguments: Value,
    /// ACP's tool kind (`read`, `edit`, `execute`, …), of an agent that says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// The files it's about.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<String>>"))]
    pub locations: Vec<String>,
    /// What it changed, as a git patch of every file, once it's done. Left
    /// out: it isn't known, or the call changes no files.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diff: Option<String>,
}

/// A sub-agent that a call started. It has a thread of its own, to be
/// followed like any other.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StartedSubAgent {
    pub thread_id: String,
    pub description: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum TaskNotice {
    Started,
    TakenOver,
    HandedBack,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Plan {
    /// A to-do list the agent works through.
    Items {
        // What the desktop called it when it saved the older ones.
        #[serde(alias = "entries")]
        items: Vec<PlanItem>,
    },
    /// Written out, in Markdown.
    Text {
        text: String,
        /// Left out: one to read, that asks for nothing.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        approval: Option<PlanApproval>,
    },
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PlanItem {
    // Likewise.
    #[serde(alias = "content")]
    pub text: String,
    pub status: PlanItemStatus,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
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
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum PlanApproval {
    Pending,
    Approved,
    Rejected,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct AgentSide {
    pub agent: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Handoff {
    /// It's in the new one's session.
    Seeded,
    /// The one before is writing a note.
    Generating,
    // Likewise.
    #[serde(alias = "handedOff")]
    HandedOff,
    /// It starts without.
    Failed,
    #[serde(other)]
    Unknown,
}

/// What a turn added up to, of what the agent reports.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct TurnReport {
    /// Each in its own unit, never added up.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<Amount>>"))]
    pub costs: Vec<Amount>,
    /// Left out when nothing counted them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission_denials: Option<u64>,
    /// How often the agent compacted the thread. Left out: it didn't.
    #[serde(default, skip_serializing_if = "is_zero")]
    #[cfg_attr(test, ts(optional, as = "Option<u64>"))]
    pub compactions: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<TurnModel>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Amount {
    pub amount: f64,
    /// An ISO 4217 currency, `premium_requests`, `ai_credits`, or the agent's
    /// own.
    pub unit: String,
}

/// The model that replied.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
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
    /// Left out: the agent chose the effort.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub picked_effort: Option<String>,
    /// The agent chose the model.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_auto: bool,
}

/// What there is to say of a thread beside what's in it. Always all of it:
/// what's left out isn't so (any more).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ThreadInfo {
    /// A turn runs since then, in epoch seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub running_since: Option<i64>,
    /// The turn that runs is the agent's own doing: nobody waits for it.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_autonomous: bool,
    /// The one that ended last, since the host started.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_turn: Option<LastTurn>,
    /// What went wrong and isn't over, the oldest first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<ThreadError>>"))]
    pub errors: Vec<ThreadError>,
    /// How full the thread's context is, once the agent has said.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<ContextUsage>,
    /// The usage limit it waits on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate_limit: Option<RateLimit>,
    /// The agent couldn't pick up its session of before.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_lost: Option<SessionLost>,
    /// The agent that's connected doesn't know what's in the thread so far.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_history_hidden: bool,
    /// What the native agent was told before the thread, as of its last turn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub system_prompt: Option<String>,
    /// Its texts (the system prompt, an error) are only their start, as an
    /// item's can be.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_cut: bool,
}

/// Something that went wrong, for the user. It ended the last turn, or keeps one
/// from starting (an agent that can't be started), until a turn starts.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ThreadError {
    /// Another each time, also when the same goes wrong again. A later one's is
    /// higher.
    pub id: i64,
    pub message: String,
    /// The thread goes on all the same, without what this is about (a model
    /// that couldn't be set). It's there for the turn it's from.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_notice: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LastTurn {
    /// Another for each turn, also one that starts and ends in the same second.
    pub id: i64,
    pub outcome: TurnOutcome,
    /// In epoch seconds.
    pub ended_at: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum TurnOutcome {
    Done,
    Failed,
    /// Somebody stopped it.
    Stopped,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ContextUsage {
    pub prompt_tokens: u64,
    #[serde(default)]
    pub completion_tokens: u64,
    /// What there's room for, if the agent says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_length: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RateLimit {
    /// The agent's own words.
    pub message: String,
    /// In epoch seconds.
    pub resets_at: i64,
    /// The turn goes on by itself then.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_auto_resuming: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SessionLost {
    /// Why, in the agent's words.
    pub message: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ThreadParams {
    pub thread_id: String,
}

/// A thread as it is: its latest items, and what follows from the rest.
/// Empty for a thread nothing is saved of yet.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ThreadSnapshot {
    /// The oldest first.
    pub items: Vec<ThreadItem>,
    /// For the items before these (`threads.page`). Left out: that's all.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
    /// The agent's plans that still hold, of the items before these. They
    /// come with their page, too.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<ThreadItem>>"))]
    pub plans: Vec<ThreadItem>,
    pub info: ThreadInfo,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum ThreadEvent {
    /// A new item, or one that changed: all of it, as it is now.
    Item {
        item: Box<ThreadItem>,
    },
    /// More of a reply or a thought.
    Text {
        item_id: ItemId,
        /// Where it goes: how long the text was, in UTF-16 units. What's
        /// there already is the same. With more missing than that, the
        /// reader has to start over.
        at: u32,
        text: String,
    },
    /// All a running call has said so far.
    Output {
        item_id: ItemId,
        output: String,
    },
    Info {
        info: ThreadInfo,
    },
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ThreadPageParams {
    pub thread_id: String,
    /// The `nextCursor` of the items after these.
    pub cursor: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ThreadPage {
    /// The oldest first.
    pub items: Vec<ThreadItem>,
    /// For the page before this one. Left out: this is the thread's start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
}
