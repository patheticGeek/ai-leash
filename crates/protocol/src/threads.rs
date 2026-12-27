//! The list of threads, and what's done to one. What's in one is
//! `transcript.rs`.

use serde::{Deserialize, Deserializer, Serialize};
use std::ops::Not;

/// A thread as the lists show it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub id: String,
    /// Left out until it has one: its first message gives it that.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// Left out: it's in no project, and runs in `ThreadList.homePath`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// It's its project's own thread, which the board shows.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_board: bool,
    /// It's a side thread of this one, and goes with it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub main_thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_done: bool,
    /// The worktree it runs in. Left out: its project's main checkout. Never a
    /// branch, as what's checked out there can change from outside the app.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree_path: Option<String>,
    /// The board task it works on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_number: Option<i64>,
    /// What was picked for it. Left out when nothing was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pick: Option<ThreadPick>,
    pub state: ThreadStatus,
    /// Its turn's start, while one runs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub running_since: Option<i64>,
    /// When the agent began its last reply. Unlike `updatedAt` it doesn't
    /// move with the user's own messages.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_reply_at: Option<i64>,
    /// What the lists are ordered by, the latest first.
    pub updated_at: i64,
    /// What runs under it, also while no turn of its own does. Left out when
    /// nothing.
    #[serde(default, skip_serializing_if = "is_zero")]
    #[cfg_attr(test, ts(optional, as = "Option<usize>"))]
    pub running_sub_agents: usize,
    /// Background terminals, its sub-agents' included.
    #[serde(default, skip_serializing_if = "is_zero")]
    #[cfg_attr(test, ts(optional, as = "Option<usize>"))]
    pub running_terminals: usize,
}

fn is_zero(count: &usize) -> bool {
    *count == 0
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum ThreadStatus {
    /// Also after a turn that somebody stopped, or that a restart ended.
    Idle,
    Running,
    /// How its last turn ended.
    Finished,
    Failed,
    /// It waits for a usage limit to reset.
    RateLimited,
    #[serde(other)]
    Unknown,
}

/// Who answers a thread, and how. What's left out was never picked.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ThreadPick {
    /// `BackendConfig.id`. The model, effort and mode are this agent's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    /// The agent's own mode, if it has modes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission: Option<Permission>,
}

/// AI Leash's own permission levels, least access first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Permission {
    /// Asks before every action that needs approval.
    AskFirst,
    /// File edits inside the project run without asking.
    AutoReview,
    /// Runs everything without asking.
    FullAccess,
    #[serde(other)]
    Unknown,
}

/// Which threads a list is to have. Each key that's set narrows it further.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ThreadFilter {
    /// Those in any of these states.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<Vec<ThreadStatus>>,
    /// Those that are done, or those that aren't.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_done: Option<bool>,
    /// Those of this project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct ThreadListParams {
    /// A list's `nextCursor`. Left out: from the start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    /// Left out: all of them. The pages after a list's first need the same one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filter: Option<ThreadFilter>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ThreadList {
    /// From the start: every thread that isn't done, side threads too, then
    /// the first page of those that are, each the latest first. With a
    /// cursor: the page after it.
    pub threads: Vec<Thread>,
    /// For the page after this one. Left out when that was the last.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
    /// All that are done, on whichever page, whatever was filtered for.
    pub done: DoneCount,
    /// Where a thread without a project runs, on the host.
    pub home_path: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct DoneCount {
    pub count: usize,
    /// Those of them that worked on a board task.
    pub task_count: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum ThreadsEvent {
    /// The thread, new or as it is now. It can be a done one from a page that
    /// a client hasn't loaded.
    Changed { thread: Box<Thread> },
    /// There's no such thread any more.
    Removed { thread_id: String },
    /// How many are done now.
    Done { done: DoneCount },
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct FindThreadParams {
    /// An id, or its start as `@thread:` has it (six characters or more).
    pub handle: String,
}

/// Neither when there's no such thread, or more than one.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct FoundThread {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread: Option<Thread>,
    /// It's a sub-agent's, which no list of threads has.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sub_agent: Option<SubAgent>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct SubAgent {
    /// Its own thread's id.
    pub id: String,
    /// The thread that started it.
    pub owner_thread_id: String,
    pub description: String,
    pub state: SubAgentStatus,
    pub model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    pub started_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<i64>,
    /// When the usage limit it stopped at resets, while it waits for that.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit_resets_at: Option<i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum SubAgentStatus {
    Running,
    Finished,
    Failed,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SubAgentList {
    /// The latest first.
    pub sub_agents: Vec<SubAgent>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ThreadResult {
    pub thread: Thread,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct CreateThreadParams {
    /// The client's own: a new UUID. The same one again is the same thread.
    pub thread_id: String,
    /// Left out: in no project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// One of the project's worktrees. Left out: its main checkout.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pick: Option<ThreadPick>,
}

/// What's left out stays as it is, and `null` clears it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PickParams {
    pub thread_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none", with = "patch")]
    #[cfg_attr(test, ts(optional, type = "string | null"))]
    pub model: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none", with = "patch")]
    #[cfg_attr(test, ts(optional, type = "string | null"))]
    pub effort: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none", with = "patch")]
    #[cfg_attr(test, ts(optional, type = "string | null"))]
    pub mode: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub permission: Option<Permission>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct LastPickParams {
    /// Left out: among the threads in no project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct LastPick {
    /// Left out: no thread there had an agent picked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pick: Option<ThreadPick>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ImportPicksParams {
    pub picks: Vec<PickParams>,
}

/// A field that `null` clears: `Some(None)`, where one that isn't there is
/// `None`.
mod patch {
    use super::*;
    use serde::Serializer;

    pub fn serialize<S: Serializer>(
        value: &Option<Option<String>>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        value
            .as_ref()
            .and_then(Option::as_ref)
            .serialize(serializer)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Option<Option<String>>, D::Error> {
        Option::deserialize(deserializer).map(Some)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct OpenSideThreadParams {
    /// The thread it's opened from.
    pub thread_id: String,
    /// The client's own: a new UUID, or that of one there is.
    pub side_thread_id: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RenameThreadParams {
    pub thread_id: String,
    /// Not empty.
    pub title: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct SetDoneParams {
    pub thread_id: String,
    pub is_done: bool,
    /// The task the user agreed to finish, whatever that loses
    /// (`SetDoneResult`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmed_task_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "outcome",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum SetDoneResult {
    /// The thread is as it was asked to be, and so is its task.
    Changed,
    /// Nothing happened: its task's worktree goes with it, and has work that's
    /// nowhere else. The user has to agree to lose it.
    NeedsConfirmation { confirmation: FinishConfirmation },
    #[serde(other)]
    Unknown,
}

/// What finishing a task would lose, for the user to agree to.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct FinishConfirmation {
    pub task_id: String,
    pub task_number: i64,
    pub task_title: String,
    /// Files, as `git status --porcelain` has them.
    pub uncommitted: Vec<String>,
    /// `<short hash> <subject>` of each commit that no other branch has.
    pub unmerged_commits: Vec<String>,
}
