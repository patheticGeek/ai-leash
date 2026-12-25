use super::ChatMessage;
use crate::app_context::AppContext;
use crate::db::{self, PersistedMessage};
use crate::state::{blocking, AppState};
use serde::Serialize;
use serde_json::json;

/// Tells the frontend's query cache one thread changed — see
/// `src/data/threads.ts`'s cache-event bridge, which invalidates
/// `["threads","list"]` on this regardless of `reason` (a future pass
/// can start `setQueryData`-ing the specific field instead, once mutations
/// go through one shared helper — see PLAN.md's Phase 3b). Fires wherever a
/// thread row's own columns change; activity (a turn starting, which
/// bumps sort order) rides the existing `thread://generating` event instead,
/// since that's already global with `threadId` in its payload.
pub(crate) fn emit_thread_changed(ctx: &AppContext, thread_id: &str, reason: &str) {
    let _ = ctx.emit(
        "thread://changed",
        json!({ "threadId": thread_id, "reason": reason }),
    );
}

/// Always reads `thread_id`'s full transcript straight from disk — real
/// timestamps, and includes ACP "thinking" rows — so the frontend can render
/// it (also used as-is to (re)load a finished sub-agent's full transcript,
/// since its id round-trips through disk exactly like any other thread's).
/// Separately, hydrates `thread_id`'s in-memory history the first time it's
/// asked for in this run (e.g. reopening a project after an app restart —
/// see `panelStateByThread`/`CenterPanel.tsx` on the frontend for how
/// `thread_id` ends up equal to the project's path) — once a thread has
/// any in-memory history this is left as-is rather than reset, since a live
/// thread's in-memory copy can already be ahead of whatever was just read
/// (a turn that's still streaming keeps its own row current on disk, but
/// hasn't pushed itself into `thread_messages` yet — see `TurnSegment`).
pub async fn load_thread_history(
    ctx: &AppContext,
    thread_id: String,
) -> Result<Vec<PersistedMessage>, String> {
    let ctx = ctx.clone();
    blocking(move || Ok(load_to_show(&ctx.state, &thread_id))).await
}

/// `thread_id`'s transcript to show. A sub-agent's isn't hydrated: its run
/// does that itself (`sub_agents::run_sub_agent`) and drops the copy when it
/// ends, and its open tab reads this again and again meanwhile. A read from
/// just before the end, hydrated just after, would leave a copy without its
/// last messages for the next run to go on from.
fn load_to_show(state: &AppState, thread_id: &str) -> Vec<PersistedMessage> {
    if db::is_sub_agent(&state.db, thread_id) {
        return db::load_messages(&state.db, thread_id);
    }
    load_and_hydrate(state, thread_id)
}

/// `thread_id`'s transcript from disk, hydrating its in-memory history on
/// the way.
pub(crate) fn load_and_hydrate(state: &AppState, thread_id: &str) -> Vec<PersistedMessage> {
    let messages = db::load_messages(&state.db, thread_id);
    hydrate_in_memory(state, thread_id, &messages);
    messages
}

/// Gives `thread_id` its in-memory history (`AppState::thread_messages`, what
/// a native turn sends) from `messages` the first time it's needed in this
/// run — a no-op once it has one, since a live thread's copy can already be
/// ahead of disk.
fn hydrate_in_memory(state: &AppState, thread_id: &str, messages: &[PersistedMessage]) {
    let mut threads = state.thread_messages.lock().unwrap();
    threads
        .entry(thread_id.to_string())
        .or_insert_with(|| model_history(messages));
}

