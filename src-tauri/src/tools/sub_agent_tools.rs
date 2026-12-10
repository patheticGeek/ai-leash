use super::{paginate_lines, truncate, DEFAULT_READ_LIMIT};
use crate::acp::AcpBackend;
use crate::agent_profiles::{self, AgentProfile};
use crate::backend::{Backend, NativeBackend, TaskResult};
use crate::db;
use crate::provider::EFFORT_LEVELS;
use crate::state::{AcpAgentCatalogEntry, AppState};
use serde_json::{json, Value};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

pub(crate) fn spawn_sub_agent_def(profiles: &[AgentProfile]) -> Value {
    let profile_help = if profiles.is_empty() {
        String::new()
    } else {
        format!(
            " To hand a piece of work to a specialist, set `profile` to one of these helper profiles (on the whole call, or per task) — it brings its own instructions and tool limits, and may pick its own agent/model; pick the one whose description fits the work, unprompted:\n{}",
            agent_profiles::catalog_lines(profiles)
        )
    };
    let names: Vec<&str> = profiles.iter().map(|p| p.name.as_str()).collect();
    let profile_schema = |scope: &str| {
        json!({
            "type": "string",
            "description": format!("Optional: the helper profile to run {scope} as — one of: {}. Omit for a generic sub-agent.", names.join(", ")),
        })
    };
    json!({
        "name": "spawn_sub_agent",
        "description": format!("Delegate one or more self-contained subtasks to fresh sub-agents, each with its own isolated context and the same tools (except spawn_sub_agent itself, so they can't spawn further sub-agents). If the request has multiple independent parts, list them all in `tasks` — they run concurrently, which is faster than doing them one at a time. If it's a single simple thing, or its parts depend on each other's results, either pass just one entry or don't call this at all and handle it yourself. This call returns immediately once the sub-agent(s) are spawned, without waiting for any of them to finish — each one's result is appended to this conversation as its own turn as soon as it's ready, and you'll automatically get a chance to react, without the user needing to say anything. Use `list_sub_agents`/`read_sub_agent` if you need to check on one proactively instead of waiting.{profile_help}"),
        "parameters": {
            "type": "object",
            "properties": {
                "tasks": {
                    "type": "array",
                    "description": "One entry per independent subtask to run concurrently",
                    "items": {
                        "type": "object",
                        "properties": {
                            "description": { "type": "string", "description": "Short (3-6 word) label for this subtask, shown to the user" },
                            "prompt": { "type": "string", "description": "Full, self-contained instructions for the sub-agent" },
                            "profile": profile_schema("this subtask")
                        },
                        "required": ["description", "prompt"]
                    }
                },
                "profile": profile_schema("every subtask without its own `profile`"),
                "agent": { "type": "string", "description": "Optional: WHICH BACKEND to run all subtasks through — the id or label of a configured external ACP agent (e.g. \"Claude Code\"), never a model name. Call list_agent_options first to see exactly what's configured; do not guess. Omit to use the profile's agent if it names one, else the default." },
                "model": { "type": "string", "description": "Optional: a real, concrete model id for all subtasks — call list_agent_options first and copy one of the exact names/ids it lists; do not guess. Without `agent`: one of the native provider's actual model ids (e.g. an Ollama tag like `llama3.1:8b`, or a real OpenAI-compatible model id) — NOT the provider's own name (never pass `\"ollama\"` here, that names the backend, not a model). With `agent` set: one of that specific agent's own listed models (e.g. `sonnet`, `opus`, `claude-opus-4-1`) — NOT the agent's own label (never pass `\"Claude Code\"` here, that goes in `agent`). Omit to reuse the profile's or the current model." },
                "effort": { "type": "string", "description": "Optional reasoning effort for all subtasks — call list_agent_options first to see valid values, do not guess. Without `agent`: exactly one of low/medium/high, forwarded as the native provider's reasoning effort. With `agent`: one of that agent's own listed effort/thought-level values instead. Omit for the profile's or the default." }
            },
            "required": ["tasks"]
        }
    })
}

