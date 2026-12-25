//! The preferences (docs/features/ui-shell.md), in two files. The threads' and
//! agents' are the computer's (`HostPreferences`): the same wherever the threads
//! are used from, so a phone can read and change them too
//! (`remote/preferences.rs`). How a screen looks is each device's own; this
//! computer's window has `DevicePreferences`, a phone keeps its own.
//!
//! Loaded into `AppState` before the webview can call anything (see `lib.rs`),
//! and changed by a partial patch, which is merged, clamped to the supported
//! ranges and written to its file.

use crate::app_context::AppContext;
use crate::paths::AppPaths;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

pub const MIN_FONT_SIZE: f64 = 8.0;
pub const MAX_FONT_SIZE: f64 = 32.0;
pub const MIN_COMPOSER_ROWS: u32 = 3;
pub const MAX_COMPOSER_ROWS: u32 = 12;
pub const MIN_TERMINAL_SCROLLBACK: u32 = 100;
pub const MAX_TERMINAL_SCROLLBACK: u32 = 100_000;
/// The nav panel's quota cards fit two side by side.
pub const MAX_SIDEBAR_USAGE_AGENTS: usize = 2;

/// Every field of both has a serde default, so a file written by an older build
/// (fewer fields) still loads, and later fields can be added without a
/// migration.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct HostPreferences {
    /// The first-run setup dialog was finished or skipped.
    pub onboarding_done: bool,
    /// CLI launcher the title bar's "Open in IDE" button runs.
    pub ide_command: String,
    /// Global model defaults by thread role. An empty value means to use the
    /// selected backend's own default.
    #[serde(alias = "sideChatDefaultBackend")]
    pub side_thread_default_backend: String,
    #[serde(alias = "sideChatDefaultModel")]
    pub side_thread_default_model: String,
    #[serde(alias = "sideChatDefaultAgentMode")]
    pub side_thread_default_agent_mode: String,
    #[serde(alias = "sideChatDefaultEffort")]
    pub side_thread_default_effort: String,
    #[serde(alias = "sideChatDefaultPermission")]
    pub side_thread_default_permission: String,
    #[serde(alias = "projectChatDefaultBackend")]
    pub project_thread_default_backend: String,
    #[serde(alias = "projectChatDefaultModel")]
    pub project_thread_default_model: String,
    #[serde(alias = "projectChatDefaultAgentMode")]
    pub project_thread_default_agent_mode: String,
    #[serde(alias = "projectChatDefaultEffort")]
    pub project_thread_default_effort: String,
    #[serde(alias = "projectChatDefaultPermission")]
    pub project_thread_default_permission: String,
    #[serde(alias = "taskChatDefaultBackend")]
    pub task_thread_default_backend: String,
    #[serde(alias = "taskChatDefaultModel")]
    pub task_thread_default_model: String,
    #[serde(alias = "taskChatDefaultAgentMode")]
    pub task_thread_default_agent_mode: String,
    #[serde(alias = "taskChatDefaultEffort")]
    pub task_thread_default_effort: String,
    #[serde(alias = "taskChatDefaultPermission")]
    pub task_thread_default_permission: String,
    /// Arms a thread's auto-resume as soon as it hits an agent's usage limit,
    /// instead of asking in the banner first (`acp/rate_limit.rs`).
    pub auto_resume_on_limit: bool,
    /// Settings > Files: glob patterns the file-tree watcher ignores (see
    /// `commands::exclude_matcher`). Defaults to VS Code's own
    /// `files.watcherExclude` default (VS Code 1.147).
    pub watcher_exclude: Vec<String>,
}

