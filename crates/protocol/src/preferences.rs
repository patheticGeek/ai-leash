//! What the user set in the settings. What's about the threads and their
//! agents is the computer's (`HostPreferences`): the same wherever they're used
//! from. How a screen looks and behaves is each device's own: a phone keeps
//! that itself, and the desktop's window has `DevicePreferences`.

use crate::threads::{Permission, ThreadPick};
use serde::{Deserialize, Serialize};
use std::ops::Not;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct HostPreferences {
    /// What a new side thread starts with. Without an agent the rest goes with
    /// whichever answers. Without a permission level it asks first.
    pub side_threads: ThreadPick,
    /// The same, for a project's own thread.
    pub project_threads: ThreadPick,
    /// The same, for a task's thread and any other.
    pub task_threads: ThreadPick,
    /// A thread that hits a usage limit goes on by itself once that resets.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub auto_resume_on_limit: bool,
    /// What becomes of a worktree that wasn't made for the thread that works
    /// there, once that's marked as done. Left out by an older computer, where
    /// it stays.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub picked_worktrees: Option<PickedWorktrees>,
    /// What the computer's "Open in IDE" runs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ide_command: Option<String>,
    /// Globs of files whose changes the computer doesn't watch for.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<String>>"))]
    pub watcher_exclude: Vec<String>,
    /// The first-run setup was finished, or skipped.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub onboarding_done: bool,
    /// Only to show: it's chosen on the computer, whatever a phone's access.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sends: Option<SendsToPhones>,
    /// The Sanrio character the app is themed as, like `kuromi`, on every
    /// device, and that the agents are told of. None without one, or from an
    /// older computer. One a client doesn't know it shows as none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum PickedWorktrees {
    /// The user says so each time.
    Ask,
    Remove,
    Keep,
    #[serde(other)]
    Unknown,
}

/// What phones are told besides how the threads are (Settings > Connectivity,
/// "Send to phones").
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SendsToPhones {
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub finished: bool,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub failed: bool,
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub usage_limit: bool,
    /// Permission requests and questions.
    #[serde(default, skip_serializing_if = "Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub prompts: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum PreferencesEvent {
    /// All of them, as they are now.
    Changed { preferences: Box<HostPreferences> },
    #[serde(other)]
    Unknown,
}

/// What's left out stays.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct UpdatePreferencesParams {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub side_threads: Option<ThreadPickPatch>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_threads: Option<ThreadPickPatch>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_threads: Option<ThreadPickPatch>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_resume_on_limit: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub picked_worktrees: Option<PickedWorktrees>,
    /// Kept as it's typed. Blank: none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ide_command: Option<String>,
    /// All of them. One that's no glob refuses the whole change.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub watcher_exclude: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub onboarding_done: Option<bool>,
    /// A character's id, or `none`. One the computer doesn't know refuses the
    /// whole change.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character: Option<String>,
}

/// To a `ThreadPick`: `null` takes away what's there. With another agent, so does
/// leaving out the model, effort or mode, as in `threads.pick`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ThreadPickPatch {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::patch"
    )]
    #[cfg_attr(test, ts(optional, type = "string | null"))]
    pub agent: Option<Option<String>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::patch"
    )]
    #[cfg_attr(test, ts(optional, type = "string | null"))]
    pub model: Option<Option<String>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::patch"
    )]
    #[cfg_attr(test, ts(optional, type = "string | null"))]
    pub effort: Option<Option<String>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::patch"
    )]
    #[cfg_attr(test, ts(optional, type = "string | null"))]
    pub mode: Option<Option<String>>,
    /// There's always one: "ask first" is what it is without.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub permission: Option<Permission>,
}