/// What a model is sent of a transcript. The latest `compaction` row with
/// a summary (the native `/compact`, or an agent's own compaction) stands
/// in for everything before it, as the summary (`compaction_context`): that
/// is all the model kept of it. One without a summary leaves the history as
/// it is.
fn model_history(messages: &[PersistedMessage]) -> Vec<ChatMessage> {
    let start = messages
        .iter()
        .rposition(|m| m.role == "compaction" && !m.content.trim().is_empty())
        .unwrap_or(0);
    messages[start..]
        .iter()
        // "thinking" rows (ACP reasoning) are never sent to a
        // provider as thread history: `thread_messages` doubles
        // as the literal message list a built-in-provider turn sends
        // over the wire, and "thinking" isn't a role either
        // provider's chat API understands. A thread that
        // switches off ACP later must not have one leak in from
        // before the switch.
        // Nor are "status" and "plan" rows (an ACP agent's status
        // lines and plans, see `acp/mapping.rs`): they were never part
        // of the model's reply. Nor "turn_start" markers
        // (`acp::events::push_turn_start`), which carry nothing, or a
        // compaction with no summary.
        .filter(|m| match m.role.as_str() {
            "thinking" | "status" | "plan" | "turn_start" | super::agent_switch::ROLE => false,
            "compaction" => !m.content.trim().is_empty(),
            _ => true,
        })
        .map(|m| match m.role.as_str() {
            "compaction" => compaction_context(&m.content),
            // A board note (`board::messaging`) is context the model
            // should see, so it goes over as a user message.
            role => ChatMessage {
                role: if role == "event" {
                    "user".into()
                } else {
                    role.to_string()
                },
                content: m.content.clone(),
                tool_calls: m.tool_calls.clone(),
                attachments: m.attachments.clone(),
            },
        })
        .collect()
}

/// The thread's history as our `seedHistory` (acp-core's `HistoryEntry`):
/// what a new session on another agent is given of it, from what a model
/// is sent (`model_history`: the latest compaction's summary stands in for
/// what came before). Consecutive user messages are one entry, and so are
/// an agent's consecutive messages in one turn, with their tool calls and
/// each call's result as text (the `tool` row that follows it). Reasoning,
/// status lines and plans aren't history; attachments go by name only.
pub(crate) fn seed_entries(messages: &[PersistedMessage]) -> Vec<serde_json::Value> {
    use serde_json::{Map, Value};
    let mut entries: Vec<Map<String, Value>> = Vec::new();
    // Tool calls of the latest agent entry still waiting for their result.
    let mut waiting = 0usize;
    let mut next_call = 0usize;
    for m in model_history(messages) {
        let mut text = m.content.trim().to_string();
        if !m.attachments.is_empty() {
            let names: Vec<&str> = m.attachments.iter().map(|a| a.name.as_str()).collect();
            text = format!("{text}\n\n[Attached: {}]", names.join(", "))
                .trim()
                .to_string();
        }
        match m.role.as_str() {
            "user" => {
                waiting = 0;
                if text.is_empty() {
                    continue;
                }
                match entries.last_mut() {
                    Some(e) if e["role"] == "user" => {
                        let joined = format!("{}\n\n{text}", e["text"].as_str().unwrap_or(""));
                        e.insert("text".into(), Value::String(joined));
                    }
                    _ => entries.push(Map::from_iter([
                        ("role".into(), json!("user")),
                        ("text".into(), Value::String(text)),
                    ])),
                }
            }
            "assistant" => {
                let calls = m.tool_calls.clone().unwrap_or_default();
                if text.is_empty() && calls.is_empty() {
                    continue;
                }
                if !matches!(entries.last(), Some(e) if e["role"] == "assistant") {
                    entries.push(Map::from_iter([
                        ("role".into(), json!("assistant")),
                        ("text".into(), json!("")),
                    ]));
                    waiting = 0;
                }
                let e = entries.last_mut().expect("just pushed");
                if !text.is_empty() {
                    let joined = match e["text"].as_str().unwrap_or("") {
                        "" => text,
                        before => format!("{before}\n\n{text}"),
                    };
                    e.insert("text".into(), Value::String(joined));
                }
                if !calls.is_empty() {
                    let list = e
                        .entry("toolCalls")
                        .or_insert_with(|| json!([]))
                        .as_array_mut()
                        .expect("an array");
                    // Earlier calls that never got a result keep theirs.
                    waiting = 0;
                    for call in calls {
                        next_call += 1;
                        list.push(json!({
                            "id": call.id.unwrap_or_else(|| format!("call-{next_call}")),
                            "name": call.function.name,
                            "arguments": call.function.arguments,
                            "result": { "success": false, "text": "No result was recorded." },
                        }));
                        waiting += 1;
                    }
                }
            }
            "tool" => {
                let Some(list) = entries
                    .last_mut()
                    .filter(|e| e["role"] == "assistant")
                    .and_then(|e| e.get_mut("toolCalls"))
                    .and_then(Value::as_array_mut)
                else {
                    continue;
                };
                if waiting == 0 {
                    continue;
                }
                let index = list.len() - waiting;
                waiting -= 1;
                let failed = text.starts_with("Error:");
                list[index]["result"] = json!({ "success": !failed, "text": m.content });
            }
            _ => {}
        }
    }
    entries.into_iter().map(Value::Object).collect()
}

