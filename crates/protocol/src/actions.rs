//! A project's Actions: commands with a name, for the user and for agents to
//! run. They're saved in the checkout, so each has its own.

use crate::checkouts::CheckoutRef;
use crate::terminals::RunStatus;
use serde::{Deserialize, Serialize};
use std::ops::Not;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct Action {
    pub id: String,
    pub name: String,
    pub command: String,
    /// The run that goes on, or else the last one. Left out: there was none
    /// since AI Leash was started.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<ActionRun>,
    /// Of all in this checkout it was run last, maybe before a restart.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_last_run: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct ActionRun {
    /// What it says is in the topic `terminal`. Each run has its own.
    pub terminal_id: String,
    pub status: RunStatus,
    /// Left out while it runs, and when nobody knows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<u32>,
    pub started_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Actions {
    /// In the order they were added.
    pub actions: Vec<Action>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ActionsEvent {
    /// All of them as they are now.
    Changed { actions: Vec<Action> },
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ActionParams {
    pub checkout: CheckoutRef,
    pub action_id: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct CreateActionParams {
    pub checkout: CheckoutRef,
    /// Not empty, nor is the command.
    pub name: String,
    pub command: String,
}

/// What's left out stays as it is.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct UpdateActionParams {
    pub checkout: CheckoutRef,
    pub action_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ActionResult {
    pub action: Action,
}
