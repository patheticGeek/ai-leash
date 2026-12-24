//! Every configured backend — Ollama connections, OpenAI-compatible APIs and
//! ACP agents — and which one a new thread starts on. Owned here and
//! persisted to `backends.json` (`AppPaths::versioned_file`); the frontend reads
//! it with `get_backends`, changes it only through the commands below, and
//! hears about every change on `backends://changed` (payload: the whole
//! registry). Commands that talk to a model take a backend id and resolve it
//! here, so connection details never cross the IPC boundary per call. API
//! keys live in the OS keychain (`secrets`), not the file, and never go back
//! to the frontend at all (`Registry::view`).

use super::{builtin, presets, secrets, Backend, NativeBackend};
use crate::acp::AcpBackend;
use crate::app_context::AppContext;
use crate::paths::AppPaths;
use crate::provider::ProviderConfig;
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::State;

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackendConfig {
    /// Stable across label edits; threads reference it.
    pub id: String,
    pub label: String,
    /// Switched off in Settings > Agents: kept, but hidden from the thread toolbar
    /// and never contacted.
    #[serde(default = "enabled_by_default")]
    pub enabled: bool,
    #[serde(default)]
    pub native_settings: NativeSettings,
    #[serde(flatten)]
    pub kind: BackendKind,
    /// One of the built-in agents (`presets::BUILTINS`): Settings > Agents
    /// can turn it off but not delete it. Only in what the frontend sees
    /// (`Registry::view`); never saved, never read back.
    #[serde(default, skip_deserializing, skip_serializing_if = "is_false")]
    pub builtin: bool,
    /// Why a built-in can't run on this computer (what to install), from
    /// `Registry::unavailable`. Only in what the frontend sees, like
    /// `builtin`.
    #[serde(default, skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub unavailable: Option<String>,
}

