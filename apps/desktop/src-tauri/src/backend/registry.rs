//! Every configured backend — Ollama connections, OpenAI-compatible APIs and
//! ACP agents — and which one a new conversation starts on. Owned here and
//! persisted to `backends.json` (`paths::versioned_file`); the frontend reads
//! it with `get_backends`, changes it only through the commands below, and
//! hears about every change on `backends://changed` (payload: the whole
//! registry). Commands that talk to a model take a backend id and resolve it
//! here, so connection details never cross the IPC boundary per call. API
//! keys live in the OS keychain (`secrets`), not the file, and never go back
//! to the frontend at all (`Registry::view`).

use super::{presets, secrets, Backend, NativeBackend};
use crate::acp::AcpBackend;
use crate::paths;
use crate::provider::ProviderConfig;
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackendConfig {
    /// Stable across label edits; conversations reference it.
    pub id: String,
    pub label: String,
    /// Switched off in Settings > Agents: kept, but hidden from the chat bar
    /// and never contacted.
    #[serde(default = "enabled_by_default")]
    pub enabled: bool,
    #[serde(default)]
    pub native_settings: NativeSettings,
    #[serde(flatten)]
    pub kind: BackendKind,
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
        /// The model last used on it — what a new conversation, and an ACP
        /// conversation's native sub-agents, start with.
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
    /// Where a brand-new conversation starts. Always an enabled backend's id
    /// when one exists (see `reconciled`).
    pub default_backend_id: String,
    /// One-time changes already made to this file (`migrate`), so each runs
    /// once: a user who undoes one keeps their choice.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub applied_migrations: Vec<String>,
}

/// A fresh install has no agents: the first-run setup dialog detects the
/// agent CLIs on `PATH` and adds the ones the user picks.
impl Default for Registry {
    fn default() -> Self {
        Registry {
            backends: Vec::new(),
            default_backend_id: String::new(),
            applied_migrations: Vec::new(),
        }
    }
}

impl Registry {
    pub fn get(&self, id: &str) -> Option<&BackendConfig> {
        self.backends.iter().find(|b| b.id == id)
    }

    /// Keeps the chosen `default_backend_id` while it is an enabled backend;
    /// otherwise falls back to the first enabled ACP agent, else the first
    /// enabled backend ("" with none).
    fn reconciled(mut self) -> Self {
        if self
            .get(&self.default_backend_id)
            .is_some_and(|b| b.enabled)
        {
            return self;
        }
        let first_acp = self
            .backends
            .iter()
            .find(|b| b.enabled && matches!(b.kind, BackendKind::Acp { .. }));
        self.default_backend_id = first_acp
            .or_else(|| self.backends.iter().find(|b| b.enabled))
            .map(|b| b.id.clone())
            .unwrap_or_default();
        self
    }

    /// The backend a conversation starts on when nothing picks one, with the
    /// model last used on it ("" for an ACP agent: its own default).
    pub fn default_selection(&self) -> (String, String) {
        let model = self
            .get(&self.default_backend_id)
            .map(|b| b.remembered_model().to_string())
            .unwrap_or_default();
        (self.default_backend_id.clone(), model)
    }

    /// Whether `id` is one of our own providers rather than an ACP agent —
    /// only those take the native `low`/`medium`/`high` effort levels.
    pub fn is_native(&self, id: &str) -> bool {
        self.get(id).is_some_and(BackendConfig::is_native)
    }

