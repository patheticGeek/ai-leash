//! What a phone and the computer it's paired with say to each other, as JSON text over one
//! WebSocket. The protocol's own definition, with what each message means, is
//! `packages/core/src/remote/messages.ts`; change both. A test reads the
//! phone's demo script (`demo-host.json`) with these types.

use serde::{Deserialize, Serialize};

/// `REMOTE_PROTOCOL`: goes up when an older side could no longer make sense
/// of a newer one.
pub const PROTOCOL: u32 = 1;

/// Of the computer's answer to the WebSocket's handshake: its
/// `RemoteHost::id`, which `Device::id` depends on. `HOST_ID_HEADER` in the
/// phone's `Transport.kt`.
pub const HOST_ID_HEADER: &str = "x-ai-leash-id";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ThreadState {
    Idle,
    Running,
    Finished,
    Failed,
    RateLimited,
}

/// A thread as the phone's list shows it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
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
#[serde(rename_all = "camelCase", deny_unknown_fields)]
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
}

/// An agent standing still until the user answers. `request` is the payload
/// the desktop window got (`PermissionRequest`, `ElicitationRequest`), as is.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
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
#[serde(deny_unknown_fields)]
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
    Protocol,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Completed,
    Failed,
    RateLimited,
}

/// The computer to a phone.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum HostMessage {
    Welcome {
        protocol: u32,
        host: RemoteHost,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        token: Option<String>,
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
    },
}

#[derive(Clone, Debug, Deserialize)]
pub struct Device {
    /// Random, and this computer's alone: the phone says another to each. A
    /// phone that's still paired is let in by it, so it's a secret.
    pub id: String,
    pub name: String,
}

/// How a phone opens.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hello {
    pub protocol: u32,
    pub device: Device,
    pub token: Option<String>,
    /// The phone's user just asked to connect, so it may ask this
    /// computer's.
    #[serde(default)]
    pub pair: bool,
}

/// A phone to the computer.
#[derive(Deserialize)]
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
    /// A newer phone's, or one for something not here yet
    /// (`subscribe_thread`): ignored.
    #[serde(other)]
    Unknown,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::collections::HashMap;

    /// The script both demos (the phone's, the browser's) play is made of
    /// host messages, so it says whether these types still match theirs.
    #[test]
    fn reads_and_writes_the_messages_the_phone_does() {
        const DEMO: &str = include_str!(
            "../../../apps/mobile/src-tauri/plugins/host-link/android/src/main/assets/demo-host.json"
        );
        let script: HashMap<String, Vec<serde_json::Value>> = serde_json::from_str(DEMO).unwrap();
        assert!(!script.is_empty());
        for message in script.into_values().flatten() {
            let ours: HostMessage = serde_json::from_value(message.clone())
                .unwrap_or_else(|e| panic!("{e} in {message}"));
            assert_eq!(serde_json::to_value(&ours).unwrap(), message);
        }
    }

    #[test]
    fn reads_what_a_phone_sends() {
        let read = |v| serde_json::from_value::<ClientMessage>(v).unwrap();
        let hello = read(json!({
            "type": "hello", "protocol": 1, "device": { "id": "p1", "name": "Pixel" },
            "pair": true,
        }));
        assert!(matches!(
            hello,
            ClientMessage::Hello(Hello {
                protocol: 1,
                token: None,
                pair: true,
                ..
            })
        ));
        assert!(matches!(
            read(json!({
                "type": "hello", "protocol": 1, "device": { "id": "p1", "name": "Pixel" },
                "token": "t",
            })),
            ClientMessage::Hello(Hello { pair: false, .. })
        ));
        assert!(matches!(
            read(json!({ "type": "answer_permission", "requestId": "r", "approved": true })),
            ClientMessage::AnswerPermission { approved: true, .. }
        ));
        assert!(matches!(
            read(json!({
                "type": "answer_elicitation", "requestId": "r",
                "answer": { "action": "accept", "content": { "place": "page" } },
            })),
            ClientMessage::AnswerElicitation { answer, .. } if answer["action"] == "accept"
        ));
        assert!(matches!(
            read(json!({ "type": "subscribe_thread", "threadId": "t" })),
            ClientMessage::Unknown
        ));
    }

    #[test]
    fn a_sub_agents_prompt_shows_under_its_owner() {
        let prompt = |request| RemotePrompt {
            kind: PromptKind::Permission,
            request,
        };
        assert_eq!(
            prompt(json!({ "id": "r", "threadId": "sub", "ownerThreadId": "main" })).thread_id(),
            "main"
        );
        assert_eq!(
            prompt(json!({ "id": "r", "threadId": "main", "ownerThreadId": null })).thread_id(),
            "main"
        );
    }
}