/// The message a compaction's `summary` is to a model: a `user` one, as
/// it's not something the model said.
pub(crate) fn compaction_context(summary: &str) -> ChatMessage {
    ChatMessage {
        role: "user".into(),
        content: format!("[Earlier thread compacted to save context]\n\n{summary}"),
        tool_calls: None,
        attachments: Vec::new(),
    }
}

/// `hydrate_in_memory` from disk — for code about to add to a thread
/// nobody has opened in this run.
pub(crate) fn ensure_in_memory(state: &AppState, thread_id: &str) {
    if state
        .thread_messages
        .lock()
        .unwrap()
        .contains_key(thread_id)
    {
        return;
    }
    let messages = db::load_messages(&state.db, thread_id);
    hydrate_in_memory(state, thread_id, &messages);
}

/// Stamps how long a turn took onto the thread's most recent assistant
/// message — see `db::set_message_duration` for why this can't just happen
/// as part of persisting the message itself.
pub async fn set_message_duration(
    ctx: &AppContext,
    thread_id: String,
    seconds: i64,
) -> Result<(), String> {
    let ctx = ctx.clone();
    blocking(move || {
        db::set_message_duration(ctx.db(), &thread_id, seconds);
        Ok(())
    })
    .await
}

pub async fn get_thread_title(
    ctx: &AppContext,
    thread_id: String,
) -> Result<Option<String>, String> {
    let ctx = ctx.clone();
    blocking(move || Ok(db::get_thread_title(ctx.db(), &thread_id))).await
}

fn rename(ctx: &AppContext, thread_id: &str, title: Option<&str>) {
    db::rename_thread(ctx.db(), thread_id, title);
    emit_thread_changed(ctx, thread_id, "title");
}

pub async fn set_thread_title(
    ctx: &AppContext,
    thread_id: String,
    title: Option<String>,
) -> Result<(), String> {
    let title = title
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let ctx = ctx.clone();
    blocking(move || {
        rename(&ctx, &thread_id, title.as_deref());
        Ok(())
    })
    .await
}

/// A thread's backend choice, as `set_thread_backend` receives
/// it: the backend's id and its own model/effort/agent-mode picks.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendSelection {
    pub(crate) backend: String,
    pub(crate) model: Option<String>,
    pub(crate) effort: Option<String>,
    pub(crate) agent_mode: Option<String>,
}

/// Persists which provider/ACP agent (and its model/effort/mode choice) a
/// thread is using — see `db::ThreadSummary::backend`'s doc
/// comment for the encoding. `backend` is opaque here, same as it is in the
/// DB: only the frontend knows how to build and read it.
pub async fn set_thread_backend(
    ctx: &AppContext,
    thread_id: String,
    project_root: String,
    selection: BackendSelection,
) -> Result<(), String> {
    let ctx = ctx.clone();
    blocking(move || {
        choose_backend(&ctx, &thread_id, &project_root, &selection);
        Ok(())
    })
    .await
}

pub(crate) fn choose_backend(
    ctx: &AppContext,
    thread_id: &str,
    project_root: &str,
    selection: &BackendSelection,
) {
    db::set_thread_backend(
        ctx.db(),
        thread_id,
        project_root,
        &selection.backend,
        selection.model.as_deref(),
        selection.effort.as_deref(),
        selection.agent_mode.as_deref(),
    );
    emit_thread_changed(ctx, thread_id, "backend");
}

pub async fn set_thread_done(
    ctx: &AppContext,
    thread_id: String,
    done: bool,
    confirmed_task_id: Option<String>,
) -> Result<ThreadDoneOutcome, String> {
    set_done(ctx, &thread_id, done, confirmed_task_id.as_deref()).await
}

