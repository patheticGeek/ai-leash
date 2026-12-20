use super::{paginate_lines, truncate, DEFAULT_READ_LIMIT};
use crate::acp::AcpBackend;
use crate::backend::{Backend, BackgroundResult, NativeBackend};
use crate::db;
use crate::provider::EFFORT_LEVELS;
use crate::state::{AcpAgentCatalogEntry, AppState};
use crate::tools::{level_of, map_level, set_level, PermissionLevel};
use serde_json::{json, Value};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

pub(crate) fn spawn_sub_agent_def() -> Value {
    json!({
        "name": "spawn_sub_agent",
        "description": "Delegate one or more self-contained subtasks to fresh sub-agents, each with its own isolated context and the same tools (except spawn_sub_agent itself, so they can't spawn further sub-agents). If the request has multiple independent parts, list them all in `tasks` — they run concurrently, which is faster than doing them one at a time. If it's a single simple thing, or its parts depend on each other's results, either pass just one entry or don't call this at all and handle it yourself. This call returns immediately once the sub-agent(s) are spawned, without waiting for any of them to finish — each one's result (its final reply) is appended to this conversation as its own turn as soon as it's ready, and you'll automatically get a chance to react, without the user needing to say anything. A finished sub-agent keeps its context: to have one refine or extend its work, use message_sub_agent rather than spawning a new one. Use `list_sub_agents`/`read_sub_agent` if you need to check on one proactively instead of waiting. Pick the agent, model and effort for the work rather than leaving them to defaults: call list_agent_options first, then choose a stronger model and higher effort for hard work (design, tricky bugs, reviews) and a faster, cheaper one for simple lookups or mechanical edits; split tasks that need different choices into separate calls. Sub-agents run on your own agent unless `agent` names another, and with your permission level (mapped onto that agent's levels, never more access than you have).",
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
                            "prompt": { "type": "string", "description": "Full, self-contained instructions for the sub-agent" }
                        },
                        "required": ["description", "prompt"]
                    }
                },
                "agent": { "type": "string", "description": "Optional: WHICH BACKEND to run all subtasks through — the id or label of a configured external ACP agent (e.g. \"Claude Code\"), never a model name. Call list_agent_options first to see exactly what's configured; do not guess. Omit to run on your own agent (or, when you're AI Leash's own native agent, on your own provider)." },
                "model": { "type": "string", "description": "Optional: a real, concrete model id for all subtasks — call list_agent_options first and copy one of the exact names/ids it lists; do not guess. Without `agent`: one of the native provider's actual model ids (e.g. an Ollama tag like `llama3.1:8b`, or a real OpenAI-compatible model id) — NOT the provider's own name (never pass `\"ollama\"` here, that names the backend, not a model). With `agent` set: one of that specific agent's own listed models (e.g. `sonnet`, `opus`, `claude-opus-4-1`) — NOT the agent's own label (never pass `\"Claude Code\"` here, that goes in `agent`). Omit to reuse your current model (native), or the agent's default model." },
                "effort": { "type": "string", "description": "Optional reasoning effort for all subtasks — call list_agent_options first to see valid values, do not guess. Without `agent`: exactly one of low/medium/high, forwarded as the native provider's reasoning effort. With `agent`: one of that agent's own listed effort/thought-level values instead. Omit for your current effort (native) or the agent's default." }
            },
            "required": ["tasks"]
        }
    })
}

pub(crate) fn message_sub_agent_def() -> Value {
    json!({
        "name": "message_sub_agent",
        "description": "Continue a sub-agent you spawned that has finished: it picks up with its whole earlier context, works on your message, and its new final reply comes back to this conversation on its own, like its first result. Use it to have one refine, fix or extend what it did, instead of spawning a fresh one that would start from nothing. Not while it's still running: wait for its result first. Returns immediately.",
        "parameters": {
            "type": "object",
            "properties": {
                "sub_session_id": { "type": "string", "description": "The sub-agent's id, copied exactly from list_sub_agents or its result" },
                "message": { "type": "string", "description": "What to do next, self-contained enough to read alongside its earlier work" }
            },
            "required": ["sub_session_id", "message"]
        }
    })
}

