use super::{paginate_lines, truncate, DEFAULT_READ_LIMIT};
use crate::acp::AcpBackend;
use crate::app_context::AppContext;
use crate::backend::{Backend, BackgroundResult, NativeBackend};
use crate::commands::ThreadRootInfo;
use crate::db;
use crate::provider::EFFORT_LEVELS;
use crate::state::{AcpAgentCatalogEntry, AppState};
use crate::thread::worktree::{self, Place, Worktrees};
use crate::thread::{self, list::sub_agents_changed};
use crate::tools::{level_of, map_level, set_level, PermissionLevel};
use ai_leash_protocol::transcript::ItemId;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use uuid::Uuid;

pub(crate) fn spawn_sub_agent_def() -> Value {
    json!({
        "name": "spawn_sub_agent",
        "description": "Delegate one or more self-contained jobs to fresh sub-agents, each with its own isolated context and the same tools (except spawn_sub_agent itself, so they can't spawn further sub-agents). If the request has multiple independent parts, list them all in `jobs` — they run concurrently, which is faster than doing them one at a time. If it's a single simple thing, or its parts depend on each other's results, either pass just one entry or don't call this at all and handle it yourself. This call returns immediately once the sub-agent(s) are spawned, without waiting for any of them to finish — each one's result (its final reply) is appended to this thread as its own turn as soon as it's ready, and you'll automatically get a chance to react, without the user needing to say anything. A finished sub-agent keeps its context: to have one refine or extend its work, use message_sub_agent rather than spawning a new one. Use `list_sub_agents`/`read_sub_agent` if you need to check on one proactively instead of waiting. Pick the agent, model and effort for the work rather than leaving them to defaults: call list_agent_options first, then choose a stronger model and higher effort for hard work (design, tricky bugs, reviews) and a faster, cheaper one for simple lookups or mechanical edits; split jobs that need different choices into separate calls. Sub-agents run on your own agent unless `agent` names another, and with your permission level (mapped onto that agent's levels, never more access than you have).",
        "parameters": {
            "type": "object",
            "properties": {
                "jobs": {
                    "type": "array",
                    "description": "One entry per independent sub-agent job to run concurrently",
                    "items": {
                        "type": "object",
                        "properties": {
                            "description": { "type": "string", "description": "Short (3-6 word) label for this job, shown to the user" },
                            "prompt": { "type": "string", "description": "Full, self-contained instructions for the sub-agent" },
                            "worktree": { "type": "string", "description": "Optional: the git worktree of this project it works in, by its path, its folder's name or its branch; \"main checkout\" for the project's own folder. It has to exist: `git worktree add` makes one, after which you call `set_needs_cleanup`. Omit for the checkout you're in now. It stays there, also when you continue it later." }
                        },
                        "required": ["description", "prompt"]
                    }
                },
                "agent": { "type": "string", "description": "Optional: WHICH AGENT to run all jobs on — the id or label of a configured external ACP agent (e.g. \"Claude Code\"), never a model name. Call list_agent_options first to see exactly what's configured; do not guess. Omit to run on your own agent (or, when you're AI Leash's own native agent, on your own provider)." },
                "model": { "type": "string", "description": "Optional: a real, concrete model id for all jobs — call list_agent_options first and copy one of the exact names/ids it lists; do not guess. Without `agent`: one of the native agent's actual model ids (e.g. an Ollama tag like `llama3.1:8b`, or a real OpenAI-compatible model id) — NOT the provider's own name (never pass `\"ollama\"` here, that names the provider, not a model). With `agent` set: one of that specific agent's own listed models (e.g. `sonnet`, `opus`, `claude-opus-4-1`) — NOT the agent's own label (never pass `\"Claude Code\"` here, that goes in `agent`). Omit to reuse your current model (native), or the agent's default model." },
                "effort": { "type": "string", "description": "Optional effort level for all jobs — call list_agent_options first to see valid values, do not guess. Without `agent`: exactly one of low/medium/high, forwarded as the native agent's effort level. With `agent`: one of that agent's own listed effort/thought-level values instead. Omit for your current effort (native) or the agent's default." }
            },
            "required": ["jobs"]
        }
    })
}

pub(crate) fn message_sub_agent_def() -> Value {
    json!({
        "name": "message_sub_agent",
        "description": "Continue a sub-agent you spawned that isn't running (finished, failed, or interrupted because the app quit while it ran — those show as error): it picks up with its whole earlier context, works on your message, and its new final reply comes back to this thread on its own, like its first result. Use it to have one refine, fix or extend what it did, instead of spawning a fresh one that would start from nothing. Not while it's still running: wait for its result first. Returns immediately.",
        "parameters": {
            "type": "object",
            "properties": {
                "sub_agent": { "type": "string", "description": "The sub-agent's handle or id, from list_sub_agents or the spawn_sub_agent result" },
                "message": { "type": "string", "description": "What to do next, self-contained enough to read alongside its earlier work" }
            },
            "required": ["sub_agent", "message"]
        }
    })
}

pub(crate) fn list_sub_agents_def() -> Value {
    json!({
        "name": "list_sub_agents",
        "description": "List the sub-agents you've spawned via spawn_sub_agent, most recent first, each with its status: running, done, or error (it failed, or was interrupted because the app quit while it ran; message_sub_agent continues either), and the worktree it works in when that isn't yours. Use this to check progress, or to find the id to pass to read_sub_agent or message_sub_agent.",
        "parameters": { "type": "object", "properties": {}, "required": [] }
    })
}