/// Marks a thread done or not. Done also finishes the task it works on, if
/// any, which may need the user's go-ahead first: `confirmed_task_id` is the
/// task they gave it for.
async fn set_done(
    ctx: &AppContext,
    thread_id: &str,
    done: bool,
    confirmed_task_id: Option<&str>,
) -> Result<ThreadDoneOutcome, String> {
    if done {
        let task = db::task_for_thread(ctx.db(), thread_id);
        if confirmed_task_id.is_some_and(|id| task.as_ref().map(|t| t.id.as_str()) != Some(id)) {
            return Err("the thread's task has changed".into());
        }
        if let Some(task) = task {
            return match crate::board::lifecycle::finish(
                ctx,
                &task.id,
                None,
                confirmed_task_id.is_some(),
                Some(thread_id),
            )
            .await?
            {
                crate::board::lifecycle::FinishOutcome::Done { task } => {
                    Ok(ThreadDoneOutcome::Done { task: Some(task) })
                }
                crate::board::lifecycle::FinishOutcome::NeedsConfirmation { changes } => {
                    Ok(ThreadDoneOutcome::NeedsConfirmation {
                        task: Box::new(task),
                        changes,
                    })
                }
            };
        }
    }
    db::set_thread_done(ctx.db(), thread_id, done)?;
    emit_thread_changed(ctx, thread_id, "done");
    Ok(ThreadDoneOutcome::Done { task: None })
}

#[derive(Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum ThreadDoneOutcome {
    Done {
        task: Option<Box<db::Task>>,
    },
    #[serde(rename_all = "camelCase")]
    NeedsConfirmation {
        task: Box<db::Task>,
        changes: crate::git::WorktreeChanges,
    },
}

/// Every top-level thread across every known project — the
/// nav panel's own scope, same cross-project reasoning as `list_sub_agents`
/// below. See `db::list_all_threads`.
pub async fn list_threads(ctx: &AppContext) -> Result<Vec<db::ThreadSummary>, String> {
    let ctx = ctx.clone();
    blocking(move || Ok(db::list_all_threads(ctx.db()))).await
}

/// One thread's row, hidden or not (a side thread's, for its tab's title);
/// `None` once it's gone. See `db::get_thread`.
pub async fn get_thread(
    ctx: &AppContext,
    thread_id: String,
) -> Result<Option<db::ThreadSummary>, String> {
    let ctx = ctx.clone();
    blocking(move || Ok(db::get_thread(ctx.db(), &thread_id))).await
}

/// The threads the composer's `@` picker offers in `thread_id`: its
/// project's threads and its own side threads. See `db::list_mention_threads`.
pub async fn list_mention_threads(
    ctx: &AppContext,
    thread_id: String,
) -> Result<Vec<db::ThreadSummary>, String> {
    let ctx = ctx.clone();
    blocking(move || Ok(db::list_mention_threads(ctx.db(), &thread_id))).await
}

/// Every project there ever was; those the user added have a place in the list.
pub async fn list_projects(ctx: &AppContext) -> Result<Vec<db::ProjectSummary>, String> {
    let ctx = ctx.clone();
    blocking(move || Ok(db::list_projects(ctx.db()))).await
}

/// `db::add_projects`, for folders the user added.
pub async fn add_projects(ctx: &AppContext, roots: Vec<String>) -> Result<(), String> {
    let ctx = ctx.clone();
    blocking(move || {
        db::add_projects(ctx.db(), &roots);
        Ok(())
    })
    .await
}

/// The project at `project_root`'s icon as a `data:` URL, or `None` when it
/// has none (or it can't be read). See `project_icon.rs`.
pub async fn project_icon(
    ctx: &AppContext,
    project_root: String,
) -> Result<Option<String>, String> {
    let ctx = ctx.clone();
    blocking(move || {
        let icon = db::project_icon_path(ctx.db(), &project_root);
        Ok(icon.and_then(|icon| {
            crate::project_icon::icon_data_url(std::path::Path::new(&project_root), &icon)
        }))
    })
    .await
}

