use crate::mcp_bridge;
use crate::state::{AcpSession, AppState};
use crate::thread_context::ThreadContext;
use agent_client_protocol::v1::schema as v1;
use agent_client_protocol::v1::schema::{
    AvailableCommand, AvailableCommandInput, EnvVariable, McpServer, McpServerStdio,
};
use agent_client_protocol::v2::schema as v2;
use serde_json::json;
use tauri::{AppHandle, Manager};

/// Attaches AI Leash's own MCP bridge (see `mcp_bridge`) to a new ACP
/// session so it can delegate sub-agents and read/write memory, told
/// what kind of thread it is (`THREAD_CONTEXT_ENV`) —
/// empty if the bridge hasn't finished binding yet (`lib.rs`'s `.setup()`
/// hook) or `current_exe()` fails, in which case the session just proceeds
/// without those tools rather than failing to connect at all.
pub(super) fn mcp_servers_for(
    app: &AppHandle,
    thread_id: &str,
    root: &std::path::Path,
    thread: &ThreadContext,
) -> Vec<McpServer> {
    let Some(bridge) = app.state::<AppState>().mcp_bridge.lock().unwrap().clone() else {
        return Vec::new();
    };
    let Ok(exe) = std::env::current_exe() else {
        return Vec::new();
    };
    vec![McpServer::Stdio(
        McpServerStdio::new("ai-leash", exe)
            .args(vec!["--mcp-bridge".to_string()])
            .env(vec![
                EnvVariable::new(mcp_bridge::PORT_ENV, bridge.port.to_string()),
                EnvVariable::new(mcp_bridge::TOKEN_ENV, bridge.token),
                EnvVariable::new(mcp_bridge::THREAD_ID_ENV, thread_id.to_string()),
                EnvVariable::new(mcp_bridge::PROJECT_ROOT_ENV, root.display().to_string()),
                EnvVariable::new(
                    mcp_bridge::THREAD_CONTEXT_ENV,
                    serde_json::to_string(thread).unwrap_or_default(),
                ),
            ]),
    )]
}

/// `mcp_servers_for`'s list in ACP v2's shape. Only stdio servers are ever
/// built there; anything else is dropped rather than guessed at.
pub(super) fn mcp_servers_v2(servers: &[McpServer]) -> Vec<v2::McpServer> {
    servers
        .iter()
        .filter_map(|s| match s {
            McpServer::Stdio(stdio) => Some(v2::McpServer::Stdio(
                v2::McpServerStdio::new(stdio.name.clone(), stdio.command.clone())
                    .args(stdio.args.clone())
                    .env(
                        stdio
                            .env
                            .iter()
                            .map(|e| v2::EnvVariable::new(e.name.clone(), e.value.clone()))
                            .collect(),
                    ),
            )),
            _ => None,
        })
        .collect()
}

/// One of an agent's session config options, in a form both protocol
/// versions map onto (`from_v1`/`from_v2`). Only `select` options are kept:
/// the thread toolbar's pickers are lists of choices, and ACP's other kinds
/// (`boolean`, future ones) have nothing to pick from.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct ConfigOption {
    /// `id` in v1, `configId` in v2.
    pub id: String,
    pub name: String,
    pub category: ConfigCategory,
    pub current_value: String,
    /// `(value, name, description)`, grouped options flattened in order.
    pub choices: Vec<(String, String, Option<String>)>,
    /// Our extension (model options only): the concrete model a choice
    /// stands for, by value (`_meta["sh.pgd.ai-leash"].resolvedModel`, an
    /// alias such as Claude's `opus` resolved).
    pub resolved: Vec<(String, String)>,
    /// Our extension: the model that actually answered last
    /// (`_meta["sh.pgd.ai-leash"].effectiveModel`), when the agent says.
    pub effective: Option<String>,
    /// Our extension: the choices that let the agent pick the model
    /// (`_meta["sh.pgd.ai-leash"].picksModel`, Claude's Default, Copilot's
    /// Auto): the transcript names the model that replied to each turn.
    pub picks_model: Vec<String>,
}