/// This computer's window's.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct DevicePreferences {
    /// Enter inserts a newline in the composer and Ctrl+Enter sends.
    pub compose_mode: bool,
    /// Most lines the composer grows to before it scrolls.
    pub composer_max_rows: u32,
    /// Maximum width of the transcript column.
    pub transcript_width: String,
    /// Folds a finished turn's thinking/tool calls/intermediate text into
    /// one "Worked for" row above its final reply.
    pub collapse_finished_turns: bool,
    /// Shows the rotating suggestions on a new-thread landing.
    pub show_new_thread_hints: bool,
    /// Gates ACP event capture and the floating devtools icon.
    pub debug_mode_enabled: bool,
    /// Shows project/thread/ACP session ids in the title bar.
    pub debug_show_ids: bool,
    /// CSS `font-family` lists put ahead of the built-in stacks ("" = only
    /// the built-in stack). Sizes are px.
    pub ui_font_family: String,
    pub ui_font_size: f64,
    pub code_font_family: String,
    pub code_font_size: f64,
    /// Where board task threads go in the nav panel's thread list: `"all"` mixed
    /// in by recency, `"top"` grouped above the rest, or `"hide"`.
    #[serde(alias = "sidebarTaskChats")]
    pub sidebar_task_threads: String,
    /// How the nav panel lists threads: `"project"` grouped under their
    /// project, or `"flat"` one list across projects with the boards in
    /// their own section above it.
    pub sidebar_layout: String,
    /// Lines a terminal tab keeps above its screen, also the most it saves
    /// to restore after a restart (`lib/terminalSessions.ts`).
    pub terminal_scrollback_lines: u32,
    /// Settings > Usage: the agents' quota bars at the foot of the nav panel,
    /// above Settings.
    pub show_usage_in_sidebar: bool,
    /// Settings > Usage > Limits' "Show in sidebar": the agents (registry
    /// ids) whose quota card the nav panel shows, at most
    /// `MAX_SIDEBAR_USAGE_AGENTS`. `None` until chosen: the first agents
    /// with a snapshot. An id with no snapshot is ignored by the frontend.
    pub sidebar_usage_agents: Option<Vec<String>>,
    /// Settings > Thread > Notifications (`notifications.rs`): the master
    /// switch, then one per trigger.
    pub notifications_enabled: bool,
    pub notify_on_complete: bool,
    pub notify_on_ask: bool,
    pub notify_on_permission: bool,
    pub notify_on_error: bool,
    /// Plays the system's notification sound.
    pub notification_sound: bool,
    /// Flashes the taskbar/dock icon while an ask or permission waits.
    pub notify_attention: bool,
    /// The sites the Browser tab may load besides this computer's own
    /// servers: hosts, see `browser_sites.rs`. Empty until the user adds one.
    /// This device's, so that no phone can let a site in here.
    pub browser_allowed_sites: Vec<String>,
}

/// VS Code's `files.watcherExclude` default, verbatim (VS Code 1.147).
pub const DEFAULT_WATCHER_EXCLUDE: &[&str] = &[
    ".git/objects/**",
    ".git/subtree-cache/**",
    ".hg/store/**",
    "*/.git/objects/**",
    "*/.git/subtree-cache/**",
    "*/.hg/store/**",
];

pub const SIDEBAR_TASK_THREADS: &[&str] = &["all", "top", "hide"];
pub const SIDEBAR_LAYOUTS: &[&str] = &["project", "flat"];
pub const TRANSCRIPT_WIDTHS: &[&str] = &["sm", "md", "lg", "xl", "full"];

impl Default for HostPreferences {
    fn default() -> Self {
        Self {
            onboarding_done: false,
            ide_command: "code".to_string(),
            side_thread_default_backend: String::new(),
            side_thread_default_model: String::new(),
            side_thread_default_agent_mode: String::new(),
            side_thread_default_effort: String::new(),
            side_thread_default_permission: "ask-first".to_string(),
            project_thread_default_backend: String::new(),
            project_thread_default_model: String::new(),
            project_thread_default_agent_mode: String::new(),
            project_thread_default_effort: String::new(),
            project_thread_default_permission: "ask-first".to_string(),
            task_thread_default_backend: String::new(),
            task_thread_default_model: String::new(),
            task_thread_default_agent_mode: String::new(),
            task_thread_default_effort: String::new(),
            task_thread_default_permission: "ask-first".to_string(),
            auto_resume_on_limit: true,
            watcher_exclude: DEFAULT_WATCHER_EXCLUDE
                .iter()
                .map(|p| p.to_string())
                .collect(),
        }
    }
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
            show_usage_in_sidebar: true,
            sidebar_usage_agents: None,
            notifications_enabled: true,
            notify_on_complete: true,
            notify_on_ask: true,
            notify_on_permission: true,
            notify_on_error: false,
            notification_sound: false,
            notify_attention: true,
            browser_allowed_sites: Vec::new(),
        }
    }
}

