//! What a phone and the computer it's paired with say to each other, as JSON text over one
//! WebSocket. The protocol's own definition, with what each message means, is
//! `packages/core/src/remote/messages.ts`; change both, by the rules in this
//! crate's `AGENTS.md`: the two apps are updated apart, so each has to make do
//! with an older or a newer other. `fixtures/` has the messages, and
//! `tests/remote.rs` reads them.

use crate::rpc::{Request, RpcError};
use serde::{Deserialize, Serialize};

/// The newest version of the protocol this build speaks, and the oldest it
/// still does. The rules for changing them, and anything here, are in
/// `AGENTS.md` next to `src`.
pub const PROTOCOL: u32 = 1;
pub const MIN_PROTOCOL: u32 = 1;

/// Optional parts, which a side only sends to one that lists them too.
pub mod feature {
    /// `HostMessage::Projects`, a snapshot's `projects`, `isBoard`.
    pub const PROJECTS: &str = "projects";
    /// `runningSubAgents` and `runningTerminals`.
    pub const THREAD_COUNTS: &str = "thread_counts";
    /// `waitingFor`: the user can keep prompts from phones.
    pub const SEND_TO_PHONES: &str = "send_to_phones";
    /// The `threads.…` requests, and the topic `thread:<id>` (`rpc.rs`).
    pub const THREADS: &str = "threads";
    /// `Welcome::access` and `HostMessage::Access`.
    pub const ACCESS: &str = "access";
    /// The `compose.…` requests, and the topic `compose:<id>` (`compose.rs`).
    pub const COMPOSE: &str = "compose";
    /// The `new_thread.…` requests (`new_thread.rs`).
    pub const NEW_THREAD: &str = "new_thread";
    /// The `thread_actions.…` requests (`thread_actions.rs`), and what's said
    /// of the threads that are done: `RemoteThread::is_done` and `DoneThreads`.
    pub const THREAD_ACTIONS: &str = "thread_actions";
    /// The `usage.…` requests (`usage_limits.rs`).
    pub const USAGE: &str = "usage";
    /// The `board.…` requests, and the topic `board:<project id>` (`board.rs`).
    pub const BOARD: &str = "board";
    /// The `review.…` requests, and the topic `review:<thread id>`
    /// (`review.rs`).
    pub const REVIEW: &str = "review";
    /// The `files.…` requests (`files.rs`).
    pub const FILES: &str = "files";
    /// The `git.…` requests (`git.rs`).
    pub const GIT: &str = "git";
    /// The `preferences.…` requests (`preferences.rs`).
    pub const PREFERENCES: &str = "preferences";
    /// The `drafts.…` requests, and the topics `drafts:thread:<id>`,
    /// `drafts:project:<id>` and `drafts:no_project` (`drafts.rs`).
    pub const DRAFTS: &str = "drafts";
    /// `ClientMessage::AnswerPermission::feedback`: without it, it would be lost.
    pub const PLAN_FEEDBACK: &str = "plan_feedback";
}

pub const FEATURES: &[&str] = &[
    feature::PROJECTS,
    feature::THREAD_COUNTS,
    feature::SEND_TO_PHONES,
    feature::THREADS,
    feature::ACCESS,
    feature::COMPOSE,
    feature::NEW_THREAD,
    feature::THREAD_ACTIONS,
    feature::USAGE,
    feature::BOARD,
    feature::REVIEW,
    feature::FILES,
    feature::GIT,
    feature::PREFERENCES,
    feature::DRAFTS,
    feature::PLAN_FEEDBACK,
];

/// What builds had that didn't list their features yet. Never add to it.
const UNLISTED_FEATURES: &[&str] = &[
    feature::PROJECTS,
    feature::THREAD_COUNTS,
    feature::SEND_TO_PHONES,
];

/// What a side can do, as `hello` and `welcome` say it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    /// The newest version it speaks.
    pub protocol: u32,
    /// The oldest; without it, `protocol` is the only one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_protocol: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub features: Option<Vec<String>>,
}

/// What two sides use with each other: the newest version both speak, and the
/// features both list.
#[derive(Clone, Debug, PartialEq)]
pub struct Agreed {
    pub protocol: u32,
    features: Vec<String>,
}

/// No version both speak: which side has to be updated.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TooOld {
    Us,
    Them,
}

impl Offer {
    pub fn ours() -> Self {
        Self {
            protocol: PROTOCOL,
            min_protocol: Some(MIN_PROTOCOL),
            features: Some(FEATURES.iter().map(|f| f.to_string()).collect()),
        }
    }

    fn min(&self) -> u32 {
        self.min_protocol.unwrap_or(self.protocol)
    }

    fn has(&self, feature: &str) -> bool {
        match &self.features {
            Some(features) => features.iter().any(|f| f == feature),
            None => UNLISTED_FEATURES.contains(&feature),
        }
    }