pub(crate) fn read_sub_agent_def() -> Value {
    json!({
        "name": "read_sub_agent",
        "description": "Read the full prompt and transcript (including tool calls and the final result) of one sub-agent you spawned, by its handle or id. For long transcripts, prefer offset/limit over reading it all at once.",
        "parameters": {
            "type": "object",
            "properties": {
                "sub_agent": { "type": "string", "description": "The sub-agent's handle or id, from list_sub_agents or the spawn_sub_agent result" },
                "offset": { "type": "integer", "description": "1-based line number to start reading from. Omit to start at line 1." },
                "limit": { "type": "integer", "description": "Maximum number of lines to return. Defaults to 2000." }
            },
            "required": ["sub_agent"]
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
    let Some(effort) = super::board_tools::effort_arg(args) else {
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
/// ACP agent instead of the native agent" target — `None` unless the
/// call gave an `agent` argument matching an entry in
/// `state.acp_agent_catalog` (see that type's doc comment).
#[derive(Clone, Debug, PartialEq)]
struct AcpSubAgentTarget {
    /// Its id in the backend registry (the catalog's ids are the registry's).
    id: String,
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
/// than the state, so it's easy to test.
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
    let effort_value = match super::board_tools::effort_arg(args).and_then(Value::as_str) {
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
        id: entry.id,
        label: entry.label,
        mode_options: entry.mode_options,
        launch_command: entry.launch_command,
        model_value,
        effort_value,
    }))
}

/// `args` with the parent thread's own agent filled in when the call names
/// none: a thread on an ACP agent (`parent_launch`, its connection's launch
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

/// `parent` is the thread's own backend: its sub-agents run on the
/// parent's own agent (`with_parent_agent`; its native agent for a native
/// thread) unless `agent` names another, and each one's result
/// goes back through it (`Backend::deliver_background_result`).
pub(super) fn spawn_sub_agent(
    ctx: &AppContext,
    thread_id: &str,
    call_id: Option<&str>,
    parent: &Arc<dyn Backend>,
    args: &Value,
) -> Result<String, String> {
    const JOB_SHAPE_HINT: &str = "Each entry in `jobs` must be an object with exactly two string fields: `description` (a short label) and `prompt` (full self-contained instructions for the sub-agent). Example: {\"jobs\": [{\"description\": \"count rs files\", \"prompt\": \"Count how many .rs files exist in the project and report the number.\"}]}. Retry the `spawn_sub_agent` call with that exact shape.";

    let state = &ctx.state;
    let jobs = args
        .get("jobs")
        .and_then(|v| v.as_array())
        .filter(|a| !a.is_empty())
        .ok_or_else(|| format!("missing or empty `jobs`. {JOB_SHAPE_HINT}"))?;
    // `agent` switches this whole batch to run through an external ACP
    // agent instead of the native agent — `model`/`effort` mean
    // something different in that case (that agent's own config options,
    // validated inside `resolve_acp_target`), so the native-only enum
    // check below only applies when no `agent` was given.
    let acp_catalog_snapshot = state.acp_agent_catalog.lock().unwrap().clone();
    let parent_launch = state
        .acp_sessions
        .lock()
        .unwrap()
        .get(thread_id)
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
    let parent_level = parent_level(state, thread_id);
    // AI Leash's own level for its sub-agents (its native tools, and an ACP
    // agent's own permission requests at Full access): the parent's, mapped
    // onto the three levels. A sub-agent has no composer of its own to
    // answer a request in, so it runs as freely as its parent, never more.
    let sub_level = {
        let (index, count) = parent_level;
        PermissionLevel::ALL[map_level(index, count, PermissionLevel::ALL.len())]
    };
    // What gets persisted/shown in the Sub-agents tab — distinct from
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
    // What this batch's sub-agents run on, and the same saved on each one's
    // row so it can be continued after a restart (`sub_agent_runtime`).
    let (task_backend, saved): (Arc<dyn Backend>, SavedRuntime) = match acp_target {
        Some(target) => {
            let mode_value = target
                .mode_options
                .as_ref()
                .and_then(|options| mapped_option(options, parent_level));
            let saved = SavedRuntime {
                backend_id: target.id,
                model: target.model_value.clone(),
                effort: target.effort_value.clone(),
                mode: mode_value.clone(),
                permission_level: sub_level.id().to_string(),
            };
            let backend = Arc::new(AcpBackend {
                launch_command: target.launch_command,
                model_value: target.model_value,
                effort_value: target.effort_value,
                mode_value,
                native: parent.native().clone(),
            });
            (backend, saved)
        }
        None => {
            let saved = SavedRuntime {
                backend_id: parent.native().id.clone(),
                model: (!requested_model.is_empty()).then(|| requested_model.clone()),
                effort: requested_effort.clone(),
                mode: None,
                permission_level: sub_level.id().to_string(),
            };
            let backend = Arc::new(NativeBackend {
                id: parent.native().id.clone(),
                provider: parent.native().provider.clone(),
                model: requested_model,
                effort: requested_effort,
                settings: parent.native().settings.clone(),
            });
            (backend, saved)
        }
    };
    let saved = serde_json::to_string(&saved).map_err(|e| e.to_string())?;

    let root = crate::commands::get_thread_root(state, thread_id)?;
    // All of them, before any starts.
    let checkouts = checkouts(&root, jobs)?;

    let mut specs = Vec::with_capacity(jobs.len());
    for (t, checkout) in jobs.iter().zip(checkouts) {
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
            .ok_or_else(|| format!("a `jobs` entry is missing `prompt`. {JOB_SHAPE_HINT}"))?;
        // If the model omitted a real description, derive a short,
        // distinguishable one from the prompt itself rather than
        // labeling every job identically as "Sub-agent job".
        let description = description.unwrap_or_else(|| {
            let words: Vec<&str> = prompt.split_whitespace().take(6).collect();
            let mut label = words.join(" ");
            if label.len() > 40 {
                label.truncate(40);
            }
            if label.is_empty() {
                "Sub-agent job".to_string()
            } else {
                label
            }
        });
        let sub_thread_id = Uuid::new_v4().to_string();
        set_level(state, &sub_thread_id, sub_level);

        // Registered before anything else can look this id up (its first
        // message write, its first tool call's root resolution) and moved
        // into the task below so it's dropped when the sub-agent ends.
        let link = crate::commands::SubAgentLink::new(state, thread_id, &sub_thread_id);
        db::record_sub_agent_started(
            &state.db,
            &sub_thread_id,
            thread_id,
            &description,
            &display_model,
            display_effort.as_deref(),
        );
        db::save_sub_agent_runtime(&state.db, &sub_thread_id, &saved);
        if let Some(folder) = checkout {
            db::set_sub_agent_checkout(&state.db, &sub_thread_id, &folder.to_string_lossy());
        }
        sub_agents_changed(state, thread_id);
        // The transcript shows it on the call that started it. An external
        // agent doesn't say which call that is: see `link_spawned`.
        let call = call_id.and_then(|id| db::find_call(&state.db, thread_id, id));
        if let Some(call) = call {
            db::set_started_by(&state.db, &sub_thread_id, call);
            thread::live::item_saved(state, thread_id, call);
        }
        specs.push((description, prompt, sub_thread_id, link));
    }

    // Every sub-agent runs fully detached (`run_in_background`) — this call
    // never waits on any of them.
    let mut result = spawned(specs.iter().map(|(d, _, id, _)| (d.as_str(), id.as_str())));
    for (description, _, id, _) in &specs {
        if let Some(place) = works_elsewhere(state, thread_id, id) {
            result.push_str(&format!("\n\"{description}\" works in {place}."));
        }
    }

    for (description, prompt, sub_thread_id, link) in specs {
        let runtime = SubAgentRuntime {
            backend: task_backend.clone(),
            parent: parent.clone(),
        };
        state
            .sub_agent_backends
            .lock()
            .unwrap()
            .insert(sub_thread_id.clone(), runtime.clone());
        run_in_background(
            ctx,
            thread_id,
            &sub_thread_id,
            description,
            prompt,
            runtime,
            link,
        );
    }

    Ok(result)
}

/// The folder each job is to work in: the one it names, or `root`'s own. `None`
/// outside a project, where there's only one.
fn checkouts(root: &ThreadRootInfo, jobs: &[Value]) -> Result<Vec<Option<PathBuf>>, String> {
    if root.project_root.as_os_str().is_empty() {
        let is_named = jobs.iter().any(|job| job.get("worktree").is_some());
        return match is_named {
            true => Err(super::needs_project("worktrees")),
            false => Ok(vec![None; jobs.len()]),
        };
    }
    let mut worktrees = None;
    let checkout = |job: &Value| {
        let wanted = job.get("worktree").and_then(Value::as_str);
        let Some(wanted) = wanted.filter(|name| !name.trim().is_empty()) else {
            return Ok(Some(root.cwd.clone()));
        };
        if worktrees.is_none() {
            worktrees = Some(Worktrees::of(&root.project_root)?);
        }
        let found = worktrees.as_ref().map(|all| all.find(wanted));
        match found.transpose() {
            Ok(place) => {
                let place = place.as_ref().and_then(Place::worktree);
                Ok(Some(place.unwrap_or(&root.project_root).to_path_buf()))
            }
            Err(why) => Err(format!(
                "{why} Nothing was spawned. Make it first with `git worktree add`, and call `set_needs_cleanup`."
            )),
        }
    };
    jobs.iter().map(checkout).collect()
}

/// Where sub-agent `id` works, when that isn't where its owner does.
fn works_elsewhere(state: &AppState, owner_id: &str, id: &str) -> Option<String> {
    let checkout = db::thread_worktree(&state.db, id);
    let place = worktree::elsewhere(state, owner_id, checkout.as_deref())?;
    let on = place.branch.map(|branch| format!(" on branch `{branch}`"));
    let which = if place.is_primary {
        "the main checkout, "
    } else {
        ""
    };
    Some(format!("{which}`{}`{}", place.path, on.unwrap_or_default()))
}

/// In every result of `spawn_sub_agent`, before the sub-agents it started.
const SPAWNED: &str = " sub-agent(s): ";

/// What `spawn_sub_agent` returns, for these sub-agents (description, id).
pub(crate) fn spawned<'a>(sub_agents: impl Iterator<Item = (&'a str, &'a str)>) -> String {
    let labels = Vec::from_iter(sub_agents.map(|(description, id)| {
        let handle = crate::board::messaging::handle(id);
        format!("\"{description}\" (sub_agent \"{handle}\")")
    }));
    format!(
        "Spawned {}{SPAWNED}{}. Results will be appended to this thread as each finishes — no need to call list_sub_agents or read_sub_agent to check, just continue or stop here and wait. To follow one up later, pass its sub_agent to message_sub_agent.",
        labels.len(),
        labels.join(", ")
    )
}

/// Records which sub-agents an external agent's `call` started, before its
/// `result` is saved. The agent reaches `spawn_sub_agent` over the bridge,
/// which isn't told the call's id, but the result names the sub-agents.
pub(crate) fn link_spawned(state: &AppState, thread_id: &str, call: ItemId, result: &str) {
    if !result.contains(SPAWNED) {
        return;
    }
    for id in db::unlinked_sub_agents(&state.db, thread_id) {
        if result.contains(crate::board::messaging::handle(&id)) {
            db::set_started_by(&state.db, &id, call);
        }
    }
}

/// What a sub-agent runs on, and the backend of the parent its results go
/// back through — kept in `AppState::sub_agent_backends` so
/// `message_sub_agent` continues it on the same agent and model. Look one up
/// with `sub_agent_runtime`, which rebuilds it after a restart.
#[derive(Clone)]
pub struct SubAgentRuntime {
    backend: Arc<dyn Backend>,
    parent: Arc<dyn Backend>,
}

/// What a sub-agent runs on, saved as JSON on its thread row
/// (`threads.sub_agent_runtime`) when it's spawned, so
/// `sub_agent_runtime` can rebuild it after the app restarts. Its checkout
/// isn't in here but on the row itself (`db::set_sub_agent_checkout`), and the
/// parent's own backend is rebuilt from the parent's row.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SavedRuntime {
    /// Its backend's registry id: the ACP agent, or the native agent.
    backend_id: String,
    /// ACP: the agent's own model value; native: the model id. `None`: the
    /// agent's default.
    model: Option<String>,
    /// ACP: the agent's own effort value; native: low/medium/high.
    #[serde(alias = "thinking")]
    effort: Option<String>,
    /// ACP: the agent's mode value the parent's level mapped to.
    mode: Option<String>,
    /// AI Leash's own level for it (`PermissionLevel::id`).
    permission_level: String,
}

/// The registry id of the agent sub-agent `id` runs on, if it was saved.
pub(crate) fn sub_agent_backend_id(db: &db::Db, id: &str) -> Option<String> {
    let json = db::get_sub_agent_runtime(db, id)?;
    let saved: SavedRuntime = serde_json::from_str(&json).ok()?;
    Some(saved.backend_id)
}

/// Sub-agent `id`'s runtime: the one this run made (`sub_agent_backends`),
/// else rebuilt from what its row saved and its parent's row — the agent it
/// ran on, with the same model, effort, mode and permission level — and
/// cached. Errs, saying why, when it can't be rebuilt: spawned before
/// runtimes were saved, or its agent was deleted, turned off or can't run
/// here any more.
pub(crate) fn sub_agent_runtime(state: &AppState, id: &str) -> Result<SubAgentRuntime, String> {
    if let Some(runtime) = state.sub_agent_backends.lock().unwrap().get(id).cloned() {
        return Ok(runtime);
    }
    let runtime = rebuild_runtime(state, id)?;
    state
        .sub_agent_backends
        .lock()
        .unwrap()
        .insert(id.to_string(), runtime.clone());
    Ok(runtime)
}

fn rebuild_runtime(state: &AppState, id: &str) -> Result<SubAgentRuntime, String> {
    const RESPAWN: &str = "Read its work with read_sub_agent and spawn a new one.";
    let saved: SavedRuntime = db::get_sub_agent_runtime(&state.db, id)
        .and_then(|json| serde_json::from_str(&json).ok())
        .ok_or_else(|| {
            format!(
                "Sub-agent {id} was spawned before AI Leash saved what sub-agents run on, so it can't be continued after a restart. {RESPAWN}"
            )
        })?;
    let backend = saved_backend(state, &saved)
        .map_err(|why| format!("Sub-agent {id} can't be continued: {why} {RESPAWN}"))?;
    let parent_row = db::sub_agent_parent(&state.db, id)
        .and_then(|parent| db::get_thread(&state.db, &parent))
        .ok_or_else(|| format!("Sub-agent {id}'s thread no longer exists."))?;
    let parent = crate::board::messaging::row_backend(state, &parent_row).map_err(|why| {
        format!("Sub-agent {id} can't be continued: its thread's own agent can't run. {why}")
    })?;
    // Its result is added to the parent's history when it comes back; a
    // native parent's must be whole first.
    crate::thread::history::ensure_in_memory(state, &parent_row.id);
    if let Some(level) = PermissionLevel::parse(&saved.permission_level) {
        set_level(state, id, level);
    }
    Ok(SubAgentRuntime { backend, parent })
}

/// The backend `saved` names, through the registry as a thread's is
/// (`registry::resolve`), so it runs on the agent's current settings.
fn saved_backend(state: &AppState, saved: &SavedRuntime) -> Result<Arc<dyn Backend>, String> {
    // A native sub-agent spawned with no native agent configured ran on
    // `Registry::default_native`'s placeholder, which has no id.
    if saved.backend_id.is_empty() {
        return Err("it ran on a native agent that isn't in Settings > Agents.".into());
    }
    if state
        .backends
        .lock()
        .unwrap()
        .get(&saved.backend_id)
        .is_none()
    {
        return Err(format!(
            "the agent it ran on ({:?}) was deleted in Settings > Agents.",
            saved.backend_id
        ));
    }
    crate::backend::registry::resolve(
        state,
        &saved.backend_id,
        saved.model.as_deref().unwrap_or(""),
        saved.effort.as_deref(),
        saved.mode.as_deref(),
    )
}

/// What an interrupted sub-agent's run ends with: its own last message, and
/// the result its parent is told.
fn interrupted_result(id: &str) -> String {
    format!(
        "Error: Interrupted: AI Leash quit while this sub-agent was running, so this run didn't finish. message_sub_agent (id {id}) continues it with its earlier context; read_sub_agent shows what it did."
    )
}

/// At startup, before anything can run: sub-agents still `running` were cut
/// off when the app quit. Each is marked failed (`error`, like a run whose
/// agent process exits mid-turn) with an "Interrupted" last message, so
/// nothing shows it running forever and `message_sub_agent` can continue it.
/// Its parent is told the way a finished sub-agent's result is recorded (a
/// `sub_agent_result` in its transcript; an ACP agent also gets it with its
/// next prompt), but no turn is started: the parent's own turn the quit cut
/// off isn't resumed either, and nothing should launch agents at startup.
pub fn interrupt_orphaned_sub_agents(state: &AppState) {
    for sub in db::interrupt_running_sub_agents(&state.db, interrupted_result) {
        let Some(parent) = db::get_thread(&state.db, &sub.owner_thread_id) else {
            continue;
        };
        let result = interrupted_result(&sub.id);
        let call = thread::background_result_call(
            "sub_agent_result",
            json!({ "sub_thread_id": sub.id, "description": sub.description }),
        );
        let call = thread::push_call(state, &parent.id, call);
        thread::push_result(state, &parent.id, call, result.clone());
        crate::board::messaging::note_for_acp_agent(
            state,
            &parent,
            format!(
                "[Sub-agent \"{}\" interrupted (id {}; message_sub_agent continues it)]\n\n{result}",
                sub.description, sub.id
            ),
        );
    }
}

/// Runs one turn of sub-agent `sub_thread_id` fully detached — nothing
/// waits on it. It records its own finish and hands its final reply back
/// to `owner_thread_id`, which reacts with a new turn nobody typed (see
/// `Backend::deliver_background_result`). It gets its own fresh cancel
/// flag rather than sharing the parent's, so the Sub-agents tab's Stop
/// (`threads.stop`) can target it alone. `link` ties it to its parent
/// until the turn ends.
fn run_in_background(
    ctx: &AppContext,
    owner_thread_id: &str,
    sub_thread_id: &str,
    description: String,
    prompt: String,
    runtime: SubAgentRuntime,
    link: crate::commands::SubAgentLink,
) {
    let thread_id = owner_thread_id.to_string();
    let sub_thread_id = sub_thread_id.to_string();
    let task_ctx = ctx.clone();
    ctx.spawn(async move {
        let state = &task_ctx.state;
        let cancel_flag = Arc::new(AtomicBool::new(false));
        state
            .cancellations
            .lock()
            .unwrap()
            .insert(sub_thread_id.clone(), cancel_flag.clone());
        let outcome = runtime
            .backend
            .run_task(&task_ctx, &thread_id, &sub_thread_id, &prompt, &cancel_flag)
            .await;
        state.cancellations.lock().unwrap().remove(&sub_thread_id);
        let (status, result) = match outcome {
            Ok(text) => ("done", text),
            Err(e) => ("error", format!("Error: {e}")),
        };
        db::record_sub_agent_finished(&state.db, &sub_thread_id, status);
        sub_agents_changed(state, &thread_id);
        // Nothing below resolves this sub-agent's root anymore — only the
        // parent's, which is handed the result next.
        drop(link);

        // Deleted with its owner (a closed side thread's, say): delivering
        // would start a turn there and write its rows back.
        if db::is_deleted(&state.db, &thread_id) {
            return;
        }
        runtime
            .parent
            .deliver_background_result(
                &task_ctx,
                &thread_id,
                BackgroundResult {
                    tool: "sub_agent_result",
                    arguments: json!({ "sub_thread_id": sub_thread_id, "description": description }),
                    header: format!(
                        "[Sub-agent \"{description}\" finished (id {sub_thread_id}; message_sub_agent continues it)]"
                    ),
                    result,
                },
            )
            .await;
    });
}

/// The full id of the sub-agent `args.sub_agent` names: its id, or the handle
/// `list_sub_agents` and the spawn result give (`messaging::handle`), when
/// `thread_id` spawned it.
fn sub_agent_arg(state: &AppState, thread_id: &str, args: &Value) -> Result<String, String> {
    let given = args
        .get("sub_agent")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("missing `sub_agent`")?;
    if db::get_sub_agent_for_parent(&state.db, thread_id, given).is_some() {
        return Ok(given.to_string());
    }
    db::find_sub_agent_by_handle(&state.db, given)
        .filter(|s| s.owner_thread_id == thread_id)
        .map(|s| s.id)
        .ok_or_else(|| {
            format!("no sub-agent {given:?} in this thread. Use list_sub_agents and copy its handle or id.")
        })
}

/// The `message_sub_agent` tool: continues a finished sub-agent of
/// `thread_id`'s with `message`, on what it ran on before. Its new final
/// reply comes back like its first result did.
pub(super) fn message_sub_agent(
    ctx: &AppContext,
    thread_id: &str,
    args: &Value,
) -> Result<String, String> {
    let state = &ctx.state;
    let given = &sub_agent_arg(state, thread_id, args)?;
    let message = args
        .get("message")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .ok_or("missing or empty `message`")?;
    let meta = db::get_sub_agent_for_parent(&state.db, thread_id, given).ok_or_else(|| {
        format!(
            "no sub-agent with id {given:?} in this thread. Use list_sub_agents and copy the id exactly."
        )
    })?;
    if meta.status == "running" {
        return Err(format!(
            "Sub-agent {given} is still running. Wait for its result, then message it."
        ));
    }
    let runtime = sub_agent_runtime(state, given)?;
    let description = db::get_thread(&state.db, given)
        .and_then(|c| c.title)
        .unwrap_or_else(|| "Sub-agent".into());

    let link = crate::commands::SubAgentLink::new(state, thread_id, given);
    db::record_sub_agent_resumed(&state.db, given);
    sub_agents_changed(state, thread_id);
    run_in_background(
        ctx,
        thread_id,
        given,
        description.clone(),
        message.to_string(),
        runtime,
        link,
    );
    let folder = db::thread_worktree(&state.db, given);
    let place = match works_elsewhere(state, thread_id, given) {
        Some(place) => format!(" It works in {place}, as before."),
        None if folder.is_some_and(|path| !Path::new(&path).is_dir()) => {
            " The worktree it was in is gone, so it works in yours now.".into()
        }
        None => String::new(),
    };
    Ok(format!(
        "Sent to sub-agent \"{description}\" ({given}). It carries on with its earlier context; its reply comes back to this thread on its own when it finishes.{place}"
    ))
}

pub(super) async fn list_agent_options(
    state: &AppState,
    native: &NativeBackend,
) -> Result<String, String> {
    let mut output = String::from(
        "NATIVE AGENT — pass these to spawn_sub_agent WITHOUT an `agent` argument (omit `agent` entirely):\n",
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
                    "\n  model: none cached yet — open a thread with this agent once to discover them",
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

pub(super) fn list_sub_agents(state: &AppState, thread_id: &str) -> Result<String, String> {
    let items = db::list_sub_agents_for_parent(&state.db, thread_id, 50);
    if items.is_empty() {
        return Ok("No sub-agents have been spawned by this thread.".to_string());
    }
    let lines: Vec<String> = items
        .iter()
        .map(|s| {
            let timing = match s.finished_at {
                Some(f) => format!("finished (took {}s)", (f - s.started_at).max(0)),
                None => "running".to_string(),
            };
            let place = works_elsewhere(state, thread_id, &s.id);
            let place = place.map_or(String::new(), |place| format!(", in {place}"));
            format!(
                "{} [{}] {} — \"{}\"{place}",
                s.id, s.status, timing, s.description
            )
        })
        .collect();
    Ok(truncate(lines.join("\n")))
}

pub(super) fn read_sub_agent(
    state: &AppState,
    thread_id: &str,
    args: &Value,
) -> Result<String, String> {
    let given = &sub_agent_arg(state, thread_id, args)?;
    let meta = db::get_sub_agent_for_parent(&state.db, thread_id, given).ok_or_else(|| {
        format!(
            "no sub-agent with id {given:?} in this thread. Use list_sub_agents and copy the id exactly."
        )
    })?;
    let messages = db::load_messages(&state.db, given);
    let place = works_elsewhere(state, thread_id, given);
    let place = place.unwrap_or_else(|| "this thread's checkout".into());
    let mut transcript = format!(
        "Status: {}\nWorks in: {place}\n\nPrompt:\n{}\n",
        meta.status, meta.prompt
    );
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

/// The parent thread's permission level as `(position, count)` in its own
/// list, least access first: an ACP thread's mode option (our adapters'
/// permission levels, or a third-party agent's modes, taken in the order it
/// lists them), else AI Leash's own three levels.
fn parent_level(state: &AppState, thread_id: &str) -> (usize, usize) {
    let acp = state
        .acp_sessions
        .lock()
        .unwrap()
        .get(thread_id)
        .and_then(|s| s.mode_options.as_ref().and_then(selected_position));
    acp.unwrap_or_else(|| {
        (
            level_of(state, thread_id).index(),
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

    /// A backend whose tasks finish at once, with nothing said.
    struct IdleBackend;

    impl Backend for IdleBackend {
        fn capabilities(&self) -> crate::backend::Capabilities {
            unreachable!()
        }
        fn native(&self) -> &NativeBackend {
            unreachable!()
        }
        fn send<'a>(
            &'a self,
            _: &'a AppContext,
            _: &'a str,
            _: String,
            _: Vec<crate::attachments::Attachment>,
            _: &'a [String],
        ) -> crate::backend::BoxFuture<'a, Result<(), String>> {
            unreachable!()
        }
        fn continue_turn<'a>(
            &'a self,
            _: &'a AppContext,
            _: &'a str,
            _: String,
        ) -> crate::backend::BoxFuture<'a, Result<(), String>> {
            unreachable!()
        }
        fn run_task<'a>(
            &'a self,
            _: &'a AppContext,
            _: &'a str,
            _: &'a str,
            _: &'a str,
            _: &'a Arc<AtomicBool>,
        ) -> crate::backend::BoxFuture<'a, Result<String, String>> {
            Box::pin(async { Ok(String::new()) })
        }
        fn deliver_background_result<'a>(
            &'a self,
            _: &'a AppContext,
            _: &'a str,
            _: BackgroundResult,
        ) -> crate::backend::BoxFuture<'a, ()> {
            Box::pin(async {})
        }
    }

    #[test]
    fn a_running_sub_agent_takes_no_follow_up() {
        let t = crate::app_context::tests::test_context();
        let state = &t.ctx.state;
        db::record_sub_agent_started(&state.db, "sub", "owner", "do it", "", None);
        state.sub_agent_backends.lock().unwrap().insert(
            "sub".into(),
            SubAgentRuntime {
                backend: Arc::new(IdleBackend),
                parent: Arc::new(IdleBackend),
            },
        );
        let args = json!({ "sub_agent": "sub", "message": " And the tests? " });
        assert!(message_sub_agent(&t.ctx, "owner", &args).is_err());
        db::record_sub_agent_finished(&state.db, "sub", "done");
        message_sub_agent(&t.ctx, "owner", &args).unwrap();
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
                "name": "Effort",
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

    use crate::backend::registry::{BackendConfig, BackendKind, NativeSettings};

    fn backend(id: &str, kind: BackendKind) -> BackendConfig {
        BackendConfig {
            id: id.into(),
            label: id.into(),
            enabled: true,
            native_settings: NativeSettings::default(),
            kind,
        }
    }

    /// An app state with an ACP agent ("claude-code") and an Ollama
    /// connection ("ollama"), and parent thread `parent` on `parent_backend`.
    fn restarted_state(parent_backend: &str) -> AppState {
        let state = crate::thread::tests::test_state();
        {
            let mut registry = state.backends.lock().unwrap();
            registry.backends = vec![
                backend(
                    "claude-code",
                    BackendKind::Acp {
                        launch_command: "ai-leash:acp-claude".into(),
                    },
                ),
                backend(
                    "ollama",
                    BackendKind::Ollama {
                        host: String::new(),
                        model: "qwen3".into(),
                    },
                ),
            ];
            registry.default_backend_id = "claude-code".into();
        }
        db::set_thread_backend(
            &state.db,
            "parent",
            "/proj",
            parent_backend,
            None,
            None,
            None,
        );
        state
    }

    fn spawned(state: &AppState, id: &str, saved: &SavedRuntime) {
        db::record_sub_agent_started(&state.db, id, "parent", "task", "m", None);
        db::save_sub_agent_runtime(&state.db, id, &serde_json::to_string(saved).unwrap());
    }

    fn acp_runtime() -> SavedRuntime {
        SavedRuntime {
            backend_id: "claude-code".into(),
            model: Some("opus".into()),
            effort: Some("high".into()),
            mode: Some("bypassPermissions".into()),
            permission_level: "full-access".into(),
        }
    }

    #[test]
    fn a_saved_runtime_is_camel_case_json() {
        let json = serde_json::to_value(acp_runtime()).unwrap();
        assert_eq!(
            json,
            json!({
                "backendId": "claude-code",
                "model": "opus",
                "effort": "high",
                "mode": "bypassPermissions",
                "permissionLevel": "full-access",
            })
        );
        assert_eq!(
            serde_json::from_value::<SavedRuntime>(json).unwrap(),
            acp_runtime()
        );
    }

    #[test]
    fn a_sub_agent_is_rebuilt_from_its_row_after_a_restart() {
        let state = restarted_state("ollama");
        spawned(&state, "acp-sub", &acp_runtime());
        spawned(
            &state,
            "native-sub",
            &SavedRuntime {
                backend_id: "ollama".into(),
                model: Some("llama3.1:8b".into()),
                effort: Some("low".into()),
                mode: None,
                permission_level: "auto-review".into(),
            },
        );
        assert!(state.sub_agent_backends.lock().unwrap().is_empty());

        let acp = sub_agent_runtime(&state, "acp-sub").unwrap();
        assert!(acp.backend.capabilities().owns_agent_loop);
        // Its parent is the thread's own backend, from the thread's row.
        assert_eq!(acp.parent.native().id, "ollama");
        assert_eq!(level_of(&state, "acp-sub"), PermissionLevel::FullAccess);

        let native = sub_agent_runtime(&state, "native-sub").unwrap();
        assert!(!native.backend.capabilities().owns_agent_loop);
        assert_eq!(native.backend.native().id, "ollama");
        assert_eq!(native.backend.native().model, "llama3.1:8b");
        assert_eq!(native.backend.native().effort.as_deref(), Some("low"));
        assert_eq!(level_of(&state, "native-sub"), PermissionLevel::AutoReview);

        // Cached from then on.
        let cache = state.sub_agent_backends.lock().unwrap();
        assert!(cache.contains_key("acp-sub") && cache.contains_key("native-sub"));
    }

    #[test]
    fn a_sub_agent_whose_agent_was_deleted_says_so() {
        let state = restarted_state("ollama");
        spawned(&state, "sub", &acp_runtime());
        state
            .backends
            .lock()
            .unwrap()
            .backends
            .retain(|b| b.id != "claude-code");
        let error = sub_agent_runtime(&state, "sub").err().unwrap();
        assert!(
            error.contains("\"claude-code\") was deleted in Settings > Agents"),
            "{error}"
        );
        assert!(state.sub_agent_backends.lock().unwrap().is_empty());
    }

    #[test]
    fn a_sub_agent_without_a_saved_runtime_says_why() {
        let state = restarted_state("ollama");
        db::record_sub_agent_started(&state.db, "old", "parent", "task", "m", None);
        let error = sub_agent_runtime(&state, "old").err().unwrap();
        assert!(error.contains("spawned before AI Leash saved"), "{error}");
    }

    #[test]
    fn startup_interrupts_running_sub_agents_and_tells_the_parent() {
        // A native parent reads the result from its transcript.
        let state = restarted_state("ollama");
        spawned(&state, "sub", &acp_runtime());
        interrupt_orphaned_sub_agents(&state);

        assert_eq!(
            db::get_sub_agent_for_parent(&state.db, "parent", "sub")
                .unwrap()
                .status,
            "error"
        );
        let parent = db::load_messages(&state.db, "parent");
        let [call, result] = &parent[..] else {
            panic!("expected one sub_agent_result pair, got {}", parent.len());
        };
        let call = &call.tool_calls.as_ref().unwrap()[0].function;
        assert_eq!(call.name, "sub_agent_result");
        assert_eq!(call.arguments["sub_thread_id"], "sub");
        assert_eq!(result.role, "tool");
        assert!(result.content.starts_with("Error: Interrupted:"));
        // No note waits for a native parent's next prompt.
        assert_eq!(
            crate::board::messaging::with_pending_notes(&state, "parent", "next".into()),
            "next"
        );
        // And it can be continued.
        assert!(sub_agent_runtime(&state, "sub").is_ok());

        // An ACP parent also gets it with its next prompt.
        let state = restarted_state("claude-code");
        spawned(&state, "sub", &acp_runtime());
        interrupt_orphaned_sub_agents(&state);
        let prompt = crate::board::messaging::with_pending_notes(&state, "parent", "next".into());
        assert!(
            prompt.contains("[Sub-agent \"task\" interrupted (id sub;"),
            "{prompt}"
        );
    }

    /// It's told where to work, stays there while its owner moves on, and is
    /// continued there after a restart.
    #[tokio::test]
    async fn a_sub_agent_keeps_the_worktree_it_was_started_in() {
        use crate::app_context::tests::test_context;
        use crate::provider::ProviderConfig;
        use crate::test_support::temp_repo;
        use crate::thread::composer::tests::wait_until;
        use crate::thread::live::tests::{call_with, model, text};
        use crate::thread_context::{BackendKind as Caller, ThreadContext};
        use crate::tools::switch_worktree::switch_worktree;

        let t = test_context();
        let (ctx, state, db) = (&t.ctx, &t.ctx.state, t.ctx.db());
        let root = temp_repo();
        let path = root.to_str().unwrap();
        assert!(db::create_thread(db, "t", path, None));
        let make = |branch| crate::git::create_task_worktree(&root, branch).unwrap();
        let (login, other) = (make("fix/login"), make("other"));

        let write = |name: &str| {
            let args = json!({ "path": name, "content": "x" });
            (200, vec![call_with("write_file", args)])
        };
        let say = |what: &str| (200, vec![text(what)]);
        // The owner answers each result with a turn of its own.
        let native = model(vec![
            write("one.txt"),
            say("One"),
            say("Seen"),
            write("two.txt"),
            say("Two"),
            say("Seen"),
        ])
        .await;
        let ProviderConfig::OpenAiCompatible { base_url, .. } = &native.provider else {
            unreachable!()
        };
        let kind = BackendKind::OpenAiCompatible {
            base_url: base_url.clone(),
            api_key: String::new(),
            api_key_saved: false,
            model: "m".into(),
        };
        state.backends.lock().unwrap().backends = vec![backend("b", kind)];
        db::set_thread_backend(db, "t", path, "b", Some("m"), None, None);
        let level = PermissionLevel::FullAccess;
        db::set_thread_permission_mode(db, "t", path, level.id());
        set_level(state, "t", level);

        let job =
            |worktree: &str| json!({ "description": "d", "prompt": "p", "worktree": worktree });
        let parent: Arc<dyn Backend> = Arc::new(native.clone());
        let spawn =
            |jobs: Value| spawn_sub_agent(ctx, "t", None, &parent, &json!({ "jobs": jobs }));
        let none = || db::list_sub_agents_for_parent(db, "t", 9).is_empty();
        let why = spawn(json!([job("fix/login"), job("gone")])).unwrap_err();
        assert!(why.contains("Nothing was spawned") && none(), "{why}");

        let said = spawn(json!([job("fix/login")])).unwrap();
        let place = format!("works in `{}` on branch `fix/login`", login.display());
        assert!(said.contains(&place), "{said}");
        let id = db::list_sub_agents_for_parent(db, "t", 9)[0].id.clone();
        let row = || crate::thread::list::sub_agent(state, db::get_sub_agent(db, &id).unwrap());
        let is_over = |results: usize| {
            let owner = db::load_messages(db, "t");
            let seen = owner.iter().filter(|m| m.content == "Seen").count();
            seen == results && !thread::is_generating(state, "t")
        };
        wait_until(|| is_over(1)).await;
        assert!(login.join("one.txt").exists() && !root.join("one.txt").exists());
        let branch = |row: ai_leash_protocol::threads::SubAgent| row.worktree?.branch;
        assert_eq!(branch(row()).as_deref(), Some("fix/login"));
        let context = ThreadContext::load(db, &id, &root, Caller::Native);
        assert!(context.in_worktree && context.elsewhere);
        assert!(list_sub_agents(state, "t").unwrap().contains("fix/login"));
        let read = read_sub_agent(state, "t", &json!({ "sub_agent": id })).unwrap();
        assert!(read.contains("Works in: `"), "{read}");
        // The window shows the owner's checkout, not this one.
        let link = crate::commands::SubAgentLink::new(state, "t", &id);
        let open = json!({ "path": "one.txt" });
        let why = crate::tools::open_file::open_file(ctx, &id, &login, &open).unwrap_err();
        assert!(why.contains("in your result"), "{why}");
        drop(link);

        // Restarted, with the owner in another worktree by then.
        let to_other = json!({ "worktree": "other" });
        switch_worktree(ctx, Caller::Acp, "t", &to_other)
            .await
            .unwrap();
        state.sub_agent_backends.lock().unwrap().clear();
        state.thread_roots.lock().unwrap().clear();
        let message = json!({ "sub_agent": id, "message": "More" });
        let said = message_sub_agent(ctx, "t", &message).unwrap();
        assert!(said.contains("as before"), "{said}");
        wait_until(|| is_over(2)).await;
        assert!(login.join("two.txt").exists() && !other.join("two.txt").exists());

        // Where its owner is, there's nothing to say.
        let to_login = json!({ "worktree": "fix/login" });
        switch_worktree(ctx, Caller::Acp, "t", &to_login)
            .await
            .unwrap();
        assert_eq!(row().worktree, None);
    }
}