pub(crate) fn list_sub_agents_def() -> Value {
    json!({
        "name": "list_sub_agents",
        "description": "List the sub-agents you've spawned via spawn_sub_agent (running and finished), most recent first. Use this to check progress, or to find the id to pass to read_sub_agent or message_sub_agent.",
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
        "description": "List the exact `agent`/`model`/`effort` values currently valid to pass to spawn_sub_agent — real model ids/names, real ACP agent ids/labels, and real effort levels, never a provider name like \"ollama\" or a guess. Call this before spawn_sub_agent whenever you want anything other than the default model, so you copy a value from here instead of guessing one.",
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
    /// Its cached mode option, which the parent's level is mapped onto.
    mode_options: Option<Value>,
    launch_command: String,
    model_value: Option<String>,
    effort_value: Option<String>,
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

    Ok(Some(AcpSubAgentTarget {
        label: entry.label,
        mode_options: entry.mode_options,
        launch_command: entry.launch_command,
        model_value,
        effort_value,
    }))
}

/// `args` with the parent chat's own agent filled in when the call names
/// none: a chat on an ACP agent (`parent_launch`, its connection's launch
/// command) spawns sub-agents on that same agent, on its default model and
/// effort unless the call picks them. A native parent changes nothing (its
/// sub-agents run on its own provider and model).
fn with_parent_agent(
    args: &Value,
    catalog: &[AcpAgentCatalogEntry],
    parent_launch: Option<&str>,
) -> Value {
    let mut args = args.clone();
    let entry = parent_launch.and_then(|launch| {
        catalog
            .iter()
            .find(|e| e.launch_command.trim() == launch.trim())
    });
    if let (Some(entry), Some(map)) = (entry, args.as_object_mut()) {
        if !map.contains_key("agent") {
            map.insert("agent".into(), Value::String(entry.id.clone()));
        }
    }
    args
}

/// `parent` is the conversation's own backend: its sub-agents run on the
/// parent's own agent (`with_parent_agent`; its native provider for a native
/// chat) unless `agent` names another, and each one's result
/// goes back through it (`Backend::deliver_background_result`).
pub(super) fn spawn_sub_agent(
    app: &AppHandle,
    state: &State<'_, AppState>,
    session_id: &str,
    call_id: Option<&str>,
    parent: &Arc<dyn Backend>,
    args: &Value,
) -> Result<String, String> {
    const TASK_SHAPE_HINT: &str = "Each entry in `tasks` must be an object with exactly two string fields: `description` (a short label) and `prompt` (full self-contained instructions for the sub-agent). Example: {\"tasks\": [{\"description\": \"count rs files\", \"prompt\": \"Count how many .rs files exist in the project and report the number.\"}]}. Retry the `spawn_sub_agent` call with that exact shape.";

    let tasks = args
        .get("tasks")
        .and_then(|v| v.as_array())
        .filter(|a| !a.is_empty())
        .ok_or_else(|| format!("missing or empty `tasks`. {TASK_SHAPE_HINT}"))?;
    // `agent` switches this whole batch to run through an external ACP
    // agent instead of the native provider — `model`/`effort` mean
    // something different in that case (that agent's own config options,
    // validated inside `resolve_acp_target`), so the native-only enum
    // check below only applies when no `agent` was given.
    let acp_catalog_snapshot = state.acp_agent_catalog.lock().unwrap().clone();
    let parent_launch = state
        .acp_sessions
        .lock()
        .unwrap()
        .get(session_id)
        .map(|s| s.launch_command.clone());
    let args = &with_parent_agent(args, &acp_catalog_snapshot, parent_launch.as_deref());
    let acp_target = resolve_acp_target(&acp_catalog_snapshot, args)?;
    let requested_model = args
        .get("model")
        .and_then(Value::as_str)
        .filter(|model| !model.trim().is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| parent.native().model.clone());
    let requested_effort = if acp_target.is_some() {
        None
    } else {
        requested_effort(args)?.or_else(|| parent.native().effort.clone())
    };
    // The parent's permission level, as a position in its own list of
    // levels, which each sub-agent maps onto its agent's (`map_level`).
    let parent_level = parent_level(state, session_id);
    // What gets persisted/shown in the Sub Agents tab — distinct from
    // `requested_model`/`requested_effort` above (which drive the native
    // path only): an ACP-backed batch shows the agent's label (plus its
    // selected model, if any) instead of the parent's native model string.
    let (display_model, display_effort): (String, Option<String>) = match &acp_target {
        Some(target) => {
            let model_suffix = target
                .model_value
                .as_deref()
                .map(|v| format!(" · {v}"))
                .unwrap_or_default();
            (
                format!("{}{model_suffix}", target.label),
                target.effort_value.clone(),
            )
        }
        None => (requested_model.clone(), requested_effort.clone()),
    };
    // What this batch's sub-agents run on.
    let task_backend: Arc<dyn Backend> = match acp_target {
        Some(target) => Arc::new(AcpBackend {
            launch_command: target.launch_command,
            model_value: target.model_value,
            effort_value: target.effort_value,
            mode_value: target
                .mode_options
                .as_ref()
                .and_then(|options| mapped_option(options, parent_level)),
            native: parent.native().clone(),
        }),
        None => Arc::new(NativeBackend {
            provider: parent.native().provider.clone(),
            model: requested_model,
            effort: requested_effort,
            settings: parent.native().settings.clone(),
        }),
    };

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
        let sub_session_id = Uuid::new_v4().to_string();
        // AI Leash's own level for it (its native tools, and an ACP
        // agent's own permission requests at Full access): the parent's,
        // mapped onto the three levels. It has no chat box of its own to
        // answer a request in, so it runs as freely as its parent, never more.
        {
            let (index, count) = parent_level;
            let level = PermissionLevel::ALL[map_level(index, count, PermissionLevel::ALL.len())];
            set_level(state, &sub_session_id, level);
        }

        // Registered before anything else can look this id up (its first
        // message write, its first tool call's root resolution) and moved
        // into the task below so it's dropped when the sub-agent ends.
        let link = crate::commands::SubAgentLink::new(app, session_id, &sub_session_id);
        db::record_sub_agent_started(
            &state.db,
            &sub_session_id,
            session_id,
            &description,
            &display_model,
            display_effort.as_deref(),
        );
        emit_agent_lifecycle(app, &sub_session_id, session_id, "running");
        let _ = app.emit(
            &format!("chat://{session_id}/subtask_start"),
            json!({
                "callId": call_id,
                "subSessionId": sub_session_id,
                "description": description,
                "prompt": prompt,
                "model": display_model,
                "effort": display_effort,
            }),
        );
        specs.push((description, prompt, sub_session_id, link));
    }

    // Every sub-agent runs fully detached (`run_in_background`) — this call
    // never waits on any of them.
    let count = specs.len();
    let labels: Vec<String> = specs.iter().map(|(d, _, _, _)| d.clone()).collect();

    for (description, prompt, sub_session_id, link) in specs {
        let runtime = SubAgentRuntime {
            backend: task_backend.clone(),
            parent: parent.clone(),
        };
        state
            .sub_agent_backends
            .lock()
            .unwrap()
            .insert(sub_session_id.clone(), runtime.clone());
        state
            .sub_agent_turns
            .lock()
            .unwrap()
            .entry(sub_session_id.clone())
            .or_default()
            .running = true;
        run_in_background(
            app,
            session_id,
            &sub_session_id,
            description,
            prompt,
            runtime,
            link,
            false,
        );
    }

    Ok(format!(
        "Spawned {count} sub-agent(s): {}. Results will be appended to this chat as each finishes — no need to call list_sub_agents or read_sub_agent to check, just continue or stop here and wait. To follow one up later, use message_sub_agent with its id.",
        labels.join(", ")
    ))
}

/// What a sub-agent runs on, and the backend of the parent its results go
/// back through — kept in `AppState::sub_agent_backends` so
/// `message_sub_agent` continues it on the same agent and model.
#[derive(Clone)]
pub(crate) struct SubAgentRuntime {
    backend: Arc<dyn Backend>,
    parent: Arc<dyn Backend>,
}

/// Runs one turn of sub-agent `sub_session_id` fully detached — nothing
/// waits on it. It records its own finish and hands its final reply back
/// to `parent_session_id`, which reacts with a new turn nobody typed (see
/// `Backend::deliver_background_result`). It gets its own fresh cancel
/// flag rather than sharing the parent's, so the Sub Agents tab's Stop
/// (`cancel_prompt`) can target it alone. `link` ties it to its parent
/// until the turn ends. The caller has marked the turn running in
/// `AppState::sub_agent_turns`; when it ends, exit notices that came in
/// meanwhile start the next one (`end_turn`). `follow_up`: the turn reacts
/// to such a notice, which the parent's header says.
#[allow(clippy::too_many_arguments)]
fn run_in_background(
    app: &AppHandle,
    parent_session_id: &str,
    sub_session_id: &str,
    description: String,
    prompt: String,
    runtime: SubAgentRuntime,
    link: crate::commands::SubAgentLink,
    follow_up: bool,
) {
    let app = app.clone();
    let session_id = parent_session_id.to_string();
    let sub_session_id = sub_session_id.to_string();
    tokio::spawn(async move {
        let state = app.state::<AppState>();
        let cancel_flag = Arc::new(AtomicBool::new(false));
        state
            .cancellations
            .lock()
            .unwrap()
            .insert(sub_session_id.clone(), cancel_flag.clone());
        let outcome = runtime
            .backend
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
        // Settled before the parent hears: handing it the result waits for
        // the parent's whole turn, in which it may message this sub-agent.
        let stopped = cancel_flag.load(std::sync::atomic::Ordering::SeqCst);
        end_turn(
            &app,
            &session_id,
            &sub_session_id,
            description.clone(),
            runtime.clone(),
            stopped,
        );

        let header = if follow_up {
            format!(
                "[Sub-agent \"{description}\" followed up after its background command ended (id {sub_session_id}; message_sub_agent continues it)]"
            )
        } else {
            format!(
                "[Sub-agent \"{description}\" finished (id {sub_session_id}; message_sub_agent continues it)]"
            )
        };
        runtime
            .parent
            .deliver_background_result(
                &app,
                &session_id,
                BackgroundResult {
                    tool: "sub_agent_result",
                    arguments: json!({ "sub_session_id": sub_session_id, "description": description }),
                    header,
                    result,
                },
            )
            .await;
    });
}

/// A sub-agent's turn in flight, and the exit notices of its background
/// commands that came in while it ran or while it can't run (a usage limit
/// stopped it), oldest first.
#[derive(Default)]
pub(crate) struct SubAgentTurn {
    running: bool,
    pending: Vec<String>,
}

impl SubAgentTurn {
    /// A notice came in: returns the prompt to start a turn with now, or
    /// keeps it for later when a turn is running or it's `limited`.
    fn notice(&mut self, notice: String, limited: bool) -> Option<String> {
        if self.running || limited {
            self.pending.push(notice);
            return None;
        }
        self.running = true;
        Some(notice)
    }

    /// The turn ended: returns the prompt for the next one, from the
    /// notices that came in meanwhile, unless there are none or it's
    /// `limited`. `stopped` (the user's Stop) drops them.
    fn finish(&mut self, stopped: bool, limited: bool) -> Option<String> {
        if stopped {
            self.pending.clear();
        }
        if self.pending.is_empty() || limited {
            self.running = false;
            return None;
        }
        Some(std::mem::take(&mut self.pending).join("\n\n"))
    }

    /// The parent continues it with `message`: the prompt, with the notices
    /// it was holding first, or `None` while a turn is running.
    fn message(&mut self, message: &str) -> Option<String> {
        if self.running {
            return None;
        }
        self.running = true;
        let mut parts = std::mem::take(&mut self.pending);
        parts.push(message.to_string());
        Some(parts.join("\n\n"))
    }
}

/// It can't take a turn on its own: a usage limit stopped it, and its
/// parent resumes it (`message_sub_agent`), which hands it what's pending.
fn is_limited(state: &AppState, sub_session_id: &str) -> bool {
    db::get_pending_rate_limit(&state.db, sub_session_id).is_some()
}

/// The turn just ended, its reply about to go back. Notices that came in meanwhile start
/// the next turn now, unless the user stopped it: then they're dropped, and
/// its commands still running end quietly — Stop means don't keep going.
fn end_turn(
    app: &AppHandle,
    parent_session_id: &str,
    sub_session_id: &str,
    description: String,
    runtime: SubAgentRuntime,
    stopped: bool,
) {
    let state = app.state::<AppState>();
    if stopped {
        for term in state.bg_terminals.for_session(sub_session_id) {
            term.silence();
        }
    }
    let limited = is_limited(&state, sub_session_id);
    let next = state
        .sub_agent_turns
        .lock()
        .unwrap()
        .entry(sub_session_id.to_string())
        .or_default()
        .finish(stopped, limited);
    if let Some(prompt) = next {
        start_turn(
            app,
            parent_session_id,
            sub_session_id,
            description,
            prompt,
            runtime,
            true,
        );
    }
}

/// Runs another turn of a finished sub-agent, already marked running in
/// `AppState::sub_agent_turns`.
fn start_turn(
    app: &AppHandle,
    parent_session_id: &str,
    sub_session_id: &str,
    description: String,
    prompt: String,
    runtime: SubAgentRuntime,
    follow_up: bool,
) {
    let state = app.state::<AppState>();
    let link = crate::commands::SubAgentLink::new(app, parent_session_id, sub_session_id);
    db::record_sub_agent_resumed(&state.db, sub_session_id);
    emit_agent_lifecycle(app, sub_session_id, parent_session_id, "running");
    run_in_background(
        app,
        parent_session_id,
        sub_session_id,
        description,
        prompt,
        runtime,
        link,
        follow_up,
    );
}

/// A background command sub-agent `sub_session_id` started has ended
/// (`terminal_tools::watch_exit`), and `notice` says how. An idle sub-agent
/// takes a turn on it now, and its reply goes to `parent_session_id` like
/// its first result did; a running one gets it when its turn ends; one a
/// usage limit stopped gets it when its parent resumes it. A sub-agent that
/// was deleted, or spawned before the app restarted, isn't told.
pub(crate) fn notify_sub_agent(
    app: &AppHandle,
    parent_session_id: &str,
    sub_session_id: &str,
    notice: String,
) {
    let state = app.state::<AppState>();
    let Some(description) = db::get_conversation(&state.db, sub_session_id)
        .map(|c| c.title.unwrap_or_else(|| "Sub-agent".into()))
    else {
        return;
    };
    let Some(runtime) = state
        .sub_agent_backends
        .lock()
        .unwrap()
        .get(sub_session_id)
        .cloned()
    else {
        return;
    };
    let limited = is_limited(&state, sub_session_id);
    let prompt = state
        .sub_agent_turns
        .lock()
        .unwrap()
        .entry(sub_session_id.to_string())
        .or_default()
        .notice(notice, limited);
    if let Some(prompt) = prompt {
        start_turn(
            app,
            parent_session_id,
            sub_session_id,
            description,
            prompt,
            runtime,
            true,
        );
    }
}

/// The `message_sub_agent` tool: continues a finished sub-agent of
/// `session_id`'s with `message`, on what it ran on before. Its new final
/// reply comes back like its first result did.
pub(super) fn message_sub_agent(
    app: &AppHandle,
    state: &State<'_, AppState>,
    session_id: &str,
    args: &Value,
) -> Result<String, String> {
    let given = args
        .get("sub_session_id")
        .and_then(Value::as_str)
        .map(str::trim)
        .ok_or("missing `sub_session_id`")?;
    let message = args
        .get("message")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .ok_or("missing or empty `message`")?;
    let meta = db::get_sub_agent_for_parent(&state.db, session_id, given).ok_or_else(|| {
        format!(
            "no sub-agent with id {given:?} in this conversation. Use list_sub_agents and copy the id exactly."
        )
    })?;
    if meta.status == "running" {
        return Err(format!(
            "Sub-agent {given} is still running. Wait for its result, then message it."
        ));
    }
    let runtime = state
        .sub_agent_backends
        .lock()
        .unwrap()
        .get(given)
        .cloned()
        .ok_or_else(|| {
            format!(
                "Sub-agent {given} was spawned before the app last restarted, so it can't be continued. Read its work with read_sub_agent and spawn a new one."
            )
        })?;
    let description = db::get_conversation(&state.db, given)
        .and_then(|c| c.title)
        .unwrap_or_else(|| "Sub-agent".into());

    // Exit notices it was holding (a usage limit stopped it) go ahead of
    // the message, so it reads them first.
    let prompt = state
        .sub_agent_turns
        .lock()
        .unwrap()
        .entry(given.to_string())
        .or_default()
        .message(message)
        .ok_or_else(|| {
            format!("Sub-agent {given} is still running. Wait for its result, then message it.")
        })?;
    start_turn(
        app,
        session_id,
        given,
        description.clone(),
        prompt,
        runtime,
        false,
    );
    Ok(format!(
        "Sent to sub-agent \"{description}\" ({given}). It carries on with its earlier context; its reply comes back to this chat on its own when it finishes."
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
    native: &NativeBackend,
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

/// The parent chat's permission level as `(position, count)` in its own
/// list, least access first: an ACP chat's mode option (our adapters'
/// permission levels, or a third-party agent's modes, taken in the order it
/// lists them), else AI Leash's own three levels.
fn parent_level(state: &AppState, session_id: &str) -> (usize, usize) {
    let acp = state
        .acp_sessions
        .lock()
        .unwrap()
        .get(session_id)
        .and_then(|s| s.mode_options.as_ref().and_then(selected_position));
    acp.unwrap_or_else(|| {
        (
            level_of(state, session_id).index(),
            PermissionLevel::ALL.len(),
        )
    })
}

/// A picker payload's (`model_options_payload`) selected option as
/// `(position, count)`.
fn selected_position(payload: &Value) -> Option<(usize, usize)> {
    let options = payload["options"].as_array()?;
    let current = payload["currentValue"].as_str()?;
    let index = options.iter().position(|o| o["value"] == current)?;
    Some((index, options.len()))
}

/// The value in a picker payload's options at the position `level` maps to
/// (`map_level`: by position, rounding down, first to first and last to
/// last).
fn mapped_option(payload: &Value, (index, count): (usize, usize)) -> Option<String> {
    let options = payload["options"].as_array()?;
    let at = map_level(index, count, options.len());
    options.get(at)?["value"].as_str().map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_idle_sub_agent_is_woken_by_an_exit_notice() {
        let mut turn = SubAgentTurn::default();
        assert_eq!(turn.notice("ended".into(), false), Some("ended".into()));
        assert!(turn.running);
        // Its reply went back and nothing else came in: idle again.
        assert_eq!(turn.finish(false, false), None);
        assert!(!turn.running);
    }

    #[test]
    fn notices_during_a_turn_start_the_next_one_together() {
        let mut turn = SubAgentTurn {
            running: true,
            ..Default::default()
        };
        assert_eq!(turn.notice("a ended".into(), false), None);
        assert_eq!(turn.notice("b ended".into(), false), None);
        assert_eq!(turn.finish(false, false), Some("a ended\n\nb ended".into()));
        assert!(turn.running);
        assert_eq!(turn.finish(false, false), None);
    }

    #[test]
    fn stopping_a_sub_agent_drops_its_notices() {
        let mut turn = SubAgentTurn {
            running: true,
            ..Default::default()
        };
        turn.notice("ended".into(), false);
        assert_eq!(turn.finish(true, false), None);
        assert!(!turn.running && turn.pending.is_empty());
    }

    #[test]
    fn a_limited_sub_agent_holds_notices_until_its_parent_resumes_it() {
        let mut turn = SubAgentTurn::default();
        assert_eq!(turn.notice("ended".into(), true), None);
        assert!(!turn.running);
        assert_eq!(turn.message("carry on"), Some("ended\n\ncarry on".into()));
        assert!(turn.pending.is_empty());
        // And a turn that ends on a limit keeps what came in meanwhile.
        turn.notice("later".into(), false);
        assert_eq!(turn.finish(false, true), None);
        assert_eq!(turn.pending, vec!["later".to_string()]);
    }

    #[test]
    fn a_running_sub_agent_cant_be_messaged() {
        let mut turn = SubAgentTurn {
            running: true,
            ..Default::default()
        };
        assert_eq!(turn.message("hi"), None);
    }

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
            mode_options: None,
            discovering: false,
        }
    }

    fn levels(values: &[&str], current: &str) -> Value {
        json!({
            "id": "mode",
            "currentValue": current,
            "options": values.iter().map(|v| json!({ "value": v })).collect::<Vec<_>>(),
        })
    }

    #[test]
    fn a_sub_agent_maps_the_parents_level_by_position() {
        let ours = ["ask-first", "auto-review", "full-access"];
        let five = ["a", "b", "c", "d", "e"];
        let parent = selected_position(&levels(&ours, "full-access")).unwrap();
        assert_eq!(parent, (2, 3));
        assert_eq!(
            mapped_option(&levels(&five, "a"), parent).as_deref(),
            Some("e")
        );
        // The middle rounds down onto a longer or shorter list.
        let parent = selected_position(&levels(&ours, "auto-review")).unwrap();
        assert_eq!(
            mapped_option(&levels(&five, "a"), parent).as_deref(),
            Some("c")
        );
        let parent = selected_position(&levels(&five, "d")).unwrap();
        assert_eq!(
            mapped_option(&levels(&ours, "ask-first"), parent).as_deref(),
            Some("auto-review")
        );
        // Same list: the same level.
        let parent = selected_position(&levels(&ours, "ask-first")).unwrap();
        assert_eq!(
            mapped_option(&levels(&ours, "full-access"), parent).as_deref(),
            Some("ask-first")
        );
        assert_eq!(selected_position(&levels(&ours, "gone")), None);
    }

    #[test]
    fn a_sub_agent_runs_on_its_parents_agent_unless_the_call_names_one() {
        let mut agent = test_agent("claude-code", "Claude Code");
        agent.launch_command = "ai-leash:acp-claude".into();
        let catalog = [agent];
        assert_eq!(
            with_parent_agent(&json!({}), &catalog, Some("ai-leash:acp-claude")),
            json!({ "agent": "claude-code" })
        );
        assert_eq!(
            with_parent_agent(
                &json!({ "agent": "other" }),
                &catalog,
                Some("ai-leash:acp-claude")
            ),
            json!({ "agent": "other" })
        );
        // A native parent, or an agent not in the catalog: nothing changes.
        assert_eq!(with_parent_agent(&json!({}), &catalog, None), json!({}));
        assert_eq!(
            with_parent_agent(&json!({}), &catalog, Some("gemini")),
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
