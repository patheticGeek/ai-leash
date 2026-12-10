use super::{paginate_lines, truncate, DEFAULT_READ_LIMIT};
use crate::backend::Backend;
use crate::board::messaging::{self, Delivered};
use crate::db;
use crate::helpers::HelperSpec;
use crate::provider::EFFORT_LEVELS;
use crate::state::{AcpAgentCatalogEntry, AppState};
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

/// The per-agent settings a `spawn_sub_agent`/`start_helper` task entry (or
/// the call, for all of them) can give, besides its description and prompt.
fn helper_properties() -> Value {
    json!({
        "role": { "type": "string", "description": "Optional short role name you make up for it (e.g. \"planner\", \"reviewer\", \"test-writer\"), shown to the user." },
        "instructions": { "type": "string", "description": "Optional standing instructions for how it works and what its replies should contain, beyond the task itself (e.g. a reviewer's checklist)." },
        "tools": { "type": "array", "items": { "type": "string" }, "description": "Optional: the only tools it may use — tool names or the groups \"read\" (read/search files, memory, board), \"edit\" (change files) and \"execute\" (run commands). E.g. [\"read\"] for a read-only planner, [\"read\", \"execute\"] for a reviewer that runs tests. Omit for every tool." },
        "disallowed_tools": { "type": "array", "items": { "type": "string" }, "description": "Optional: tools or groups it may never use, even if `tools` allows them." },
        "agent": { "type": "string", "description": "Optional: WHICH BACKEND to run on — the id or label of a configured external ACP agent (e.g. \"Claude Code\"), never a model name. Call list_agent_options first; do not guess. Omit for the default." },
        "model": { "type": "string", "description": "Optional: a real model id copied from list_agent_options — of the native provider without `agent` (never the provider's own name like \"ollama\"), or of that agent with `agent` (never the agent's label). Omit for the default." },
        "effort": { "type": "string", "description": "Optional reasoning effort from list_agent_options: low/medium/high without `agent`, that agent's own levels with it." },
        "mode": { "type": "string", "description": "Optional, with `agent` only: one of that agent's session modes from list_agent_options (e.g. a read-only \"plan\" mode)." }
    })
}

/// The shared shape of `spawn_sub_agent` and `start_helper`: a `tasks` list
/// of agents to start, each with a label, a prompt and its settings.
fn start_agents_def(name: &str, description: &str, prompt: &str) -> Value {
    let mut item = json!({
        "description": { "type": "string", "description": "Short (3-6 word) label for its job, shown to the user" },
        "prompt": { "type": "string", "description": prompt }
    });
    let mut call = json!({
        "tasks": {
            "type": "array",
            "description": "One entry per agent to start; they run concurrently",
            "items": { "type": "object", "properties": {}, "required": ["description", "prompt"] }
        }
    });
    if let (Some(item), Some(call), Value::Object(extra)) = (
        item.as_object_mut(),
        call.as_object_mut(),
        helper_properties(),
    ) {
        for (k, v) in extra {
            item.insert(k.clone(), v.clone());
            call.insert(k, v);
        }
    }
    call["tasks"]["items"]["properties"] = item;
    json!({
        "name": name,
        "description": description,
        "parameters": { "type": "object", "properties": call, "required": ["tasks"] }
    })
}

const MAKE_THEM_UP: &str = "Make them up as you need them — nothing is set up beforehand: give each a `role` and, if useful, `instructions` and tool limits (`tools: [\"read\"]` keeps a planner or reviewer read-only), and pick its agent/model/effort if the default doesn't fit (list_agent_options). Independent parts go in one call so they run concurrently; for a single small thing, just do it yourself. Returns at once. Settings named on the call apply to every task that doesn't name its own.";

pub(crate) fn spawn_sub_agent_def() -> Value {
    start_agents_def(
        "spawn_sub_agent",
        &format!("Start one-shot sub-agents: fresh agents, each with its own context and your tools (except these sub-agent tools), that each do one self-contained piece of this request in the background and report back once. {MAKE_THEM_UP} Each one's result arrives in this chat as a message when it finishes, and you react on your own, without the user saying anything; then it's closed. For an agent to keep working with over several rounds, use start_helper instead."),
        "Full, self-contained instructions; its final reply is its result",
    )
}

pub(crate) fn start_helper_def() -> Value {
    start_agents_def(
        "start_helper",
        &format!("Start long-lived helpers: fresh agents, each with its own context and your tools (except these sub-agent tools), that stay open and work with you over several rounds — e.g. an implementer you hand step after step, or a reviewer you send each revision. {MAKE_THEM_UP} Whenever one finishes a turn, its reply arrives in this chat as a message and you react on your own. Answer it or give it more work with message_sub_agent, and close_sub_agent when you're done with it. The user can also write to it directly. For a single self-contained job, use spawn_sub_agent instead."),
        "Full, self-contained instructions for its first piece of work",
    )
}