pub(crate) fn list_sub_agents_def() -> Value {
    json!({
        "name": "list_sub_agents",
        "description": "List the sub-agents you've spawned via spawn_sub_agent (running and finished), most recent first. Use this to check progress, or to find the id to pass to read_sub_agent.",
        "parameters": { "type": "object", "properties": {}, "required": [] }
    })
}

pub(crate) fn read_sub_agent_def() -> Value {
    json!({
        "name": "read_sub_agent",
        "description": "Read the full prompt and transcript (including tool calls and the final result) of one sub-agent you spawned, by its sub_session_id. For long transcripts, prefer offset/limit over reading it all at once.",
        "parameters": {
            "type": "object",
            "properties": {
                "sub_session_id": { "type": "string", "description": "The sub-agent's id, copied exactly from list_sub_agents" },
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
        "description": "List the exact `profile`/`agent`/`model`/`effort` values currently valid to pass to spawn_sub_agent — the helper profiles with their descriptions, real model ids/names, real ACP agent ids/labels, and real effort levels, never a provider name like \"ollama\" or a guess. Call this before spawn_sub_agent whenever you want anything other than the default, so you copy a value from here instead of guessing one.",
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

/// A `spawn_sub_agent` call's resolved "run this batch through an external
/// ACP agent instead of the native provider" target — `None` unless the
/// call gave an `agent` argument matching an entry in
/// `state.acp_agent_catalog` (see that type's doc comment).
#[derive(Clone, Debug, PartialEq)]
struct AcpSubAgentTarget {
    label: String,
    launch_command: String,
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

/// Resolves `args.agent`/`args.model`/`args.effort` into an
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

    // Only a profile sets one (`with_profile`); there's no call argument.
    let mode_value = match args.get("mode").and_then(Value::as_str) {
        Some(wanted) => Some(
            resolve_acp_option_value(entry.mode_options.as_ref(), wanted).ok_or_else(|| {
                format!(
                    "agent {:?} has no cached mode matching {wanted:?} (asked for by the helper profile). Fix the profile's `mode`, or open a chat with this agent once so its modes are discovered.",
                    entry.label
                )
            })?,
        ),
        None => None,
    };

    Ok(Some(AcpSubAgentTarget {
        label: entry.label,
        launch_command: entry.launch_command,
        model_value,
        effort_value,
        mode_value,
    }))
}

/// `args` with a helper profile's agent/model/effort/mode filled in where the
/// call named nothing. What the call names wins; and a call naming another
/// agent than the profile's (or any agent, for a profile without one) keeps
/// the profile's model/effort/mode out, since they belong to its agent.
fn with_profile(args: &Value, profile: Option<&AgentProfile>) -> Value {
    let mut args = args.clone();
    let (Some(profile), Some(map)) = (profile, args.as_object_mut()) else {
        return args;
    };
    let compatible = match (map.get("agent").and_then(Value::as_str), &profile.agent) {
        (None, _) => true,
        (Some(given), Some(own)) => given.eq_ignore_ascii_case(own),
        (Some(_), None) => false,
    };
    if !compatible {
        return args;
    }
    for (key, value) in [
        ("agent", &profile.agent),
        ("model", &profile.model),
        ("effort", &profile.effort),
        ("mode", &profile.mode),
    ] {
        if let Some(value) = value.as_deref().filter(|v| !v.trim().is_empty()) {
            map.entry(key)
                .or_insert_with(|| Value::String(value.trim().to_string()));
        }
    }
    args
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

/// What one sub-agent runs on, resolved from the call, its profile and the
/// Settings defaults.
struct SubAgentTarget {
    backend: Arc<dyn Backend>,
    /// What the Sub Agents tab shows: an ACP agent's label (plus its model),
    /// or the native model.
    display_model: String,
    display_effort: Option<String>,
}

/// The Settings defaults for sub-agents, read once per call.
struct SubAgentDefaults {
    backend: String,
    model: String,
    effort: String,
    /// The configured backend is native (or unset), so the native path may
    /// take the configured model/effort.
    native: bool,
}

/// Resolves what a sub-agent with these `args` (the call's, with its
/// profile's filled in) runs on. Precedence: the call, then the profile,
/// then Settings, then the parent's own native model.
fn resolve_target(
    parent: &Arc<dyn Backend>,
    catalog: &[AcpAgentCatalogEntry],
    defaults: &SubAgentDefaults,
    args: &Value,
) -> Result<SubAgentTarget, String> {
    let args = &with_acp_defaults(
        args,
        catalog,
        &defaults.backend,
        &defaults.model,
        &defaults.effort,
    );
    // `agent` switches this sub-agent to run through an external ACP agent
    // instead of the native provider — `model`/`effort` mean something
    // different in that case (that agent's own config options, validated
    // inside `resolve_acp_target`), so the native-only enum check below only
    // applies when no `agent` was given.
    let acp_target = resolve_acp_target(catalog, args)?;
    Ok(match acp_target {
        Some(target) => {
            let model_suffix = target
                .model_value
                .as_deref()
                .map(|v| format!(" · {v}"))
                .unwrap_or_default();
            SubAgentTarget {
                display_model: format!("{}{model_suffix}", target.label),
                display_effort: target.effort_value.clone(),
                backend: Arc::new(AcpBackend {
                    launch_command: target.launch_command,
                    model_value: target.model_value,
                    effort_value: target.effort_value,
                    mode_value: target.mode_value,
                    native: parent.native().clone(),
                }),
            }
        }
        None => {
            let model = args
                .get("model")
                .and_then(Value::as_str)
                .filter(|model| !model.trim().is_empty())
                .map(str::to_string)
                .or_else(|| {
                    (defaults.native && !defaults.model.is_empty())
                        .then(|| defaults.model.clone())
                })
                .unwrap_or_else(|| parent.native().model.clone());
            let effort = requested_effort(args)?.or_else(|| {
                (defaults.native && !defaults.effort.is_empty()).then(|| defaults.effort.clone())
            });
            SubAgentTarget {
                display_model: model.clone(),
                display_effort: effort.clone(),
                backend: Arc::new(NativeBackend {
                    provider: parent.native().provider.clone(),
                    model,
                    effort,
                    settings: parent.native().settings.clone(),
                }),
            }
        }
    })
}

/// `parent` is the conversation's own backend: its sub-agents run on its
/// native provider unless `agent` (or their profile) names an ACP agent, and
/// each one's result goes back through it (`Backend::deliver_task_result`).
pub(super) fn spawn_sub_agent(
    app: &AppHandle,
    state: &State<'_, AppState>,
    session_id: &str,
    call_id: Option<&str>,
    parent: &Arc<dyn Backend>,
    args: &Value,
) -> Result<String, String> {
    const TASK_SHAPE_HINT: &str = "Each entry in `tasks` must be an object with two string fields: `description` (a short label) and `prompt` (full self-contained instructions for the sub-agent), plus an optional `profile`. Example: {\"tasks\": [{\"description\": \"count rs files\", \"prompt\": \"Count how many .rs files exist in the project and report the number.\"}]}. Retry the `spawn_sub_agent` call with that exact shape.";

    let tasks = args
        .get("tasks")
        .and_then(|v| v.as_array())
        .filter(|a| !a.is_empty())
        .ok_or_else(|| format!("missing or empty `tasks`. {TASK_SHAPE_HINT}"))?;
    let acp_catalog_snapshot = state.acp_agent_catalog.lock().unwrap().clone();
    let defaults = {
        let prefs = state.preferences.lock().unwrap();
        let backend = prefs.default_backend("sub-agent").trim().to_string();
        let native = backend.is_empty() || state.backends.lock().unwrap().is_native(&backend);
        SubAgentDefaults {
            model: prefs.default_model("sub-agent").trim().to_string(),
            effort: prefs.default_effort("sub-agent").trim().to_string(),
            backend,
            native,
        }
    };
    let default_permission = state
        .preferences
        .lock()
        .unwrap()
        .default_permission("sub-agent")
        .to_string();
    // The helper profiles this chat can use: built-ins, global, and its
    // project's (none for a projectless chat).
    let project = crate::commands::get_session_root(state.inner(), session_id)
        .ok()
        .filter(|_| crate::commands::session_has_project(state.inner(), session_id));
    let profiles = agent_profiles::effective(project.as_deref());
    let call_profile = args.get("profile").and_then(Value::as_str);

    // Everything is validated before anything starts, so a bad entry
    // doesn't leave half a batch running.
    struct Spec {
        description: String,
        prompt: String,
        profile: Option<AgentProfile>,
        target: SubAgentTarget,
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
            .or_else(|| t.get("instructions"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .ok_or_else(|| format!("a `tasks` entry is missing `prompt`. {TASK_SHAPE_HINT}"))?;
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
        let profile = t
            .get("profile")
            .and_then(Value::as_str)
            .or(call_profile)
            .filter(|name| !name.trim().is_empty())
            .map(|name| agent_profiles::find_in(&profiles, name))
            .transpose()?;
        let target = resolve_target(
            parent,
            &acp_catalog_snapshot,
            &defaults,
            &with_profile(args, profile.as_ref()),
        )
        .map_err(|e| match &profile {
            Some(p) => format!("helper profile `{}`: {e}", p.name),
            None => e,
        })?;
        specs.push(Spec {
            description,
            prompt,
            profile,
            target,
        });
    }

    let mut started = Vec::with_capacity(specs.len());
    for spec in specs {
        let sub_session_id = Uuid::new_v4().to_string();
        // Inherit the parent's bypass setting — same reasoning as
        // sharing its cancellation flag (see `run_sub_agent`'s doc
        // comment in chat.rs): a sub-agent has no textarea of its
        // own to show a permission popover above anyway. A profile's own
        // `permission` wins over both.
        {
            let mut bypass_set = state.permission_bypass.lock().unwrap();
            let bypass = match spec.profile.as_ref().and_then(|p| p.permission.as_deref()) {
                Some(permission) => permission == "bypass",
                None => bypass_set.contains(session_id) || default_permission == "bypass",
            };
            if bypass {
                bypass_set.insert(sub_session_id.clone());
            }
        }

        // Registered before anything else can look this id up (its first
        // message write, its first tool call's root resolution) and moved
        // into the task below so it's dropped when the sub-agent ends.
        let link = crate::commands::SubAgentLink::new(app, session_id, &sub_session_id);
        db::record_sub_agent_started(
            &state.db,
            &sub_session_id,
            session_id,
            &spec.description,
            &spec.target.display_model,
            spec.target.display_effort.as_deref(),
        );
        // Before its first turn reads its `ChatContext`, so its guidance and
        // tool rules are the profile's from the start.
        if let Some(profile) = &spec.profile {
            db::set_sub_agent_profile(&state.db, &sub_session_id, profile);
        }
        emit_agent_lifecycle(app, &sub_session_id, session_id, "running");
        let profile_name = spec.profile.as_ref().map(|p| p.name.clone());
        let _ = app.emit(
            &format!("chat://{session_id}/subtask_start"),
            json!({
                "callId": call_id,
                "subSessionId": sub_session_id,
                "description": spec.description,
                "prompt": spec.prompt,
                "model": spec.target.display_model,
                "effort": spec.target.display_effort,
                "profile": profile_name,
            }),
        );
        started.push((
            spec.description,
            spec.prompt,
            sub_session_id,
            link,
            spec.target.backend,
            profile_name,
        ));
    }

    // Every sub-agent always runs fully detached — this call never waits on
    // any of them. Each independently records its own finish and hands its
    // result back to the parent, which reacts with a new turn nobody typed
    // (see `Backend::deliver_task_result`). Each gets its own fresh cancel
    // flag rather than sharing the parent's, since nothing here awaits them
    // together.
    let count = started.len();
    let labels: Vec<String> = started
        .iter()
        .map(|(d, _, _, _, _, profile)| match profile {
            Some(p) => format!("{d} (as {p})"),
            None => d.clone(),
        })
        .collect();

    for (description, prompt, sub_session_id, link, task_backend, _) in started {
        let app = app.clone();
        let session_id = session_id.to_string();
        let parent = parent.clone();
        tokio::spawn(async move {
            let state = app.state::<AppState>();
            let cancel_flag = Arc::new(AtomicBool::new(false));
            // Registered under its own sub_session_id (not the parent's) so
            // the Sub Agents tab's Stop button (`cancel_prompt`) can target
            // this one task without touching the parent or its siblings.
            state
                .cancellations
                .lock()
                .unwrap()
                .insert(sub_session_id.clone(), cancel_flag.clone());
            let outcome = task_backend
                .run_task(&app, &session_id, &sub_session_id, &prompt, &cancel_flag)
                .await;
            state.cancellations.lock().unwrap().remove(&sub_session_id);
            let (status, result) = match outcome {
                Ok(text) => ("done", text),
                Err(e) => ("error", format!("Error: {e}")),
            };
            db::record_sub_agent_finished(&state.db, &sub_session_id, status);
            emit_agent_lifecycle(
                &app,
                &sub_session_id,
                &session_id,
                if status == "error" {
                    "failed"
                } else {
                    "stopped"
                },
            );
            // Nothing below resolves this sub-agent's root anymore — only the
            // parent's, which is handed the result next.
            drop(link);

            parent
                .deliver_task_result(
                    &app,
                    &session_id,
                    TaskResult {
                        sub_session_id,
                        description,
                        result,
                    },
                )
                .await;
        });
    }

    Ok(format!(
        "Spawned {count} sub-agent(s): {}. Results will be appended to this chat as each finishes — no need to call list_sub_agents or read_sub_agent to check, just continue or stop here and wait.",
        labels.join(", ")
    ))
}

/// Tells the frontend a sub-agent's `lifecycle` changed — one global event
/// with ids in the payload (see `src/data/subAgents.ts`'s listener, which
/// refetches `ownerId`'s sub-agent list), rather than per-sub-agent
/// `chat://{id}/done`/`error` listeners the frontend can only register after
/// `subtask_start` arrives, and so can miss for a sub-agent that finishes
/// near-instantly.
fn emit_agent_lifecycle(app: &AppHandle, conversation_id: &str, owner_id: &str, lifecycle: &str) {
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
    session_id: &str,
    native: &NativeBackend,
) -> Result<String, String> {
    let project = crate::commands::get_session_root(state.inner(), session_id)
        .ok()
        .filter(|_| crate::commands::session_has_project(state.inner(), session_id));
    let profiles = agent_profiles::effective(project.as_deref());
    let mut output = String::new();
    if !profiles.is_empty() {
        output.push_str("HELPER PROFILES — pass one as `profile` (on the call or per task) to run a subtask as that specialist. A profile brings its own instructions and tool limits, and may set its own agent/model/effort; anything you pass explicitly below still wins:\n");
        output.push_str(&agent_profiles::catalog_lines(&profiles));
        output.push_str("\n\n");
    }
    output.push_str(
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
            "\n\nACP AGENTS — pass one of these ids/labels as `agent`, then (optionally) one of THAT agent's own models/effort levels below as `model`/`effort`. Never pass an agent's own label as `model`, and never mix one agent's model name with a different agent's `agent` value:",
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
        return Ok("No sub-agents have been spawned by this session.".to_string());
    }
    let lines: Vec<String> = items
        .iter()
        .map(|s| {
            let timing = match s.finished_at {
                Some(f) => format!("finished (took {}s)", (f - s.started_at).max(0)),
                None => "running".to_string(),
            };
            format!("{} [{}] {} — \"{}\"", s.id, s.status, timing, s.description)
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

    fn profile(agent: Option<&str>, model: Option<&str>, mode: Option<&str>) -> AgentProfile {
        let mut p = agent_profiles::builtins().remove(0);
        p.agent = agent.map(str::to_string);
        p.model = model.map(str::to_string);
        p.mode = mode.map(str::to_string);
        p
    }

    fn parent() -> Arc<dyn Backend> {
        Arc::new(NativeBackend {
            provider: crate::provider::ProviderConfig::Ollama { host: String::new() },
            model: "parent-model".into(),
            effort: None,
            settings: Default::default(),
        })
    }

    fn no_defaults() -> SubAgentDefaults {
        SubAgentDefaults {
            backend: String::new(),
            model: String::new(),
            effort: String::new(),
            native: true,
        }
    }

    #[test]
    fn a_profile_fills_in_what_the_call_leaves_out() {
        let p = profile(Some("Claude Code"), Some("opus"), Some("plan"));
        assert_eq!(
            with_profile(&json!({}), Some(&p)),
            json!({ "agent": "Claude Code", "model": "opus", "mode": "plan" })
        );
        // The call's own values win.
        assert_eq!(
            with_profile(&json!({ "model": "sonnet" }), Some(&p)),
            json!({ "agent": "Claude Code", "model": "sonnet", "mode": "plan" })
        );
        // Another agent keeps the profile's model and mode out.
        assert_eq!(
            with_profile(&json!({ "agent": "Copilot" }), Some(&p)),
            json!({ "agent": "Copilot" })
        );
        // A profile without an agent leaves a call naming one alone.
        let native = profile(None, Some("llama3.1:8b"), None);
        assert_eq!(
            with_profile(&json!({ "agent": "Claude Code" }), Some(&native)),
            json!({ "agent": "Claude Code" })
        );
        assert_eq!(with_profile(&json!({}), None), json!({}));
    }

    #[test]
    fn spawning_by_profile_runs_on_its_agent_model_and_mode() {
        let catalog = [test_agent("claude-code", "Claude Code")];
        let p = profile(Some("Claude Code"), Some("opus"), Some("Plan Mode"));
        let args = with_profile(&json!({}), Some(&p));
        let acp = resolve_acp_target(&catalog, &args).unwrap().unwrap();
        assert_eq!(acp.model_value.as_deref(), Some("opus"));
        assert_eq!(acp.mode_value.as_deref(), Some("plan"));
        let target = resolve_target(&parent(), &catalog, &no_defaults(), &args).unwrap();
        assert_eq!(target.display_model, "Claude Code · opus");

        // A native profile's model; without one, the parent's.
        let native = profile(None, Some("llama3.1:8b"), None);
        let target = resolve_target(
            &parent(),
            &catalog,
            &no_defaults(),
            &with_profile(&json!({}), Some(&native)),
        )
        .unwrap();
        assert_eq!(target.display_model, "llama3.1:8b");
        let target = resolve_target(&parent(), &catalog, &no_defaults(), &json!({})).unwrap();
        assert_eq!(target.display_model, "parent-model");
    }

    #[test]
    fn a_profile_naming_a_mode_or_agent_that_isnt_there_is_refused() {
        let catalog = [test_agent("claude-code", "Claude Code")];
        let bad_mode = with_profile(&json!({}), Some(&profile(Some("claude-code"), None, Some("yolo"))));
        assert!(resolve_acp_target(&catalog, &bad_mode)
            .unwrap_err()
            .contains("mode"));
        let bad_agent = with_profile(&json!({}), Some(&profile(Some("nope"), None, None)));
        assert!(resolve_target(&parent(), &catalog, &no_defaults(), &bad_agent).is_err());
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