impl HostPreferences {
    pub fn default_backend(&self, role: &str) -> &str {
        match role {
            "side" => &self.side_thread_default_backend,
            "project" => &self.project_thread_default_backend,
            _ => &self.task_thread_default_backend,
        }
    }

    /// An ACP agent's own mode (its "permission" picker) for a role.
    pub fn default_agent_mode(&self, role: &str) -> &str {
        match role {
            "side" => &self.side_thread_default_agent_mode,
            "project" => &self.project_thread_default_agent_mode,
            _ => &self.task_thread_default_agent_mode,
        }
    }

    /// Whether the role's model/effort/mode defaults belong to `backend_id`.
    /// A default with no backend chosen applies to whichever backend answers.
    pub fn default_applies_to(&self, role: &str, backend_id: &str) -> bool {
        let configured = self.default_backend(role);
        configured.is_empty() || configured == backend_id
    }

    pub fn default_model(&self, role: &str) -> &str {
        match role {
            "side" => &self.side_thread_default_model,
            "project" => &self.project_thread_default_model,
            _ => &self.task_thread_default_model,
        }
    }

    pub fn default_effort(&self, role: &str) -> &str {
        match role {
            "side" => &self.side_thread_default_effort,
            "project" => &self.project_thread_default_effort,
            _ => &self.task_thread_default_effort,
        }
    }

    pub fn default_permission(&self, role: &str) -> &str {
        match role {
            "side" => &self.side_thread_default_permission,
            "project" => &self.project_thread_default_permission,
            _ => &self.task_thread_default_permission,
        }
    }

    /// Each exclude pattern once and trimmed, and only permissions there are.
    fn sanitized(mut self) -> Self {
        let mut seen = std::collections::HashSet::new();
        self.watcher_exclude = std::mem::take(&mut self.watcher_exclude)
            .into_iter()
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty() && seen.insert(p.clone()))
            .collect();
        for permission in [
            &mut self.side_thread_default_permission,
            &mut self.project_thread_default_permission,
            &mut self.task_thread_default_permission,
        ] {
            // Ask/Bypass, before the three levels (`tools::PermissionLevel`).
            *permission = match permission.as_str() {
                "bypass" => "full-access",
                p if crate::tools::PermissionLevel::parse(p).is_some() => p,
                _ => "ask-first",
            }
            .to_string();
        }
        self
    }

    fn merged(&self, patch: serde_json::Value) -> Result<Self, String> {
        merge(self, patch).map(Self::sanitized)
    }
}

impl DevicePreferences {
    /// Clamps every bounded field into range; a non-finite size falls back
    /// to its default rather than propagating NaN into CSS.
    fn sanitized(mut self) -> Self {
        let defaults = Self::default();
        let size = |value: f64, fallback: f64| {
            if value.is_finite() {
                value.clamp(MIN_FONT_SIZE, MAX_FONT_SIZE)
            } else {
                fallback
            }
        };
        self.ui_font_size = size(self.ui_font_size, defaults.ui_font_size);
        self.code_font_size = size(self.code_font_size, defaults.code_font_size);
        self.composer_max_rows = self
            .composer_max_rows
            .clamp(MIN_COMPOSER_ROWS, MAX_COMPOSER_ROWS);
        self.terminal_scrollback_lines = self
            .terminal_scrollback_lines
            .clamp(MIN_TERMINAL_SCROLLBACK, MAX_TERMINAL_SCROLLBACK);
        if !SIDEBAR_TASK_THREADS.contains(&self.sidebar_task_threads.as_str()) {
            self.sidebar_task_threads = defaults.sidebar_task_threads;
        }
        if !SIDEBAR_LAYOUTS.contains(&self.sidebar_layout.as_str()) {
            self.sidebar_layout = defaults.sidebar_layout;
        }
        // An unknown width, or the old "default" (800 px, which is SM now),
        // falls back to the default, MD.
        if !TRANSCRIPT_WIDTHS.contains(&self.transcript_width.as_str()) {
            self.transcript_width = defaults.transcript_width;
        }
        // Each agent once, at most the cap.
        if let Some(agents) = self.sidebar_usage_agents.take() {
            let mut seen = std::collections::HashSet::new();
            self.sidebar_usage_agents = Some(
                agents
                    .into_iter()
                    .filter(|id| !id.is_empty() && seen.insert(id.clone()))
                    .take(MAX_SIDEBAR_USAGE_AGENTS)
                    .collect(),
            );
        }
        self.browser_allowed_sites =
            crate::browser_sites::normalize_list(std::mem::take(&mut self.browser_allowed_sites));
        self
    }