pub(crate) fn message_sub_agent_def() -> Value {
    json!({
        "name": "message_sub_agent",
        "description": "Send a message to one of your open long-lived helpers (start_helper; one-shot sub-agents take no messages): answer its question, give feedback, or hand it its next piece of work. It answers with a turn of its own (once its current one ends, if it's busy), and that reply arrives in this chat like its others. Returns at once.",
        "parameters": {
            "type": "object",
            "properties": {
                "sub_session_id": { "type": "string", "description": "The helper's id, copied exactly from its reply or from list_sub_agents" },
                "message": { "type": "string", "description": "What to tell it — self-contained, as it only knows its own conversation" }
            },
            "required": ["sub_session_id", "message"]
        }
    })
}

pub(crate) fn close_sub_agent_def() -> Value {
    json!({
        "name": "close_sub_agent",
        "description": "Close one of your helpers once its work is done or no longer needed (or stop a one-shot sub-agent early): stops any turn in flight, and it takes no more messages. Its transcript stays readable with read_sub_agent.",
        "parameters": {
            "type": "object",
            "properties": {
                "sub_session_id": { "type": "string", "description": "The helper's id, copied exactly from its reply or from list_sub_agents" }
            },
            "required": ["sub_session_id"]
        }
    })
}

pub(crate) fn list_sub_agents_def() -> Value {
    json!({
        "name": "list_sub_agents",
        "description": "List the sub-agents and helpers you've started, most recent first, with each one's id, kind (one-shot or helper), role and whether it's working, waiting for you, or closed.",
        "parameters": { "type": "object", "properties": {}, "required": [] }
    })
}

pub(crate) fn read_sub_agent_def() -> Value {
    json!({
        "name": "read_sub_agent",
        "description": "Read the full transcript (messages, tool calls, replies) of one of your sub-agents or helpers, by its sub_session_id. For long transcripts, prefer offset/limit over reading it all at once.",
        "parameters": {
            "type": "object",
            "properties": {
                "sub_session_id": { "type": "string", "description": "The helper's id, copied exactly from list_sub_agents" },
                "offset": { "type": "integer", "description": "1-based line number to start reading from. Omit to start at line 1." },
                "limit": { "type": "integer", "description": "Maximum number of lines to return. Defaults to 2000." }
            },
            "required": ["sub_session_id"]
        }
    })
}

pub(crate) fn list_agent_options_def() -> Value {
    json!({
        "name": "list_agent_options",
        "description": "List the exact `agent`/`model`/`effort`/`mode` values currently valid to pass to spawn_sub_agent or start_helper — real model ids/names, real ACP agent ids/labels, their effort levels and modes, never a provider name like \"ollama\" or a guess. Call this before either whenever you want anything other than the default, so you copy a value from here instead of guessing one.",
        "parameters": { "type": "object", "properties": {}, "required": [] }
    })
}

fn requested_effort(args: &Value) -> Result<Option<String>, String> {
    let Some(effort) = args.get("effort") else {
        return Ok(None);
    };
    let effort = effort
        .as_str()
        .ok_or_else(|| format!("`effort` must be one of: {}", EFFORT_LEVELS.join(", ")))?;
    if EFFORT_LEVELS.contains(&effort) {
        Ok(Some(effort.to_string()))
    } else {
        Err(format!(
            "unrecognized `effort` {effort:?}; must be one of: {}",
            EFFORT_LEVELS.join(", ")
        ))
    }
}

/// A helper's resolved "run on an external ACP agent instead of the native
/// provider" target — `None` unless the
/// call gave an `agent` argument matching an entry in
/// `state.acp_agent_catalog` (see that type's doc comment).
#[derive(Clone, Debug, PartialEq)]
struct AcpSubAgentTarget {
    id: String,
    label: String,
    model_value: Option<String>,
    effort_value: Option<String>,
    mode_value: Option<String>,
}

/// Finds a `value` or `name` (case-insensitively) inside a cached
/// `model_options_payload`/`thought_level_options_payload`-shaped JSON
/// value's `options` array, returning the underlying `value` string
/// `SetSessionConfigOptionRequest` expects.
fn resolve_acp_option_value(options: Option<&Value>, wanted: &str) -> Option<String> {
    let opts = options?.get("options")?.as_array()?;
    opts.iter().find_map(|o| {
        let value = o.get("value")?.as_str()?;
        let name = o.get("name")?.as_str()?;
        (value.eq_ignore_ascii_case(wanted) || name.eq_ignore_ascii_case(wanted))
            .then(|| value.to_string())
    })
}

