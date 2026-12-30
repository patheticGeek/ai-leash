//! The preferences (docs/features/ui-shell.md), in two files. The threads' and
//! agents' are the computer's (`HostPreferences`, the topic `preferences`): the
//! same wherever the threads are used from. How a screen looks is each device's
//! own; this computer's window has `DevicePreferences` (`device_preferences`).
//!
//! Loaded into `AppState` before the webview can call anything (see `lib.rs`),
//! and changed by a partial patch, which is merged, clamped to the supported
//! ranges, written to its file and told.

use crate::app_context::AppContext;
use crate::host::{blocking, Answer, Caller, Follow, Handle, Join};
use crate::paths::AppPaths;
use crate::thread::list::{level, permission};
use crate::tools::PermissionLevel;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::preferences::*;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::threads::{Permission, ThreadPick};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::path::PathBuf;

pub const MIN_FONT_SIZE: f64 = 8.0;
pub const MAX_FONT_SIZE: f64 = 32.0;
pub const MIN_COMPOSER_ROWS: u32 = 3;
pub const MAX_COMPOSER_ROWS: u32 = 12;
pub const MIN_TERMINAL_SCROLLBACK: u32 = 100;
pub const MAX_TERMINAL_SCROLLBACK: u32 = 100_000;
/// The nav panel's quota cards fit two side by side.
pub const MAX_SIDEBAR_USAGE_AGENTS: usize = 2;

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
pub const HTML_OPENS_AS: &[&str] = &["preview", "source"];
pub const BOARD_SORTS: &[&str] = &[
    "manual",
    "created-desc",
    "created-asc",
    "updated-desc",
    "updated-asc",
];

/// The computer's until the user changes them.
pub fn defaults() -> HostPreferences {
    let threads = ThreadPick {
        permission: Some(Permission::AskFirst),
        ..Default::default()
    };
    HostPreferences {
        side_threads: threads.clone(),
        project_threads: threads.clone(),
        task_threads: threads,
        auto_resume_on_limit: true,
        picked_worktrees: Some(PickedWorktrees::Ask),
        ide_command: Some("code".to_string()),
        watcher_exclude: DEFAULT_WATCHER_EXCLUDE
            .iter()
            .map(|p| p.to_string())
            .collect(),
        onboarding_done: false,
        sends: None,
        character: None,
    }
}

/// What a new thread starts with. `role`: "project", "side" or "task", which is
/// also any other's.
pub fn for_threads<'a>(preferences: &'a HostPreferences, role: &str) -> &'a ThreadPick {
    match role {
        "side" => &preferences.side_threads,
        "project" => &preferences.project_threads,
        _ => &preferences.task_threads,
    }
}

/// `None` for text that says nothing.
fn some(text: &str) -> Option<String> {
    Some(text.trim().to_string()).filter(|text| !text.is_empty())
}

/// The editor's command as it's typed, which is saved at every key: trimmed, it
/// would lose the space before a flag. `shlex` drops what's around it when it's
/// run (`commands::open_in_ide`). `None` for a blank one.
fn as_typed(command: String) -> Option<String> {
    Some(command).filter(|command| !command.trim().is_empty())
}

