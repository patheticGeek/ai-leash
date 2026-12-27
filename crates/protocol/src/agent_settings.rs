//! Settings > Agents: how each agent is set up. Only for the computer's own
//! window. A launch command or an address can have a password in it, and
//! whoever may write a launch command can run any program.

use serde::{Deserialize, Serialize};
use std::ops::Not;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct AgentSettings {
    /// Those that are turned off, too. The ones that come with AI Leash go
    /// first.
    pub agents: Vec<AgentConfig>,
    /// The id of the one that answers when none is picked. Left out: none can.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_agent: Option<String>,
    /// Why API keys are in a settings file as they are, and not in the
    /// system's keychain. Left out: none is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key_storage_error: Option<String>,
    /// Nothing was ever saved here, so there's nothing `agents.import` would
    /// replace.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub can_import: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum AgentSettingsEvent {
    /// All of them, as they are now.
    Changed { settings: AgentSettings },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct AgentConfig {
    /// Stays the same when the user names it anew.
    pub id: String,
    pub name: String,
    /// Whether the user has it turned on. It may still be `unavailable`.
    pub is_enabled: bool,
    /// It comes with AI Leash: it can be turned off, but not deleted. Only the
    /// host says so, and what's `unavailable`; saving ignores both.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub builtin: Option<BuiltinAgent>,
    /// Why it can't be used on this computer, and what to install, for the
    /// user.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unavailable: Option<String>,
    /// Left out with `acp`: a program has settings of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub native_settings: Option<NativeSettings>,
    #[serde(flatten)]
    pub kind: AgentKind,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum AgentKind {
    /// A program that speaks the Agent Client Protocol.
    Acp { launch_command: String },
    /// AI Leash's own agent, with the models of an Ollama server.
    Ollama {
        /// Like `localhost:11434`. Empty: that.
        host: String,
        /// The one that was last used. Threads start with it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
    },
    /// The same, with those of a server that takes OpenAI's requests.
    OpenaiCompatible {
        base_url: String,
        /// The key itself never gets out.
        #[serde(default, skip_serializing_if = "Not::not")]
        #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
        has_api_key: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
    },
}

/// An agent that comes with AI Leash runs through an adapter AI Leash has for
/// it, or with what its vendor has.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct BuiltinAgent {
    /// Its launch command with AI Leash's adapter.
    pub adapter_command: String,
    /// What that is, for the user.
    pub adapter_name: String,
    /// Its launch command without it.
    pub vendor_command: String,
    pub vendor_name: String,
}

/// For AI Leash's own agent.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(default, rename_all = "camelCase")]
pub struct NativeSettings {
    /// How many times the model may answer in one turn, from 1 to 10000.
    pub iteration_limit: u32,
    /// In tokens. Left out, as the next two: up to the server.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_size: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_output_tokens: Option<u32>,
    /// From 0 to 2.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temperature: Option<f64>,
}

impl Default for NativeSettings {
    fn default() -> Self {
        Self {
            iteration_limit: 100,
            context_size: None,
            max_output_tokens: None,
            temperature: None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct SaveAgentParams {
    /// With an id that isn't there yet, it's a new one.
    pub agent: AgentConfig,
    /// Left out: the one it has stays.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_key: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ImportAgentsParams {
    pub agents: Vec<SaveAgentParams>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_agent: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct AgentPrograms {
    pub programs: Vec<AgentProgram>,
    /// Model servers that answer at their default address on this computer.
    /// Left out: none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub servers: Vec<AgentServer>,
}

/// A model server that's running, to add as a provider as it is.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AgentServer {
    /// For the agent it becomes.
    pub id: String,
    pub name: String,
    /// Like `localhost:11434`.
    pub host: String,
}

/// One that's installed, to add as an agent as it is.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AgentProgram {
    /// For the agent it becomes, so it can be told whether it's added.
    pub id: String,
    pub name: String,
    pub launch_command: String,
}