/// `field` of our namespace in a `_meta`, as a string.
fn our_string(meta: Option<&v2::Meta>, field: &str) -> Option<String> {
    meta.and_then(|m| m.get(super::extension::NAMESPACE))
        .and_then(|ours| ours.get(field))
        .and_then(|v| v.as_str())
        .map(str::to_string)
}

/// The ACP categories the thread toolbar looks options up by.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ConfigCategory {
    Model,
    ThoughtLevel,
    Mode,
    Other,
}

impl ConfigOption {
    pub(super) fn from_v1(options: &[v1::SessionConfigOption]) -> Vec<Self> {
        options
            .iter()
            .filter_map(|o| {
                let v1::SessionConfigKind::Select(select) = &o.kind else {
                    return None;
                };
                let flat: Vec<&v1::SessionConfigSelectOption> = match &select.options {
                    v1::SessionConfigSelectOptions::Ungrouped(opts) => opts.iter().collect(),
                    v1::SessionConfigSelectOptions::Grouped(groups) => {
                        groups.iter().flat_map(|g| &g.options).collect()
                    }
                    // `#[non_exhaustive]`: nothing else is defined today.
                    _ => vec![],
                };
                Some(Self {
                    id: o.id.to_string(),
                    name: o.name.clone(),
                    category: match o.category {
                        Some(v1::SessionConfigOptionCategory::Model) => ConfigCategory::Model,
                        Some(v1::SessionConfigOptionCategory::ThoughtLevel) => {
                            ConfigCategory::ThoughtLevel
                        }
                        Some(v1::SessionConfigOptionCategory::Mode) => ConfigCategory::Mode,
                        _ => ConfigCategory::Other,
                    },
                    current_value: select.current_value.to_string(),
                    choices: flat
                        .into_iter()
                        .map(|c| (c.value.to_string(), c.name.clone(), c.description.clone()))
                        .collect(),
                    resolved: Vec::new(),
                    effective: None,
                    picks_model: Vec::new(),
                })
            })
            .collect()
    }

    pub(super) fn from_v2(options: &[v2::SessionConfigOption]) -> Vec<Self> {
        options
            .iter()
            .filter_map(|o| {
                let v2::SessionConfigKind::Select(select) = &o.kind else {
                    return None;
                };
                let flat: Vec<&v2::SessionConfigSelectOption> = match &select.options {
                    v2::SessionConfigSelectOptions::Ungrouped(opts) => opts.iter().collect(),
                    v2::SessionConfigSelectOptions::Grouped(groups) => {
                        groups.iter().flat_map(|g| &g.options).collect()
                    }
                    // `#[non_exhaustive]`: nothing else is defined today.
                    _ => vec![],
                };
                Some(Self {
                    id: o.config_id.to_string(),
                    name: o.name.clone(),
                    category: match o.category {
                        Some(v2::SessionConfigOptionCategory::Model) => ConfigCategory::Model,
                        Some(v2::SessionConfigOptionCategory::ThoughtLevel) => {
                            ConfigCategory::ThoughtLevel
                        }
                        Some(v2::SessionConfigOptionCategory::Mode) => ConfigCategory::Mode,
                        _ => ConfigCategory::Other,
                    },
                    current_value: select.current_value.to_string(),
                    resolved: flat
                        .iter()
                        .filter_map(|c| {
                            our_string(c.meta.as_ref(), "resolvedModel")
                                .map(|r| (c.value.to_string(), r))
                        })
                        .collect(),
                    picks_model: flat
                        .iter()
                        .filter(|c| {
                            c.meta
                                .as_ref()
                                .and_then(|m| m.get(super::extension::NAMESPACE))
                                .and_then(|ours| ours.get("picksModel"))
                                .and_then(|v| v.as_bool())
                                .unwrap_or(false)
                        })
                        .map(|c| c.value.to_string())
                        .collect(),
                    choices: flat
                        .into_iter()
                        .map(|c| (c.value.to_string(), c.name.clone(), c.description.clone()))
                        .collect(),
                    effective: our_string(o.meta.as_ref(), "effectiveModel"),
                })
            })
            .collect()
    }

