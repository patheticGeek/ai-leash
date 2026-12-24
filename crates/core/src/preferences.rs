//! Settings > Preferences, owned here rather than in the webview's
//! localStorage. Persisted as one JSON file (`AppPaths::versioned_file`), loaded
//! into `AppState.preferences` before the webview can call anything (see
//! `lib.rs`), and changed only through `set_preferences`, which merges a
//! partial patch, clamps to the supported ranges, and writes the file.

use crate::app_context::AppContext;
use crate::paths::AppPaths;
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

/// Every field has a serde default, so a file written by an older build
/// (fewer fields) still loads, and later fields can be added without a
/// migration.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Preferences {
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
    /// The first-run setup dialog was finished or skipped.
    pub onboarding_done: bool,
    /// CLI launcher the title bar's "Open in IDE" button runs.
    pub ide_command: String,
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
    /// Settings > Usage: the agents' quota bars at the foot of the nav panel,
    /// above Settings.
    pub show_usage_in_sidebar: bool,
    /// Settings > Usage > Limits' "Show in sidebar": the agents (registry
    /// ids) whose quota card the nav panel shows, at most
    /// `MAX_SIDEBAR_USAGE_AGENTS`. `None` until chosen: the first agents
    /// with a snapshot. An id with no snapshot is ignored by the frontend.
    pub sidebar_usage_agents: Option<Vec<String>>,
    /// Settings > Files: glob patterns the file-tree watcher ignores (see
    /// `commands::exclude_matcher`). Defaults to VS Code's own
    /// `files.watcherExclude` default (VS Code 1.147).
    pub watcher_exclude: Vec<String>,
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

