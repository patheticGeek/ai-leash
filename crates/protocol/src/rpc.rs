//! What a phone can ask the computer for (`ClientMessage::Request`) and follow
//! (`ClientMessage::Subscribe`), once connected: the methods and topics, with
//! what goes in and comes out. `packages/core/src/remote/rpc.ts` mirrors it.
//!
//! These are shapes of their own, under the rules in this crate's `AGENTS.md`,
//! not those of the commands the computer's own window calls.
//!
//! - A method's name is `<feature>.<what>`: only a side that lists the feature
//!   knows it.
//! - What goes in and comes out is always an object, so either can get more
//!   fields.

use crate::drafts::DraftPlace;
use crate::remote::{feature, RemoteThread};
use crate::transcript::{
    AgentSwitch, Attachment, Compaction, ContextUsage, Note, PlanChange, RateLimit, ToolCall,
    TranscriptItem, TurnReport, UserMessage,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The longest message either side takes. A longer one ends the connection,
/// so neither sends it: a phone's request isn't made, and the computer's
/// answer is `ErrorCode::TooLarge`.
pub const MAX_MESSAGE_BYTES: usize = 1024 * 1024;

pub mod method {
    /// `ThreadsGetParams` to `ThreadsGetResult`.
    pub const THREADS_GET: &str = "threads.get";
    /// `ThreadsHistoryParams` to `ThreadsHistoryResult`.
    pub const THREADS_HISTORY: &str = "threads.history";
    /// `ThreadsStatusParams` to `ThreadsStatusResult`.
    pub const THREADS_STATUS: &str = "threads.status";
    /// `ThreadsRelatedParams` to `ThreadsRelatedResult`.
    pub const THREADS_RELATED: &str = "threads.related";
    /// `ThreadsDoneParams` to `ThreadsDoneResult`.
    pub const THREADS_DONE: &str = "threads.done";

    // What goes in and comes out of these is in `compose.rs`.

    /// `ComposeSendParams` to `ComposeDone`, as all that has no result here.
    pub const COMPOSE_SEND: &str = "compose.send";
    /// `ComposeThreadParams`. What's queued then waits, too.
    pub const COMPOSE_STOP: &str = "compose.stop";
    /// `ComposeThreadParams`. The last message is answered anew. Only with
    /// `ComposeOptionsResult::can_retry`.
    pub const COMPOSE_RETRY: &str = "compose.retry";
    /// `ComposeRunCommandParams`.
    pub const COMPOSE_RUN_COMMAND: &str = "compose.run_command";
    /// `ComposeThreadParams`. Empties the thread.
    pub const COMPOSE_CLEAR: &str = "compose.clear";
    /// `ComposeThreadParams`. A summary takes the place of what's there. Only
    /// with `ComposeOptionsResult::can_compact`.
    pub const COMPOSE_COMPACT: &str = "compose.compact";
    /// `ComposeThreadParams` to `ComposeQueueResult`.
    pub const COMPOSE_QUEUE: &str = "compose.queue";
    /// `ComposeQueueEditParams`.
    pub const COMPOSE_QUEUE_EDIT: &str = "compose.queue_edit";
    /// `ComposeQueueItemParams`.
    pub const COMPOSE_QUEUE_REMOVE: &str = "compose.queue_remove";
    /// `ComposeQueueMoveParams`.
    pub const COMPOSE_QUEUE_MOVE: &str = "compose.queue_move";
    /// `ComposeQueueItemParams`. Stops the turn that runs, if one does.
    pub const COMPOSE_QUEUE_SEND_NOW: &str = "compose.queue_send_now";
    /// `ComposeOptionsParams` to `ComposeOptionsResult`.
    pub const COMPOSE_OPTIONS: &str = "compose.options";
    /// `ComposeThreadParams` to `ComposeModelsResult`.
    pub const COMPOSE_MODELS: &str = "compose.models";
    /// `ComposePickParams` to `ComposeOptionsResult`, as it is then.
    pub const COMPOSE_PICK: &str = "compose.pick";
    /// `ComposeFilesParams` to `ComposeFilesResult`.
    pub const COMPOSE_FILES: &str = "compose.files";
    /// `ComposeThreadParams` to `ComposeThreadsResult`.
    pub const COMPOSE_THREADS: &str = "compose.threads";
    /// `ComposeUploadStartParams` to `ComposeUploadStartResult`.
    pub const COMPOSE_UPLOAD_START: &str = "compose.upload_start";
    /// `ComposeUploadPieceParams`.
    pub const COMPOSE_UPLOAD_PIECE: &str = "compose.upload_piece";
    /// `ComposeUploadFinishParams` to `ComposeUploadFinishResult`.
    pub const COMPOSE_UPLOAD_FINISH: &str = "compose.upload_finish";
    /// `ComposeUploadDiscardParams`.
    pub const COMPOSE_UPLOAD_DISCARD: &str = "compose.upload_discard";
    /// `ComposeThreadParams`. Its agent starts a session anew, after it
    /// couldn't take up the old one (`ThreadTopicEvent::SessionLost`).
    pub const COMPOSE_NEW_SESSION: &str = "compose.new_session";
    /// `ComposeThreadParams` to `ComposeSeesImagesResult`: whether the model
    /// picked for it can see images.
    pub const COMPOSE_SEES_IMAGES: &str = "compose.sees_images";

    // And of these in `new_thread.rs`. Files go up by `compose.upload_…`.

    /// Nothing to `NewThreadProjectsResult`.
    pub const NEW_THREAD_PROJECTS: &str = "new_thread.projects";
    /// `NewThreadOptionsParams` to `ComposeOptionsResult`.
    pub const NEW_THREAD_OPTIONS: &str = "new_thread.options";
    /// Nothing to `ComposeModelsResult`.
    pub const NEW_THREAD_MODELS: &str = "new_thread.models";
    /// `NewThreadProjectParams` to `NewThreadCheckoutsResult`.
    pub const NEW_THREAD_CHECKOUTS: &str = "new_thread.checkouts";
    /// `NewThreadCheckoutParams` to `NewThreadStartsWithResult`.
    pub const NEW_THREAD_STARTS_WITH: &str = "new_thread.starts_with";
    /// `NewThreadFilesParams` to `ComposeFilesResult`.
    pub const NEW_THREAD_FILES: &str = "new_thread.files";
    /// `NewThreadProjectParams` to `ComposeThreadsResult`.
    pub const NEW_THREAD_THREADS: &str = "new_thread.threads";
    /// `NewThreadStartParams` to `NewThreadStartResult`.
    pub const NEW_THREAD_START: &str = "new_thread.start";

    // And of these in `thread_actions.rs`. Not for a project's own thread,
    // but for a side thread of it.

    /// `ThreadRenameParams` to `ThreadActionDone`.
    pub const THREAD_ACTIONS_RENAME: &str = "thread_actions.rename";
    /// `ThreadSetDoneParams` to `ThreadSetDoneResult`.
    pub const THREAD_ACTIONS_SET_DONE: &str = "thread_actions.set_done";
    /// `ThreadActionParams` to `ThreadActionDone`. With its sub-agents and
    /// side threads; what runs is stopped first. A side thread, too.
    pub const THREAD_ACTIONS_DELETE: &str = "thread_actions.delete";
    /// `OpenSideThreadParams` to `OpenSideThreadResult`.
    pub const THREAD_ACTIONS_OPEN_SIDE_THREAD: &str = "thread_actions.open_side_thread";
    /// `ThreadActionParams`, the sub-agent's own, to `ThreadActionDone`. Not
    /// while it runs.
    pub const THREAD_ACTIONS_DELETE_SUB_AGENT: &str = "thread_actions.delete_sub_agent";
    /// `StopTerminalParams` to `ThreadActionDone`. Its agent is told that it was
    /// the user. Nothing happens to one that has ended.
    pub const THREAD_ACTIONS_STOP_TERMINAL: &str = "thread_actions.stop_terminal";

    // And of these in `usage_limits.rs`. The first takes only Read. The next
    // three are about the limit a thread waits on, which a sub-agent leaves to
    // its thread.

    /// Nothing to `UsageQuotaResult`.
    pub const USAGE_QUOTA: &str = "usage.quota";
    /// `UsageThreadParams` to `UsageDone`. The turn goes on by itself once the
    /// limit resets, or now if it has.
    pub const USAGE_RESUME_AT_RESET: &str = "usage.resume_at_reset";
    /// `UsageThreadParams` to `UsageDone`. It was reset early, so whatever else
    /// waits on that agent's limit is over too.
    pub const USAGE_RESUME_NOW: &str = "usage.resume_now";
    /// `UsageThreadParams` to `UsageDone`. The turn doesn't go on by itself, and
    /// the thread no longer says that it waits.
    pub const USAGE_DISMISS_LIMIT: &str = "usage.dismiss_limit";
    /// `UsageThreadParams`, a sub-agent's own, to `UsageDone`. Its limit no
    /// longer matters (`SubAgent::limit_resets_at`).
    pub const USAGE_FORGET_LIMIT: &str = "usage.forget_limit";

    // And of these in `board.rs`. The first four take only Read.

    /// `BoardGetParams` to `BoardGetResult`.
    pub const BOARD_GET: &str = "board.get";
    /// Nothing to `BoardSummariesResult`.
    pub const BOARD_SUMMARIES: &str = "board.summaries";
    /// `BoardTaskParams` to `BoardTaskResult`.
    pub const BOARD_TASK: &str = "board.task";
    /// `BoardOptionsParams` to `ComposeOptionsResult`. The models to pick from
    /// are `new_thread.models`.
    pub const BOARD_OPTIONS: &str = "board.options";
    /// `BoardProjectParams` to `BoardOpenThreadResult`. The project's own
    /// thread, made now if there's none yet.
    pub const BOARD_OPEN_THREAD: &str = "board.open_thread";
    /// `BoardCreateTaskParams` to `BoardCreateTaskResult`.
    pub const BOARD_CREATE_TASK: &str = "board.create_task";
    /// `BoardUpdateTaskParams` to `BoardDone`.
    pub const BOARD_UPDATE_TASK: &str = "board.update_task";
    /// `BoardMoveTaskParams` to `BoardDone`.
    pub const BOARD_MOVE_TASK: &str = "board.move_task";
    /// `BoardTaskParams` to `BoardDone`. Its thread stays.
    pub const BOARD_DELETE_TASK: &str = "board.delete_task";
    /// `BoardStartTaskParams` to `BoardStartTaskResult`. In a git repository
    /// it gets a worktree on a new branch.
    pub const BOARD_START_TASK: &str = "board.start_task";
    /// `BoardFinishTaskParams` to `BoardFinishTaskResult`.
    pub const BOARD_FINISH_TASK: &str = "board.finish_task";
    /// `BoardCreateEpicParams` to `BoardCreateEpicResult`.
    pub const BOARD_CREATE_EPIC: &str = "board.create_epic";
    /// `BoardUpdateEpicParams` to `BoardDone`.
    pub const BOARD_UPDATE_EPIC: &str = "board.update_epic";
    /// `BoardEpicParams` to `BoardDone`. Its tasks stay, without one.
    pub const BOARD_DELETE_EPIC: &str = "board.delete_epic";
    /// `BoardProjectParams` to `BoardDone`. Takes the project out of the app,
    /// with its board and its threads. Its folder stays.
    pub const BOARD_REMOVE_PROJECT: &str = "board.remove_project";

    // And of these in `review.rs`. The first three take only Read.

    /// `ReviewFilesParams` to `ReviewFilesResult`.
    pub const REVIEW_FILES: &str = "review.files";
    /// `ReviewFileParams` to `ReviewFileResult`.
    pub const REVIEW_FILE: &str = "review.file";
    /// `ReviewCommentsParams` to `ReviewCommentsResult`.
    pub const REVIEW_COMMENTS: &str = "review.comments";
    /// `ReviewAddCommentParams` to `ReviewDone`.
    pub const REVIEW_ADD_COMMENT: &str = "review.add_comment";
    /// `ReviewEditCommentParams` to `ReviewDone`.
    pub const REVIEW_EDIT_COMMENT: &str = "review.edit_comment";
    /// `ReviewDeleteCommentsParams` to `ReviewDone`.
    pub const REVIEW_DELETE_COMMENTS: &str = "review.delete_comments";
    /// `ReviewSendParams` to `ReviewDone`.
    pub const REVIEW_SEND: &str = "review.send";

    // And of these in `files.rs`. They take only Read.

    /// `FilesListParams` to `FilesListResult`.
    pub const FILES_LIST: &str = "files.list";
    /// `FilesSearchParams` to `FilesSearchResult`.
    pub const FILES_SEARCH: &str = "files.search";
    /// `FilesChangesParams` to `FilesChangesResult`.
    pub const FILES_CHANGES: &str = "files.changes";
    /// `FilesTextParams` to `FilesTextResult`.
    pub const FILES_TEXT: &str = "files.text";
    /// `FilesBytesParams` to `FilesBytesResult`.
    pub const FILES_BYTES: &str = "files.bytes";

    // And of these in `git.rs`. The first two take only Read.

    /// `GitBranchesParams` to `GitBranchesResult`.
    pub const GIT_BRANCHES: &str = "git.branches";
    /// `GitWorktreesParams` to `GitWorktreesResult`.
    pub const GIT_WORKTREES: &str = "git.worktrees";
    /// `GitSwitchParams` to `GitDone`.
    pub const GIT_SWITCH: &str = "git.switch";
    /// `GitCreateWorktreeParams` to `GitCreateWorktreeResult`.
    pub const GIT_CREATE_WORKTREE: &str = "git.create_worktree";
    /// `GitDeleteWorktreeParams` to `GitDone`.
    pub const GIT_DELETE_WORKTREE: &str = "git.delete_worktree";
    /// `GitDeleteBranchParams` to `GitDone`.
    pub const GIT_DELETE_BRANCH: &str = "git.delete_branch";

    // And of these in `preferences.rs`. The first takes only Read.

    /// Nothing to `PreferencesResult`.
    pub const PREFERENCES_GET: &str = "preferences.get";
    /// `PreferencesSetParams` to `PreferencesResult`.
    pub const PREFERENCES_SET: &str = "preferences.set";

    // And of these in `drafts.rs`.

    /// `DraftsGetParams` to `DraftsGetResult`.
    pub const DRAFTS_GET: &str = "drafts.get";
    /// `DraftsSetParams` to `DraftsSetResult`.
    pub const DRAFTS_SET: &str = "drafts.set";
}

/// The feature a method belongs to.
pub fn feature_of(method: &str) -> &str {
    method.split_once('.').map_or("", |(feature, _)| feature)
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Request {
    /// The phone's own, for telling the answers apart. They come in any order.
    pub id: String,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RpcError {
    pub code: ErrorCode,
    /// For the phone's user.
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    /// This computer doesn't have it, or the phone didn't list its feature.
    UnknownMethod,
    UnknownTopic,
    InvalidParams,
    /// The computer's user doesn't let this phone do it.
    NotAllowed,
    /// What it's about isn't there (any more).
    NotFound,
    /// The answer is over `MAX_MESSAGE_BYTES`.
    TooLarge,
    /// The phone already waits for, or follows, too much at once.
    Busy,
    /// It took too long. It may still have been done.
    Timeout,
    /// Of a subscription: the phone fell behind and missed some.
    Lagged,
    /// It was tried, and didn't work.
    Failed,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadsGetParams {
    pub thread_id: String,
}

/// `NotFound` for one that's neither in the phone's list nor done, nor a
/// project's own.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ThreadsGetResult {
    pub thread: RemoteThread,
}

/// A page of what's saved of any thread, also one that isn't in the list: a
/// sub-agent's, a side thread. `NotFound` for one there isn't.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadsHistoryParams {
    pub thread_id: String,
    /// `ThreadsHistoryResult::before` of the page after this one. None: the
    /// thread's end.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before: Option<i64>,
    /// About how many messages. A page can have more, to begin where a turn
    /// does, or fewer, to stay within `MAX_MESSAGE_BYTES`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<usize>,
}

/// While a turn runs this can have what also came as an event, or lack the
/// last of it: everything is in it once `ThreadTopicEvent::Done` has come.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadsHistoryResult {
    /// Oldest first.
    pub items: Vec<TranscriptItem>,
    /// For the page before this one. None: there's nothing before it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadsStatusParams {
    pub thread_id: String,
}

/// What `ThreadTopicEvent::Usage` and `RateLimit` last said.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadsStatusResult {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<ContextUsage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate_limit: Option<RateLimit>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadsRelatedParams {
    pub thread_id: String,
}

