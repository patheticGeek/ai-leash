//! What runs in a terminal: the user's shells, what agents leave running in the
//! background, and Actions. Each has an id, and what it says, typing into it
//! and its size go by that, whichever it is.

use crate::checkouts::CheckoutRef;
use serde::{Deserialize, Serialize};
use std::ops::Not;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum RunStatus {
    Running,
    /// It ended by itself. The exit code says how.
    Exited,
    /// Somebody stopped it.
    Stopped,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TerminalParams {
    pub terminal_id: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct FollowTerminalParams {
    pub terminal_id: String,
    /// What the client has of it already: a shell's `screen` is left out when
    /// what it said since is all it lacks.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub have: Option<TerminalHeld>,
}

/// Where a client is in what a terminal says.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TerminalHeld {
    /// `TerminalInfo.run_id` of what it follows.
    pub run_id: String,
    /// `TerminalOutput.offset` just past the last byte it has.
    pub offset: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct TerminalState {
    pub info: TerminalInfo,
    /// What was in a shell's terminal before AI Leash was last started, to show
    /// before the rest.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub earlier: Option<EarlierScreen>,
    /// The last of what it said. Empty beside a `screen`, where `offset` is how
    /// many bytes that shows.
    pub output: TerminalOutput,
    /// A shell's: all it shows, with its scrollback, as escape sequences for a
    /// terminal of `info.cols` by `info.rows`. To be written into an empty one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub screen: Option<String>,
}

/// How a terminal is, all of it each time.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct TerminalInfo {
    /// What was started in it. Left out: a shell, for the user to type in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    /// A shell's, as last saved (`terminals.set_title`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub status: RunStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<u32>,
    /// Another than before: something was started in it anew, which has said
    /// nothing yet of what a client has.
    pub run_id: String,
    pub started_at: i64,
    /// Its size, as whoever set it last has it.
    pub cols: u16,
    pub rows: u16,
    /// Something the shell started runs in it now.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_busy: bool,
    /// The command line of that, where the system tells.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub program: Option<String>,
    /// The folder the shell is in, with `~` for the home folder. As above.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    /// A shell's, as the user named it (`terminals.set_name`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// A shell's: the N of "Terminal N", among its checkout's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub number: Option<u32>,
    /// The title a program in a shell set (OSC 0 or 2), if one did.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub osc: Option<String>,
    /// The `viewer` whose size it has: that of whoever typed in it or opened it
    /// last.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sized_by: Option<String>,
}

/// Which shells.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct TerminalsParams {
    /// Those started in this checkout's folder. Left out: all there are.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checkout: Option<CheckoutRef>,
}

/// One of the user's shells, whoever opened it. It runs, or ran and can be
/// started again below what it showed.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct TerminalEntry {
    pub terminal_id: String,
    /// The thread it goes away with.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    /// The name of the phone it was opened on. Left out: the computer's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opened_on: Option<String>,
    /// The rest is as in `TerminalInfo`, and `title` as last saved.
    pub status: RunStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub number: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub osc: Option<String>,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_busy: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub program: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct TerminalList {
    /// The first opened first.
    pub terminals: Vec<TerminalEntry>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TerminalListEvent {
    /// All of them as they are now.
    Changed { terminals: Vec<TerminalEntry> },
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct SetTerminalNameParams {
    pub terminal_id: String,
    /// Left out or empty: none, so it's titled by itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct EarlierScreen {
    /// Lines with their colours, for a terminal of any size.
    pub text: String,
    /// When the shell they're from ended.
    pub ended_at: i64,
    /// Lines from before these are left out.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_cut: bool,
}

/// A piece of what a terminal said.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct TerminalOutput {
    /// How many bytes it had said before these. More than a client has: what's
    /// between was too much to keep. Fewer: it has the first of these already.
    pub offset: u64,
    /// The bytes as they came, in base64. They can end within a character.
    #[serde(with = "crate::bytes")]
    #[cfg_attr(test, ts(type = "string"))]
    pub data: Vec<u8>,
}

impl TerminalOutput {
    /// What comes after the last of these.
    pub fn end(&self) -> u64 {
        self.offset + self.data.len() as u64
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TerminalEvent {
    /// It said more.
    Output {
        output: TerminalOutput,
    },
    Info {
        info: TerminalInfo,
    },
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct StartTerminalParams {
    /// The client's own, a new UUID for a new one. One whose shell still runs
    /// goes on, and is only sized.
    pub terminal_id: String,
    /// The thread it goes away with. Left out: none, or one that isn't made
    /// yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    /// Where the shell starts.
    pub checkout: CheckoutRef,
    pub cols: u16,
    pub rows: u16,
    /// Typed at the first prompt of a new one. One that was there before has
    /// had it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<String>,
    /// The client's own name for itself (`TerminalInfo.sized_by`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub viewer: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct StartTerminalResult {
    /// Its shell ran already.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub is_resumed: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WriteTerminalParams {
    pub terminal_id: String,
    /// As the keys were typed. Wait for the answer before what's typed next, or
    /// that may come first.
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ResizeTerminalParams {
    pub terminal_id: String,
    pub cols: u16,
    pub rows: u16,
    /// The client's own name for itself (`TerminalInfo.sized_by`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub viewer: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SetTerminalTitleParams {
    pub terminal_id: String,
    pub title: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SaveScreenParams {
    pub terminal_id: String,
    /// `EarlierScreen.text` after a restart.
    pub text: String,
    /// The window was loaded anew, and the beginning of what the shell said was
    /// gone by then, so that `text` may lack what was saved before: the lines
    /// since, which go below that.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub rest: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct KeepTerminalsParams {
    pub terminal_ids: Vec<String>,
}

/// What an agent left running, or ran, in the background.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct BackgroundTerminal {
    /// Its terminal's.
    pub id: String,
    /// The thread that started it, which can be a sub-agent's.
    pub thread_id: String,
    pub command: String,
    /// What the agent calls it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// The folder it was started in.
    pub cwd: String,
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
pub struct BackgroundTerminals {
    /// The latest first. Those that ended stay until there are too many.
    pub terminals: Vec<BackgroundTerminal>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum BackgroundTerminalsEvent {
    /// All of them as they are now.
    Changed { terminals: Vec<BackgroundTerminal> },
    #[serde(other)]
    Unknown,
}