impl Default for Preferences {
    fn default() -> Self {
        Self {
            compose_mode: false,
            composer_max_rows: 6,
            transcript_width: "md".to_string(),
            collapse_finished_turns: true,
            show_new_thread_hints: true,
            onboarding_done: false,
            ide_command: "code".to_string(),
            debug_mode_enabled: false,
            debug_show_ids: false,
            ui_font_family: String::new(),
            ui_font_size: 14.0,
            code_font_family: String::new(),
            code_font_size: 12.0,
            sidebar_task_threads: "all".to_string(),
            sidebar_layout: "project".to_string(),
            terminal_scrollback_lines: 5000,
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
            show_usage_in_sidebar: true,
            sidebar_usage_agents: None,
            watcher_exclude: DEFAULT_WATCHER_EXCLUDE
                .iter()
                .map(|p| p.to_string())
                .collect(),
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

impl Preferences {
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
        // Trimmed, blank lines dropped, each pattern once.
        let mut seen = std::collections::HashSet::new();
        self.watcher_exclude = std::mem::take(&mut self.watcher_exclude)
            .into_iter()
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty() && seen.insert(p.clone()))
            .collect();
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

    /// Merges the keys present in `patch` (an object of camelCase fields)
    /// over `self`. Unknown keys are ignored; a value of the wrong type
    /// rejects the whole patch so a bad write can't half-apply.
    fn merged(&self, patch: serde_json::Value) -> Result<Self, String> {
        let serde_json::Value::Object(patch) = patch else {
            return Err("preferences patch must be an object".to_string());
        };
        let mut current = serde_json::to_value(self).map_err(|e| e.to_string())?;
        if let serde_json::Value::Object(map) = &mut current {
            map.extend(patch);
        }
        let merged: Self = serde_json::from_value(current).map_err(|e| e.to_string())?;
        Ok(merged.sanitized())
    }
}

fn preferences_path(paths: &AppPaths) -> PathBuf {
    paths.versioned_file("preferences", "json")
}

/// `Default` on any read/parse failure (no file yet on a first launch, a
/// corrupt file) — same idiom as `actions::load_actions`.
pub fn load_preferences_from_disk(paths: &AppPaths) -> Preferences {
    std::fs::read_to_string(preferences_path(paths))
        .ok()
        .and_then(|s| serde_json::from_str::<Preferences>(&s).ok())
        .map(Preferences::sanitized)
        .unwrap_or_default()
}

fn save_preferences_to_disk(paths: &AppPaths, preferences: &Preferences) -> Result<(), String> {
    let json = serde_json::to_string_pretty(preferences).map_err(|e| e.to_string())?;
    std::fs::write(preferences_path(paths), json).map_err(|e| e.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreferencesSnapshot {
    pub preferences: Preferences,
    /// Whether a preferences file exists yet. False on a first launch of
    /// this build, which is when the frontend copies over any values it
    /// still has in localStorage from before preferences moved here.
    pub persisted: bool,
}

fn snapshot(ctx: &AppContext) -> PreferencesSnapshot {
    PreferencesSnapshot {
        preferences: ctx.state.preferences.lock().unwrap().clone(),
        persisted: preferences_path(&ctx.paths).exists(),
    }
}

/// What `update` stored, and whether that changed `watcher_exclude`.
#[derive(Debug)]
struct Updated {
    preferences: Preferences,
    exclude_changed: bool,
}

/// Merges `patch` into the preferences and saves them. A `watcherExclude`
/// pattern that isn't a valid glob refuses the whole patch, naming it.
fn update(ctx: &AppContext, patch: serde_json::Value) -> Result<Updated, String> {
    let mut current = ctx.state.preferences.lock().unwrap();
    let next = current.merged(patch)?;
    for pattern in &next.watcher_exclude {
        crate::commands::exclude_glob(pattern)
            .map_err(|e| format!("{pattern} isn't a valid glob pattern: {e}"))?;
    }
    save_preferences_to_disk(&ctx.paths, &next)?;
    let exclude_changed = current.watcher_exclude != next.watcher_exclude;
    *current = next.clone();
    Ok(Updated {
        preferences: next,
        exclude_changed,
    })
}

pub fn get_preferences(ctx: &AppContext) -> PreferencesSnapshot {
    snapshot(ctx)
}

/// Applies a partial update (`update`) and returns the full, clamped result
/// so the caller's cache can't drift from what was actually stored. A
/// changed `watcherExclude` rebuilds the file-tree watcher.
pub fn set_preferences(ctx: &AppContext, patch: serde_json::Value) -> Result<Preferences, String> {
    let updated = update(ctx, patch)?;
    if updated.exclude_changed {
        crate::commands::restart_fs_watcher(ctx);
    }
    Ok(updated.preferences)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use serde_json::json;

    #[test]
    fn an_update_is_saved_and_loads_again() {
        let t = test_context();
        assert!(!snapshot(&t.ctx).persisted);
        let updated = update(&t.ctx, json!({ "ideCommand": "zed" })).unwrap();
        assert!(!updated.exclude_changed);

        let now = snapshot(&t.ctx);
        assert!(now.persisted);
        assert_eq!(now.preferences.ide_command, "zed");
        assert_eq!(load_preferences_from_disk(&t.ctx.paths), now.preferences);
    }

    #[test]
    fn an_invalid_exclude_pattern_refuses_the_whole_patch() {
        let t = test_context();
        let patch = json!({ "ideCommand": "zed", "watcherExclude": ["a[" ] });
        let error = update(&t.ctx, patch).unwrap_err();
        assert!(error.starts_with("a[ isn't a valid glob"), "{error}");
        let now = snapshot(&t.ctx);
        assert_eq!(now.preferences, Preferences::default());
        assert!(!now.persisted);

        let patch = json!({ "watcherExclude": ["**/dist"] });
        assert!(update(&t.ctx, patch).unwrap().exclude_changed);
    }

    #[test]
    fn a_patch_only_changes_the_keys_it_names() {
        let next = Preferences::default()
            .merged(json!({ "composeMode": true, "ideCommand": "zed" }))
            .unwrap();
        assert!(next.compose_mode);
        assert_eq!(next.ide_command, "zed");
        assert_eq!(
            next.composer_max_rows,
            Preferences::default().composer_max_rows
        );
    }

    #[test]
    fn new_thread_hints_default_on_and_can_be_turned_off() {
        assert!(Preferences::default().show_new_thread_hints);
        let next = Preferences::default()
            .merged(json!({ "showNewThreadHints": false }))
            .unwrap();
        assert!(!next.show_new_thread_hints);
    }

    #[test]
    fn out_of_range_values_are_clamped() {
        let next = Preferences::default()
            .merged(json!({ "uiFontSize": 500, "codeFontSize": 1, "composerMaxRows": 99 }))
            .unwrap();
        assert_eq!(next.ui_font_size, MAX_FONT_SIZE);
        assert_eq!(next.code_font_size, MIN_FONT_SIZE);
        assert_eq!(next.composer_max_rows, MAX_COMPOSER_ROWS);
    }

    #[test]
    fn browser_sites_start_empty_and_are_normalised() {
        assert!(Preferences::default().browser_allowed_sites.is_empty());
        let next = Preferences::default()
            .merged(json!({ "browserAllowedSites": [
                "Example.com", "*", "*.com", "https://a.com", "*.docs.rs", "example.com."
            ] }))
            .unwrap();
        assert_eq!(next.browser_allowed_sites, ["*.docs.rs", "example.com"]);
        let hand_edited: Preferences =
            serde_json::from_str(r#"{"browserAllowedSites": ["*", "B.com"]}"#).unwrap();
        assert_eq!(hand_edited.sanitized().browser_allowed_sites, ["b.com"]);
    }

    #[test]
    fn sidebar_usage_agents_are_unchosen_then_at_most_two() {
        assert_eq!(Preferences::default().sidebar_usage_agents, None);
        let p = Preferences::default()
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
        let next = Preferences::default()
            .merged(json!({ "sidebarLayout": "tree", "sidebarTaskThreads": "nope" }))
            .unwrap();
        assert_eq!(next.sidebar_layout, "project");
        assert_eq!(next.sidebar_task_threads, "all");
        let flat = Preferences::default()
            .merged(json!({ "sidebarLayout": "flat" }))
            .unwrap();
        assert_eq!(flat.sidebar_layout, "flat");
    }

    #[test]
    fn a_file_with_the_old_chat_names_still_loads() {
        let old_file: Preferences = serde_json::from_str(
            r#"{"sidebarTaskChats": "top", "sideChatDefaultModel": "side",
                "projectChatDefaultEffort": "high", "taskChatDefaultPermission": "full-access"}"#,
        )
        .unwrap();
        assert_eq!(old_file.sidebar_task_threads, "top");
        assert_eq!(old_file.side_thread_default_model, "side");
        assert_eq!(old_file.project_thread_default_effort, "high");
        assert_eq!(old_file.task_thread_default_permission, "full-access");
        let saved = serde_json::to_value(&old_file).unwrap();
        assert_eq!(saved["sideThreadDefaultModel"], "side");
        assert!(saved.get("sideChatDefaultModel").is_none());
    }

    #[test]
    fn transcript_width_defaults_and_round_trips_supported_choices() {
        let old_file: Preferences = serde_json::from_str("{}").unwrap();
        assert_eq!(old_file.transcript_width, "md");
        for width in TRANSCRIPT_WIDTHS {
            let next = old_file
                .merged(json!({ "transcriptWidth": width }))
                .unwrap();
            let saved = serde_json::to_string(&next).unwrap();
            let restored: Preferences = serde_json::from_str(&saved).unwrap();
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
        let current = Preferences::default();
        assert!(current
            .merged(json!({ "composeMode": "yes", "ideCommand": "zed" }))
            .is_err());
        assert!(current.merged(json!("nope")).is_err());
    }

    #[test]
    fn unknown_keys_are_ignored_and_missing_fields_default() {
        let next = Preferences::default()
            .merged(json!({ "somethingNew": 1 }))
            .unwrap();
        assert_eq!(next, Preferences::default());
        let old_file: Preferences = serde_json::from_str(r#"{"composeMode":true}"#).unwrap();
        assert!(old_file.compose_mode);
        assert_eq!(old_file.ide_command, "code");
    }

    #[test]
    fn default_models_are_global_and_role_specific() {
        let preferences = Preferences::default()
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
            !Preferences::default()
                .merged(json!({ "autoResumeOnLimit": false }))
                .unwrap()
                .auto_resume_on_limit
        );
    }
}