    pub fn agree(&self, theirs: &Offer) -> Result<Agreed, TooOld> {
        if theirs.protocol < self.min() {
            return Err(TooOld::Them);
        }
        if self.protocol < theirs.min() {
            return Err(TooOld::Us);
        }
        let ours = self.features.iter().flatten();
        Ok(Agreed {
            protocol: self.protocol.min(theirs.protocol),
            features: ours.filter(|f| theirs.has(f)).cloned().collect(),
        })
    }
}

impl Agreed {
    pub fn has(&self, feature: &str) -> bool {
        self.features.iter().any(|f| f == feature)
    }
}

/// Of the computer's answer to the WebSocket's handshake: its
/// `RemoteHost::id`, which `Device::id` depends on. `HOST_ID_HEADER` in the
/// phone's `Transport.kt`.
pub const HOST_ID_HEADER: &str = "x-ai-leash-id";

/// Of the same answer, on an unencrypted connection: this computer can be
/// reached encrypted at this very address. A phone that knows of that hangs up
/// before its `hello`, which has its token. `TLS_HEADER` in `Transport.kt`.
pub const TLS_HEADER: &str = "x-ai-leash-tls";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ThreadState {
    Idle,
    Running,
    Finished,
    Failed,
    RateLimited,
    /// A newer computer's.
    #[serde(other)]
    Unknown,
}

/// A thread as the phone's list shows it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteThread {
    pub id: String,
    pub title: Option<String>,
    /// Its `RemoteProject::id`; none for a thread without a project.
    pub project_id: Option<String>,
    pub project_name: Option<String>,
    /// What's checked out where it works. None: nothing is, or it's done, or
    /// has no project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    /// It's its project's own thread, which the board shows.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_board: bool,
    /// Marked done. In the list all the same while it runs or waits; the phone
    /// asks for the others (`method::THREADS_DONE`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_done: bool,
    pub task_number: Option<i64>,
    pub state: ThreadState,
    pub running_since: Option<i64>,
    pub last_reply_at: Option<i64>,
    /// What the list is ordered by.
    #[serde(default)]
    pub updated_at: i64,
    /// Set only while the user has prompts kept from phones
    /// (`SendToPhones::prompts`): that one waits is all the phone hears.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiting_for: Option<PromptKind>,
    /// What runs under it, also while no turn of its own does. Left out when
    /// nothing.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub running_sub_agents: usize,
    /// Background terminals, its sub-agents' included.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub running_terminals: usize,
}

impl RemoteThread {
    /// It as a phone with only these features may get it.
    pub fn limited_to(mut self, agreed: &Agreed) -> Self {
        if !agreed.has(feature::PROJECTS) {
            self.is_board = false;
        }
        if !agreed.has(feature::THREAD_COUNTS) {
            self.running_sub_agents = 0;
            self.running_terminals = 0;
        }
        if !agreed.has(feature::SEND_TO_PHONES) {
            self.waiting_for = None;
        }
        if !agreed.has(feature::THREAD_ACTIONS) {
            self.is_done = false;
        }
        self
    }
}

/// The threads that are done, without the threads themselves: those are
/// `method::THREADS_DONE`'s.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoneThreads {
    pub count: usize,
    /// Of those, the ones with a board task.
    pub task_count: usize,
    /// Another one whenever anything about any of them is different, for the
    /// phone to know that what it has is out of date.
    pub version: String,
}

/// A project with threads, as the nav panel lists it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteProject {
    pub id: String,
    pub name: String,
    pub last_opened_at: i64,
    /// The image its folder uses as its icon, from there on: `files.bytes` has
    /// it. None: there is none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_path: Option<String>,
    /// All of its threads, those too that are done, and its own: what goes with
    /// it (`method::BOARD_REMOVE_PROJECT`). Left out when none.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub thread_count: usize,
}

fn is_zero(count: &usize) -> bool {
    *count == 0
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PromptKind {
    Permission,
    Question,
    /// A newer computer's: the phone can't show it.
    #[serde(other)]
    Unknown,
}

/// An agent standing still until the user answers. `request` is the payload
/// the desktop window got (`PermissionRequest`, `ElicitationRequest`), as is.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RemotePrompt {
    pub kind: PromptKind,
    pub request: serde_json::Value,
}

impl RemotePrompt {
    pub fn id(&self) -> &str {
        self.request["id"].as_str().unwrap_or_default()
    }