/// Resolves `args.agent`/`args.model`/`args.effort`/`args.mode` into an
/// `AcpSubAgentTarget` against the backend's cached ACP agent catalog —
/// `Ok(None)` when `agent` was omitted entirely (the ordinary native path).
/// Errors (rather than silently ignoring) an unrecognized `agent`, or a
/// `model`/`effort` that doesn't match any of that agent's cached options,
/// since a sub-agent silently running with the wrong backend/model is much
/// harder to notice than a rejected tool call. Takes a plain catalog slice
/// (the caller clones it out of `state.acp_agent_catalog`'s mutex) rather
/// than `State` directly, so this stays unit-testable without any Tauri
/// machinery.
fn resolve_acp_target(
    catalog: &[AcpAgentCatalogEntry],
    args: &Value,
) -> Result<Option<AcpSubAgentTarget>, String> {
    let Some(given) = args.get("agent").and_then(Value::as_str) else {
        return Ok(None);
    };
    let entry = catalog
        .iter()
        .find(|e| e.id.eq_ignore_ascii_case(given) || e.label.eq_ignore_ascii_case(given))
        .cloned()
        .ok_or_else(|| {
            let known: Vec<&str> = catalog.iter().map(|e| e.label.as_str()).collect();
            let known = if known.is_empty() {
                "none configured".to_string()
            } else {
                known.join(", ")
            };
            format!(
                "unrecognized `agent` {given:?}; configured ACP agents: {known}. Call list_agent_options to see what's available."
            )
        })?;

    let model_value = match args.get("model").and_then(Value::as_str) {
        Some(wanted) => Some(
            resolve_acp_option_value(entry.model_options.as_ref(), wanted).ok_or_else(|| {
                format!(
                    "agent {:?} has no cached model option matching {wanted:?}. Call list_agent_options to see valid values, or omit `model` to use its default.",
                    entry.label
                )
            })?,
        ),
        None => None,
    };
    let effort_value = match args.get("effort").and_then(Value::as_str) {
        Some(wanted) => Some(
            resolve_acp_option_value(entry.effort_options.as_ref(), wanted).ok_or_else(|| {
                format!(
                    "agent {:?} has no cached effort option matching {wanted:?}. Call list_agent_options to see valid values, or omit `effort` to use its default.",
                    entry.label
                )
            })?,
        ),
        None => None,
    };

    let mode_value = match args.get("mode").and_then(Value::as_str) {
        Some(wanted) => Some(
            resolve_acp_option_value(entry.mode_options.as_ref(), wanted).ok_or_else(|| {
                format!(
                    "agent {:?} has no cached mode matching {wanted:?}. Call list_agent_options to see valid values, or omit `mode` to use its default.",
                    entry.label
                )
            })?,
        ),
        None => None,
    };

    Ok(Some(AcpSubAgentTarget {
        id: entry.id,
        label: entry.label,
        model_value,
        effort_value,
        mode_value,
    }))
}

/// `args` with the sub-agent defaults from Settings filled in where the call
/// named nothing: when the configured backend is an ACP agent, `agent` is
/// that agent, and the configured model/effort go along as long as its
/// cached options still offer them. A native or unset backend changes
/// nothing here (the native path reads the defaults itself).
fn with_acp_defaults(
    args: &Value,
    catalog: &[AcpAgentCatalogEntry],
    backend_id: &str,
    model: &str,
    effort: &str,
) -> Value {
    let mut args = args.clone();
    let Some(entry) = catalog.iter().find(|e| e.id == backend_id) else {
        return args;
    };
    let Some(map) = args.as_object_mut() else {
        return args;
    };
    match map.get("agent").and_then(Value::as_str) {
        None => {
            map.insert("agent".into(), Value::String(entry.id.clone()));
        }
        Some(given)
            if !(entry.id.eq_ignore_ascii_case(given)
                || entry.label.eq_ignore_ascii_case(given)) =>
        {
            return args;
        }
        Some(_) => {}
    }
    for (key, wanted, options) in [
        ("model", model, entry.model_options.as_ref()),
        ("effort", effort, entry.effort_options.as_ref()),
    ] {
        if wanted.is_empty() || map.contains_key(key) {
            continue;
        }
        if resolve_acp_option_value(options, wanted).is_some() {
            map.insert(key.into(), Value::String(wanted.to_string()));
        }
    }
    args
}

/// What a helper runs on, as stored on its conversation row — the same
/// columns a chat's own agent pick uses, so its every turn (`messaging::wake`,
/// or the user typing in its tab) resolves it through the backend registry.
#[derive(Debug, PartialEq)]
struct HelperTarget {
    backend_id: String,
    /// "" for an ACP agent's own default.
    model: String,
    effort: Option<String>,
    mode: Option<String>,
}

/// The Settings defaults for sub-agents, and where a native helper falls
/// back to, read once per call.
struct SubAgentDefaults {
    backend: String,
    model: String,
    effort: String,
    /// The configured backend is native (or unset), so the native path may
    /// take the configured model/effort.
    native: bool,
    /// The native backend a helper runs on when nothing names one: the
    /// spawning chat's own if it's native, else the default native one.
    native_backend: String,
    /// That backend's model, when nothing names one.
    native_model: String,
}