fn patched(mut preferences: HostPreferences, patch: UpdatePreferencesParams) -> HostPreferences {
    let set = |value: &mut Option<String>, new: Option<Option<String>>| {
        if let Some(new) = new {
            *value = new.as_deref().and_then(some);
        }
    };
    for (threads, new) in [
        (&mut preferences.side_threads, patch.side_threads),
        (&mut preferences.project_threads, patch.project_threads),
        (&mut preferences.task_threads, patch.task_threads),
    ] {
        let new = new.unwrap_or_default();
        let agent = threads.agent.clone();
        set(&mut threads.agent, new.agent);
        // Those of the agent before mean nothing to another.
        if threads.agent != agent {
            (threads.model, threads.effort, threads.mode) = (None, None, None);
        }
        set(&mut threads.model, new.model);
        set(&mut threads.effort, new.effort);
        set(&mut threads.mode, new.mode);
        // A newer client's level isn't one here: what's there stays.
        let known = new.permission.filter(|new| level(*new).is_some());
        threads.permission = known.or(threads.permission);
    }
    if let Some(command) = patch.ide_command {
        preferences.ide_command = as_typed(command);
    }
    if let Some(patterns) = patch.watcher_exclude {
        preferences.watcher_exclude = each_once(patterns);
    }
    let resumes = patch.auto_resume_on_limit;
    preferences.auto_resume_on_limit = resumes.unwrap_or(preferences.auto_resume_on_limit);
    // A newer client's choice isn't one here: what's there stays.
    let picked = patch
        .picked_worktrees
        .filter(|new| *new != PickedWorktrees::Unknown);
    preferences.picked_worktrees = picked.or(preferences.picked_worktrees);
    let is_done = patch.onboarding_done;
    preferences.onboarding_done = is_done.unwrap_or(preferences.onboarding_done);
    if let Some(id) = patch.character {
        preferences.character = known_character(&id);
    }
    preferences
}

/// `None` for `none`, and for one this version doesn't know.
fn known_character(id: &str) -> Option<String> {
    let character = crate::character::Character::from_id(id).ok().flatten();
    character.map(|character| character.id().to_string())
}

/// Trimmed, blank ones dropped, each once.
fn each_once(patterns: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let patterns = patterns.iter().filter_map(|pattern| some(pattern));
    patterns.filter(|p| seen.insert(p.clone())).collect()
}

/// `HostPreferences` as the file has them. An older version's has fewer, which
/// are at their defaults then.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Saved {
    onboarding_done: bool,
    ide_command: String,
    auto_resume_on_limit: bool,
    picked_worktrees: PickedWorktrees,
    watcher_exclude: Vec<String>,
    /// Empty for none.
    character: String,
    /// `<side|project|task>ThreadDefault<Backend|Model|Effort|AgentMode|Permission>`,
    /// empty where nothing is set. In an old file also what isn't the
    /// computer's.
    #[serde(flatten)]
    rest: Map<String, Value>,
}

impl Default for Saved {
    fn default() -> Self {
        Self::of(&defaults())
    }
}

const ROLES: [&str; 3] = ["side", "project", "task"];

impl Saved {
    fn of(preferences: &HostPreferences) -> Self {
        let mut rest = Map::new();
        for role in ROLES {
            let threads = for_threads(preferences, role);
            let level = threads.permission.and_then(level).unwrap_or_default();
            for (what, value) in [
                ("Backend", threads.agent.as_deref()),
                ("Model", threads.model.as_deref()),
                ("Effort", threads.effort.as_deref()),
                ("AgentMode", threads.mode.as_deref()),
                ("Permission", Some(level.id())),
            ] {
                let value = value.unwrap_or_default().into();
                rest.insert(format!("{role}ThreadDefault{what}"), value);
            }
        }
        Self {
            onboarding_done: preferences.onboarding_done,
            ide_command: preferences.ide_command.clone().unwrap_or_default(),
            auto_resume_on_limit: preferences.auto_resume_on_limit,
            picked_worktrees: preferences.picked_worktrees.unwrap_or(PickedWorktrees::Ask),
            watcher_exclude: preferences.watcher_exclude.clone(),
            character: preferences.character.clone().unwrap_or_default(),
            rest,
        }
    }