    /// The thread it shows under: a sub-agent's is its owner's.
    pub fn thread_id(&self) -> &str {
        self.request["ownerThreadId"]
            .as_str()
            .or_else(|| self.request["threadId"].as_str())
            .unwrap_or_default()
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RemoteHost {
    /// Stays the same when the address or the name changes, so a phone knows
    /// it already has this computer.
    pub id: String,
    pub name: String,
    pub version: String,
}

/// How much of this computer a phone gets.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AccessLevel {
    /// To look, be notified and answer prompts.
    #[default]
    Read,
    /// Everything, terminals and commands of one's own included.
    ReadWrite,
    /// A newer computer's: the phone counts on no more than the least.
    #[serde(other)]
    Unknown,
}

/// What the computer's user lets a phone do, for the phone to show. The
/// computer checks it by itself, whatever the phone makes of this.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct RemoteAccess {
    pub level: AccessLevel,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RefusedReason {
    NotPaired,
    Declined,
    Expired,
    TooMany,
    PhoneTooOld,
    DesktopTooOld,
    /// What `PhoneTooOld` and `DesktopTooOld` were before there were two.
    Protocol,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Completed,
    Failed,
    RateLimited,
    #[serde(other)]
    Unknown,
}

/// The computer to a phone.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum HostMessage {
    Welcome {
        #[serde(flatten)]
        offer: Offer,
        host: RemoteHost,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        token: Option<String>,
        /// Without it: `RemoteAccess::default`, all there was.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        access: Option<RemoteAccess>,
    },
    /// The user changed what the phone may do.
    Access {
        access: RemoteAccess,
    },
    /// The user is being asked; `Welcome` or `Refused` follows.
    PairPending {
        host: RemoteHost,
    },
    Refused {
        reason: RefusedReason,
        message: String,
    },
    Snapshot {
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        projects: Vec<RemoteProject>,
        threads: Vec<RemoteThread>,
        prompts: Vec<RemotePrompt>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        done: Option<DoneThreads>,
    },
    Projects {
        projects: Vec<RemoteProject>,
    },
    Thread {
        thread: RemoteThread,
    },
    ThreadRemoved {
        thread_id: String,
    },
    DoneThreads {
        done: DoneThreads,
    },
    Prompt {
        prompt: RemotePrompt,
    },
    PromptResolved {
        request_id: String,
    },
    TurnFinished {
        thread_id: String,
        outcome: Outcome,
        /// Of a failed one: a line of what went wrong.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
        /// Of a rate-limited one, in epoch seconds.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        resets_at: Option<i64>,
    },
    /// To a `ClientMessage::Request`: either a `result` or an `error`.
    Response {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        result: Option<serde_json::Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<RpcError>,
    },
    /// On a topic the phone subscribed to.
    Event {
        topic: String,
        payload: serde_json::Value,
    },
    /// The phone doesn't follow this topic, or no longer: it can't, or it
    /// missed some of it (`ErrorCode::Lagged`) and has to start over.
    Unsubscribed {
        topic: String,
        error: RpcError,
    },
    /// A newer computer's message.
    #[serde(other)]
    Unknown,
}

impl HostMessage {
    /// It as a phone with only these features may get it; None if that's not
    /// at all. What answers a request or a subscription is limited before it
    /// gets here: a phone can't ask for what it doesn't list.
    pub fn limited_to(self, agreed: &Agreed) -> Option<Self> {
        let has_projects = agreed.has(feature::PROJECTS);
        Some(match self {
            Self::Projects { .. } if !has_projects => return None,
            Self::Access { .. } if !agreed.has(feature::ACCESS) => return None,
            Self::DoneThreads { .. } if !agreed.has(feature::THREAD_ACTIONS) => return None,
            Self::Welcome {
                offer,
                host,
                token,
                access,
            } => Self::Welcome {
                offer,
                host,
                token,
                access: access.filter(|_| agreed.has(feature::ACCESS)),
            },
            Self::Snapshot {
                projects,
                threads,
                prompts,
                done,
            } => Self::Snapshot {
                projects: if has_projects { projects } else { Vec::new() },
                threads: threads.into_iter().map(|t| t.limited_to(agreed)).collect(),
                prompts,
                done: done.filter(|_| agreed.has(feature::THREAD_ACTIONS)),
            },
            Self::Thread { thread } => Self::Thread {
                thread: thread.limited_to(agreed),
            },
            other => other,
        })
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Device {
    /// Random, and this computer's alone: the phone says another to each. A
    /// phone that's still paired is let in by it, so it's a secret.
    pub id: String,
    pub name: String,
    /// The phone app's version.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

/// How a phone opens.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hello {
    #[serde(flatten)]
    pub offer: Offer,
    pub device: Device,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    /// The phone's user just asked to connect, so it may ask this
    /// computer's.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pair: bool,
}

/// A phone to the computer.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum ClientMessage {
    Hello(Hello),
    AnswerPermission {
        request_id: String,
        approved: bool,
        /// What to change, with a rejected plan.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        feedback: Option<String>,
    },
    AnswerElicitation {
        request_id: String,
        /// `ElicitationAnswer` in core.
        answer: serde_json::Value,
    },
    /// Answered with a `HostMessage::Response`.
    Request(Request),
    /// Has the computer send `HostMessage::Event`s until it's told otherwise
    /// or the connection ends. Nothing says that it began, but a request sent
    /// after it is also answered after it.
    Subscribe {
        topic: String,
    },
    Unsubscribe {
        topic: String,
    },
    /// A newer phone's: ignored.
    #[serde(other)]
    Unknown,
}