/// Resolves what a helper with these `args` (its task entry's, over the
/// call's) runs on. Precedence: what's named, then Settings, then the
/// spawning chat's own native model.
fn resolve_target(
    catalog: &[AcpAgentCatalogEntry],
    defaults: &SubAgentDefaults,
    args: &Value,
) -> Result<HelperTarget, String> {
    let args = &with_acp_defaults(
        args,
        catalog,
        &defaults.backend,
        &defaults.model,
        &defaults.effort,
    );
    // `agent` switches it to an external ACP agent — `model`/`effort`/`mode`
    // are then that agent's own config options, validated inside
    // `resolve_acp_target`, so the native-only checks below don't apply.
    if let Some(target) = resolve_acp_target(catalog, args)? {
        return Ok(HelperTarget {
            backend_id: target.id,
            model: target.model_value.unwrap_or_default(),
            effort: target.effort_value,
            mode: target.mode_value,
        });
    }
    let backend_id = if defaults.native && !defaults.backend.is_empty() {
        defaults.backend.clone()
    } else {
        defaults.native_backend.clone()
    };
    if backend_id.is_empty() {
        return Err("No built-in provider is set up to run a helper on, and no `agent` was named. Pass an ACP agent from list_agent_options as `agent`.".into());
    }
    let model = args
        .get("model")
        .and_then(Value::as_str)
        .filter(|model| !model.trim().is_empty())
        .map(str::to_string)
        .or_else(|| (defaults.native && !defaults.model.is_empty()).then(|| defaults.model.clone()))
        .unwrap_or_else(|| defaults.native_model.clone());
    let effort = requested_effort(args)?.or_else(|| {
        (defaults.native && !defaults.effort.is_empty()).then(|| defaults.effort.clone())
    });
    Ok(HelperTarget {
        backend_id,
        model,
        effort,
        mode: None,
    })
}

/// A task entry's settings over the call's: `agent`, `model`, `effort` and
/// `mode` from the entry when it names an agent or any of them, else the
/// call's — never a mix of the two, since a model belongs to its agent.
fn task_args(call: &Value, task: &Value) -> Value {
    const KEYS: [&str; 4] = ["agent", "model", "effort", "mode"];
    let source = if KEYS.iter().any(|k| task.get(k).is_some()) {
        task
    } else {
        call
    };
    let mut out = serde_json::Map::new();
    for key in KEYS {
        if let Some(v) = source.get(key) {
            out.insert(key.into(), v.clone());
        }
    }
    Value::Object(out)
}

/// The spawning chat's own backend, for a helper that names none: its
/// native provider and model (an ACP chat's is the registry's default
/// native one).
fn native_fallback(
    state: &AppState,
    session_id: &str,
    parent: &Arc<dyn Backend>,
) -> (String, String) {
    let registry = state.backends.lock().unwrap();
    let own = db::get_conversation(&state.db, session_id)
        .and_then(|c| c.backend)
        .filter(|id| registry.is_native(id));
    match own {
        Some(id) => (id, parent.native().model.clone()),
        None => (
            registry.default_native_id().unwrap_or_default(),
            parent.native().model.clone(),
        ),
    }
}

