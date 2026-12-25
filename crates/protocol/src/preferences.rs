//! The computer's own preferences on the phone: what the `preferences.…`
//! methods (`rpc.rs`) take and give. Reading them takes Read, changing them
//! Read & write. How a screen looks isn't among them: the phone keeps its own.
//!
//! Shapes of their own, under the rules in this crate's `AGENTS.md`.
//! `packages/core/src/remote/preferences.ts` mirrors it.

use crate::compose::PermissionLevel;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreferencesResult {
    /// What a new thread starts with, by its role.
    pub side_threads: ThreadDefaults,
    /// A project's own.
    pub project_threads: ThreadDefaults,
    /// A task's, and any other.
    pub task_threads: ThreadDefaults,
    /// A thread that hits a usage limit goes on by itself once that resets.
    pub auto_resume_on_limit: bool,
    /// What the computer's "Open in IDE" runs.
    pub ide_command: String,
    /// Globs of files whose changes the computer doesn't watch for.
    pub watcher_exclude: Vec<String>,
    /// The first-run setup was finished, or skipped.
    pub onboarding_done: bool,
    /// Only to show: it's chosen on the computer, whatever the phone's access.
    /// Left out by desktops from before a phone was told.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sends: Option<SendsToPhones>,
}

/// What every phone is told besides how the threads are (Settings >
/// Connectivity, "Send to phones").
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendsToPhones {
    pub finished: bool,
    pub failed: bool,
    pub usage_limit: bool,
    /// Permission requests and questions.
    pub prompts: bool,
}

/// An empty one isn't set: then it's as the thread before it, or the agent's
/// own.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadDefaults {
    /// An `Agent::id`.
    #[serde(default)]
    pub agent: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub effort: String,
    /// The agent's own mode.
    #[serde(default)]
    pub mode: String,
    pub permission: PermissionLevel,
}

/// What's left out stays. To `PreferencesResult`, as they are then.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreferencesSetParams {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub side_threads: Option<ThreadDefaultsPatch>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_threads: Option<ThreadDefaultsPatch>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_threads: Option<ThreadDefaultsPatch>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_resume_on_limit: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ide_command: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub watcher_exclude: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub onboarding_done: Option<bool>,
}

/// As `ThreadDefaults`: an empty text takes it away again.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadDefaultsPatch {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission: Option<PermissionLevel>,
}