/// Removes one thread from the nav panel for good — its own row plus
/// every sub-agent it spawned (see `db::delete_thread`'s doc comment),
/// and each of their in-memory backend state too (same
/// `backend::close` `clear_thread` uses), this
/// time also forgetting bypass-permission-mode membership since none of
/// these ids will ever be passed again. Distinct from `clear_thread`'s
/// "/clear" semantics, which wipe the same rows but keep the top-level id
/// alive for reuse.
///
/// Cancels and waits out any turn still running for `thread_id` or its
/// sub-agents first (`cancel_and_await_idle`) — deleting out from under a
/// live turn would otherwise let its next `save_message` call resurrect the
/// row right after this returns, via `upsert_thread`'s
/// `INSERT ... ON CONFLICT DO UPDATE`.
pub async fn delete_thread(ctx: &AppContext, thread_id: String) -> Result<(), String> {
    delete(ctx, &thread_id).await;
    Ok(())
}

async fn delete(ctx: &AppContext, thread_id: &str) {
    let state = &ctx.state;
    // Everything it owns goes with it, so its sub-agents', its side threads'
    // and their sub-agents' turns and connections must stop too. Marked
    // first: a stopped sub-agent's turn may end only after the rows are gone,
    // and mustn't write them back or hand its result to its owner.
    let ids = db::mark_deleted(&state.db, thread_id);
    for id in &ids {
        crate::backend::cancel(state, id);
    }
    crate::tools::reject_pending(ctx, &ids);
    for id in &ids {
        super::await_idle(state, id).await;
    }
    for id in &ids {
        crate::backend::close(state, id, true);
        super::usage::forget(ctx, id);
    }
    db::delete_thread(&state.db, thread_id);
    emit_thread_changed(ctx, thread_id, "deleted");
}

/// Opens side thread `side_thread_id` of `main_thread_id` (see
/// `db::ensure_side_thread`): writes its hidden, owned row the first time, and
/// every time points it at the main thread's checkout for this run. The
/// frontend mints the id and calls this whenever the side thread's tab mounts,
/// so a tab restored after a restart works again. Unlike
/// `commands::set_thread_root` it leaves the shown checkout alone: the
/// side thread is in the main thread's, which is already shown. A new side thread
/// starts in Ask (`useThreadPermissions` re-sends the saved mode on mount
/// too). Returns the side thread's row, so the tab can restore its agent pick
/// (a hidden row isn't in `list_threads`).
pub async fn open_side_thread(
    ctx: &AppContext,
    main_thread_id: String,
    side_thread_id: String,
) -> Result<db::ThreadSummary, String> {
    let ctx = ctx.clone();
    blocking(move || open_side_thread_blocking(&ctx.state, &main_thread_id, &side_thread_id)).await
}

fn open_side_thread_blocking(
    state: &AppState,
    main_thread_id: &str,
    side_thread_id: &str,
) -> Result<db::ThreadSummary, String> {
    let checkout = db::ensure_side_thread(&state.db, side_thread_id, main_thread_id)
        .ok_or("That thread is gone, or the id is already another thread's.")?;
    // Not `for_row`'s existence check on the worktree: the main thread is
    // running in it, so it's there.
    let root = if checkout.project_root.is_empty() {
        crate::state::ThreadRoot::for_row("", None)
    } else {
        let project_root = std::path::PathBuf::from(&checkout.project_root);
        let cwd = checkout
            .worktree_path
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| project_root.clone());
        crate::state::ThreadRoot { project_root, cwd }
    };
    state
        .thread_roots
        .lock()
        .unwrap()
        .insert(side_thread_id.to_string(), root);
    db::get_thread(&state.db, side_thread_id).ok_or_else(|| "The side thread is gone.".into())
}

/// Sub-agents spawned by one top-level thread — the Sub-agents
/// nav panel's own scope, scoped to whichever thread is currently
/// active (`SubAgentsTab.tsx` re-fetches this whenever `activeThreadId`
/// changes). See `db::list_sub_agents_for_parent`.
pub async fn list_sub_agents(
    ctx: &AppContext,
    thread_id: String,
) -> Result<Vec<db::SubAgentSummary>, String> {
    let ctx = ctx.clone();
    blocking(move || {
        Ok(db::list_sub_agents_for_parent(
            ctx.db(),
            &thread_id,
            usize::MAX,
        ))
    })
    .await
}