/// Starts one agent per task entry: a one-shot sub-agent (`spawn_sub_agent`)
/// or, with `long_lived`, a helper (`start_helper`). Each is a hidden
/// conversation owned by `session_id` (`role = 'sub-agent'`), with its own
/// agent pick on its row, so it takes turns the way any chat does. Its first
/// prompt is delivered like a message from this chat (`messaging::wake`),
/// and each reply it finishes goes back here the same way
/// (`messaging::on_turn_end`), which closes a one-shot one after its first.
pub(super) fn spawn_sub_agent(
    app: &AppHandle,
    state: &State<'_, AppState>,
    session_id: &str,
    call_id: Option<&str>,
    parent: &Arc<dyn Backend>,
    args: &Value,
    long_lived: bool,
) -> Result<String, String> {
    let tool = if long_lived {
        "start_helper"
    } else {
        "spawn_sub_agent"
    };
    let task_shape_hint = format!("Each entry in `tasks` must be an object with two string fields: `description` (a short label) and `prompt` (full self-contained instructions), plus optional `role`, `instructions`, `tools`, `agent`, `model`, `effort`. Example: {{\"tasks\": [{{\"description\": \"review the diff\", \"role\": \"reviewer\", \"tools\": [\"read\", \"execute\"], \"prompt\": \"Review the uncommitted changes (git diff) for bugs and report each with path:line.\"}}]}}. Retry the `{tool}` call with that exact shape.");

    let tasks = args
        .get("tasks")
        .and_then(|v| v.as_array())
        .filter(|a| !a.is_empty())
        .ok_or_else(|| format!("missing or empty `tasks`. {task_shape_hint}"))?;
    // Settings > Chat has a default agent for each kind.
    let prefs_role = if long_lived { "helper" } else { "sub-agent" };
    let catalog = state.acp_agent_catalog.lock().unwrap().clone();
    let (native_backend, native_model) = native_fallback(state.inner(), session_id, parent);
    let defaults = {
        let prefs = state.preferences.lock().unwrap();
        let backend = prefs.default_backend(prefs_role).trim().to_string();
        let native = backend.is_empty() || state.backends.lock().unwrap().is_native(&backend);
        SubAgentDefaults {
            model: prefs.default_model(prefs_role).trim().to_string(),
            effort: prefs.default_effort(prefs_role).trim().to_string(),
            backend,
            native,
            native_backend,
            native_model,
        }
    };
    let bypass = state.permission_bypass.lock().unwrap().contains(session_id)
        || state
            .preferences
            .lock()
            .unwrap()
            .default_permission(prefs_role)
            == "bypass";
    let project_root = db::get_conversation(&state.db, session_id)
        .map(|c| c.project_root)
        .unwrap_or_default();

    // Everything is validated before anything starts, so a bad entry
    // doesn't leave half a batch running.
    struct Spec {
        description: String,
        prompt: String,
        helper: HelperSpec,
        target: HelperTarget,
    }
    let mut specs = Vec::with_capacity(tasks.len());
    for t in tasks {
        // Small/local models calling this schema sometimes reach for
        // familiar chat-message field names (`content`/`text`/`role`)
        // instead of `prompt`/`description` — accept the common
        // aliases rather than failing on an otherwise-correct call.
        let description = t
            .get("description")
            .or_else(|| t.get("title"))
            .or_else(|| t.get("name"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let prompt = t
            .get("prompt")
            .or_else(|| t.get("content"))
            .or_else(|| t.get("text"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .ok_or_else(|| format!("a `tasks` entry is missing `prompt`. {task_shape_hint}"))?;
        // If the model omitted a real description, derive a short,
        // distinguishable one from the prompt itself rather than
        // labeling every subtask identically as "Subtask".
        let description = description.unwrap_or_else(|| {
            let words: Vec<&str> = prompt.split_whitespace().take(6).collect();
            let mut label = words.join(" ");
            if label.len() > 40 {
                label.truncate(40);
            }
            if label.is_empty() {
                "Subtask".to_string()
            } else {
                label
            }
        });
        let helper = HelperSpec {
            long_lived,
            ..HelperSpec::from_args(t, args)?.unwrap_or_default()
        };
        let target = resolve_target(&catalog, &defaults, &task_args(args, t))?;
        specs.push(Spec {
            description,
            prompt,
            helper,
            target,
        });
    }

    let mut started = Vec::with_capacity(specs.len());
    for spec in specs {
        let id = Uuid::new_v4().to_string();
        db::record_sub_agent_started(
            &state.db,
            &id,
            session_id,
            &spec.description,
            &spec.target.model,
            spec.target.effort.as_deref(),
        );
        db::set_conversation_backend(
            &state.db,
            &id,
            &project_root,
            &spec.target.backend_id,
            Some(&spec.target.model),
            spec.target.effort.as_deref(),
            spec.target.mode.as_deref(),
        );
        // Its own permission mode from the start — the spawning chat's
        // Bypass (or the Settings default), never asked again by `wake`.
        db::set_conversation_permission_mode(
            &state.db,
            &id,
            &project_root,
            if bypass { "bypass" } else { "ask" },
        );
        if bypass {
            state.permission_bypass.lock().unwrap().insert(id.clone());
        }
        db::set_sub_agent_helper(&state.db, &id, &spec.helper);
        // Its checkout, permission prompts and board identity are its
        // parent's (`commands::top_level_session_id`).
        state
            .sub_agent_parents
            .lock()
            .unwrap()
            .insert(id.clone(), session_id.to_string());
        emit_agent_lifecycle(app, &id, session_id, "running");
        let role = spec.helper.role.clone();
        let _ = app.emit(
            &format!("chat://{session_id}/subtask_start"),
            json!({
                "callId": call_id,
                "subSessionId": id,
                "description": spec.description,
                "prompt": spec.prompt,
                "model": spec.target.model,
                "effort": spec.target.effort,
                "role": role,
                "longLived": long_lived,
            }),
        );
        if let Err(e) = messaging::wake(app, &id, session_id, spec.prompt.clone()) {
            db::set_sub_agent_lifecycle(&state.db, &id, "stopped");
            emit_agent_lifecycle(app, &id, session_id, "stopped");
            return Err(format!("couldn't start \"{}\": {e}", spec.description));
        }
        started.push(match role {
            Some(r) => format!("{} \"{}\" (`{id}`)", r, spec.description),
            None => format!("\"{}\" (`{id}`)", spec.description),
        });
    }

    Ok(if long_lived {
        format!(
            "Started {} helper(s): {}. Each one's replies will arrive in this chat as messages — no need to poll; continue or stop here and wait. Answer or redirect one with message_sub_agent, and close_sub_agent when it's done.",
            started.len(),
            started.join(", ")
        )
    } else {
        format!(
            "Started {} sub-agent(s): {}. Each one's result will arrive in this chat as a message when it finishes — no need to poll; continue or stop here and wait.",
            started.len(),
            started.join(", ")
        )
    })
}

/// Looks up `given` among `session_id`'s own helpers.
fn own_helper(state: &AppState, session_id: &str, given: &str) -> Result<(), String> {
    db::get_sub_agent_for_parent(&state.db, session_id, given)
        .map(|_| ())
        .ok_or_else(|| {
            format!(
                "no sub-agent or helper with id {given:?} in this conversation. Use list_sub_agents and copy the id exactly."
            )
        })
}

/// The `message_sub_agent` tool: a message from this chat to one of its
/// open helpers, which answers with a turn of its own.
pub(super) fn message_sub_agent(
    app: &AppHandle,
    state: &State<'_, AppState>,
    session_id: &str,
    args: &Value,
) -> Result<String, String> {
    let id = args
        .get("sub_session_id")
        .and_then(Value::as_str)
        .ok_or("missing `sub_session_id`")?;
    let message = args
        .get("message")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .ok_or("missing or empty `message`")?;
    own_helper(state.inner(), session_id, id)?;
    if !db::sub_agent_helper(&state.db, id).is_some_and(|h| h.long_lived) {
        return Err("That's a one-shot sub-agent: it takes no messages, and its result comes on its own. Use start_helper for one you can keep talking to.".into());
    }
    if !db::is_open_sub_agent(&state.db, id) {
        return Err(
            "That helper is closed. Start a new one with start_helper if you need more work done."
                .into(),
        );
    }
    Ok(match messaging::wake(app, id, session_id, message.to_string())? {
        Delivered::Now => "Sent; its reply will arrive in this chat.",
        Delivered::Queued => "Sent: it's still working and gets this once its current turn ends; its reply will arrive in this chat.",
        Delivered::Paused => "Left as a note: it has had too many agent messages in a row, so it won't answer automatically until the user writes to it.",
    }
    .to_string())
}

/// Closes helper `id`: stops a turn in flight, drops its connection, and
/// it takes no more messages. Shared by the `close_sub_agent` tool and the
/// Sub Agents tab (`commands`' `close_sub_agent`).
pub(crate) fn close_helper(app: &AppHandle, state: &AppState, id: &str) {
    let owner = db::sub_agent_parent(&state.db, id).unwrap_or_default();
    db::set_sub_agent_lifecycle(&state.db, id, "stopped");
    state.message_queue.hold(id);
    crate::backend::cancel(state, id);
    crate::chat::reconnect_after_turn(state, id);
    emit_agent_lifecycle(app, id, &owner, "stopped");
}

pub(super) fn close_sub_agent(
    app: &AppHandle,
    state: &State<'_, AppState>,
    session_id: &str,
    args: &Value,
) -> Result<String, String> {
    let id = args
        .get("sub_session_id")
        .and_then(Value::as_str)
        .ok_or("missing `sub_session_id`")?;
    own_helper(state.inner(), session_id, id)?;
    if !db::is_open_sub_agent(&state.db, id) {
        return Ok("It was already closed.".into());
    }
    close_helper(app, state.inner(), id);
    Ok("Closed.".into())
}

pub(crate) fn emit_agent_lifecycle(
    app: &AppHandle,
    conversation_id: &str,
    owner_id: &str,
    lifecycle: &str,
) {
    let _ = app.emit(
        "agent://lifecycle",
        json!({
            "conversationId": conversation_id,
            "ownerId": owner_id,
            "lifecycle": lifecycle,
        }),
    );
}

pub(super) async fn list_agent_options(
    state: &State<'_, AppState>,
    native: &crate::backend::NativeBackend,
) -> Result<String, String> {
    let mut output = String::from(
        "NATIVE PROVIDER — pass these to spawn_sub_agent WITHOUT an `agent` argument (omit `agent` entirely):\n",
    );
    let client = native.provider.client();
    let models = if client.capabilities().model_listing {
        client
            .list_models()
            .await
            .map_err(|e| e.message().to_string())
    } else {
        Ok(vec![])
    };
    match models {
        Ok(models) if models.is_empty() => {
            output.push_str(
                "  This OpenAI-compatible provider does not expose a model listing API — omit `model` too, to reuse the current model.",
            );
        }
        Ok(models) => {
            let ids = models
                .into_iter()
                .map(|model| model.name)
                .collect::<Vec<_>>();
            output.push_str(&format!("  model: {}", ids.join(", ")));
        }
        Err(error) => output.push_str(&format!("  Could not list provider models: {error}")),
    };
    output.push_str(&format!(
        "\n  effort: {} (a fixed level, not a model list)",
        EFFORT_LEVELS.join(", ")
    ));
    if !native.capabilities().effort {
        output.push_str(" — ignored by this provider");
    }
    // Guards against a common wrong guess: the provider's own name (e.g.
    // "ollama") is not a model id, and models calling this tool without
    // reading closely sometimes pass it as one anyway.
    output.push_str(
        "\n  Never pass the provider's own name (e.g. \"ollama\") as `model` — it is not a model id.",
    );

    let catalog = state.acp_agent_catalog.lock().unwrap().clone();
    if catalog.is_empty() {
        output.push_str(
            "\n\nNo external ACP agents configured — `agent` has nothing valid to select right now.",
        );
    } else {
        output.push_str(
            "\n\nACP AGENTS — pass one of these ids/labels as `agent`, then (optionally) one of THAT agent's own models/effort levels/modes below as `model`/`effort`/`mode`. Never pass an agent's own label as `model`, and never mix one agent's model name with a different agent's `agent` value:",
        );
        for entry in &catalog {
            output.push_str(&format!("\n- agent: {:?} (id: {})", entry.label, entry.id));
            match &entry.model_options {
                Some(options) => {
                    if let Some(names) = option_names(options) {
                        output.push_str(&format!("\n  model: {}", names.join(", ")));
                    }
                }
                None => output.push_str(
                    "\n  model: none cached yet — open a chat with this agent once to discover them",
                ),
            }
            if let Some(options) = &entry.effort_options {
                if let Some(names) = option_names(options) {
                    output.push_str(&format!("\n  effort: {}", names.join(", ")));
                }
            }
            if let Some(options) = &entry.mode_options {
                if let Some(names) = option_names(options) {
                    output.push_str(&format!("\n  mode: {}", names.join(", ")));
                }
            }
        }
    }

    Ok(output)
}

fn option_names(options: &Value) -> Option<Vec<&str>> {
    let opts = options.get("options")?.as_array()?;
    Some(
        opts.iter()
            .filter_map(|o| o.get("name")?.as_str())
            .collect(),
    )
}

pub(super) fn list_sub_agents(
    state: &State<'_, AppState>,
    session_id: &str,
) -> Result<String, String> {
    let items = db::list_sub_agents_for_parent(&state.db, session_id, 50);
    if items.is_empty() {
        return Ok("No sub-agents or helpers have been started by this chat.".to_string());
    }
    let lines: Vec<String> = items
        .iter()
        .map(|s| {
            let status = match s.status.as_str() {
                "running" => "working",
                "idle" => "waiting for a message",
                "error" => "failed",
                _ => "closed",
            };
            let role = s
                .role
                .as_deref()
                .map(|r| format!(" {r}"))
                .unwrap_or_default();
            let kind = if s.long_lived { "helper" } else { "one-shot" };
            format!("{}{role} ({kind}) [{status}] — \"{}\"", s.id, s.description)
        })
        .collect();
    Ok(truncate(lines.join("\n")))
}

pub(super) fn read_sub_agent(
    state: &State<'_, AppState>,
    session_id: &str,
    args: &Value,
) -> Result<String, String> {
    let given = args
        .get("sub_session_id")
        .and_then(|v| v.as_str())
        .ok_or("missing `sub_session_id`")?;
    let meta = db::get_sub_agent_for_parent(&state.db, session_id, given).ok_or_else(|| {
        format!(
            "no sub-agent with id {given:?} in this conversation. Use list_sub_agents and copy the id exactly."
        )
    })?;
    let messages = db::load_messages(&state.db, given);
    let mut transcript = format!("Status: {}\n\nPrompt:\n{}\n", meta.status, meta.prompt);
    for (i, m) in messages.iter().enumerate() {
        if i == 0 && m.role == "user" {
            continue; // already shown as "Prompt" above
        }
        transcript.push_str(&format!("\n### {}\n{}\n", m.role, m.content));
    }

    let offset = args.get("offset").and_then(|v| v.as_u64()).unwrap_or(1);
    let limit = args
        .get("limit")
        .and_then(|v| v.as_u64())
        .map(|v| v as usize)
        .unwrap_or(DEFAULT_READ_LIMIT);
    Ok(truncate(paginate_lines(
        &transcript,
        offset,
        limit,
        given,
        "read_sub_agent again",
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_supported_effort_levels() {
        for effort in ["low", "medium", "high"] {
            assert_eq!(
                requested_effort(&json!({ "effort": effort })),
                Ok(Some(effort.to_string()))
            );
        }
    }

    #[test]
    fn rejects_unsupported_effort_levels() {
        let error = requested_effort(&json!({ "effort": "xhigh" })).unwrap_err();
        assert!(error.contains("low, medium, high"));
    }

    #[test]
    fn omitting_effort_uses_provider_default() {
        assert_eq!(requested_effort(&json!({})), Ok(None));
    }

    fn test_agent(id: &str, label: &str) -> AcpAgentCatalogEntry {
        AcpAgentCatalogEntry {
            id: id.to_string(),
            label: label.to_string(),
            launch_command: format!("run-{id}"),
            model_options: Some(json!({
                "id": "model-opt",
                "name": "Model",
                "currentValue": "sonnet",
                "options": [
                    { "value": "sonnet", "name": "Claude Sonnet" },
                    { "value": "opus", "name": "Claude Opus" },
                ],
            })),
            effort_options: Some(json!({
                "id": "effort-opt",
                "name": "Thinking",
                "currentValue": "medium",
                "options": [
                    { "value": "low", "name": "Low" },
                    { "value": "high", "name": "High" },
                ],
            })),
            mode_options: Some(json!({
                "id": "mode",
                "name": "Mode",
                "currentValue": "default",
                "options": [
                    { "value": "default", "name": "Default" },
                    { "value": "plan", "name": "Plan Mode" },
                ],
            })),
            discovering: false,
        }
    }

    fn defaults() -> SubAgentDefaults {
        SubAgentDefaults {
            backend: String::new(),
            model: String::new(),
            effort: String::new(),
            native: true,
            native_backend: "ollama-1".into(),
            native_model: "parent-model".into(),
        }
    }

    #[test]
    fn a_task_names_its_own_agent_or_takes_the_calls() {
        let call = json!({ "agent": "Claude Code", "model": "opus", "tasks": [] });
        assert_eq!(
            task_args(&call, &json!({ "prompt": "p" })),
            json!({ "agent": "Claude Code", "model": "opus" })
        );
        // Never the call's model with the task's agent.
        assert_eq!(
            task_args(&call, &json!({ "agent": "Copilot" })),
            json!({ "agent": "Copilot" })
        );
        assert_eq!(task_args(&json!({}), &json!({})), json!({}));
    }

    #[test]
    fn a_helper_runs_on_the_named_agent_model_and_mode() {
        let catalog = [test_agent("claude-code", "Claude Code")];
        let target = resolve_target(
            &catalog,
            &defaults(),
            &json!({ "agent": "Claude Code", "model": "Claude Opus", "mode": "Plan Mode" }),
        )
        .unwrap();
        assert_eq!(
            target,
            HelperTarget {
                backend_id: "claude-code".into(),
                model: "opus".into(),
                effort: None,
                mode: Some("plan".into()),
            }
        );
        // An ACP agent's own default model is "".
        let target =
            resolve_target(&catalog, &defaults(), &json!({ "agent": "claude-code" })).unwrap();
        assert_eq!(target.model, "");
        assert!(resolve_target(
            &catalog,
            &defaults(),
            &json!({ "agent": "claude-code", "mode": "yolo" })
        )
        .unwrap_err()
        .contains("mode"));
    }

    #[test]
    fn a_native_helper_falls_back_to_settings_then_the_chats_own() {
        let catalog = [test_agent("claude-code", "Claude Code")];
        let target = resolve_target(&catalog, &defaults(), &json!({})).unwrap();
        assert_eq!(
            target,
            HelperTarget {
                backend_id: "ollama-1".into(),
                model: "parent-model".into(),
                effort: None,
                mode: None,
            }
        );
        let target = resolve_target(
            &catalog,
            &defaults(),
            &json!({ "model": "llama3.1:8b", "effort": "high" }),
        )
        .unwrap();
        assert_eq!(target.model, "llama3.1:8b");
        assert_eq!(target.effort.as_deref(), Some("high"));
        // A native Settings default wins over the chat's own backend.
        let configured = SubAgentDefaults {
            backend: "openai-1".into(),
            model: "gpt-x".into(),
            ..defaults()
        };
        let target = resolve_target(&catalog, &configured, &json!({})).unwrap();
        assert_eq!(
            (target.backend_id.as_str(), target.model.as_str()),
            ("openai-1", "gpt-x")
        );
        // An ACP Settings default makes it an ACP helper.
        let acp_default = SubAgentDefaults {
            backend: "claude-code".into(),
            native: false,
            ..defaults()
        };
        let target = resolve_target(&catalog, &acp_default, &json!({})).unwrap();
        assert_eq!(target.backend_id, "claude-code");
        // Nothing native to fall back to.
        let none = SubAgentDefaults {
            native_backend: String::new(),
            ..defaults()
        };
        assert!(resolve_target(&catalog, &none, &json!({})).is_err());
    }

    #[test]
    fn a_configured_acp_backend_fills_in_agent_model_and_effort() {
        let catalog = [test_agent("claude-code", "Claude Code")];
        let args = with_acp_defaults(&json!({}), &catalog, "claude-code", "opus", "high");
        assert_eq!(
            args,
            json!({ "agent": "claude-code", "model": "opus", "effort": "high" })
        );
        // What the call names wins, and an option the agent no longer offers is dropped.
        let args = with_acp_defaults(
            &json!({ "model": "sonnet" }),
            &catalog,
            "claude-code",
            "opus",
            "xhigh",
        );
        assert_eq!(args, json!({ "agent": "claude-code", "model": "sonnet" }));
        // Another agent named by the call keeps the defaults out.
        let args = with_acp_defaults(
            &json!({ "agent": "other" }),
            &catalog,
            "claude-code",
            "opus",
            "high",
        );
        assert_eq!(args, json!({ "agent": "other" }));
        // A native or unset backend isn't in the catalog: nothing changes.
        assert_eq!(
            with_acp_defaults(&json!({}), &catalog, "", "opus", "high"),
            json!({})
        );
    }

    #[test]
    fn omitting_agent_skips_the_acp_path_entirely() {
        assert_eq!(resolve_acp_target(&[], &json!({})), Ok(None));
    }

    #[test]
    fn rejects_an_unrecognized_agent() {
        let catalog = [test_agent("claude-code", "Claude Code")];
        let error = resolve_acp_target(&catalog, &json!({ "agent": "nonexistent" })).unwrap_err();
        assert!(error.contains("Claude Code"));
    }

    #[test]
    fn matches_an_agent_by_id_or_label_case_insensitively() {
        let catalog = [test_agent("claude-code", "Claude Code")];
        assert!(
            resolve_acp_target(&catalog, &json!({ "agent": "claude-code" }))
                .unwrap()
                .is_some()
        );
        assert!(
            resolve_acp_target(&catalog, &json!({ "agent": "CLAUDE CODE" }))
                .unwrap()
                .is_some()
        );
    }

    #[test]
    fn resolves_model_and_effort_by_value_or_name() {
        let catalog = [test_agent("claude-code", "Claude Code")];
        let target = resolve_acp_target(
            &catalog,
            &json!({ "agent": "Claude Code", "model": "Claude Opus", "effort": "low" }),
        )
        .unwrap()
        .unwrap();
        assert_eq!(target.model_value.as_deref(), Some("opus"));
        assert_eq!(target.effort_value.as_deref(), Some("low"));
    }

    #[test]
    fn rejects_a_model_not_offered_by_the_agent() {
        let catalog = [test_agent("claude-code", "Claude Code")];
        let error = resolve_acp_target(
            &catalog,
            &json!({ "agent": "Claude Code", "model": "gpt-5" }),
        )
        .unwrap_err();
        assert!(error.contains("Claude Code"));
    }
}