/// The threads that belong to one, and aren't in the list themselves, and the
/// background terminals that run under it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadsRelatedResult {
    /// The latest started first.
    #[serde(default)]
    pub sub_agents: Vec<SubAgent>,
    #[serde(default)]
    pub side_threads: Vec<SideThread>,
    /// Those of its sub-agents too, the first started first. As many as
    /// `RemoteThread::running_terminals`: when that changes, so did these.
    #[serde(default)]
    pub terminals: Vec<RunningTerminal>,
}

/// A page of the threads that are done, those that run too. What the phone has
/// is out of date once `DoneThreads::version` is another.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadsDoneParams {
    /// `ThreadsDoneResult::before` of the page above this one. None: the
    /// latest.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before: Option<DoneBefore>,
    /// How many threads. A page can have fewer, to stay within
    /// `MAX_MESSAGE_BYTES`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<usize>,
    /// Only those with every word of it in their title, project or task
    /// (`Task 12`), also with other letters in between. In the same order: the
    /// phone ranks them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub query: Option<String>,
    /// Leaves out those with a board task.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub without_tasks: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadsDoneResult {
    /// The latest first.
    pub threads: Vec<RemoteThread>,
    /// For the page below this one. None: there are no more.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before: Option<DoneBefore>,
}

/// Where a page begins: right after this thread, whether that's still there or
/// not.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoneBefore {
    pub updated_at: i64,
    pub id: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubAgent {
    /// Its thread's.
    pub id: String,
    /// Its task in a few words.
    pub description: String,
    pub state: SubAgentState,
    #[serde(default)]
    pub model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    /// Epoch seconds, as the next.
    pub started_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<i64>,
    /// It stopped on a usage limit, which resets then, or has. Until it goes on
    /// or the user is done with it (`method::USAGE_FORGET_LIMIT`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit_resets_at: Option<i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SubAgentState {
    Running,
    Finished,
    Failed,
    #[serde(other)]
    Unknown,
}