    /// What an ACP conversation's sub-agents run on when `spawn_sub_agent`
    /// names no agent: the default backend if it's native, else the first
    /// enabled native one, with the model last used on it.
    pub fn default_native(&self) -> NativeBackend {
        let native = |b: &&BackendConfig| b.enabled && b.is_native();
        let chosen = self
            .get(&self.default_backend_id)
            .filter(native)
            .or_else(|| self.backends.iter().find(native));
        match chosen {
            Some(b) => NativeBackend {
                provider: b.provider().expect("filtered to native backends"),
                model: b.remembered_model().to_string(),
                effort: None,
                settings: b.native_settings.clone(),
            },
            None => NativeBackend {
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

/// One-time preset moves (`Registry::migrate`): the marker saved once it
/// ran, the preset's id, and the exact command it moves from and to.
const PRESET_MIGRATIONS: [(&str, &str, &str, &str); 2] = [
    // GitHub Copilot: `copilot --acp` to AI Leash's own adapter.
    (
        "copilot-preset-to-adapter",
        presets::COPILOT_PRESET_ID,
        presets::COPILOT_CLI_COMMAND,
        presets::COPILOT_ADAPTER_COMMAND,
    ),
    // Claude Code: `claude-agent-acp` to AI Leash's own adapter.
    (
        "claude-preset-to-adapter",
        presets::CLAUDE_PRESET_ID,
        presets::CLAUDE_AGENT_ACP_COMMAND,
        presets::CLAUDE_ADAPTER_COMMAND,
    ),
];

impl Registry {
    fn migrated(&self, marker: &str) -> bool {
        self.applied_migrations.iter().any(|m| m == marker)
    }

    /// One-time changes to a saved registry. Returns the launch commands a
    /// backend moved between (`from`, `to`), so the caller can carry each
    /// chat's stored agent session over.
    ///
    /// - Each preset in `PRESET_MIGRATIONS` that still runs exactly its old
    ///   command switches to AI Leash's adapter. A preset whose command was
    ///   edited, and any other agent running the same command, are left
    ///   alone; so is everything once a migration has run, so switching the
    ///   preset back (Settings > Agents) sticks.
    fn migrate(&mut self) -> Vec<(String, String)> {
        let mut moved = Vec::new();
        for (marker, id, from, to) in PRESET_MIGRATIONS {
            if self.migrated(marker) {
                continue;
            }
            self.applied_migrations.push(marker.into());
            for b in &mut self.backends {
                if let BackendKind::Acp { launch_command } = &mut b.kind {
                    if b.id == id && launch_command.trim() == from {
                        moved.push((launch_command.clone(), to.to_string()));
                        *launch_command = to.into();
                    }
                }
            }
        }
        moved
    }
}

/// Runs `Registry::migrate` on a saved registry at startup. A first launch
/// (no `backends.json` yet) has nothing to migrate and must not create the
/// file, which would stop the one-time localStorage import. Each chat's
/// stored agent session is copied to the new command, so it tries to resume
/// the same agent session (both Copilot commands, and both Claude ones,
/// share their agent's session store); if that fails the chat starts a new one, as
/// for any session the agent no longer knows.
pub fn migrate_saved_registry(app: &AppHandle) {
    if !registry_path().exists() {
        return;
    }
    let pending = {
        let state = app.state::<AppState>();
        let r = state.backends.lock().unwrap();
        PRESET_MIGRATIONS
            .iter()
            .any(|(marker, ..)| !r.migrated(marker))
    };
    if !pending {
        return;
    }
    let mut moved = Vec::new();
    let _ = update(app, |r| {
        moved = r.migrate();
        Ok(())
    });
    let state = app.state::<AppState>();
    for (from, to) in moved {
        crate::db::copy_acp_agent_sessions(&state.db, &from, &to);
    }
}

/// Keys an earlier build wrote into `backends.json` move to the keychain —
/// run once at startup, off the main thread (the keychain may prompt).
pub fn move_file_keys_to_keychain(app: &AppHandle) {
    let has_file_keys = app
        .state::<AppState>()
        .backends
        .lock()
        .unwrap()
        .backends
        .iter()
        .any(|b| matches!(&b.kind, BackendKind::OpenAiCompatible { api_key, .. } if !api_key.is_empty()));
    if !has_file_keys {
        return;
    }
    let _ = update(app, |r| {
        let state = app.state::<AppState>();
        for b in &mut r.backends {
            store_api_key(&state, b, None);
        }
        Ok(())
    });
}

fn registry_path() -> PathBuf {
    paths::versioned_file("backends", "json")
}

/// `Default` on any read/parse failure — same idiom as the preferences file.
pub fn load_registry_from_disk() -> Registry {
    std::fs::read_to_string(registry_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Registry>(&s).ok())
        .unwrap_or_default()
        .reconciled()
}

fn save_registry_to_disk(registry: &Registry) -> Result<(), String> {
    let path = registry_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(registry).map_err(|e| e.to_string())?;
    std::fs::write(path, json).map_err(|e| e.to_string())
}

/// Applies `change`, reconciles the default, persists, publishes, and brings
/// the ACP catalog in line (a new or re-pointed agent gets discovered).
fn update(
    app: &AppHandle,
    change: impl FnOnce(&mut Registry) -> Result<(), String>,
) -> Result<RegistryView, String> {
    let state = app.state::<AppState>();
    let next = {
        let mut current = state.backends.lock().unwrap();
        let mut next = current.clone();
        change(&mut next)?;
        let next = next.reconciled();
        save_registry_to_disk(&next)?;
        *current = next.clone();
        next
    };
    let view = next.view(state.key_storage_error.lock().unwrap().clone());
    let _ = app.emit("backends://changed", &view);
    crate::acp::sync_catalog_with_registry(app);
    Ok(view)
}

/// Looks `id` up and builds the `Backend` that answers with it. `model` and
/// `effort` are the conversation's own choice; an ACP agent picks its model
/// over the live connection instead (`set_session_model`).
pub fn resolve(
    state: &AppState,
    id: &str,
    model: &str,
    effort: Option<&str>,
    agent_mode: Option<&str>,
) -> Result<Arc<dyn Backend>, String> {
    let registry = state.backends.lock().unwrap();
    let config = registry.get(id).ok_or_else(|| {
        "This agent was deleted in Settings > Agents. Pick another one from the chat bar."
            .to_string()
    })?;
    if !config.enabled {
        return Err(format!(
            "{} is turned off in Settings > Agents. Turn it back on, or pick another agent from the chat bar.",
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
        .ok_or_else(|| format!("no native backend with id {id:?}"))
}

/// Records `model` as the one last used on native backend `id`, so a new
/// conversation (and an ACP conversation's native sub-agents) start with it.
/// Only writes when it changed.
pub fn remember_model(app: &AppHandle, id: &str, model: &str) {
    if model.is_empty() {
        return;
    }
    let unchanged = app
        .state::<AppState>()
        .backends
        .lock()
        .unwrap()
        .get(id)
        .is_none_or(|b| !b.is_native() || b.remembered_model() == model);
    if unchanged {
        return;
    }
    let _ = update(app, |r| {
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
pub fn get_backends(state: State<'_, AppState>) -> BackendsSnapshot {
    BackendsSnapshot {
        view: state
            .backends
            .lock()
            .unwrap()
            .view(state.key_storage_error.lock().unwrap().clone()),
        persisted: registry_path().exists(),
    }
}

/// One-shot: replaces the registry with what the frontend had in
/// localStorage. Refused once `backends.json` exists, so a stale window
/// can't overwrite later edits.
#[tauri::command]
pub fn import_backends(app: AppHandle, registry: Registry) -> Result<RegistryView, String> {
    if registry_path().exists() {
        return Err("backends were already imported".into());
    }
    for backend in &registry.backends {
        backend.native_settings.validate()?;
    }
    update(&app, |r| {
        let state = app.state::<AppState>();
        *r = registry;
        for b in &mut r.backends {
            store_api_key(&state, b, None);
        }
        Ok(())
    })
}

/// Adds `config`, or replaces the backend with the same id.
#[tauri::command]
pub fn save_backend(app: AppHandle, mut config: BackendConfig) -> Result<RegistryView, String> {
    config.native_settings.validate()?;
    update(&app, |r| {
        let state = app.state::<AppState>();
        match r.backends.iter_mut().find(|b| b.id == config.id) {
            Some(existing) => {
                store_api_key(&state, &mut config, Some(existing));
                *existing = config;
            }
            None => {
                store_api_key(&state, &mut config, None);
                r.backends.push(config);
            }
        }
        Ok(())
    })
}

#[tauri::command]
pub fn delete_backend(app: AppHandle, id: String) -> Result<RegistryView, String> {
    // Best effort: a key left behind in the keychain is harmless, and a
    // failure here shouldn't keep the backend from being deleted.
    let _ = secrets::delete(&id);
    update(&app, |r| {
        r.backends.retain(|b| b.id != id);
        Ok(())
    })
}

#[tauri::command]
pub fn set_default_backend(app: AppHandle, id: String) -> Result<RegistryView, String> {
    update(&app, |r| {
        if !r.get(&id).is_some_and(|b| b.enabled) {
            return Err(format!("no enabled backend with id {id:?}"));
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
    state: State<'_, AppState>,
    backend_id: String,
) -> Result<Vec<crate::provider::ModelSummary>, String> {
    let Ok(provider) = provider_for(&state, &backend_id) else {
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
    state: State<'_, AppState>,
    backend_id: String,
    model: String,
) -> Result<Option<bool>, String> {
    let Ok(provider) = provider_for(&state, &backend_id) else {
        return Ok(None);
    };
    Ok(provider.client().supports_vision(&model).await)
}

/// Reachability for a native backend's health indicator — any HTTP response
/// counts: this checks the host, not the credentials.
#[tauri::command]
pub async fn check_backend_connection(
    state: State<'_, AppState>,
    backend_id: String,
) -> Result<bool, String> {
    let provider = provider_for(&state, &backend_id)?;
    Ok(provider.client().check_connection().await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fresh_install_has_no_agents() {
        let fresh = Registry::default().reconciled();
        assert!(fresh.backends.is_empty());
        assert!(fresh.default_backend_id.is_empty());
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
        }
    }

    fn acp(id: &str) -> BackendConfig {
        BackendConfig {
            id: id.into(),
            label: id.into(),
            enabled: true,
            native_settings: NativeSettings::default(),
            kind: BackendKind::Acp {
                launch_command: "agent".into(),
            },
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

    fn acp_running(id: &str, launch_command: &str) -> BackendConfig {
        BackendConfig {
            kind: BackendKind::Acp {
                launch_command: launch_command.into(),
            },
            ..acp(id)
        }
    }

    fn command(r: &Registry, id: &str) -> String {
        match &r.get(id).unwrap().kind {
            BackendKind::Acp { launch_command } => launch_command.clone(),
            _ => unreachable!(),
        }
    }

    #[test]
    fn the_copilot_preset_moves_to_the_adapter_once() {
        let mut r = Registry {
            backends: vec![
                acp_running(presets::COPILOT_PRESET_ID, "copilot --acp"),
                acp_running("mine", "copilot --acp"),
            ],
            ..Default::default()
        };
        assert_eq!(
            r.migrate(),
            vec![(
                "copilot --acp".to_string(),
                presets::COPILOT_ADAPTER_COMMAND.to_string()
            )]
        );
        assert_eq!(
            command(&r, presets::COPILOT_PRESET_ID),
            presets::COPILOT_ADAPTER_COMMAND
        );
        // Only the preset: a custom agent running the CLI is the user's.
        assert_eq!(command(&r, "mine"), "copilot --acp");
        // Switched back by the user: it stays.
        if let BackendKind::Acp { launch_command } = &mut r.backends[0].kind {
            *launch_command = "copilot --acp".into();
        }
        assert!(r.migrate().is_empty());
        assert_eq!(command(&r, presets::COPILOT_PRESET_ID), "copilot --acp");
        let saved = serde_json::to_value(&r).unwrap();
        assert_eq!(
            saved["appliedMigrations"],
            serde_json::json!(["copilot-preset-to-adapter", "claude-preset-to-adapter"])
        );
    }

    #[test]
    fn the_claude_preset_moves_to_the_adapter_once() {
        let mut r = Registry {
            backends: vec![
                acp_running(presets::CLAUDE_PRESET_ID, presets::CLAUDE_AGENT_ACP_COMMAND),
                acp_running("mine", presets::CLAUDE_AGENT_ACP_COMMAND),
            ],
            // Copilot's ran in an earlier version: Claude's still runs.
            applied_migrations: vec!["copilot-preset-to-adapter".into()],
            ..Default::default()
        };
        assert_eq!(
            r.migrate(),
            vec![(
                presets::CLAUDE_AGENT_ACP_COMMAND.to_string(),
                presets::CLAUDE_ADAPTER_COMMAND.to_string()
            )]
        );
        assert_eq!(
            command(&r, presets::CLAUDE_PRESET_ID),
            presets::CLAUDE_ADAPTER_COMMAND
        );
        assert_eq!(command(&r, "mine"), presets::CLAUDE_AGENT_ACP_COMMAND);
        // Switched back by the user: it stays.
        if let BackendKind::Acp { launch_command } = &mut r.backends[0].kind {
            *launch_command = presets::CLAUDE_AGENT_ACP_COMMAND.into();
        }
        assert!(r.migrate().is_empty());
        assert_eq!(
            command(&r, presets::CLAUDE_PRESET_ID),
            presets::CLAUDE_AGENT_ACP_COMMAND
        );
    }

    #[test]
    fn an_edited_claude_preset_is_left_alone() {
        let mut r = Registry {
            backends: vec![acp_running(
                presets::CLAUDE_PRESET_ID,
                "npx -y @agentclientprotocol/claude-agent-acp@0.118.1",
            )],
            ..Default::default()
        };
        assert!(r.migrate().is_empty());
        assert_eq!(
            command(&r, presets::CLAUDE_PRESET_ID),
            "npx -y @agentclientprotocol/claude-agent-acp@0.118.1"
        );
    }

    #[test]
    fn an_edited_copilot_preset_is_left_alone() {
        let mut r = Registry {
            backends: vec![acp_running(
                presets::COPILOT_PRESET_ID,
                "copilot --acp --model gpt-5",
            )],
            ..Default::default()
        };
        assert!(r.migrate().is_empty());
        assert_eq!(
            command(&r, presets::COPILOT_PRESET_ID),
            "copilot --acp --model gpt-5"
        );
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
        let registry = Registry {
            backends: vec![ollama("o", true, ""), acp("a")],
            default_backend_id: String::new(),
            ..Default::default()
        }
        .reconciled();
        assert_eq!(registry.default_backend_id, "a");
        let registry = Registry {
            backends: vec![ollama("off", false, ""), ollama("on", true, "")],
            default_backend_id: "gone".into(),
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