    fn read(self) -> HostPreferences {
        // Up to 0.1 a thread was a chat.
        let text = |role: &str, what: &str| {
            let names = ["Thread", "Chat"].map(|thread| format!("{role}{thread}Default{what}"));
            let value = names.iter().find_map(|name| self.rest.get(name)?.as_str());
            value.and_then(some)
        };
        let threads = |role: &str| {
            // Ask and Bypass, before there were three levels.
            let level = match text(role, "Permission").as_deref() {
                Some("bypass") => PermissionLevel::FullAccess,
                saved => saved.and_then(PermissionLevel::parse).unwrap_or_default(),
            };
            ThreadPick {
                agent: text(role, "Backend"),
                model: text(role, "Model"),
                effort: text(role, "Effort"),
                mode: text(role, "AgentMode"),
                permission: Some(permission(level)),
            }
        };
        HostPreferences {
            side_threads: threads("side"),
            project_threads: threads("project"),
            task_threads: threads("task"),
            auto_resume_on_limit: self.auto_resume_on_limit,
            picked_worktrees: Some(match self.picked_worktrees {
                PickedWorktrees::Unknown => PickedWorktrees::Ask,
                known => known,
            }),
            ide_command: as_typed(self.ide_command),
            watcher_exclude: each_once(self.watcher_exclude),
            onboarding_done: self.onboarding_done,
            sends: None,
            character: known_character(&self.character),
        }
    }
}

/// Clamps every bounded field into range; a non-finite size falls back
/// to its default rather than propagating NaN into CSS.
fn sanitized(mut preferences: DevicePreferences) -> DevicePreferences {
    let defaults = DevicePreferences::default();
    let size = |value: f64, fallback: f64| {
        if value.is_finite() {
            value.clamp(MIN_FONT_SIZE, MAX_FONT_SIZE)
        } else {
            fallback
        }
    };
    preferences.ui_font_size = size(preferences.ui_font_size, defaults.ui_font_size);
    preferences.code_font_size = size(preferences.code_font_size, defaults.code_font_size);
    preferences.composer_max_rows = preferences
        .composer_max_rows
        .clamp(MIN_COMPOSER_ROWS, MAX_COMPOSER_ROWS);
    preferences.terminal_scrollback_lines = preferences
        .terminal_scrollback_lines
        .clamp(MIN_TERMINAL_SCROLLBACK, MAX_TERMINAL_SCROLLBACK);
    if !SIDEBAR_TASK_THREADS.contains(&preferences.sidebar_task_threads.as_str()) {
        preferences.sidebar_task_threads = defaults.sidebar_task_threads;
    }
    if !SIDEBAR_LAYOUTS.contains(&preferences.sidebar_layout.as_str()) {
        preferences.sidebar_layout = defaults.sidebar_layout;
    }
    // An unknown width, or the old "default" (800 px, which is SM now),
    // falls back to the default, MD.
    if !TRANSCRIPT_WIDTHS.contains(&preferences.transcript_width.as_str()) {
        preferences.transcript_width = defaults.transcript_width;
    }
    if !HTML_OPENS_AS.contains(&preferences.html_opens_as.as_str()) {
        preferences.html_opens_as = defaults.html_opens_as;
    }
    if !BOARD_SORTS.contains(&preferences.board_sort.as_str()) {
        preferences.board_sort = defaults.board_sort;
    }
    // Each agent once, at most the cap.
    if let Some(agents) = preferences.sidebar_usage_agents.take() {
        let mut seen = HashSet::new();
        preferences.sidebar_usage_agents = Some(
            agents
                .into_iter()
                .filter(|id| !id.is_empty() && seen.insert(id.clone()))
                .take(MAX_SIDEBAR_USAGE_AGENTS)
                .collect(),
        );
    }
    let sites = std::mem::take(&mut preferences.browser_allowed_sites);
    preferences.browser_allowed_sites = crate::browser_sites::normalize_list(sites);
    preferences
}