/// One sub-agent by its own id, whoever spawned it (`db::get_sub_agent`):
/// sub-agents aren't in `list_threads`, so a chip for a mentioned
/// one (`useThreadSource`) gets its title and parent here, and `openThread`
/// opens its tab in that parent. `None` once it's deleted.
pub async fn get_sub_agent(
    ctx: &AppContext,
    sub_thread_id: String,
) -> Result<Option<db::SubAgentSummary>, String> {
    let ctx = ctx.clone();
    blocking(move || Ok(db::get_sub_agent(ctx.db(), &sub_thread_id))).await
}

/// The one sub-agent whose id starts with `handle`
/// (`db::find_sub_agent_by_handle`): an agent reply names a thread as
/// `@thread:<handle>`, and a sub-agent isn't in `list_threads` to match
/// it against, so its chip looks it up here. `None` when no sub-agent, or
/// more than one, matches.
pub async fn find_sub_agent(
    ctx: &AppContext,
    handle: String,
) -> Result<Option<db::SubAgentSummary>, String> {
    let ctx = ctx.clone();
    blocking(move || Ok(db::find_sub_agent_by_handle(ctx.db(), &handle))).await
}

/// What runs under one thread while it may be idle itself: its running
/// sub-agents and the background terminals it or they started.
#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RunningUnder {
    pub sub_agents: usize,
    pub commands: usize,
}

pub fn running_under_threads(state: &AppState) -> std::collections::HashMap<String, RunningUnder> {
    let mut out = std::collections::HashMap::<String, RunningUnder>::new();
    for (owner, n) in db::running_sub_agent_counts(&state.db) {
        out.entry(owner).or_default().sub_agents = n;
    }
    for owner in state.bg_terminals.running_owners() {
        out.entry(owner).or_default().commands += 1;
    }
    out
}

/// Every thread that has sub-agents or background terminals running, by id —
/// the nav panel shows those threads as still working when no turn of their
/// own runs. One call for every row; the frontend refetches it on
/// `sub_agent://lifecycle` and `bg-terminal://changed`.
pub async fn list_running_under_threads(
    ctx: &AppContext,
) -> Result<std::collections::HashMap<String, RunningUnder>, String> {
    let ctx = ctx.clone();
    blocking(move || Ok(running_under_threads(&ctx.state))).await
}

fn remove_sub_agent(ctx: &AppContext, sub_thread_id: &str) {
    db::delete_sub_agent(ctx.db(), sub_thread_id);
    // Its ledger rows no longer count as its owner's sub-agents'.
    super::usage::emit_usage_changed(ctx, sub_thread_id);
}