    /// Whether `value` is one of the choices.
    pub(super) fn offers(&self, value: &str) -> bool {
        self.choices.iter().any(|(v, _, _)| v == value)
    }
}

/// The frontend's picker payload: `{ id, name, currentValue, options: [{
/// value, name, description }] }`, grouped options flattened (the frontend
/// just needs a picker, not nested categories).
pub(super) fn model_options_payload(option: &ConfigOption) -> serde_json::Value {
    let flat: Vec<serde_json::Value> = option
        .choices
        .iter()
        .map(|(value, name, description)| {
            let mut choice = json!({ "value": value, "name": name, "description": description });
            if let Some((_, resolved)) = option.resolved.iter().find(|(v, _)| v == value) {
                choice["resolvedModel"] = json!(resolved);
            }
            if option.picks_model.contains(value) {
                choice["picksModel"] = json!(true);
            }
            choice
        })
        .collect();
    let mut payload = json!({
        "id": option.id,
        "name": option.name,
        "currentValue": option.current_value,
        "options": flat,
    });
    if let Some(effective) = &option.effective {
        payload["effectiveModel"] = json!(effective);
    }
    payload
}

/// The session config options the thread toolbar exposes, each found by its ACP
/// category and set the same way, with `session/set_config_option`.
///
/// ACP lets an agent advertise a "model" selector as one of its session
/// config options, but it's agent-defined and optional — most agents won't
/// have one. When present it's always a fixed list of choices (a `Select`),
/// never freeform text, so this is the only way a model can legitimately be
/// set for an ACP-backed session. Mode is the agent's own permission/approval
/// modes (e.g. "Default", "Accept Edits", "Plan Mode") — the thread toolbar's
/// permission picker shows these instead of AI Leash's Ask/Bypass when an
/// agent advertises them. ACP v2 dropped session modes as their own concept:
/// they are only ever this config option of category `mode`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ConfigKind {
    Model,
    Effort,
    Mode,
}

impl ConfigKind {
    pub(super) const ALL: [ConfigKind; 3] =
        [ConfigKind::Model, ConfigKind::Effort, ConfigKind::Mode];

    pub(super) fn category(self) -> ConfigCategory {
        match self {
            ConfigKind::Model => ConfigCategory::Model,
            ConfigKind::Effort => ConfigCategory::ThoughtLevel,
            ConfigKind::Mode => ConfigCategory::Mode,
        }
    }

    pub(super) fn find(self, options: &[ConfigOption]) -> Option<&ConfigOption> {
        options.iter().find(|o| o.category == self.category())
    }

    /// For error messages: "This ACP agent doesn't expose a {label} to select."
    pub(super) fn label(self) -> &'static str {
        match self {
            ConfigKind::Model => "model",
            ConfigKind::Effort => "effort level",
            ConfigKind::Mode => "mode",
        }
    }

    /// The ACP Events tab's name for a request setting this option.
    pub(super) fn debug_method(self) -> &'static str {
        match self {
            ConfigKind::Model => "session/set_model",
            ConfigKind::Effort => "session/set_effort",
            ConfigKind::Mode => "session/set_mode",
        }
    }

    pub(super) fn slot(self, session: &mut AcpSession) -> &mut Option<serde_json::Value> {
        match self {
            ConfigKind::Model => &mut session.model_options,
            ConfigKind::Effort => &mut session.effort_options,
            ConfigKind::Mode => &mut session.mode_options,
        }
    }
}

/// Replaces the cached options with an agent-sent list of config options (a
/// `session/new`/`session/resume`/`session/options` response, a set-option
/// response, a `config_option_update`). Each of these is the complete set
/// (ACP: "each list replaces the one the client holds"), so a kind missing
/// from it is cleared: a model switch can take away the effort picker.
pub(super) fn apply_config_options(session: &mut AcpSession, options: &[ConfigOption]) {
    for (kind, payload) in ConfigKind::ALL.into_iter().zip(snapshot(options)) {
        *kind.slot(session) = payload;
    }
}