    fn merged(&self, patch: serde_json::Value) -> Result<Self, String> {
        merge(self, patch).map(Self::sanitized)
    }
}

/// Merges the keys present in `patch` (an object of camelCase fields) over
/// `current`. Unknown keys are ignored; a value of the wrong type rejects the
/// whole patch so a bad write can't half-apply.
fn merge<T: Serialize + DeserializeOwned>(
    current: &T,
    patch: serde_json::Value,
) -> Result<T, String> {
    let serde_json::Value::Object(patch) = patch else {
        return Err("preferences patch must be an object".to_string());
    };
    let mut merged = serde_json::to_value(current).map_err(|e| e.to_string())?;
    if let serde_json::Value::Object(map) = &mut merged {
        map.extend(patch);
    }
    serde_json::from_value(merged).map_err(|e| e.to_string())
}

fn host_path(paths: &AppPaths) -> PathBuf {
    paths.versioned_file("preferences", "json")
}

fn device_path(paths: &AppPaths) -> PathBuf {
    paths.versioned_file("device-preferences", "json")
}

/// `None` with no file yet, or one that doesn't parse.
fn load<T: DeserializeOwned>(path: PathBuf) -> Option<T> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

fn save<T: Serialize>(path: PathBuf, preferences: &T) -> Result<(), String> {
    let json = serde_json::to_string_pretty(preferences).map_err(|e| e.to_string())?;
    std::fs::write(path, json).map_err(|e| e.to_string())
}

/// Defaults on any read/parse failure (no file yet on a first launch, a
/// corrupt file) — same idiom as `actions::load_actions`.
///
/// Up to 0.2 one file had them all. The window's are copied out of it the first
/// time; they go from the old file when that's next saved.
pub fn load_from_disk(paths: &AppPaths) -> (HostPreferences, DevicePreferences) {
    let host: Option<HostPreferences> = load(host_path(paths));
    let device = if device_path(paths).exists() {
        load(device_path(paths))
    } else {
        let from_the_one_file: Option<DevicePreferences> = load(host_path(paths));
        if let Some(device) = &from_the_one_file {
            // Failing, it's copied again at the next start.
            let _ = save(device_path(paths), device);
        }
        from_the_one_file
    };
    (
        host.unwrap_or_default().sanitized(),
        device.unwrap_or_default().sanitized(),
    )
}

/// Merges `patch` into the host's preferences and saves them, and says whether
/// that changed `watcher_exclude`. A pattern there that isn't a valid glob
/// refuses the whole patch, naming it.
fn update_host(
    ctx: &AppContext,
    patch: serde_json::Value,
) -> Result<(HostPreferences, bool), String> {
    let mut current = ctx.state.preferences.lock().unwrap();
    let next = current.merged(patch)?;
    for pattern in &next.watcher_exclude {
        crate::commands::exclude_glob(pattern)
            .map_err(|e| format!("{pattern} isn't a valid glob pattern: {e}"))?;
    }
    save(host_path(&ctx.paths), &next)?;
    let exclude_changed = current.watcher_exclude != next.watcher_exclude;
    *current = next.clone();
    Ok((next, exclude_changed))
}

pub fn get_host_preferences(ctx: &AppContext) -> HostPreferences {
    ctx.state.preferences.lock().unwrap().clone()
}