/// `changes` over `current`. A name it doesn't know is ignored; a value of the
/// wrong type refuses all of them, so a bad write can't half-apply.
fn changed(current: &DevicePreferences, changes: Map<String, Value>) -> Answer<DevicePreferences> {
    let unread = |e: serde_json::Error| HostError::invalid_params(e.to_string());
    let mut next = serde_json::to_value(current).map_err(unread)?;
    if let Value::Object(next) = &mut next {
        next.extend(changes);
    }
    serde_json::from_value(next).map(sanitized).map_err(unread)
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

/// The window's, from a file that may be an older version's. That had a switch
/// each for questions and permission requests, which are one now: on if either
/// was. Its `notifyOnError` isn't read: it was off by default and always saved,
/// so off says nothing about what the user wants, and failures and usage limits
/// are on now.
fn load_device(path: PathBuf) -> Option<DevicePreferences> {
    let mut saved: Map<String, Value> = load(path)?;
    let old = ["notifyOnAsk", "notifyOnPermission"].map(|key| saved.remove(key));
    if old.iter().any(Option::is_some) {
        // One that's missing was at its default, on.
        let is_on = old.iter().any(|on| *on != Some(Value::Bool(false)));
        saved
            .entry("notifyOnPrompts")
            .or_insert_with(|| is_on.into());
    }
    serde_json::from_value(Value::Object(saved)).ok()
}

/// Defaults on any read/parse failure (no file yet on a first launch, a
/// corrupt file) — same idiom as `actions::load_actions`.
///
/// Up to 0.2 one file had them all. The window's are copied out of it the first
/// time; they go from the old file when that's next saved.
pub fn load_from_disk(paths: &AppPaths) -> (HostPreferences, DevicePreferences) {
    let host: Option<Saved> = load(host_path(paths));
    let device = if device_path(paths).exists() {
        load_device(device_path(paths))
    } else {
        let from_the_one_file = load_device(host_path(paths));
        if let Some(device) = &from_the_one_file {
            // Failing, it's copied again at the next start.
            let _ = save(device_path(paths), device);
        }
        from_the_one_file
    };
    (
        host.map_or_else(defaults, Saved::read),
        sanitized(device.unwrap_or_default()),
    )
}

/// As clients have them. What phones are told is kept with the rest of Settings
/// > Connectivity (`remote`).
fn shown(ctx: &AppContext, preferences: &HostPreferences) -> HostPreferences {
    HostPreferences {
        sends: Some(ctx.state.remote.sends()),
        ..preferences.clone()
    }
}

/// `current` is locked, so older ones can't follow newer ones.
fn tell(ctx: &AppContext, current: &HostPreferences) {
    let topics = &ctx.state.topics;
    if topics.is_followed::<PreferencesTopic>("") {
        let preferences = Box::new(shown(ctx, current));
        topics.tell::<PreferencesTopic>("", PreferencesEvent::Changed { preferences });
    }
}

/// What phones are told is something else now.
pub(crate) fn sends_changed(ctx: &AppContext) {
    let current = ctx.state.preferences.lock().unwrap();
    tell(ctx, &current);
}

/// Changes the computer's, and does what follows from that: threads that go by
/// the settings run on others now, and the checkouts are watched anew.
pub fn change(ctx: &AppContext, patch: UpdatePreferencesParams) -> Answer<()> {
    if let Some(id) = &patch.character {
        crate::character::Character::from_id(id).map_err(HostError::invalid_params)?;
    }
    let mut current = ctx.state.preferences.lock().unwrap();
    let next = patched(current.clone(), patch);
    for pattern in &next.watcher_exclude {
        crate::watch::exclude_glob(pattern).map_err(|e| {
            HostError::invalid_params(format!("{pattern} isn't a valid glob pattern: {e}"))
        })?;
    }
    if next == *current {
        return Ok(());
    }
    save(host_path(&ctx.paths), &Saved::of(&next))?;
    let before = std::mem::replace(&mut *current, next);
    tell(ctx, &current);
    let is_for_threads = ROLES
        .iter()
        .any(|role| for_threads(&before, role) != for_threads(&current, role));
    let is_exclude_changed = before.watcher_exclude != current.watcher_exclude;
    drop(current);
    if is_for_threads {
        crate::thread::composer::all_changed(ctx);
    }
    if is_exclude_changed {
        crate::watch::begin_anew(&ctx.state);
    }
    Ok(())
}

impl Handle for PreferencesUpdate {
    async fn handle(ctx: &AppContext, _: &Caller, patch: UpdatePreferencesParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || change(&ctx, patch).map(|()| Empty {})).await
    }
}