/// Each `ConfigKind::ALL` kind's picker payload in `options`, `None` for a
/// kind it doesn't have.
fn snapshot(options: &[ConfigOption]) -> [Option<serde_json::Value>; 3] {
    ConfigKind::ALL.map(|kind| kind.find(options).map(model_options_payload))
}

/// The remembered picks that `options` can take as they are, in order — a
/// pick for an option the agent doesn't expose, or a value it no longer
/// offers, is dropped rather than sent to fail.
pub(super) fn reconcile_picks(
    picks: &[(ConfigKind, String)],
    options: &[ConfigOption],
) -> Vec<(String, String)> {
    picks
        .iter()
        .filter_map(|(kind, value)| {
            let option = kind.find(options)?;
            option
                .offers(value)
                .then(|| (option.id.clone(), value.clone()))
        })
        .collect()
}

/// The agent switched mode on its own (`current_mode_update` — e.g. leaving
/// plan mode) — moves the cached mode option's `currentValue` along with it,
/// if that mode is one of its options. Returns whether it was.
pub(super) fn apply_current_mode(session: &mut AcpSession, mode_id: &str) -> bool {
    set_current_mode(&mut session.mode_options, mode_id)
}

fn set_current_mode(mode_options: &mut Option<serde_json::Value>, mode_id: &str) -> bool {
    let Some(mode) = mode_options.as_mut() else {
        return false;
    };
    let known = mode["options"]
        .as_array()
        .is_some_and(|opts| opts.iter().any(|o| o["value"] == mode_id));
    if known {
        mode["currentValue"] = json!(mode_id);
    }
    known
}

/// An agent can (re-)announce its slash commands at any point in a session
/// (typically once, right after `NewSessionRequest`, but nothing stops it
/// from changing the set mid-thread — e.g. after `cd`-ing elsewhere),
/// which is why this rebuilds and re-emits the whole list rather than
/// diffing against a previous one. `input`'s `hint` (when present) is the
/// only shape ACP defines today — "all text typed after the command name is
/// passed through as-is" — so there's nothing structured to expose beyond
/// the placeholder text.
pub(super) fn available_commands_payload(commands: &[AvailableCommand]) -> serde_json::Value {
    let list: Vec<serde_json::Value> = commands
        .iter()
        .map(|c| {
            let hint = match &c.input {
                Some(AvailableCommandInput::Unstructured(u)) => Some(u.hint.clone()),
                // `#[non_exhaustive]` for forward compatibility with the
                // protocol — nothing else is defined today.
                Some(_) | None => None,
            };
            json!({ "name": c.name, "description": c.description, "hint": hint })
        })
        .collect();
    json!(list)
}

/// `available_commands_payload` for ACP v2's command list, where each entry
/// is typed (`command`, or kinds this client doesn't know, shown by name).
pub(super) fn available_commands_payload_v2(
    commands: &[v2::AvailableCommand],
) -> serde_json::Value {
    let list: Vec<serde_json::Value> = commands
        .iter()
        .filter_map(|c| match c {
            v2::AvailableCommand::Command(c) => {
                let hint = match &c.input {
                    Some(v2::AvailableCommandInput::Text(t)) => Some(t.hint.clone()),
                    _ => None,
                };
                Some(json!({ "name": c.name, "description": c.description, "hint": hint }))
            }
            v2::AvailableCommand::Other(o) => {
                Some(json!({ "name": o.name, "description": o.description, "hint": null }))
            }
            #[allow(unreachable_patterns)]
            _ => None,
        })
        .collect();
    json!(list)
}