/// Applies a partial update and returns the full, clamped result so the
/// caller's cache can't drift from what was actually stored. The window is told
/// (`preferences://changed`), since a phone may have asked for it. A changed
/// `watcherExclude` rebuilds the file-tree watcher.
pub fn set_host_preferences(
    ctx: &AppContext,
    patch: serde_json::Value,
) -> Result<HostPreferences, String> {
    let (preferences, exclude_changed) = update_host(ctx, patch)?;
    let _ = ctx.emit("preferences://changed", &preferences);
    if exclude_changed {
        crate::commands::restart_fs_watcher(ctx);
    }
    Ok(preferences)
}

pub fn get_device_preferences(ctx: &AppContext) -> DevicePreferences {
    ctx.state.device_preferences.lock().unwrap().clone()
}

/// As `set_host_preferences`, for this window's own.
pub fn set_device_preferences(
    ctx: &AppContext,
    patch: serde_json::Value,
) -> Result<DevicePreferences, String> {
    let mut current = ctx.state.device_preferences.lock().unwrap();
    let next = current.merged(patch)?;
    save(device_path(&ctx.paths), &next)?;
    *current = next.clone();
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use serde_json::json;

    #[test]
    fn each_side_is_saved_in_its_own_file_and_loads_again() {
        let t = test_context();
        let paths = &t.ctx.paths;
        load_from_disk(paths);
        assert!(!host_path(paths).exists() && !device_path(paths).exists());

        let (host, exclude_changed) = update_host(&t.ctx, json!({ "ideCommand": "zed" })).unwrap();
        assert!(!exclude_changed);
        let device = set_device_preferences(&t.ctx, json!({ "composeMode": true })).unwrap();
        assert_eq!(get_host_preferences(&t.ctx), host);
        assert_eq!(get_device_preferences(&t.ctx), device);
        assert_eq!(host.ide_command, "zed");
        assert!(device.compose_mode);
        assert_eq!(load_from_disk(paths), (host, device));

        let saved = |path| std::fs::read_to_string(path).unwrap();
        assert!(!saved(host_path(paths)).contains("composeMode"));
        assert!(!saved(device_path(paths)).contains("ideCommand"));
    }

    /// Every preference there was when one file had them all, none at its
    /// default.
    #[test]
    fn the_one_file_there_was_is_split_with_every_value_kept() {
        let mut old = json!({
            "composeMode": true, "composerMaxRows": 9, "transcriptWidth": "xl",
            "collapseFinishedTurns": false, "showNewThreadHints": false,
            "onboardingDone": true, "ideCommand": "zed", "debugModeEnabled": true,
            "debugShowIds": true, "uiFontFamily": "Inter", "uiFontSize": 15.0,
            "codeFontFamily": "Hack", "codeFontSize": 13.0, "sidebarTaskThreads": "top",
            "sidebarLayout": "flat", "terminalScrollbackLines": 900,
            "autoResumeOnLimit": false, "showUsageInSidebar": false,
            "sidebarUsageAgents": ["claude"], "watcherExclude": ["**/dist"],
            "notificationsEnabled": false, "notifyOnComplete": false, "notifyOnAsk": false,
            "notifyOnPermission": false, "notifyOnError": true, "notificationSound": true,
            "notifyAttention": false, "browserAllowedSites": ["docs.rs"],
        });
        for role in ["side", "project", "task"] {
            for (what, value) in [
                ("Backend", "claude"),
                ("Model", "opus"),
                ("AgentMode", "plan"),
                ("Effort", "high"),
                ("Permission", "full-access"),
            ] {
                old[format!("{role}ThreadDefault{what}")] = json!(value);
            }
        }
        let t = test_context();
        let paths = &t.ctx.paths;
        std::fs::write(host_path(paths), old.to_string()).unwrap();

        let (host, device) = load_from_disk(paths);
        let sides = [
            (json!(host), json!(HostPreferences::default())),
            (json!(device), json!(DevicePreferences::default())),
        ];
        let mut kept = serde_json::Map::new();
        for (now, defaults) in sides {
            for (key, value) in now.as_object().unwrap() {
                assert_ne!(*value, defaults[key], "{key} is at its default");
                assert!(kept.insert(key.clone(), value.clone()).is_none(), "{key}");
            }
        }
        assert_eq!(serde_json::Value::Object(kept), old);
        assert_eq!(load_from_disk(paths), (host.clone(), device.clone()));

        // Once: from here on each file has its own.
        std::fs::write(host_path(paths), r#"{ "composeMode": false }"#).unwrap();
        assert_eq!(load_from_disk(paths).1, device);
    }

    #[test]
    fn a_file_that_does_not_parse_is_left_alone() {
        let t = test_context();
        std::fs::write(host_path(&t.ctx.paths), "{ \"ideCommand\": ").unwrap();
        assert_eq!(load_from_disk(&t.ctx.paths), Default::default());
        assert!(!device_path(&t.ctx.paths).exists());
    }

    #[test]
    fn an_invalid_exclude_pattern_refuses_the_whole_patch() {
        let t = test_context();
        let patch = json!({ "ideCommand": "zed", "watcherExclude": ["a[" ] });
        let error = update_host(&t.ctx, patch).unwrap_err();
        assert!(error.starts_with("a[ isn't a valid glob"), "{error}");
        assert_eq!(get_host_preferences(&t.ctx), HostPreferences::default());
        assert!(!host_path(&t.ctx.paths).exists());

        let patch = json!({ "watcherExclude": ["**/dist"] });
        assert!(update_host(&t.ctx, patch).unwrap().1);
    }

    #[test]
    fn a_patch_only_changes_the_keys_it_names() {
        let current = DevicePreferences {
            composer_max_rows: 8,
            ..Default::default()
        };
        let next = current.merged(json!({ "composeMode": true })).unwrap();
        assert!(next.compose_mode);
        assert_eq!(next.composer_max_rows, 8);
    }

    #[test]
    fn new_thread_hints_default_on_and_can_be_turned_off() {
        assert!(DevicePreferences::default().show_new_thread_hints);
        let next = DevicePreferences::default()
            .merged(json!({ "showNewThreadHints": false }))
            .unwrap();
        assert!(!next.show_new_thread_hints);
    }

    #[test]
    fn out_of_range_values_are_clamped() {
        let next = DevicePreferences::default()
            .merged(json!({ "uiFontSize": 500, "codeFontSize": 1, "composerMaxRows": 99 }))
            .unwrap();
        assert_eq!(next.ui_font_size, MAX_FONT_SIZE);
        assert_eq!(next.code_font_size, MIN_FONT_SIZE);
        assert_eq!(next.composer_max_rows, MAX_COMPOSER_ROWS);
    }

    #[test]
    fn browser_sites_start_empty_and_are_normalised() {
        assert!(DevicePreferences::default()
            .browser_allowed_sites
            .is_empty());
        let next = DevicePreferences::default()
            .merged(json!({ "browserAllowedSites": [
                "Example.com", "*", "*.com", "https://a.com", "*.docs.rs", "example.com."
            ] }))
            .unwrap();
        assert_eq!(next.browser_allowed_sites, ["*.docs.rs", "example.com"]);
        let hand_edited: DevicePreferences =
            serde_json::from_str(r#"{"browserAllowedSites": ["*", "B.com"]}"#).unwrap();
        assert_eq!(hand_edited.sanitized().browser_allowed_sites, ["b.com"]);
    }

    #[test]
    fn sidebar_usage_agents_are_unchosen_then_at_most_two() {
        assert_eq!(DevicePreferences::default().sidebar_usage_agents, None);
        let p = DevicePreferences::default()
            .merged(json!({ "sidebarUsageAgents": ["a", "", "a", "b", "c"] }))
            .unwrap();
        assert_eq!(
            p.sidebar_usage_agents,
            Some(vec!["a".to_string(), "b".to_string()])
        );
        let none = p.merged(json!({ "sidebarUsageAgents": [] })).unwrap();
        assert_eq!(none.sidebar_usage_agents, Some(Vec::new()));
    }

    #[test]
    fn an_unknown_sidebar_option_falls_back_to_its_default() {
        let next = DevicePreferences::default()
            .merged(json!({ "sidebarLayout": "tree", "sidebarTaskThreads": "nope" }))
            .unwrap();
        assert_eq!(next.sidebar_layout, "project");
        assert_eq!(next.sidebar_task_threads, "all");
        let flat = DevicePreferences::default()
            .merged(json!({ "sidebarLayout": "flat" }))
            .unwrap();
        assert_eq!(flat.sidebar_layout, "flat");
    }

    #[test]
    fn a_file_with_the_old_chat_names_still_loads() {
        let json = r#"{"sidebarTaskChats": "top", "sideChatDefaultModel": "side",
            "projectChatDefaultEffort": "high", "taskChatDefaultPermission": "full-access"}"#;
        let device: DevicePreferences = serde_json::from_str(json).unwrap();
        assert_eq!(device.sidebar_task_threads, "top");
        let old_file: HostPreferences = serde_json::from_str(json).unwrap();
        assert_eq!(old_file.side_thread_default_model, "side");
        assert_eq!(old_file.project_thread_default_effort, "high");
        assert_eq!(old_file.task_thread_default_permission, "full-access");
        let saved = serde_json::to_value(&old_file).unwrap();
        assert_eq!(saved["sideThreadDefaultModel"], "side");
        assert!(saved.get("sideChatDefaultModel").is_none());
    }

    #[test]
    fn transcript_width_defaults_and_round_trips_supported_choices() {
        let old_file: DevicePreferences = serde_json::from_str("{}").unwrap();
        assert_eq!(old_file.transcript_width, "md");
        for width in TRANSCRIPT_WIDTHS {
            let next = old_file
                .merged(json!({ "transcriptWidth": width }))
                .unwrap();
            let saved = serde_json::to_string(&next).unwrap();
            let restored: DevicePreferences = serde_json::from_str(&saved).unwrap();
            assert_eq!(restored.transcript_width, *width);
        }
        let invalid = old_file
            .merged(json!({ "transcriptWidth": "extra" }))
            .unwrap();
        assert_eq!(invalid.transcript_width, "md");
        let old_default = old_file
            .merged(json!({ "transcriptWidth": "default" }))
            .unwrap();
        assert_eq!(old_default.transcript_width, "md");
        assert!(old_file.merged(json!({ "transcriptWidth": 1024 })).is_err());
    }

    #[test]
    fn a_wrongly_typed_value_rejects_the_whole_patch() {
        let current = DevicePreferences::default();
        assert!(current
            .merged(json!({ "composeMode": "yes", "debugShowIds": true }))
            .is_err());
        assert!(current.merged(json!("nope")).is_err());
    }

    #[test]
    fn unknown_keys_are_ignored_and_missing_fields_default() {
        let next = HostPreferences::default()
            .merged(json!({ "somethingNew": 1 }))
            .unwrap();
        assert_eq!(next, HostPreferences::default());
        let old_file: HostPreferences = serde_json::from_str(r#"{"onboardingDone":true}"#).unwrap();
        assert!(old_file.onboarding_done);
        assert_eq!(old_file.ide_command, "code");
    }

    #[test]
    fn default_models_are_global_and_role_specific() {
        let preferences = HostPreferences::default()
            .merged(json!({
                "sideThreadDefaultBackend": "b1",
                "sideThreadDefaultModel": "side",
                "projectThreadDefaultModel": "project",
                "taskThreadDefaultModel": "task"
            }))
            .unwrap();
        assert_eq!(preferences.default_model("side"), "side");
        assert_eq!(preferences.default_model("project"), "project");
        assert_eq!(preferences.default_model("task"), "task");
        assert!(preferences.default_applies_to("side", "b1"));
        assert!(!preferences.default_applies_to("side", "b2"));
        assert!(preferences.default_applies_to("task", "b2"));
        assert!(preferences.auto_resume_on_limit);
        assert!(
            !HostPreferences::default()
                .merged(json!({ "autoResumeOnLimit": false }))
                .unwrap()
                .auto_resume_on_limit
        );
    }
}