fn is_false(value: &bool) -> bool {
    !value
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct NativeSettings {
    pub iteration_limit: usize,
    pub context_size: Option<u32>,
    pub max_output_tokens: Option<u32>,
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

impl NativeSettings {
    fn validate(&self) -> Result<(), String> {
        if !(1..=10_000).contains(&self.iteration_limit) {
            return Err("Iteration limit must be between 1 and 10000.".into());
        }
        if self.context_size == Some(0) || self.max_output_tokens == Some(0) {
            return Err("Token limits must be positive.".into());
        }
        if self
            .temperature
            .is_some_and(|t| !t.is_finite() || !(0.0..=2.0).contains(&t))
        {
            return Err("Temperature must be between 0 and 2.".into());
        }
        Ok(())
    }
}

fn enabled_by_default() -> bool {
    true
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum BackendKind {
    #[serde(rename_all = "camelCase")]
    Ollama {
        /// e.g. "localhost:11434", no scheme; empty means the default.
        host: String,
        /// The model last used on it — what a new thread, and an ACP
        /// thread's native sub-agents, start with.
        #[serde(default)]
        model: String,
    },
    #[serde(rename_all = "camelCase")]
    OpenAiCompatible {
        base_url: String,
        /// Only set when the key couldn't go into the keychain (the
        /// fallback). From the frontend: a new key, or empty to keep the
        /// saved one. Always empty in what's sent back to it.
        #[serde(default)]
        api_key: String,
        /// A key is saved — in the keychain, unless `api_key` holds it.
        #[serde(default)]
        api_key_saved: bool,
        /// Free text (no model listing); same role as Ollama's `model`.
        #[serde(default)]
        model: String,
    },
    #[serde(rename_all = "camelCase")]
    Acp {
        /// Also keys `acp_agent_sessions`, so it identifies the agent's own
        /// stored sessions.
        launch_command: String,
    },
}

impl BackendConfig {
    fn is_native(&self) -> bool {
        !matches!(self.kind, BackendKind::Acp { .. })
    }

    /// The provider connection, for a native backend — with its API key
    /// read from the keychain when that's where it is.
    fn provider(&self) -> Option<ProviderConfig> {
        match &self.kind {
            BackendKind::Ollama { host, .. } => Some(ProviderConfig::Ollama { host: host.clone() }),
            BackendKind::OpenAiCompatible {
                base_url,
                api_key,
                api_key_saved,
                ..
            } => {
                let api_key = if !api_key.is_empty() || !api_key_saved {
                    api_key.clone()
                } else {
                    secrets::get(&self.id).ok().flatten().unwrap_or_default()
                };
                Some(ProviderConfig::OpenAiCompatible {
                    base_url: base_url.clone(),
                    api_key,
                })
            }
            BackendKind::Acp { .. } => None,
        }
    }

    pub(crate) fn remembered_model(&self) -> &str {
        match &self.kind {
            BackendKind::Ollama { model, .. } | BackendKind::OpenAiCompatible { model, .. } => {
                model
            }
            BackendKind::Acp { .. } => "",
        }
    }
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Registry {
    pub backends: Vec<BackendConfig>,
    /// Where a brand-new thread starts. Always an enabled backend's id
    /// when one exists (see `reconciled`).
    pub default_backend_id: String,
    /// One-time changes already made to this file (`migrate`), so each runs
    /// once: a user who undoes one keeps their choice.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub applied_migrations: Vec<String>,
    /// The built-in agents that can't run on this computer, by id, with
    /// what to install (`builtin::check`). Kept apart from `enabled` (the
    /// user's own choice) and never saved: checked again at startup, when
    /// Settings opens and when discovery runs (`refresh_builtins`).
    #[serde(skip)]
    pub unavailable: HashMap<String, String>,
}

/// A fresh install has only the built-in agents (`reconciled` adds them);
/// the first-run setup dialog offers the other agent CLIs on `PATH`.
impl Default for Registry {
    fn default() -> Self {
        Registry {
            backends: Vec::new(),
            default_backend_id: String::new(),
            applied_migrations: Vec::new(),
            unavailable: HashMap::new(),
        }
    }
}

impl Registry {
    pub fn get(&self, id: &str) -> Option<&BackendConfig> {
        self.backends.iter().find(|b| b.id == id)
    }

    /// Whether `b` can answer a thread: turned on, and (a built-in) installed.
    pub fn usable(&self, b: &BackendConfig) -> bool {
        b.enabled && !self.unavailable.contains_key(&b.id)
    }

    /// The first usable ACP agent, else the first usable backend.
    fn first_usable(&self) -> Option<&BackendConfig> {
        self.backends
            .iter()
            .find(|b| self.usable(b) && matches!(b.kind, BackendKind::Acp { .. }))
            .or_else(|| self.backends.iter().find(|b| self.usable(b)))
    }

    /// Adds any missing built-in agent (`presets::BUILTINS`), in Settings
    /// order ahead of the rest, running AI Leash's adapter.
    fn with_builtins(&mut self) {
        for (i, agent) in presets::BUILTINS.into_iter().enumerate() {
            if self.get(agent.id).is_none() {
                self.backends.insert(
                    i.min(self.backends.len()),
                    BackendConfig {
                        id: agent.id.into(),
                        label: agent.label.into(),
                        enabled: true,
                        native_settings: NativeSettings::default(),
                        kind: BackendKind::Acp {
                            launch_command: agent.adapter_command.into(),
                        },
                        builtin: false,
                        unavailable: None,
                    },
                );
            }
        }
    }

    /// Adds the built-in agents, and keeps the chosen `default_backend_id`
    /// while the user has it turned on (one that's only not installed stays
    /// chosen, so installing it makes it the default again; see
    /// `effective_default`); otherwise falls back to the first usable ACP
    /// agent, else the first usable backend ("" with none).
    fn reconciled(mut self) -> Self {
        self.with_builtins();
        if self
            .get(&self.default_backend_id)
            .is_some_and(|b| b.enabled)
        {
            return self;
        }
        self.default_backend_id = self
            .first_usable()
            .map(|b| b.id.clone())
            .unwrap_or_default();
        self
    }

    /// The backend new threads start on: the chosen default while it
    /// can run, else the first usable one. The frontend's
    /// `defaultBackendId` mirrors it.
    fn effective_default(&self) -> Option<&BackendConfig> {
        self.get(&self.default_backend_id)
            .filter(|b| self.usable(b))
            .or_else(|| self.first_usable())
    }

    /// The backend a thread starts on when nothing picks one, with the
    /// model last used on it ("" for an ACP agent: its own default).
    pub fn default_selection(&self) -> (String, String) {
        match self.effective_default() {
            Some(b) => (b.id.clone(), b.remembered_model().to_string()),
            None => (String::new(), String::new()),
        }
    }

    /// Whether `id` is one of our own providers rather than an ACP agent —
    /// only those take the native `low`/`medium`/`high` effort levels.
    pub fn is_native(&self, id: &str) -> bool {
        self.get(id).is_some_and(BackendConfig::is_native)
    }

    /// What an ACP thread's sub-agents run on when `spawn_sub_agent`
    /// names no agent: the default backend if it's native, else the first
    /// enabled native one, with the model last used on it.
    pub fn default_native(&self) -> NativeBackend {
        let native = |b: &&BackendConfig| self.usable(b) && b.is_native();
        let chosen = self
            .get(&self.default_backend_id)
            .filter(native)
            .or_else(|| self.backends.iter().find(native));
        match chosen {
            Some(b) => NativeBackend {
                id: b.id.clone(),
                provider: b.provider().expect("filtered to native backends"),
                model: b.remembered_model().to_string(),
                effort: None,
                settings: b.native_settings.clone(),
            },
            None => NativeBackend {
                id: String::new(),
                provider: ProviderConfig::Ollama {
                    host: String::new(),
                },
                model: String::new(),
                effort: None,
                settings: NativeSettings::default(),
            },
        }
    }
}

impl Registry {
    /// What the frontend sees: every API key blanked (`api_key_saved` says
    /// whether one exists), plus why keys are in the file, if they are.
    pub fn view(&self, key_storage_error: Option<String>) -> RegistryView {
        // Only worth showing while a key actually sits in the file.
        let key_in_file = self.backends.iter().any(
            |b| matches!(&b.kind, BackendKind::OpenAiCompatible { api_key, .. } if !api_key.is_empty()),
        );
        let key_storage_error = key_storage_error.filter(|_| key_in_file);
        let mut registry = self.clone();
        for b in &mut registry.backends {
            if let BackendKind::OpenAiCompatible { api_key, .. } = &mut b.kind {
                api_key.clear();
            }
            b.builtin = presets::builtin(&b.id).is_some();
            b.unavailable = self.unavailable.get(&b.id).cloned();
        }
        RegistryView {
            registry,
            key_storage_error,
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryView {
    #[serde(flatten)]
    pub registry: Registry,
    /// Set when the keychain couldn't store a key, so it's in
    /// `backends.json` unencrypted instead — shown in Settings.
    pub key_storage_error: Option<String>,
}

/// Moves a key arriving from the frontend (or left in the file by an older
/// build) into the keychain. An empty incoming key keeps `previous`'s saved
/// one. If the keychain fails, the key stays in the file and the error is
/// recorded for Settings.
fn store_api_key(state: &AppState, config: &mut BackendConfig, previous: Option<&BackendConfig>) {
    let id = config.id.clone();
    let BackendKind::OpenAiCompatible {
        api_key,
        api_key_saved,
        ..
    } = &mut config.kind
    else {
        return;
    };
    if api_key.is_empty() {
        // Keep whatever was saved before (and where it was).
        if let Some(BackendConfig {
            kind:
                BackendKind::OpenAiCompatible {
                    api_key: old_key,
                    api_key_saved: old_saved,
                    ..
                },
            ..
        }) = previous
        {
            *api_key = old_key.clone();
            *api_key_saved = *old_saved;
        } else {
            *api_key_saved = false;
        }
        return;
    }
    *api_key_saved = true;
    match secrets::set(&id, api_key) {
        Ok(()) => api_key.clear(),
        Err(e) => {
            *state.key_storage_error.lock().unwrap() = Some(e);
        }
    }
}

/// The one-time change to saved built-in agents (`Registry::migrate`).
const BUILTIN_AGENTS_MIGRATION: &str = "builtin-agents";

/// The Wave 6 and 7 preset moves `BUILTIN_AGENTS_MIGRATION` replaces, by
/// preset: once one ran, its preset back on the vendor's own ACP server was
/// the user's choice.
const PRESET_MOVE_MARKERS: [(&str, &str); 2] = [
    (presets::COPILOT.id, "copilot-preset-to-adapter"),
    (presets::CLAUDE.id, "claude-preset-to-adapter"),
];

impl Registry {
    fn migrated(&self, marker: &str) -> bool {
        self.applied_migrations.iter().any(|m| m == marker)
    }

    /// One-time changes to a saved registry. Returns the launch commands a
    /// backend moved between (`from`, `to`), so the caller can carry each
    /// thread's stored agent session over.
    ///
    /// Each built-in agent's saved preset moves to the adapter shipped in
    /// the app (`BuiltinAgent::adapter_command`) when it ran the adapter
    /// from npm (`presets::NPX_ADAPTER_COMMANDS`, Waves 6 and 7), or ran
    /// exactly the vendor's own ACP server (`opt_out_command`) before the
    /// Wave 6/7 move (`PRESET_MOVE_MARKERS`) could switch it. A preset the
    /// user switched back to the vendor's server after that move, or whose
    /// command they edited, keeps its command as the built-in's opt-out;
    /// any other agent running the same command is left alone. Runs once:
    /// switching a built-in back later (Settings > Agents) sticks.
    fn migrate(&mut self) -> Vec<(String, String)> {
        if self.migrated(BUILTIN_AGENTS_MIGRATION) {
            return Vec::new();
        }
        let mut moved = Vec::new();
        for agent in presets::BUILTINS {
            let moved_before = PRESET_MOVE_MARKERS
                .iter()
                .any(|(id, marker)| *id == agent.id && self.migrated(marker));
            let npx = presets::NPX_ADAPTER_COMMANDS
                .iter()
                .find(|(id, _)| *id == agent.id)
                .map(|(_, command)| *command);
            let Some(BackendConfig {
                kind: BackendKind::Acp { launch_command },
                ..
            }) = self.backends.iter_mut().find(|b| b.id == agent.id)
            else {
                continue;
            };
            let command = launch_command.trim();
            if Some(command) == npx || (command == agent.opt_out_command && !moved_before) {
                moved.push((launch_command.clone(), agent.adapter_command.to_string()));
                *launch_command = agent.adapter_command.into();
            }
        }
        self.applied_migrations
            .retain(|m| !PRESET_MOVE_MARKERS.iter().any(|(_, marker)| marker == m));
        self.applied_migrations
            .push(BUILTIN_AGENTS_MIGRATION.into());
        moved
    }
}

/// Runs `Registry::migrate` on a saved registry at startup. A first launch
/// (no `backends.json` yet) has nothing to migrate and must not create the
/// file, which would stop the one-time localStorage import. Each thread's
/// stored agent session is copied to the new command, so it tries to resume
/// the same agent session (the adapter and the vendor's own ACP server
/// share the vendor's session store); if that fails the thread starts a new
/// one, as for any session the agent no longer knows.
pub fn migrate_saved_registry(ctx: &AppContext) {
    if !registry_path(&ctx.paths).exists() {
        return;
    }
    let pending = !ctx
        .state
        .backends
        .lock()
        .unwrap()
        .migrated(BUILTIN_AGENTS_MIGRATION);
    if !pending {
        return;
    }
    let mut moved = Vec::new();
    let _ = update(ctx, |r| {
        moved = r.migrate();
        Ok(())
    });
    let state = &ctx.state;
    for (from, to) in moved {
        crate::db::copy_acp_agent_sessions(&state.db, &from, &to);
    }
}

/// Checks again whether each built-in agent can run here (`builtin::check`;
/// it runs `node --version`, so call it off the main thread). Returns
/// whether that changed; `refresh_builtins` also publishes the change.
pub fn check_builtins(ctx: &AppContext) -> bool {
    let state = &ctx.state;
    let backends = state.backends.lock().unwrap().backends.clone();
    let unavailable = builtin::check(&backends);
    let mut registry = state.backends.lock().unwrap();
    if registry.unavailable == unavailable {
        return false;
    }
    registry.unavailable = unavailable;
    true
}

/// `check_builtins`, then tells the frontend and brings the ACP catalog in
/// line when anything changed (a just-installed agent gets discovered).
pub fn refresh_builtins(ctx: &AppContext) {
    if !check_builtins(ctx) {
        return;
    }
    let _ = ctx.emit("backends://changed", current_view(&ctx.state));
    crate::acp::sync_catalog_with_registry(ctx);
}

/// The registry as the frontend sees it, right now.
fn current_view(state: &AppState) -> RegistryView {
    state
        .backends
        .lock()
        .unwrap()
        .view(state.key_storage_error.lock().unwrap().clone())
}

/// Settings > Agents asks for this when it opens: the built-ins' state,
/// checked again.
#[tauri::command]
pub async fn refresh_builtin_agents(ctx: State<'_, AppContext>) -> Result<RegistryView, String> {
    let task_ctx = ctx.inner().clone();
    ctx.spawn_blocking(move || refresh_builtins(&task_ctx))
        .await
        .map_err(|e| e.to_string())?;
    Ok(current_view(&ctx.state))
}

/// Keys an earlier build wrote into `backends.json` move to the keychain —
/// run once at startup, off the main thread (the keychain may prompt).
pub fn move_file_keys_to_keychain(ctx: &AppContext) {
    let has_file_keys = ctx.state.backends.lock().unwrap().backends.iter().any(
        |b| matches!(&b.kind, BackendKind::OpenAiCompatible { api_key, .. } if !api_key.is_empty()),
    );
    if !has_file_keys {
        return;
    }
    let _ = update(ctx, |r| {
        let state = &ctx.state;
        for b in &mut r.backends {
            store_api_key(state, b, None);
        }
        Ok(())
    });
}

fn registry_path(paths: &AppPaths) -> PathBuf {
    paths.versioned_file("backends", "json")
}

/// `Default` on any read/parse failure — same idiom as the preferences file.
pub fn load_registry_from_disk(paths: &AppPaths) -> Registry {
    std::fs::read_to_string(registry_path(paths))
        .ok()
        .and_then(|s| serde_json::from_str::<Registry>(&s).ok())
        .unwrap_or_default()
        .reconciled()
}

fn save_registry_to_disk(paths: &AppPaths, registry: &Registry) -> Result<(), String> {
    let path = registry_path(paths);
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(registry).map_err(|e| e.to_string())?;
    std::fs::write(path, json).map_err(|e| e.to_string())
}

/// Applies `change`, reconciles the default, persists, publishes, and brings
/// the ACP catalog in line (a new or re-pointed agent gets discovered).
fn update(
    ctx: &AppContext,
    change: impl FnOnce(&mut Registry) -> Result<(), String>,
) -> Result<RegistryView, String> {
    let state = &ctx.state;
    let next = {
        let mut current = state.backends.lock().unwrap();
        let mut next = current.clone();
        change(&mut next)?;
        let mut next = next.reconciled();
        // A built-in switched to or from its opt-out needs other things.
        let commands = |r: &Registry| -> Vec<(String, String)> {
            r.backends
                .iter()
                .filter(|b| presets::builtin(&b.id).is_some())
                .filter_map(|b| match &b.kind {
                    BackendKind::Acp { launch_command } => {
                        Some((b.id.clone(), launch_command.clone()))
                    }
                    _ => None,
                })
                .collect()
        };
        if commands(&next) != commands(&current) {
            next.unavailable = builtin::check(&next.backends);
        }
        save_registry_to_disk(&ctx.paths, &next)?;
        *current = next.clone();
        next
    };
    let view = next.view(state.key_storage_error.lock().unwrap().clone());
    let _ = ctx.emit("backends://changed", &view);
    crate::acp::sync_catalog_with_registry(ctx);
    Ok(view)
}

/// Looks `id` up and builds the `Backend` that answers with it. `model` and
/// `effort` are the thread's own choice; an ACP agent picks its model
/// over the live connection instead (`set_thread_model`).
pub fn resolve(
    state: &AppState,
    id: &str,
    model: &str,
    effort: Option<&str>,
    agent_mode: Option<&str>,
) -> Result<Arc<dyn Backend>, String> {
    let registry = state.backends.lock().unwrap();
    let config = registry.get(id).ok_or_else(|| {
        "This agent was deleted in Settings > Agents. Pick another one from the thread toolbar."
            .to_string()
    })?;
    if !config.enabled {
        return Err(format!(
            "{} is turned off in Settings > Agents. Turn it back on, or pick another agent from the thread toolbar.",
            config.label
        ));
    }
    if let Some(hint) = registry.unavailable.get(id) {
        return Err(format!(
            "{} can't run on this computer. {hint} Or pick another agent from the thread toolbar.",
            config.label
        ));
    }
    Ok(match &config.kind {
        BackendKind::Acp { launch_command } => Arc::new(AcpBackend {
            launch_command: launch_command.clone(),
            // "" is the agent's own default — nothing to select.
            model_value: (!model.is_empty()).then(|| model.to_string()),
            effort_value: effort.map(str::to_string),
            mode_value: agent_mode.map(str::to_string),
            native: registry.default_native(),
        }),
        _ => Arc::new(NativeBackend {
            id: config.id.clone(),
            provider: config.provider().expect("native kinds have a provider"),
            model: model.to_string(),
            effort: effort.map(str::to_string),
            settings: config.native_settings.clone(),
        }),
    })
}

/// A native backend's connection, for model listing and health checks.
fn provider_for(state: &AppState, id: &str) -> Result<ProviderConfig, String> {
    state
        .backends
        .lock()
        .unwrap()
        .get(id)
        .and_then(BackendConfig::provider)
        .ok_or_else(|| format!("no native agent with id {id:?}"))
}

/// Records `model` as the one last used on native backend `id`, so a new
/// thread (and an ACP thread's native sub-agents) start with it.
/// Only writes when it changed.
pub fn remember_model(ctx: &AppContext, id: &str, model: &str) {
    if model.is_empty() {
        return;
    }
    let unchanged = ctx
        .state
        .backends
        .lock()
        .unwrap()
        .get(id)
        .is_none_or(|b| !b.is_native() || b.remembered_model() == model);
    if unchanged {
        return;
    }
    let _ = update(ctx, |r| {
        if let Some(b) = r.backends.iter_mut().find(|b| b.id == id) {
            match &mut b.kind {
                BackendKind::Ollama { model: m, .. }
                | BackendKind::OpenAiCompatible { model: m, .. } => *m = model.to_string(),
                BackendKind::Acp { .. } => {}
            }
        }
        Ok(())
    });
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendsSnapshot {
    #[serde(flatten)]
    pub view: RegistryView,
    /// Whether `backends.json` exists yet. False on the first launch of this
    /// build, which is when the frontend imports the settings it still has
    /// in localStorage (`import_backends`).
    pub persisted: bool,
}

#[tauri::command]
pub fn get_backends(ctx: State<'_, AppContext>) -> BackendsSnapshot {
    BackendsSnapshot {
        view: current_view(&ctx.state),
        persisted: registry_path(&ctx.paths).exists(),
    }
}

/// One-shot: replaces the registry with what the frontend had in
/// localStorage. Refused once `backends.json` exists, so a stale window
/// can't overwrite later edits.
#[tauri::command]
pub fn import_backends(
    ctx: State<'_, AppContext>,
    registry: Registry,
) -> Result<RegistryView, String> {
    import(&ctx, registry)
}

fn import(ctx: &AppContext, registry: Registry) -> Result<RegistryView, String> {
    if registry_path(&ctx.paths).exists() {
        return Err("agents were already imported".into());
    }
    for backend in &registry.backends {
        backend.native_settings.validate()?;
    }
    update(ctx, |r| {
        let state = &ctx.state;
        *r = registry;
        for b in &mut r.backends {
            store_api_key(state, b, None);
        }
        // An old preset imported with its old command becomes the built-in.
        r.migrate();
        Ok(())
    })
}

/// Adds `config`, or replaces the backend with the same id.
#[tauri::command]
pub fn save_backend(
    ctx: State<'_, AppContext>,
    config: BackendConfig,
) -> Result<RegistryView, String> {
    save(&ctx, config)
}

fn save(ctx: &AppContext, mut config: BackendConfig) -> Result<RegistryView, String> {
    config.native_settings.validate()?;
    if presets::builtin(&config.id).is_some() && !matches!(config.kind, BackendKind::Acp { .. }) {
        return Err(format!("{} is a built-in ACP agent.", config.label));
    }
    update(ctx, |r| {
        let state = &ctx.state;
        match r.backends.iter_mut().find(|b| b.id == config.id) {
            Some(existing) => {
                store_api_key(state, &mut config, Some(existing));
                *existing = config;
            }
            None => {
                store_api_key(state, &mut config, None);
                r.backends.push(config);
            }
        }
        Ok(())
    })
}

#[tauri::command]
pub fn delete_backend(ctx: State<'_, AppContext>, id: String) -> Result<RegistryView, String> {
    delete(&ctx, &id)
}

fn delete(ctx: &AppContext, id: &str) -> Result<RegistryView, String> {
    if let Some(agent) = presets::builtin(id) {
        return Err(format!(
            "{} is built in: it can be turned off, not deleted.",
            agent.label
        ));
    }
    // Best effort: a key left behind in the keychain is harmless, and a
    // failure here shouldn't keep the backend from being deleted.
    let _ = secrets::delete(id);
    update(ctx, |r| {
        r.backends.retain(|b| b.id != id);
        Ok(())
    })
}

#[tauri::command]
pub fn set_default_backend(ctx: State<'_, AppContext>, id: String) -> Result<RegistryView, String> {
    set_default(&ctx, id)
}

fn set_default(ctx: &AppContext, id: String) -> Result<RegistryView, String> {
    update(ctx, |r| {
        if !r.get(&id).is_some_and(|b| r.usable(b)) {
            return Err(format!("no usable agent with id {id:?}"));
        }
        r.default_backend_id = id;
        Ok(())
    })
}

/// Empty for a backend without a model list (the model id is free text
/// there — see `Capabilities::model_listing`) and for an ACP agent (its
/// models come from the ACP catalog).
#[tauri::command]
pub async fn list_backend_models(
    ctx: State<'_, AppContext>,
    backend_id: String,
) -> Result<Vec<crate::provider::ModelSummary>, String> {
    list_models(&ctx.state, &backend_id).await
}

async fn list_models(
    state: &AppState,
    backend_id: &str,
) -> Result<Vec<crate::provider::ModelSummary>, String> {
    let Ok(provider) = provider_for(state, backend_id) else {
        return Ok(vec![]);
    };
    let client = provider.client();
    if !client.capabilities().model_listing {
        return Ok(vec![]);
    }
    client
        .list_models()
        .await
        .map_err(|e| e.message().to_string())
}

/// Whether `model` on native backend `backend_id` accepts images — what the
/// composer warns from when images are attached. `None` when it can't be
/// told (an ACP agent, an OpenAI-compatible host that hasn't refused one).
#[tauri::command]
pub async fn model_supports_vision(
    ctx: State<'_, AppContext>,
    backend_id: String,
    model: String,
) -> Result<Option<bool>, String> {
    let Ok(provider) = provider_for(&ctx.state, &backend_id) else {
        return Ok(None);
    };
    Ok(provider.client().supports_vision(&model).await)
}

/// Reachability for a native backend's health indicator — any HTTP response
/// counts: this checks the host, not the credentials.
#[tauri::command]
pub async fn check_backend_connection(
    ctx: State<'_, AppContext>,
    backend_id: String,
) -> Result<bool, String> {
    let provider = provider_for(&ctx.state, &backend_id)?;
    Ok(provider.client().check_connection().await)
}

#[cfg(test)]
mod tests {
    use super::*;
    use presets::{CLAUDE, COPILOT};

    #[test]
    fn a_fresh_install_has_the_built_in_agents() {
        let fresh = Registry::default().reconciled();
        let ids: Vec<_> = fresh.backends.iter().map(|b| b.id.as_str()).collect();
        assert_eq!(ids, vec![CLAUDE.id, COPILOT.id]);
        assert_eq!(command(&fresh, CLAUDE.id), CLAUDE.adapter_command);
        assert_eq!(command(&fresh, COPILOT.id), COPILOT.adapter_command);
        assert_eq!(fresh.default_backend_id, CLAUDE.id);
    }

    fn ollama(id: &str, enabled: bool, model: &str) -> BackendConfig {
        BackendConfig {
            id: id.into(),
            label: id.into(),
            enabled,
            native_settings: NativeSettings::default(),
            kind: BackendKind::Ollama {
                host: String::new(),
                model: model.into(),
            },
            builtin: false,
            unavailable: None,
        }
    }

    fn acp(id: &str) -> BackendConfig {
        acp_running(id, "agent")
    }

    fn acp_running(id: &str, launch_command: &str) -> BackendConfig {
        BackendConfig {
            id: id.into(),
            label: id.into(),
            enabled: true,
            native_settings: NativeSettings::default(),
            kind: BackendKind::Acp {
                launch_command: launch_command.into(),
            },
            builtin: false,
            unavailable: None,
        }
    }

    fn command(r: &Registry, id: &str) -> String {
        match &r.get(id).unwrap().kind {
            BackendKind::Acp { launch_command } => launch_command.clone(),
            _ => unreachable!(),
        }
    }

    #[test]
    fn wire_shape_is_flat_and_tagged() {
        let v = serde_json::to_value(ollama("o", true, "llama")).unwrap();
        assert_eq!(
            v,
            serde_json::json!({"id": "o", "label": "o", "enabled": true, "nativeSettings": {"iterationLimit": 100, "contextSize": null, "maxOutputTokens": null, "temperature": null}, "kind": "ollama", "host": "", "model": "llama"})
        );
        // `enabled` and `model` may be missing from an imported config.
        let parsed: BackendConfig = serde_json::from_value(
            serde_json::json!({"id": "a", "label": "A", "kind": "acp", "launchCommand": "x"}),
        )
        .unwrap();
        assert!(parsed.enabled);
        assert_eq!(parsed.native_settings, NativeSettings::default());
        let legacy: BackendConfig = serde_json::from_value(
            serde_json::json!({"id": "o", "label": "O", "kind": "ollama", "host": "localhost:11434"}),
        )
        .unwrap();
        assert_eq!(legacy.native_settings.iteration_limit, 100);
        // What only the frontend sees is never read back from it.
        let sent: BackendConfig = serde_json::from_value(serde_json::json!({
            "id": "a", "label": "A", "kind": "acp", "launchCommand": "x",
            "builtin": true, "unavailable": "Install it",
        }))
        .unwrap();
        assert!(!sent.builtin);
        assert_eq!(sent.unavailable, None);
    }

    #[test]
    fn native_settings_validate_limits_and_round_trip() {
        let mut settings = NativeSettings::default();
        assert_eq!(settings.iteration_limit, 100);
        settings.iteration_limit = 0;
        assert!(settings.validate().is_err());
        settings.iteration_limit = 10_001;
        assert!(settings.validate().is_err());
        settings.iteration_limit = 150;
        settings.context_size = Some(0);
        assert!(settings.validate().is_err());
        settings.context_size = Some(8192);
        settings.max_output_tokens = Some(0);
        assert!(settings.validate().is_err());
        settings.max_output_tokens = Some(1024);
        settings.temperature = Some(2.1);
        assert!(settings.validate().is_err());
        settings.temperature = Some(0.0);
        assert!(settings.validate().is_ok());
        let json = serde_json::to_string(&settings).unwrap();
        assert_eq!(
            serde_json::from_str::<NativeSettings>(&json).unwrap(),
            settings
        );
    }

    #[test]
    fn the_npx_presets_move_to_the_shipped_adapters() {
        let mut r = Registry {
            backends: vec![
                acp_running(CLAUDE.id, "npx -y @ai-leash/acp-claude@0.1.0"),
                acp_running(COPILOT.id, "npx -y @ai-leash/acp-copilot@0.1.0"),
                acp_running("mine", "npx -y @ai-leash/acp-claude@0.1.0"),
            ],
            applied_migrations: vec![
                "copilot-preset-to-adapter".into(),
                "claude-preset-to-adapter".into(),
            ],
            ..Default::default()
        };
        assert_eq!(
            r.migrate(),
            vec![
                (
                    "npx -y @ai-leash/acp-claude@0.1.0".to_string(),
                    CLAUDE.adapter_command.to_string()
                ),
                (
                    "npx -y @ai-leash/acp-copilot@0.1.0".to_string(),
                    COPILOT.adapter_command.to_string()
                ),
            ]
        );
        assert_eq!(command(&r, CLAUDE.id), CLAUDE.adapter_command);
        assert_eq!(command(&r, COPILOT.id), COPILOT.adapter_command);
        // Only the presets: a custom agent is the user's.
        assert_eq!(command(&r, "mine"), "npx -y @ai-leash/acp-claude@0.1.0");
        // The markers it replaces go; its own stays, so it runs once.
        let saved = serde_json::to_value(&r).unwrap();
        assert_eq!(
            saved["appliedMigrations"],
            serde_json::json!(["builtin-agents"])
        );
        if let BackendKind::Acp { launch_command } = &mut r.backends[1].kind {
            *launch_command = COPILOT.opt_out_command.into();
        }
        assert!(r.migrate().is_empty());
        assert_eq!(command(&r, COPILOT.id), "copilot --acp");
    }

    #[test]
    fn an_opt_out_the_user_chose_stays_as_the_opt_out() {
        // Switched back to the vendor's server after the Wave 6/7 move.
        let mut r = Registry {
            backends: vec![
                acp_running(CLAUDE.id, CLAUDE.opt_out_command),
                acp_running(COPILOT.id, COPILOT.opt_out_command),
            ],
            applied_migrations: vec![
                "copilot-preset-to-adapter".into(),
                "claude-preset-to-adapter".into(),
            ],
            ..Default::default()
        };
        assert!(r.migrate().is_empty());
        assert_eq!(command(&r, CLAUDE.id), CLAUDE.opt_out_command);
        assert_eq!(command(&r, COPILOT.id), COPILOT.opt_out_command);
    }

    #[test]
    fn a_preset_from_before_wave_6_moves_to_the_adapter() {
        // A build from before the stack: the presets still run the vendors'
        // servers, and no move has run yet.
        let mut r = Registry {
            backends: vec![
                acp_running(CLAUDE.id, CLAUDE.opt_out_command),
                acp_running(COPILOT.id, COPILOT.opt_out_command),
                acp_running("mine", "copilot --acp"),
            ],
            ..Default::default()
        };
        assert_eq!(r.migrate().len(), 2);
        assert_eq!(command(&r, CLAUDE.id), CLAUDE.adapter_command);
        assert_eq!(command(&r, COPILOT.id), COPILOT.adapter_command);
        assert_eq!(command(&r, "mine"), "copilot --acp");
    }

    #[test]
    fn an_edited_preset_keeps_its_command_as_the_opt_out() {
        let mut r = Registry {
            backends: vec![
                acp_running(
                    CLAUDE.id,
                    "npx -y @agentclientprotocol/claude-agent-acp@0.118.1",
                ),
                acp_running(COPILOT.id, "copilot --acp --model gpt-5"),
            ],
            ..Default::default()
        };
        assert!(r.migrate().is_empty());
        assert_eq!(
            command(&r, CLAUDE.id),
            "npx -y @agentclientprotocol/claude-agent-acp@0.118.1"
        );
        assert_eq!(command(&r, COPILOT.id), "copilot --acp --model gpt-5");
    }

    #[test]
    fn a_deleted_preset_comes_back_as_a_built_in_and_a_turned_off_one_stays_off() {
        let mut off = acp_running(COPILOT.id, "npx -y @ai-leash/acp-copilot@0.1.0");
        off.enabled = false;
        let mut r = Registry {
            backends: vec![ollama("o", true, ""), off],
            default_backend_id: "o".into(),
            ..Default::default()
        };
        r.migrate();
        let r = r.reconciled();
        let ids: Vec<_> = r.backends.iter().map(|b| b.id.as_str()).collect();
        assert_eq!(ids, vec![CLAUDE.id, "o", COPILOT.id]);
        assert!(r.get(CLAUDE.id).unwrap().enabled);
        assert!(!r.get(COPILOT.id).unwrap().enabled);
        assert_eq!(command(&r, COPILOT.id), COPILOT.adapter_command);
        assert_eq!(r.default_backend_id, "o");
    }

    #[test]
    fn not_installed_is_kept_apart_from_turned_off() {
        let mut r = Registry {
            backends: vec![ollama("o", true, "qwen")],
            default_backend_id: CLAUDE.id.into(),
            ..Default::default()
        }
        .reconciled();
        // Claude Code isn't installed: it can't run, but stays on and the
        // chosen default, so installing it brings both back.
        r.unavailable
            .insert(CLAUDE.id.into(), "Install Claude Code".into());
        let claude = r.get(CLAUDE.id).unwrap();
        assert!(claude.enabled);
        assert!(!r.usable(claude));
        let r = r.reconciled();
        assert_eq!(r.default_backend_id, CLAUDE.id);
        assert_eq!(r.default_selection().0, COPILOT.id);
        let view = serde_json::to_value(r.view(None)).unwrap();
        let shown = |id: &str| {
            view["backends"]
                .as_array()
                .unwrap()
                .iter()
                .find(|b| b["id"] == id)
                .unwrap()
                .clone()
        };
        assert_eq!(shown(CLAUDE.id)["unavailable"], "Install Claude Code");
        assert_eq!(shown(CLAUDE.id)["builtin"], true);
        assert_eq!(shown(COPILOT.id)["unavailable"], serde_json::Value::Null);
        assert_eq!(shown("o")["builtin"], serde_json::Value::Null);
        // The saved file has neither.
        let saved = serde_json::to_string(&r).unwrap();
        assert!(!saved.contains("unavailable") && !saved.contains("builtin"));
        // Installed again: the default is Claude Code's once more.
        let mut r = r;
        r.unavailable.clear();
        assert_eq!(r.default_selection().0, CLAUDE.id);
        // Turned off by the user: the default moves for good.
        r.backends[0].enabled = false;
        let r = r.reconciled();
        assert_eq!(r.default_backend_id, COPILOT.id);
    }

    #[test]
    fn the_chosen_default_is_kept_else_the_first_enabled_acp_agent_or_backend() {
        let registry = Registry {
            backends: vec![ollama("o", true, ""), acp("a")],
            default_backend_id: "o".into(),
            ..Default::default()
        }
        .reconciled();
        assert_eq!(registry.default_backend_id, "o");
        let mut registry = Registry {
            backends: vec![ollama("o", true, ""), acp("a")],
            default_backend_id: String::new(),
            ..Default::default()
        };
        registry
            .unavailable
            .insert(CLAUDE.id.into(), "missing".into());
        registry
            .unavailable
            .insert(COPILOT.id.into(), "missing".into());
        let registry = registry.reconciled();
        assert_eq!(registry.default_backend_id, "a");
        let registry = Registry {
            backends: vec![ollama("off", false, ""), ollama("on", true, "")],
            default_backend_id: "gone".into(),
            unavailable: [CLAUDE.id, COPILOT.id]
                .map(|id| (id.to_string(), String::new()))
                .into(),
            ..Default::default()
        }
        .reconciled();
        assert_eq!(registry.default_backend_id, "on");
    }

    #[test]
    fn the_view_never_carries_an_api_key() {
        let registry = Registry {
            backends: vec![BackendConfig {
                id: "o".into(),
                label: "o".into(),
                enabled: true,
                native_settings: NativeSettings::default(),
                kind: BackendKind::OpenAiCompatible {
                    base_url: "u".into(),
                    api_key: "sk-secret".into(),
                    api_key_saved: true,
                    model: String::new(),
                },
                builtin: false,
                unavailable: None,
            }],
            default_backend_id: "o".into(),
            ..Default::default()
        };
        let view = serde_json::to_string(&registry.view(Some("locked".into()))).unwrap();
        assert!(!view.contains("sk-secret"));
        assert!(view.contains("\"apiKeySaved\":true"));
        // The key is in the file here, so the keychain error is shown.
        assert!(view.contains("locked"));
    }

    #[test]
    fn default_native_skips_an_acp_default() {
        let registry = Registry {
            backends: vec![acp("a"), ollama("o", true, "qwen")],
            default_backend_id: "a".into(),
            ..Default::default()
        };
        let native = registry.default_native();
        assert_eq!(native.model, "qwen");
    }
}