impl Follow for PreferencesTopic {
    async fn state(ctx: &AppContext, _: &Caller, _: &Empty) -> Answer<HostPreferences> {
        let current = ctx.state.preferences.lock().unwrap();
        Ok(shown(ctx, &current))
    }

    /// Each has all of them.
    fn join(waiting: &mut PreferencesEvent, next: PreferencesEvent) -> Join<PreferencesEvent> {
        *waiting = next;
        Join::Joined
    }
}

fn change_device(ctx: &AppContext, changes: Map<String, Value>) -> Answer<()> {
    let mut current = ctx.state.device_preferences.lock().unwrap();
    let next = changed(&current, changes)?;
    if next == *current {
        return Ok(());
    }
    save(device_path(&ctx.paths), &next)?;
    *current = next.clone();
    let preferences = Box::new(next);
    let topics = &ctx.state.topics;
    topics.tell::<DevicePreferencesTopic>("", DevicePreferencesEvent::Changed { preferences });
    Ok(())
}

/// Puts a site on the Browser tab's list, as the user said when an agent asked.
pub(crate) async fn allow_site(ctx: &AppContext, host: &str) -> Answer<()> {
    let (ctx, host) = (ctx.clone(), host.to_string());
    blocking(move || {
        let current = ctx.state.device_preferences.lock().unwrap().clone();
        let mut sites = current.browser_allowed_sites;
        sites.push(host);
        let changes = Map::from_iter([("browserAllowedSites".to_string(), sites.into())]);
        change_device(&ctx, changes)
    })
    .await
}

impl Handle for DevicePreferencesUpdate {
    async fn handle(
        ctx: &AppContext,
        _: &Caller,
        p: UpdateDevicePreferencesParams,
    ) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || change_device(&ctx, p.changes).map(|()| Empty {})).await
    }
}

impl Follow for DevicePreferencesTopic {
    async fn state(ctx: &AppContext, _: &Caller, _: &Empty) -> Answer<DevicePreferences> {
        Ok(ctx.state.device_preferences.lock().unwrap().clone())
    }

