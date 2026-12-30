//! What a phone and the computer it's paired with say to each other, as JSON text over one
//! WebSocket. The protocol's own definition, with what each message means, is
//! `packages/core/src/remote/messages.ts`; change both, by the rules in this
//! crate's `AGENTS.md`: the two apps are updated apart, so each has to make do
//! with an older or a newer other. `fixtures/` has the messages, and
//! `tests/remote.rs` reads them.

use crate::host::Access;
use crate::registry;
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
}

pub const FEATURES: &[&str] = &[
    feature::PROJECTS,
    feature::THREAD_COUNTS,
    feature::SEND_TO_PHONES,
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

/// Of the same answer, on an unencrypted connection, which a phone only opens
/// to ask why the computer can't be reached encrypted: it can. `TLS_HEADER` in
/// `Transport.kt`.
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
    /// It's its project's own thread, which the board shows.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_board: bool,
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

/// A project with threads, as the nav panel lists it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteProject {
    pub id: String,
    pub name: String,
    pub last_opened_at: i64,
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

/// What the user lets a phone do, least first. Each includes those before it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum AccessLevel {
    /// Look, be notified, and answer what an agent asks.
    #[default]
    Read,
    /// Everything a phone can, commands of its own included.
    ReadWrite,
    /// A newer build's: as good as `Read`.
    #[serde(other)]
    Unknown,
}

impl From<AccessLevel> for Access {
    fn from(level: AccessLevel) -> Self {
        match level {
            AccessLevel::ReadWrite => Self::ReadWrite,
            AccessLevel::Read | AccessLevel::Unknown => Self::Read,
        }
    }
}

/// An object, so that a newer computer can say more.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RemoteAccess {
    pub level: AccessLevel,
}

/// What of the host API (`registry.rs`) this computer has for a phone, by
/// name: its app may be older or newer than the phone's. The messages that use
/// it are in `envelope.rs`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct HostApi {
    pub methods: Vec<String>,
    pub topics: Vec<String>,
    /// What of it this phone may use. `HostMessage::Access` says when that
    /// changes.
    pub access: RemoteAccess,
}

impl HostApi {
    pub fn ours(level: AccessLevel) -> Self {
        let names = |names: Vec<&str>| names.into_iter().map(Into::into).collect();
        Self {
            methods: names(registry::shared_methods()),
            topics: names(registry::shared_topics()),
            access: RemoteAccess { level },
        }
    }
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
        /// Left out by a computer from before the host API: all there is are
        /// the messages here then.
        #[serde(flatten)]
        api: Option<HostApi>,
    },
    /// The user is being asked; `Welcome` or `Refused` follows.
    PairPending {
        host: RemoteHost,
    },
    Refused {
        reason: RefusedReason,
        message: String,
    },
    /// The user changed it.
    Access {
        access: RemoteAccess,
    },
    Snapshot {
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        projects: Vec<RemoteProject>,
        threads: Vec<RemoteThread>,
        prompts: Vec<RemotePrompt>,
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
        /// Of a completed one: the last thing the agent said in it, as plain
        /// text and no longer than a notification shows. Left out: nothing.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reply: Option<String>,
    },
    /// A newer computer's message.
    #[serde(other)]
    Unknown,
}

impl HostMessage {
    /// It as a phone with only these features may get it; None if that's not
    /// at all.
    pub fn limited_to(mut self, agreed: &Agreed) -> Option<Self> {
        let has_projects = agreed.has(feature::PROJECTS);
        let limit = |thread: &mut RemoteThread| {
            if !has_projects {
                thread.is_board = false;
            }
            if !agreed.has(feature::THREAD_COUNTS) {
                thread.running_sub_agents = 0;
                thread.running_terminals = 0;
            }
            if !agreed.has(feature::SEND_TO_PHONES) {
                thread.waiting_for = None;
            }
        };
        match &mut self {
            Self::Projects { .. } if !has_projects => return None,
            Self::Snapshot {
                projects, threads, ..
            } => {
                if !has_projects {
                    projects.clear();
                }
                threads.iter_mut().for_each(limit);
            }
            Self::Thread { thread } => limit(thread),
            _ => {}
        }
        Some(self)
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
    },
    AnswerElicitation {
        request_id: String,
        /// `ElicitationAnswer` in core.
        answer: serde_json::Value,
    },
    /// A newer phone's: ignored.
    #[serde(other)]
    Unknown,
}
