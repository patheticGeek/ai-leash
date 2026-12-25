//! A project's board on the phone: what the `board.…` methods (`rpc.rs`) take
//! and give, and what's said on the topic `board:<project id>`. Looking at a
//! board and its tasks takes Read; every change to them Read & write.
//!
//! Shapes of their own, under the rules in this crate's `AGENTS.md`.
//! `packages/core/src/remote/board.ts` mirrors it.

use crate::compose::{Agent, PermissionLevel};
use crate::thread_actions::FinishConfirmation;
use serde::{Deserialize, Deserializer, Serialize};

/// Nothing, for now: it was done.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct BoardDone {}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskStatus {
    Backlog,
    Todo,
    InProgress,
    Review,
    Done,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskPriority {
    Urgent,
    High,
    Medium,
    Low,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskSize {
    Xs,
    S,
    M,
    L,
    Xl,
    #[serde(other)]
    Unknown,
}

/// A task as its card has it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardTask {
    pub id: String,
    /// What people call it by, as `Task 12`. Only of its project.
    pub number: i64,
    pub title: String,
    pub status: TaskStatus,
    pub priority: TaskPriority,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<TaskSize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub epic_id: Option<String>,
    /// Once it was started. It can be deleted by now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    /// Epoch seconds, as the next ones.
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<i64>,
}

/// What a board's tasks can be grouped by.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardEpic {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    /// As CSS writes it (`#a855f7`).
    pub color: String,
    /// Not offered for tasks any more. Those that have it keep it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_archived: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardGetParams {
    pub project_id: String,
    /// Also the tasks that were done more than 30 days ago.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub include_older_done: bool,
}

/// `NotFound` for a project that isn't in the phone's list.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardGetResult {
    /// Those of one status in the order of its column. Of the done ones only
    /// the latest, to stay within `MAX_MESSAGE_BYTES`.
    pub tasks: Vec<BoardTask>,
    /// In their order.
    #[serde(default)]
    pub epics: Vec<BoardEpic>,
    /// All that are done, those too that `tasks` leaves out.
    #[serde(default)]
    pub done_count: usize,
    /// The project isn't a git repository: its tasks work in its one folder,
    /// not each in a worktree.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_shared_checkout: bool,
}

/// Of each project in the phone's list that has tasks.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BoardSummariesResult {
    pub boards: Vec<BoardSummary>,
}

/// How many tasks each column has.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardSummary {
    pub project_id: String,
    #[serde(default)]
    pub backlog: usize,
    #[serde(default)]
    pub todo: usize,
    #[serde(default)]
    pub in_progress: usize,
    #[serde(default)]
    pub review: usize,
    #[serde(default)]
    pub done: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardTaskParams {
    pub task_id: String,
}

/// `NotFound` for one that was deleted.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BoardTaskResult {
    pub task: BoardTask,
    /// Markdown.
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub agent: TaskAgent,
    /// What it was started with, and may have changed since.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread: Option<TaskThread>,
}

/// Who works on a task, where that's set for it. What's left out is as the
/// computer's Settings have it for tasks.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct TaskAgent {
    /// An agent's id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    /// One of the agent's own modes, which go in the place of `permission`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission: Option<PermissionLevel>,
}

/// What a task's thread runs with, by name.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskThread {
    pub agent: Agent,
    /// None, as the next: the agent's own default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    /// In the place of `permission`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission: Option<PermissionLevel>,
    /// The folder's name. None: it works in the project's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree: Option<String>,
    /// The full path of where it works. None: an older computer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checkout_path: Option<String>,
    /// None: none is checked out there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
}

/// Who would work on a task with this set for it, to
/// `ComposeOptionsResult`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct BoardOptionsParams {
    #[serde(default)]
    pub agent: TaskAgent,
    /// Has a say in the effort.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<TaskSize>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardProjectParams {
    pub project_id: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardOpenThreadResult {
    pub thread_id: String,
}

/// It goes to the end of its column.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardCreateTaskParams {
    pub project_id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    /// None, as the next: the computer's choice.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<TaskStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority: Option<TaskPriority>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<TaskSize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub epic_id: Option<String>,
    #[serde(default)]
    pub agent: TaskAgent,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BoardCreateTaskResult {
    pub task: BoardTask,
}

/// Changes what's there, and leaves the rest.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardUpdateTaskParams {
    pub task_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority: Option<TaskPriority>,
    /// `null` for none from now on, as the next.
    #[serde(
        default,
        deserialize_with = "or_null",
        skip_serializing_if = "Option::is_none"
    )]
    pub size: Option<Option<TaskSize>>,
    #[serde(
        default,
        deserialize_with = "or_null",
        skip_serializing_if = "Option::is_none"
    )]
    pub epic_id: Option<Option<String>>,
    /// All of it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<TaskAgent>,
}

/// `null` is something said, unlike nothing.
fn or_null<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    value: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::deserialize(value).map(Some)
}

/// Not into Done: that's `BoardFinishTaskParams`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardMoveTaskParams {
    pub task_id: String,
    pub status: TaskStatus,
    /// None: at the column's end.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_task_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardStartTaskParams {
    pub task_id: String,
    /// In the place of what's set for the task. None: that.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<TaskAgent>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardStartTaskResult {
    pub thread_id: String,
}

/// Its thread is stopped and done too, and its worktree removed.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardFinishTaskParams {
    pub task_id: String,
    /// The user said it may lose what's in its worktree
    /// (`BoardFinishTaskResult::needs_confirmation`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_confirmed: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardFinishTaskResult {
    /// Nothing was done: the user has to say so first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs_confirmation: Option<FinishConfirmation>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardCreateEpicParams {
    pub project_id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    /// None: the computer's choice.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BoardCreateEpicResult {
    pub epic: BoardEpic,
}

/// Changes what's there, and leaves the rest.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardUpdateEpicParams {
    pub epic_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_archived: Option<bool>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardEpicParams {
    pub epic_id: String,
}

/// What happens on a project's board.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum BoardTopicEvent {
    /// A task, an epic or the order isn't as it was: read the board again, and
    /// a task that's open. Whether a task's thread runs is in the list
    /// (`HostMessage::Thread`), not here.
    Changed,
    /// A newer computer's.
    #[serde(other)]
    Unknown,
}