    fn join(
        waiting: &mut DevicePreferencesEvent,
        next: DevicePreferencesEvent,
    ) -> Join<DevicePreferencesEvent> {
        *waiting = next;
        Join::Joined
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::test_support::{ask, follow, phone};
    use ai_leash_protocol::envelope::ErrorCode;
    use ai_leash_protocol::host::Access;
    use serde_json::json;

    /// `preferences.update` with `patch`.
    pub(crate) fn set(ctx: &AppContext, patch: Value) {
        change(ctx, serde_json::from_value(patch).unwrap()).unwrap();
    }

    fn device(changes: Value) -> Answer<DevicePreferences> {
        let current = DevicePreferences::default();
        changed(&current, changes.as_object().unwrap().clone())
    }

    fn read_file(json: Value) -> (HostPreferences, DevicePreferences) {
        let t = test_context();
        std::fs::write(host_path(&t.ctx.paths), json.to_string()).unwrap();
        load_from_disk(&t.ctx.paths)
    }

    #[test]
    fn each_side_is_saved_in_its_own_file_and_loads_again() {
        let t = test_context();
        let paths = &t.ctx.paths;
        assert_eq!(load_from_disk(paths), (defaults(), Default::default()));
        assert!(!host_path(paths).exists() && !device_path(paths).exists());

        set(&t.ctx, json!({ "ideCommand": "zed" }));
        let changes = json!({ "composeMode": true });
        change_device(&t.ctx, changes.as_object().unwrap().clone()).unwrap();
        let host = t.ctx.state.preferences.lock().unwrap().clone();
        let device = t.ctx.state.device_preferences.lock().unwrap().clone();
        assert_eq!(host.ide_command.as_deref(), Some("zed"));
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
        /// Came after the split, so that file never had them.
        const NEWER: [&str; 8] = [
            "pickedWorktrees",
            "character",
            "browserProgram",
            "htmlOpensAs",
            "boardSort",
            "boardToolNames",
            "notifyOnFailed",
            "notifyOnUsageLimit",
        ];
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
        for role in ROLES {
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
            (json!(Saved::of(&host)), json!(Saved::default())),
            (json!(device), json!(DevicePreferences::default())),
        ];
        let mut kept = Map::new();
        for (now, defaults) in sides {
            for (key, value) in now.as_object().unwrap() {
                if NEWER.contains(&key.as_str()) {
                    continue;
                }
                assert_ne!(*value, defaults[key], "{key} is at its default");
                assert!(kept.insert(key.clone(), value.clone()).is_none(), "{key}");
            }
        }
        // These became others (`load_device`).
        for key in ["notifyOnAsk", "notifyOnPermission", "notifyOnError"] {
            old.as_object_mut().unwrap().remove(key);
        }
        old["notifyOnPrompts"] = json!(false);
        assert_eq!(Value::Object(kept), old);
        assert_eq!(load_from_disk(paths), (host, device.clone()));

        // Once: from here on each file has its own.
        std::fs::write(host_path(paths), r#"{ "composeMode": false }"#).unwrap();
        assert_eq!(load_from_disk(paths).1, device);
    }

    #[test]
    fn the_notification_switches_there_were_become_the_ones_there_are() {
        let t = test_context();
        let paths = &t.ctx.paths;
        let read = |json: Value| {
            std::fs::write(device_path(paths), json.to_string()).unwrap();
            load_from_disk(paths).1
        };
        for (ask, permission) in [(true, true), (true, false), (false, true), (false, false)] {
            let old = json!({ "notifyOnAsk": ask, "notifyOnPermission": permission });
            assert_eq!(read(old).notify_on_prompts, ask || permission);
        }
        assert!(read(json!({ "notifyOnAsk": false })).notify_on_prompts);
        for on in [true, false] {
            let now = read(json!({ "notifyOnError": on, "notifyOnComplete": false }));
            assert!(now.notify_on_failed && now.notify_on_usage_limit);
            assert!(!now.notify_on_complete);
        }

        // What's saved since then counts.
        let changes = json!({ "notifyOnPrompts": false, "notifyOnFailed": false });
        change_device(&t.ctx, changes.as_object().unwrap().clone()).unwrap();
        let now = load_from_disk(paths).1;
        assert!(!now.notify_on_prompts && !now.notify_on_failed);
        assert!(now.notify_on_usage_limit);
    }

    #[test]
    fn a_file_that_does_not_parse_is_left_alone() {
        let t = test_context();
        std::fs::write(host_path(&t.ctx.paths), "{ \"ideCommand\": ").unwrap();
        let loaded = load_from_disk(&t.ctx.paths);
        assert_eq!(loaded, (defaults(), Default::default()));
        assert!(!device_path(&t.ctx.paths).exists());
    }

    #[test]
    fn an_old_versions_file_still_loads() {
        let (host, device) = read_file(json!({
            "sidebarTaskChats": "top", "sideChatDefaultModel": "side",
            "projectChatDefaultEffort": "high", "taskChatDefaultPermission": "bypass",
        }));
        assert_eq!(device.sidebar_task_threads, "top");
        assert_eq!(host.side_threads.model.as_deref(), Some("side"));
        assert_eq!(host.project_threads.effort.as_deref(), Some("high"));
        assert_eq!(host.task_threads.permission, Some(Permission::FullAccess));
        let saved = json!(Saved::of(&host));
        assert_eq!(saved["sideThreadDefaultModel"], "side");
        assert_eq!(saved["taskThreadDefaultPermission"], "full-access");
        assert!(saved.get("sideChatDefaultModel").is_none());
        // What it doesn't have is at its default.
        assert_eq!(host.ide_command.as_deref(), Some("code"));
        assert!(host.auto_resume_on_limit && !host.onboarding_done);
    }

    #[tokio::test]
    async fn a_change_is_told_and_a_phone_may_make_it() {
        let t = test_context();
        let phone = phone(Access::ReadWrite);
        let mut heard = follow(&t.ctx, Caller::Window, "preferences", json!({}));
        let (state, _) = heard.next().await;
        assert_eq!(state["taskThreads"], json!({ "permission": "ask_first" }));
        assert_eq!(state["sends"]["prompts"], true);

        let update = |patch: Value| ask(&t.ctx, &phone, "preferences.update", patch);
        let patch = json!({
            "taskThreads": { "agent": "claude", "model": " opus ", "permission": "full_access" },
            "autoResumeOnLimit": false,
        });
        update(patch).await.unwrap();
        let told = heard.until(|_| true).await["preferences"].clone();
        let picked = json!({ "agent": "claude", "model": "opus", "permission": "full_access" });
        assert_eq!(told["taskThreads"], picked);
        assert_eq!(told.get("autoResumeOnLimit"), None);
        assert_eq!(told["sideThreads"], state["sideThreads"]);

        // `null` takes away; a level only a newer version has changes nothing.
        let patch = json!({ "taskThreads": { "model": null, "permission": "ask_twice" } });
        update(patch).await.unwrap();
        let told = heard.until(|_| true).await["preferences"].clone();
        let picked = json!({ "agent": "claude", "permission": "full_access" });
        assert_eq!(told["taskThreads"], picked);
    }

    #[test]
    fn the_editors_command_is_kept_as_it_is_typed() {
        let t = test_context();
        let saved = || {
            let now = t.ctx.state.preferences.lock().unwrap().ide_command.clone();
            assert_eq!(load_from_disk(&t.ctx.paths).0.ide_command, now);
            now
        };
        for typed in ["code", "code ", "code -n"] {
            set(&t.ctx, json!({ "ideCommand": typed }));
            assert_eq!(saved().as_deref(), Some(typed));
        }
        set(&t.ctx, json!({ "ideCommand": "  " }));
        assert_eq!(saved(), None);
    }

    #[test]
    fn another_agent_does_not_take_over_what_was_picked_for_the_one_before() {
        let t = test_context();
        let picked = |patch: Value| {
            set(&t.ctx, json!({ "taskThreads": patch }));
            let now = t.ctx.state.preferences.lock().unwrap().clone();
            json!(now.task_threads)
        };
        let claude = json!({
            "agent": "claude", "model": "opus", "effort": "high", "mode": "plan",
            "permission": "full_access",
        });
        assert_eq!(picked(claude.clone()), claude);
        // The same one: what isn't named stays.
        assert_eq!(picked(json!({ "agent": "claude" })), claude);
        let codex = json!({ "agent": "codex", "effort": "low", "permission": "full_access" });
        assert_eq!(picked(json!({ "agent": "codex", "effort": "low" })), codex);
        // The default agent is another, too.
        let default = json!({ "permission": "full_access" });
        assert_eq!(picked(json!({ "agent": null })), default);
    }

    #[tokio::test]
    async fn an_invalid_exclude_pattern_refuses_the_whole_change() {
        let t = test_context();
        let patch = json!({ "ideCommand": "zed", "watcherExclude": ["a[" ] });
        let refused = ask(&t.ctx, &Caller::Window, "preferences.update", patch).await;
        let refused = refused.unwrap_err();
        assert_eq!(refused.code, ErrorCode::InvalidParams);
        assert!(refused.message.starts_with("a[ isn't a valid glob"));
        assert_eq!(*t.ctx.state.preferences.lock().unwrap(), defaults());
        assert!(!host_path(&t.ctx.paths).exists());

        set(
            &t.ctx,
            json!({ "watcherExclude": [" **/dist ", "", "**/dist"] }),
        );
        let now = t.ctx.state.preferences.lock().unwrap().clone();
        assert_eq!(now.watcher_exclude, ["**/dist"]);
    }

    #[tokio::test]
    async fn the_windows_own_are_told_to_it_alone() {
        let t = test_context();
        let changes = json!({ "changes": { "composeMode": true } });
        let phone = phone(Access::ReadWrite);
        let tried = ask(&t.ctx, &phone, "device_preferences.update", changes.clone()).await;
        assert_eq!(tried.unwrap_err().code, ErrorCode::UnknownMethod);

        let mut heard = follow(&t.ctx, Caller::Window, "device_preferences", json!({}));
        assert_eq!(heard.next().await.0["composeMode"], false);
        let window = Caller::Window;
        let done = ask(&t.ctx, &window, "device_preferences.update", changes).await;
        assert_eq!(done, Ok(json!({})));
        let told = heard.until(|_| true).await;
        assert_eq!(told["preferences"]["composeMode"], true);
    }

    #[test]
    fn a_change_leaves_what_it_does_not_name() {
        let current = DevicePreferences {
            composer_max_rows: 8,
            ..Default::default()
        };
        let changes = json!({ "composeMode": true, "somethingNew": 1 });
        let next = changed(&current, changes.as_object().unwrap().clone()).unwrap();
        let expected = DevicePreferences {
            compose_mode: true,
            ..current
        };
        assert_eq!(next, expected);
        assert!(device(json!({ "composeMode": "yes", "debugShowIds": true })).is_err());
    }

    #[test]
    fn out_of_range_values_are_clamped() {
        let changes = json!({ "uiFontSize": 500, "codeFontSize": 1, "composerMaxRows": 99 });
        let next = device(changes).unwrap();
        assert_eq!(next.ui_font_size, MAX_FONT_SIZE);
        assert_eq!(next.code_font_size, MIN_FONT_SIZE);
        assert_eq!(next.composer_max_rows, MAX_COMPOSER_ROWS);
    }

    #[test]
    fn browser_sites_start_empty_and_are_normalised() {
        assert!(DevicePreferences::default()
            .browser_allowed_sites
            .is_empty());
        let next = device(json!({ "browserAllowedSites": [
            "Example.com", "*", "*.com", "https://a.com", "*.docs.rs", "example.com."
        ] }));
        let next = next.unwrap();
        assert_eq!(next.browser_allowed_sites, ["*.docs.rs", "example.com"]);
        let (_, hand_edited) = read_file(json!({ "browserAllowedSites": ["*", "B.com"] }));
        assert_eq!(hand_edited.browser_allowed_sites, ["b.com"]);
    }

    #[test]
    fn sidebar_usage_agents_are_unchosen_then_at_most_two() {
        assert_eq!(DevicePreferences::default().sidebar_usage_agents, None);
        let agents = |agents: &[&str]| {
            let next = device(json!({ "sidebarUsageAgents": agents })).unwrap();
            next.sidebar_usage_agents.unwrap()
        };
        assert_eq!(agents(&["a", "", "a", "b", "c"]), ["a", "b"]);
        assert!(agents(&[]).is_empty());
    }

    #[test]
    fn an_unknown_option_falls_back_to_its_default() {
        let changes = json!({
            "sidebarLayout": "tree", "sidebarTaskThreads": "nope", "transcriptWidth": "default",
            "htmlOpensAs": "code", "boardSort": "size",
        });
        assert_eq!(device(changes).unwrap(), DevicePreferences::default());
        let flat = device(json!({ "sidebarLayout": "flat" })).unwrap();
        assert_eq!(flat.sidebar_layout, "flat");
        let source = device(json!({ "htmlOpensAs": "source" })).unwrap();
        assert_eq!(source.html_opens_as, "source");
        for sort in BOARD_SORTS {
            let next = device(json!({ "boardSort": sort })).unwrap();
            assert_eq!(next.board_sort, *sort);
        }
        for width in TRANSCRIPT_WIDTHS {
            let next = device(json!({ "transcriptWidth": width })).unwrap();
            assert_eq!(next.transcript_width, *width);
        }
        assert!(device(json!({ "transcriptWidth": 1024 })).is_err());
    }
}