/// How the desktop's window looks and behaves, and this computer's
/// notifications. Only the window has them, so they may change as they like;
/// an older version's file has fewer of them.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", default)]
pub struct DevicePreferences {
    /// Enter inserts a newline in the composer and Ctrl+Enter sends.
    pub compose_mode: bool,
    /// Most lines the composer grows to before it scrolls.
    pub composer_max_rows: u32,
    /// Maximum width of the transcript column.
    #[cfg_attr(test, ts(type = "\"sm\" | \"md\" | \"lg\" | \"xl\" | \"full\""))]
    pub transcript_width: String,
    /// Folds a finished turn's thinking, tool calls and intermediate text into
    /// one "Worked for" row above its final reply.
    pub collapse_finished_turns: bool,
    /// Shows the rotating suggestions on a new thread's page.
    pub show_new_thread_hints: bool,
    /// Captures what the agents are told and say, and shows the floating
    /// devtools icon.
    pub debug_mode_enabled: bool,
    /// Shows project, thread and ACP session ids in the title bar.
    pub debug_show_ids: bool,
    /// CSS `font-family` lists put ahead of the built-in stacks; empty: only
    /// the built-in stack. Sizes are px.
    pub ui_font_family: String,
    pub ui_font_size: f64,
    pub code_font_family: String,
    pub code_font_size: f64,
    /// Where board task threads go in the nav panel's thread list: mixed in by
    /// recency, grouped above the rest, or nowhere.
    #[serde(alias = "sidebarTaskChats")]
    #[cfg_attr(test, ts(type = "\"all\" | \"top\" | \"hide\""))]
    pub sidebar_task_threads: String,
    /// Threads grouped under their project, or one list across projects with
    /// the boards in their own section above it.
    #[cfg_attr(test, ts(type = "\"project\" | \"flat\""))]
    pub sidebar_layout: String,
    /// Lines a terminal keeps above its screen, also the most it saves to show
    /// again after a restart.
    pub terminal_scrollback_lines: u32,
    /// How an `.html` file opens: as its page, or as its source in the editor.
    #[cfg_attr(test, ts(type = "\"preview\" | \"source\""))]
    pub html_opens_as: String,
    /// The order a project's board is in until another is picked there.
    #[cfg_attr(
        test,
        ts(
            type = "\"manual\" | \"created-desc\" | \"created-asc\" | \"updated-desc\" | \"updated-asc\""
        )
    )]
    pub board_sort: String,
    /// Shows the names of the board's tools beside their icons.
    pub board_tool_names: bool,
    /// The agents' quota bars at the foot of the nav panel.
    pub show_usage_in_sidebar: bool,
    /// The agents (ids) whose quota card the nav panel shows, at most two.
    /// `null` until chosen: the first two that have any.
    pub sidebar_usage_agents: Option<Vec<String>>,
    /// The master switch, then one for each thing "Send to phones" has too.
    pub notifications_enabled: bool,
    pub notify_on_complete: bool,
    pub notify_on_failed: bool,
    pub notify_on_usage_limit: bool,
    /// Questions and permission requests.
    pub notify_on_prompts: bool,
    /// Plays the system's notification sound.
    pub notification_sound: bool,
    /// Flashes the taskbar or dock icon while an ask or permission waits.
    pub notify_attention: bool,
    /// The sites the Browser tab may load besides this computer's own servers:
    /// hosts, `*.` in front for every subdomain too. This device's, so that no
    /// phone can let a site in here.
    pub browser_allowed_sites: Vec<String>,
    /// The browser the Browser tab runs its pages in: a path, or a name on
    /// `PATH`. Empty: the first one found. This device's, so that no phone can
    /// have a program started here.
    pub browser_program: String,
}

impl Default for DevicePreferences {
    fn default() -> Self {
        Self {
            compose_mode: false,
            composer_max_rows: 6,
            transcript_width: "md".to_string(),
            collapse_finished_turns: true,
            show_new_thread_hints: true,
            debug_mode_enabled: false,
            debug_show_ids: false,
            ui_font_family: String::new(),
            ui_font_size: 14.0,
            code_font_family: String::new(),
            code_font_size: 12.0,
            sidebar_task_threads: "all".to_string(),
            sidebar_layout: "project".to_string(),
            terminal_scrollback_lines: 5000,
            html_opens_as: "preview".to_string(),
            board_sort: "created-desc".to_string(),
            board_tool_names: true,
            show_usage_in_sidebar: true,
            sidebar_usage_agents: None,
            notifications_enabled: true,
            notify_on_complete: true,
            notify_on_failed: true,
            notify_on_usage_limit: true,
            notify_on_prompts: true,
            notification_sound: false,
            notify_attention: true,
            browser_allowed_sites: Vec::new(),
            browser_program: String::new(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum DevicePreferencesEvent {
    /// All of them, as they are now.
    Changed { preferences: Box<DevicePreferences> },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UpdateDevicePreferencesParams {
    /// What's left out stays. One that's of the wrong type refuses the whole
    /// change.
    #[cfg_attr(test, ts(type = "Partial<DevicePreferences>"))]
    pub changes: serde_json::Map<String, serde_json::Value>,
}