/// A command an agent keeps running in the background.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningTerminal {
    pub id: String,
    /// Who started it: the thread, or one of its sub-agents.
    pub thread_id: String,
    /// What its agent called it, or else the command. A very long one is cut
    /// short.
    pub name: String,
    /// Epoch seconds.
    pub started_at: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SideThread {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// Epoch seconds, as the next.
    pub updated_at: i64,
    /// While a turn runs in it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub running_since: Option<i64>,
}

/// Something to follow. Written as text, such as `thread:<id>`.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Topic {
    /// One thread, with `ThreadTopicEvent`s.
    Thread(String),
    /// A thread's message box, with `ComposeTopicEvent`s (`compose.rs`).
    Compose(String),
    /// A project's board, with `BoardTopicEvent`s (`board.rs`).
    Board(String),
    /// A thread's review comments, with `ReviewTopicEvent`s (`review.rs`).
    Review(String),
    /// What's written in a message box and isn't sent yet, with
    /// `DraftsTopicEvent`s (`drafts.rs`).
    Drafts(DraftPlace),
}

impl Topic {
    /// None: this build doesn't have it.
    pub fn parse(topic: &str) -> Option<Self> {
        match topic.split_once(':')? {
            (_, "") => None,
            ("thread", id) => Some(Self::Thread(id.to_string())),
            ("compose", id) => Some(Self::Compose(id.to_string())),
            ("board", id) => Some(Self::Board(id.to_string())),
            ("review", id) => Some(Self::Review(id.to_string())),
            ("drafts", place) => DraftPlace::parse(place).map(Self::Drafts),
            _ => None,
        }
    }