pub(super) fn format_acp_error(error: &agent_client_protocol::Error) -> String {
    let base = match &error.data {
        Some(serde_json::Value::String(s)) => format!("{}: {s}", error.message),
        Some(other) => format!("{}: {other}", error.message),
        None => error.message.clone(),
    };
    // The crate reports a failed spawn (bad command, or the binary genuinely
    // isn't reachable) as an opaque OS error buried in `data`, indistinguishable
    // from any other internal error at a glance. `os error 2` is ENOENT — the
    // executable itself couldn't be found, which is almost always either a
    // typo in the launch command or a PATH problem (npx/copilot installed via
    // something like nvm that only exposes it to interactive shells, which is
    // why `env::fix_path_env` exists — but it can't help if the command is
    // simply wrong).
    if base.contains("os error 2") || base.contains("No such file or directory") {
        format!(
            "{base}\n\nThe agent's launch command couldn't be found. Check for a typo, that it's \
             installed, and that it's on PATH — or use its full path instead of relying on PATH \
             lookup (Settings → Agent backend)."
        )
    } else {
        base
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn available_commands_payload_flattens_hint_and_omits_it_when_absent() {
        use agent_client_protocol::v1::schema::UnstructuredCommandInput;

        let commands = vec![
            AvailableCommand::new("create_plan", "Draft an implementation plan").input(
                AvailableCommandInput::Unstructured(UnstructuredCommandInput::new("<goal>")),
            ),
            AvailableCommand::new("research_codebase", "Explore the codebase"),
        ];
        let payload = available_commands_payload(&commands);
        assert_eq!(
            payload,
            json!([
                { "name": "create_plan", "description": "Draft an implementation plan", "hint": "<goal>" },
                { "name": "research_codebase", "description": "Explore the codebase", "hint": null },
            ])
        );
    }

    #[test]
    fn formats_error_with_string_data() {
        let err = agent_client_protocol::Error::new(-32000, "Internal error").data(
            serde_json::Value::String("Process exited with 1: boom".to_string()),
        );
        assert_eq!(
            format_acp_error(&err),
            "Internal error: Process exited with 1: boom"
        );
    }

    #[test]
    fn formats_error_without_data() {
        let err = agent_client_protocol::Error::new(-32000, "Internal error");
        assert_eq!(format_acp_error(&err), "Internal error");
    }

    #[test]
    fn appends_a_hint_for_a_failed_spawn() {
        let err = agent_client_protocol::Error::new(-32000, "Internal error").data(
            serde_json::json!({"spawned_at": "jsonrpc.rs:1931:39", "data": "No such file or directory (os error 2)"}),
        );
        let formatted = format_acp_error(&err);
        assert!(formatted.contains("No such file or directory (os error 2)"));
        assert!(formatted.contains("couldn't be found"));
    }

    #[test]
    fn does_not_hint_for_an_unrelated_error() {
        let err = agent_client_protocol::Error::new(-32000, "Internal error").data(
            serde_json::Value::String("Process exited with 1: boom".to_string()),
        );
        assert!(!format_acp_error(&err).contains("couldn't be found"));
    }

    #[test]
    fn a_current_mode_update_moves_the_mode_only_to_a_known_option() {
        let mut modes = Some(json!({
            "id": "mode",
            "name": "Mode",
            "currentValue": "plan",
            "options": [
                { "value": "default", "name": "Default" },
                { "value": "plan", "name": "Plan Mode" },
            ],
        }));
        assert!(set_current_mode(&mut modes, "default"));
        assert_eq!(modes.as_ref().unwrap()["currentValue"], "default");
        assert!(!set_current_mode(&mut modes, "nope"));
        assert_eq!(modes.as_ref().unwrap()["currentValue"], "default");
        assert!(!set_current_mode(&mut None, "default"));
    }

    /// A v2 option list with a model and an effort option, effort's levels
    /// as given.
    fn v2_options(model: &str, efforts: Option<&[&str]>) -> Vec<ConfigOption> {
        let mut list = vec![json!({
            "type": "select", "configId": "model", "name": "Model", "category": "model",
            "currentValue": model,
            "options": [
                { "value": "small", "name": "Small" },
                { "value": "large", "name": "Large", "description": "Slower" },
            ],
        })];
        if let Some(efforts) = efforts {
            list.push(json!({
                "type": "select", "configId": "effort", "name": "Effort",
                "category": "thought_level", "currentValue": efforts[0],
                "options": efforts.iter().map(|e| json!({ "value": e, "name": e })).collect::<Vec<_>>(),
            }));
        }
        list.push(json!({
            "type": "boolean", "configId": "fast", "name": "Fast", "currentValue": false,
        }));
        let options: Vec<v2::SessionConfigOption> =
            serde_json::from_value(json!(list)).expect("v2 config options");
        ConfigOption::from_v2(&options)
    }

    #[test]
    fn v2_options_keep_selects_by_config_id() {
        let options = v2_options("small", Some(&["low", "high"]));
        assert_eq!(options.len(), 2, "the boolean option has nothing to pick");
        assert_eq!(options[0].id, "model");
        assert_eq!(options[0].category, ConfigCategory::Model);
        assert_eq!(
            model_options_payload(&options[0]),
            json!({
                "id": "model", "name": "Model", "currentValue": "small",
                "options": [
                    { "value": "small", "name": "Small", "description": null },
                    { "value": "large", "name": "Large", "description": "Slower" },
                ],
            })
        );
        assert_eq!(ConfigKind::Effort.find(&options).unwrap().id, "effort");
    }

    /// Remembered picks go out only where the advertised options take them
    /// as they are, in the order they were made.
    #[test]
    fn picks_are_reconciled_with_the_advertised_options() {
        let options = v2_options("small", Some(&["low", "high"]));
        let picks = vec![
            (ConfigKind::Effort, "high".to_string()),
            (ConfigKind::Model, "large".to_string()),
            (ConfigKind::Model, "gone".to_string()),
            (ConfigKind::Mode, "plan".to_string()),
        ];
        assert_eq!(
            reconcile_picks(&picks, &options),
            vec![
                ("effort".to_string(), "high".to_string()),
                ("model".to_string(), "large".to_string()),
            ]
        );
    }

    /// Each list is the agent's complete set: an option it no longer sends
    /// (effort, after switching to a model without levels) is cleared.
    #[test]
    fn a_new_snapshot_replaces_the_old_one_whole() {
        let [model, effort, mode] = snapshot(&v2_options("small", Some(&["low", "high"])));
        assert!(model.is_some() && effort.is_some() && mode.is_none());
        let [model, effort, _] = snapshot(&v2_options("large", None));
        assert_eq!(model.unwrap()["currentValue"], "large");
        assert!(effort.is_none());
    }

    #[test]
    fn mcp_servers_convert_to_v2_with_their_env() {
        let v1 = vec![McpServer::Stdio(
            McpServerStdio::new("ai-leash", "/bin/bridge")
                .args(vec!["--stdio".into()])
                .env(vec![EnvVariable::new("TOKEN", "t")]),
        )];
        // v2 tags each server with its transport.
        assert_eq!(
            serde_json::to_value(mcp_servers_v2(&v1)).unwrap(),
            json!([{
                "type": "stdio", "name": "ai-leash", "command": "/bin/bridge",
                "args": ["--stdio"], "env": [{ "name": "TOKEN", "value": "t" }],
            }])
        );
    }

    #[test]
    fn v2_commands_flatten_like_v1() {
        let commands: Vec<v2::AvailableCommand> = serde_json::from_value(json!([
            { "type": "command", "name": "plan", "description": "Plan it", "input": { "type": "text", "hint": "<goal>" } },
            { "type": "command", "name": "clear", "description": "Clear" },
        ]))
        .unwrap();
        assert_eq!(
            available_commands_payload_v2(&commands),
            json!([
                { "name": "plan", "description": "Plan it", "hint": "<goal>" },
                { "name": "clear", "description": "Clear", "hint": null },
            ])
        );
    }
}