/// Removes one entry from the Sub-agents tab for good — see
/// `db::delete_sub_agent`. The frontend only offers this for sub-agents that
/// are no longer `running`, so there's no live turn that could still be
/// writing to this id's transcript.
pub async fn delete_sub_agent(ctx: &AppContext, sub_thread_id: String) -> Result<(), String> {
    let ctx = ctx.clone();
    blocking(move || {
        remove_sub_agent(&ctx, &sub_thread_id);
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(role: &str, content: &str) -> PersistedMessage {
        PersistedMessage {
            id: 0,
            role: role.into(),
            content: content.into(),
            tool_calls: None,
            created_at: 0,
            duration_seconds: None,
            from_thread_id: None,
            attachments: Vec::new(),
            notice: None,
            turn_report: None,
        }
    }

    #[test]
    fn showing_a_sub_agent_leaves_its_history_to_its_runs() {
        let t = crate::app_context::tests::test_context();
        let state = &t.ctx.state;
        db::record_sub_agent_started(&state.db, "sub", "owner", "do it", "", None);
        for id in ["owner", "sub"] {
            db::save_message(
                &state.db,
                id,
                "/proj",
                &ChatMessage {
                    role: "user".into(),
                    content: "go".into(),
                    tool_calls: None,
                    attachments: Vec::new(),
                },
            );
            assert_eq!(load_to_show(state, id).len(), 1, "{id}");
        }
        let in_memory = state.thread_messages.lock().unwrap();
        assert!(in_memory.contains_key("owner"));
        assert!(!in_memory.contains_key("sub"));
    }

    #[test]
    fn seed_entries_pair_tool_calls_with_their_results() {
        use crate::tools::{ToolCall, ToolCallFunction};
        let call = |id: &str, name: &str| ToolCall {
            id: Some(id.into()),
            function: ToolCallFunction {
                name: name.into(),
                arguments: json!({ "path": "a.rs" }),
            },
            kind: None,
            locations: Vec::new(),
        };
        let mut with_calls = row("assistant", "Looking.");
        with_calls.tool_calls = Some(vec![call("c1", "read"), call("c2", "grep")]);
        let messages = vec![
            row("user", "Fix the bug"),
            row("user", "in a.rs"),
            row("thinking", "hmm"),
            with_calls,
            row("tool", "fn main() {}"),
            row("tool", "Error: no matches"),
            row("status", "Running"),
            row("assistant", "Fixed it."),
            row("agent_switch", "{}"),
            row("user", "Thanks"),
        ];
        let seed = seed_entries(&messages);
        assert_eq!(
            seed,
            vec![
                json!({ "role": "user", "text": "Fix the bug\n\nin a.rs" }),
                json!({
                    "role": "assistant",
                    "text": "Looking.\n\nFixed it.",
                    "toolCalls": [
                        {
                            "id": "c1", "name": "read", "arguments": { "path": "a.rs" },
                            "result": { "success": true, "text": "fn main() {}" },
                        },
                        {
                            "id": "c2", "name": "grep", "arguments": { "path": "a.rs" },
                            "result": { "success": false, "text": "Error: no matches" },
                        },
                    ],
                }),
                json!({ "role": "user", "text": "Thanks" }),
            ]
        );
    }

    #[test]
    fn seed_entries_start_at_the_latest_summary() {
        let seed = seed_entries(&[
            row("user", "old"),
            row("assistant", "old reply"),
            row("compaction", "We fixed a.rs."),
            row("user", "next"),
        ]);
        assert_eq!(seed.len(), 1);
        assert!(seed[0]["text"].as_str().unwrap().contains("We fixed a.rs."));
        assert!(seed[0]["text"].as_str().unwrap().ends_with("next"));
    }

    fn roles(history: &[ChatMessage]) -> Vec<(&str, &str)> {
        history
            .iter()
            .map(|m| (m.role.as_str(), m.content.as_str()))
            .collect()
    }

    /// The latest compaction with a summary replaces what came before it,
    /// as a user message; one without a summary, and rows that were never
    /// the model's, are left out.
    #[test]
    fn a_compaction_summary_stands_in_for_what_came_before() {
        let history = model_history(&[
            row("user", "Old question"),
            row("assistant", "Old answer"),
            row("compaction", "First summary"),
            row("user", "Next"),
            row("compaction", "Second summary"),
            row("status", "Working"),
            row("user", "Go on"),
            row("compaction", ""),
            row("thinking", "Hmm"),
            row("assistant", "Done"),
        ]);
        assert_eq!(
            roles(&history),
            [
                (
                    "user",
                    "[Earlier thread compacted to save context]\n\nSecond summary"
                ),
                ("user", "Go on"),
                ("assistant", "Done"),
            ]
        );
    }

    /// With no summary to stand in, a compaction keeps the whole history.
    #[test]
    fn a_compaction_without_a_summary_keeps_the_history() {
        let history = model_history(&[
            row("user", "Question"),
            row("compaction", "  "),
            row("event", "A note"),
        ]);
        assert_eq!(roles(&history), [("user", "Question"), ("user", "A note")]);
    }

    #[tokio::test]
    async fn changes_to_a_thread_tell_the_frontend_why() {
        let t = crate::app_context::tests::test_context();
        let selection = BackendSelection {
            backend: "claude".into(),
            model: None,
            effort: None,
            agent_mode: None,
        };
        choose_backend(&t.ctx, "t1", "/p", &selection);
        rename(&t.ctx, "t1", Some("Fix the bug"));
        assert_eq!(
            db::get_thread_title(t.ctx.db(), "t1").as_deref(),
            Some("Fix the bug")
        );
        delete(&t.ctx, "t1").await;
        assert!(db::get_thread(t.ctx.db(), "t1").is_none());

        let changed = |reason| {
            (
                "thread://changed".to_string(),
                json!({ "threadId": "t1", "reason": reason }),
            )
        };
        assert_eq!(
            t.events.take(),
            [
                changed("backend"),
                changed("title"),
                ("usage://changed".into(), json!("t1")),
                changed("deleted"),
            ]
        );
    }
}