    pub fn feature(&self) -> &'static str {
        match self {
            Self::Thread(_) => feature::THREADS,
            Self::Compose(_) => feature::COMPOSE,
            Self::Board(_) => feature::BOARD,
            Self::Review(_) => feature::REVIEW,
            Self::Drafts(_) => feature::DRAFTS,
        }
    }
}

/// What happens in a thread, a sub-agent's too, in order.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum ThreadTopicEvent {
    /// How it's listed changed.
    Thread {
        thread: RemoteThread,
    },
    /// Someone wrote in it, and a turn starts.
    User(UserMessage),
    /// More of the reply.
    Text {
        text: String,
    },
    /// More of the thought.
    Thinking {
        text: String,
    },
    /// What comes next is a reply or a thought of its own.
    MessageBreak,
    Status {
        text: String,
    },
    /// With the reply.
    Attachment {
        attachment: Attachment,
    },
    ToolCall {
        call: ToolCall,
    },
    /// What's there changed.
    ToolUpdate {
        call_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        arguments: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        kind: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        locations: Option<Vec<String>>,
    },
    /// All a running call has said so far, or the end of it.
    ToolOutput {
        call_id: String,
        output: String,
    },
    ToolResult {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        call_id: Option<String>,
        result: String,
    },
    /// The call started a sub-agent. `thread:<its id>` is a topic too.
    SubAgentStart {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        call_id: Option<String>,
        thread_id: String,
        description: String,
        prompt: String,
        #[serde(default)]
        model: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        effort: Option<String>,
    },
    Note(Note),
    Plan(PlanChange),
    /// The agent started a turn by itself.
    TurnStart,
    /// Of the turn that's ending.
    TurnReport {
        report: TurnReport,
    },
    Compaction(Compaction),
    /// The latest again: more is known about it.
    AgentSwitch(AgentSwitch),
    Usage {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        usage: Option<ContextUsage>,
    },
    /// None: it no longer waits.
    RateLimit {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rate_limit: Option<RateLimit>,
    },
    /// The turn ended, and all of it is saved.
    Done,
    /// The turn failed.
    Error {
        message: String,
    },
    /// What was there is gone, or something else: read the history again.
    HistoryChanged,
    /// Its agent couldn't take up its session again, so it doesn't remember the
    /// thread. None: that's no longer so.
    SessionLost {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        message: Option<String>,
    },
    /// Whether its agent can see what was said in it before it connected.
    /// Told each time the agent connects.
    HistoryHidden {
        hidden: bool,
    },
    /// A newer computer's.
    #[serde(other)]
    Unknown,
}
