//! The list of threads, and what's done to one. What's in one is
//! `transcript.rs`.

use crate::composer::NewWorktree;
use crate::git::GitWorktree;
use crate::preferences::PickedWorktrees;
use serde::{Deserialize, Serialize};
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
    /// The worktree it runs in. Left out: its project's main checkout, as when
    /// the worktree is gone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree_path: Option<String>,
    /// The branch that's checked out in its worktree. Left out: none is, or it
    /// runs in the main checkout, whose branch is `Project.branch`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    /// The board task it works on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_number: Option<i64>,
    /// All the board tasks it works on, that one among them. Left out: none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<LinkedTask>>"))]
    pub linked_tasks: Vec<LinkedTask>,
    /// It left something behind that has yet to be reverted or removed.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub needs_cleanup: bool,
    /// What was picked for it. Left out when nothing was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pick: Option<ThreadPick>,
    pub state: ThreadStatus,
    /// What it, or a sub-agent of its, needs the user for before it goes on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiting_for: Option<WaitingFor>,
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

/// A task as a thread that works on it names it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct LinkedTask {
    pub id: String,
    pub number: i64,
    /// `BoardTask.label`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub title: String,
}

/// Both lists are of tasks' ids, on the board of the thread's project. The one
/// that the thread was started for stays linked.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LinkTasksParams {
    pub thread_id: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<String>>"))]
    pub link: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<String>>"))]
    pub unlink: Vec<String>,
}

/// Neither of the two: the project's main checkout.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct SwitchWorktreeParams {
    pub thread_id: String,
    /// One of the project's worktrees, as in `GitWorktree`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree_path: Option<String>,
    /// One that's made for it, at once.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub new_worktree: Option<NewWorktree>,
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

/// The kind of prompt that's open. The topic `prompts` has what it says.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum WaitingFor {
    Permission,
    Question,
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

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct SearchThreadsParams {
    /// Words, which all have to be in a thread's title, the name of its project
    /// or its task's ("Task 12"), letters left out or not. None: every thread.
    pub query: String,
    /// The `nextCursor` of the page before this one. Left out: from the start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    /// Which of the threads with those words. Left out: all of them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filter: Option<ThreadFilter>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct FoundThreads {
    pub threads: Vec<Thread>,
    /// Left out: there are no more.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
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
    /// Where it works, when that's another checkout than its owner's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree: Option<GitWorktree>,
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
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum SubAgentsEvent {
    /// All of them as they are now.
    Changed { sub_agents: Vec<SubAgent> },
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ThreadResult {
    pub thread: Thread,
}

/// What's left out stays as it is, and `null` clears it: it's then what threads
/// start with, else the agent's own.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PickParams {
    pub thread_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub agent: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::patch"
    )]
    #[cfg_attr(test, ts(optional, type = "string | null"))]
    pub model: Option<Option<String>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::patch"
    )]
    #[cfg_attr(test, ts(optional, type = "string | null"))]
    pub effort: Option<Option<String>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::patch"
    )]
    #[cfg_attr(test, ts(optional, type = "string | null"))]
    pub mode: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub permission: Option<Permission>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ImportPicksParams {
    pub picks: Vec<PickParams>,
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
    /// Leaves all of its tasks as they are. Left out: the one it was started
    /// for is finished with it.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_only_thread: bool,
    /// Whether the user agreed to leave what it has to clean up
    /// (`Thread.needsCleanup`). Left out: the client is an older one, which
    /// can't ask them, and a thread that no task goes with is done anyway.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmed_cleanup: Option<bool>,
    /// Whether the user agreed to lose what's only in its worktree, when no
    /// task goes with it (`SetDoneResult::LosesWork`). Left out: the client is
    /// an older one, which can't ask them, and such a worktree stays.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmed_loss: Option<bool>,
    /// What becomes of a worktree that wasn't made for it. `ask`: what's set
    /// (`HostPreferences.pickedWorktrees`), and the client can ask the user
    /// (`SetDoneResult::AsksWorktree`). Left out: the client is an older one,
    /// which can't, so it stays unless removing is what's set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub picked_worktree: Option<PickedWorktrees>,
}

/// What came of finishing a thread or a task, each of which finishes the
/// other.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "outcome",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum SetDoneResult {
    /// It's as it was asked to be, and so is the other. What was made for a
    /// thread that's done, its worktree, is gone.
    Changed,
    /// Nothing happened: the task's worktree goes with it, and has work that's
    /// nowhere else, or its thread has something to clean up. The user has to
    /// agree to that (`confirmedTaskId`).
    NeedsConfirmation { confirmation: FinishConfirmation },
    /// Nothing happened: the thread, which no task goes with, has something to
    /// clean up. The user has to agree to leave it (`confirmedCleanup`).
    NeedsCleanup,
    /// Nothing happened: the worktree that was made for the thread, which no
    /// task goes with, is removed with it, and has work that's nowhere else.
    /// The user has to agree to that (`confirmedLoss`).
    LosesWork {
        /// `FinishConfirmation.uncommitted`.
        uncommitted: Vec<String>,
        /// `FinishConfirmation.unmergedCommits`.
        unmerged_commits: Vec<String>,
        /// It has something to clean up, too (`confirmedCleanup`).
        needs_cleanup: bool,
    },
    /// Nothing happened: a thread that would be done works in a worktree that
    /// wasn't made for it, and nobody else does. The user has to say whether
    /// it's removed (`pickedWorktree`). That may lose work, which is asked
    /// about after.
    AsksWorktree { worktrees: Vec<RemovableWorktree> },
    #[serde(other)]
    Unknown,
}

/// A worktree that wasn't made for the threads that work there.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct RemovableWorktree {
    pub path: String,
    /// Left out: none is checked out there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
}

/// What finishing a task would lose or leave behind, for the user to agree to.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct FinishConfirmation {
    pub task_id: String,
    pub task_number: i64,
    pub task_title: String,
    /// `BoardTask.label`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_label: Option<String>,
    /// Files, as `git status --porcelain` has them.
    pub uncommitted: Vec<String>,
    /// `<short hash> <subject>` of each commit that no other branch has.
    pub unmerged_commits: Vec<String>,
    /// The threads that are done with it and have something to clean up
    /// (`Thread.needsCleanup`). Their agents can be asked to.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<String>>"))]
    pub threads_to_clean_up: Vec<String>,
}
