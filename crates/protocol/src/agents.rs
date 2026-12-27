//! The agents a thread can be given, and what each offers. How they're set up
//! is in `agent_settings.rs`.

use serde::{Deserialize, Serialize};
use std::ops::Not;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct AgentList {
    /// Those that are turned on, in the order of the settings.
    pub agents: Vec<Agent>,
    /// The id of the one that answers when none is picked. Left out: none can.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_agent: Option<String>,
    /// Every agent that's set up, turned off or not, in the order of the
    /// settings, as Settings > Agents lists them, with nothing of how one is
    /// set up.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<ListedAgent>>"))]
    pub set_up: Vec<ListedAgent>,
}

/// An agent as Settings > Agents lists it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ListedAgent {
    pub id: String,
    /// As the user named it.
    pub name: String,
    pub kind: ListedKind,
    /// It comes with AI Leash.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_builtin: bool,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_turned_off: bool,
    /// Why it can't be used on this computer, and what to install, for the
    /// user.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unavailable: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum ListedKind {
    /// A program that speaks the Agent Client Protocol.
    Acp,
    Ollama,
    OpenaiCompatible,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum AgentsEvent {
    /// All of them, as they are now.
    Changed { list: AgentList },
    #[serde(other)]
    Unknown,
}

/// What it offers is as it last said: it may never have been asked.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct Agent {
    pub id: String,
    /// As the user named it.
    pub name: String,
    /// A program of its own, which reads its own instructions.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_external: bool,
    /// Why it can't be used on this computer, and what to install, for the
    /// user.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unavailable: Option<String>,
    /// It's being asked right now.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_loading: bool,
    /// None that are known: the agent itself can still be picked.
    pub models: Vec<Choice>,
    /// The one it starts with: the last that was used, or its own default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_model: Option<String>,
    /// It takes a model by any name, and doesn't list them.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub takes_any_model: bool,
    /// Left out: it has none to pick. `mode` too.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<Choices>,
    /// Its own modes, which go in the place of AI Leash's permissions.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<Choices>,
}

/// What can be picked, and what is.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct Choices {
    /// Left out: whatever the agent starts with. It can be one that isn't
    /// among the options any more.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    pub options: Vec<Choice>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct Choice {
    pub value: String,
    /// What the agent calls it.
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ModelParams {
    /// An agent's id.
    pub agent: String,
    pub model: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct SeesImages {
    /// Left out: there's no telling.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sees_images: Option<bool>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AgentParams {
    /// Its id.
    pub agent: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ConnectionCheck {
    /// Left out: it's a program, which isn't asked before it runs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_reachable: Option<bool>,
}

/// Whether an agent can be reached right now: its server answers, or its
/// program is there.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct AgentCheck {
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_ok: bool,
    /// What was found, for the user. No address or launch command is in it.
    pub message: String,
}
