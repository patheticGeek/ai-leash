//! Settings > Connectivity: whether phones may connect, and which may. Only for
//! the computer's own window: a phone mustn't let another in, or raise what it
//! may do itself.

use crate::preferences::SendsToPhones;
use crate::remote::AccessLevel;
use serde::{Deserialize, Serialize};
use std::ops::Not;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct Connectivity {
    /// Paired phones may connect, and new ones ask to.
    pub is_enabled: bool,
    /// It's announced on the local network, while `isEnabled`.
    pub is_discoverable: bool,
    pub sends: SendsToPhones,
    /// Empty: `defaultName`.
    pub device_name: String,
    /// The hostname, marked as such in a dev build.
    pub default_name: String,
    /// `ip:port`, while phones can connect. So is the next.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lan_address: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tailscale_address: Option<String>,
    /// Why it isn't listening, or can't be found, though it's on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// Phones waiting to be let in or not, the oldest first.
    pub requests: Vec<PairRequest>,
    pub phones: Vec<PairedPhone>,
}

/// A new phone that asks to be let in.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct PairRequest {
    pub id: String,
    /// What it calls itself.
    pub name: String,
    /// Its IP address.
    pub address: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PairedPhone {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_connected: bool,
    /// Epoch seconds, as the next.
    pub paired_at: i64,
    pub last_seen_at: i64,
    pub access: AccessLevel,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum ConnectivityEvent {
    /// All of it, as it is now.
    Changed { connectivity: Box<Connectivity> },
}

/// What's left out stays.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct UpdateConnectivityParams {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_enabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_discoverable: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sends: Option<SendsPatch>,
}

/// To `SendsToPhones`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct SendsPatch {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finished: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failed: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage_limit: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompts: Option<bool>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AnswerPairRequestParams {
    pub request_id: String,
    pub is_allowed: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PhoneParams {
    pub phone_id: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SetPhoneAccessParams {
    pub phone_id: String,
    pub access: AccessLevel,
}
