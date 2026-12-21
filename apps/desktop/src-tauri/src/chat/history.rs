use super::ChatMessage;
use crate::db::{self, PersistedMessage};
use crate::state::{off_main, AppState};
use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, State};

/// Tells the frontend's query cache one conversation changed — see
/// `src/data/conversations.ts`'s cache-event bridge, which invalidates
/// `["conversations","list"]` on this regardless of `reason` (a future pass
/// can start `setQueryData`-ing the specific field instead, once mutations
/// go through one shared helper — see PLAN.md's Phase 3b). Fires wherever a
/// conversation row's own columns change; activity (a turn starting, which
/// bumps sort order) rides the existing `chat://generating` event instead,
/// since that's already global with `sessionId` in its payload.
pub(crate) fn emit_conversation_changed(app: &AppHandle, conversation_id: &str, reason: &str) {
    let _ = app.emit(
        "conversation://changed",
        json!({ "conversationId": conversation_id, "reason": reason }),
    );
}

/// Always reads `session_id`'s full transcript straight from disk — real
/// timestamps, and includes ACP "thinking" rows — so the frontend can render
/// it (also used as-is to (re)load a finished sub-agent's full transcript,
/// since its id round-trips through disk exactly like any other session's).
/// Separately, hydrates `session_id`'s in-memory history the first time it's
/// asked for in this run (e.g. reopening a project after an app restart —
/// see `panelStateByConversation`/`CenterPanel.tsx` on the frontend for how
/// `session_id` ends up equal to the project's path) — once a session has
/// any in-memory history this is left as-is rather than reset, since a live
/// session's in-memory copy can already be ahead of whatever was just read
/// (a turn that's still streaming keeps its own row current on disk, but
/// hasn't pushed itself into `chat_sessions` yet — see `TurnSegment`).
#[tauri::command]
pub async fn load_conversation_history(
    app: AppHandle,
    session_id: String,
) -> Result<Vec<PersistedMessage>, String> {
    off_main(&app, move |_, state| {
        Ok(load_and_hydrate(state, &session_id))
    })
    .await
}

/// `session_id`'s transcript from disk, hydrating its in-memory history on
/// the way — the body of `load_conversation_history`.
pub(crate) fn load_and_hydrate(state: &AppState, session_id: &str) -> Vec<PersistedMessage> {
    let messages = db::load_messages(&state.db, session_id);
    hydrate_in_memory(state, session_id, &messages);
    messages
}

/// Gives `session_id` its in-memory history (`AppState::chat_sessions`, what
/// a native turn sends) from `messages` the first time it's needed in this
/// run — a no-op once it has one, since a live session's copy can already be
/// ahead of disk.
fn hydrate_in_memory(state: &AppState, session_id: &str, messages: &[PersistedMessage]) {
    let mut sessions = state.chat_sessions.lock().unwrap();
    sessions
        .entry(session_id.to_string())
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
        // provider as conversation history: `chat_sessions` doubles
        // as the literal message list a built-in-provider turn sends
        // over the wire, and "thinking" isn't a role either
        // provider's chat API understands. A conversation that
        // switches off ACP later must not have one leak in from
        // before the switch.
        // Nor are "status" and "plan" rows (an ACP agent's status
        // lines and plans, see `acp/mapping.rs`): they were never part
        // of the model's reply. Nor "turn_start" markers
        // (`acp::events::push_turn_start`), which carry nothing, or a
        // compaction with no summary.
        .filter(|m| match m.role.as_str() {
            "thinking" | "status" | "plan" | "turn_start" => false,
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

/// The message a compaction's `summary` is to a model: a `user` one, as
/// it's not something the model said.
pub(crate) fn compaction_context(summary: &str) -> ChatMessage {
    ChatMessage {
        role: "user".into(),
        content: format!("[Earlier conversation compacted to save context]\n\n{summary}"),
        tool_calls: None,
        attachments: Vec::new(),
    }
}

/// `hydrate_in_memory` from disk — for code about to add to a conversation
/// nobody has opened in this run.
pub(crate) fn ensure_in_memory(state: &AppState, session_id: &str) {
    if state.chat_sessions.lock().unwrap().contains_key(session_id) {
        return;
    }
    let messages = db::load_messages(&state.db, session_id);
    hydrate_in_memory(state, session_id, &messages);
}

/// Stamps how long a turn took onto the conversation's most recent assistant
/// message — see `db::set_message_duration` for why this can't just happen
/// as part of persisting the message itself.
#[tauri::command]
pub async fn set_message_duration(
    app: AppHandle,
    session_id: String,
    seconds: i64,
) -> Result<(), String> {
    off_main(&app, move |_, state| {
        db::set_message_duration(&state.db, &session_id, seconds);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn get_conversation_title(
    app: AppHandle,
    session_id: String,
) -> Result<Option<String>, String> {
    off_main(&app, move |_, state| {
        Ok(db::get_conversation_title(&state.db, &session_id))
    })
    .await
}

#[tauri::command]
pub async fn set_conversation_title(
    app: AppHandle,
    session_id: String,
    title: Option<String>,
) -> Result<(), String> {
    let title = title
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    off_main(&app, move |app, state| {
        db::set_conversation_title(&state.db, &session_id, title.as_deref());
        emit_conversation_changed(app, &session_id, "title");
        Ok(())
    })
    .await
}

/// A conversation's backend choice, as `set_conversation_backend` receives
/// it: the backend's id and its own model/effort/agent-mode picks.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendSelection {
    backend: String,
    model: Option<String>,
    effort: Option<String>,
    agent_mode: Option<String>,
}

/// Persists which provider/ACP agent (and its model/effort/mode choice) a
/// conversation is using — see `db::ConversationSummary::backend`'s doc
/// comment for the encoding. `backend` is opaque here, same as it is in the
/// DB: only the frontend knows how to build and read it.
#[tauri::command]
pub async fn set_conversation_backend(
    app: AppHandle,
    session_id: String,
    project_root: String,
    selection: BackendSelection,
) -> Result<(), String> {
    off_main(&app, move |app, state| {
        db::set_conversation_backend(
            &state.db,
            &session_id,
            &project_root,
            &selection.backend,
            selection.model.as_deref(),
            selection.effort.as_deref(),
            selection.agent_mode.as_deref(),
        );
        emit_conversation_changed(app, &session_id, "backend");
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn set_conversation_done(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    done: bool,
    confirmed_task_id: Option<String>,
) -> Result<ConversationDoneOutcome, String> {
    if done {
        let task = db::task_for_conversation(&state.db, &session_id);
        if confirmed_task_id
            .as_deref()
            .is_some_and(|id| task.as_ref().map(|t| t.id.as_str()) != Some(id))
        {
            return Err("the conversation's task has changed".into());
        }
        if let Some(task) = task {
            return match crate::board::lifecycle::finish(
                &app,
                &task.id,
                None,
                confirmed_task_id.is_some(),
                Some(&session_id),
            )
            .await?
            {
                crate::board::lifecycle::FinishOutcome::Done { task } => {
                    Ok(ConversationDoneOutcome::Done { task: Some(task) })
                }
                crate::board::lifecycle::FinishOutcome::NeedsConfirmation { changes } => {
                    Ok(ConversationDoneOutcome::NeedsConfirmation {
                        task: Box::new(task),
                        changes,
                    })
                }
            };
        }
    }
    db::set_conversation_done(&state.db, &session_id, done)?;
    emit_conversation_changed(&app, &session_id, "done");
    Ok(ConversationDoneOutcome::Done { task: None })
}

#[derive(Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum ConversationDoneOutcome {
    Done {
        task: Option<Box<db::Task>>,
    },
    #[serde(rename_all = "camelCase")]
    NeedsConfirmation {
        task: Box<db::Task>,
        changes: crate::git::WorktreeChanges,
    },
}

/// Every top-level conversation across every known project — the
/// sidebar's own scope, same cross-project reasoning as `list_sub_agents`
/// below. See `db::list_all_conversations`.
#[tauri::command]
pub async fn list_conversations(app: AppHandle) -> Result<Vec<db::ConversationSummary>, String> {
    off_main(&app, |_, state| Ok(db::list_all_conversations(&state.db))).await
}

/// Lists canonical projects for future project-management UI. The current
/// frontend still owns its existing project picker and does not call this yet.
#[tauri::command]
pub async fn list_projects(app: AppHandle) -> Result<Vec<db::ProjectSummary>, String> {
    off_main(&app, |_, state| Ok(db::list_projects(&state.db))).await
}

/// Removes one conversation from the sidebar for good — its own row plus
/// every sub-agent it spawned (see `db::delete_conversation`'s doc comment),
/// and each of their in-memory backend state too (same
/// `backend::close` `clear_conversation` uses), this
/// time also forgetting bypass-permission-mode membership since none of
/// these ids will ever be passed again. Distinct from `clear_conversation`'s
/// "/clear" semantics, which wipe the same rows but keep the top-level id
/// alive for reuse.
///
/// Cancels and waits out any turn still running for `session_id` or its
/// sub-agents first (`cancel_and_await_idle`) — deleting out from under a
/// live turn would otherwise let its next `save_message` call resurrect the
/// row right after this returns, via `upsert_conversation`'s
/// `INSERT ... ON CONFLICT DO UPDATE`.
#[tauri::command]
pub async fn delete_conversation(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
) -> Result<(), String> {
    let sub_agent_ids: Vec<String> =
        db::list_sub_agents_for_parent(&state.db, &session_id, usize::MAX)
            .into_iter()
            .map(|s| s.id)
            .collect();
    // Its side chats go with it (they're owned rows), so their turns and
    // connections must stop too.
    let ids: Vec<String> = std::iter::once(session_id.clone())
        .chain(sub_agent_ids)
        .chain(db::side_chats_of(&state.db, &session_id))
        .collect();
    for id in &ids {
        super::cancel_and_await_idle(state.inner(), id).await;
    }
    for id in &ids {
        crate::backend::close(state.inner(), id, true);
        super::usage::forget(&app, state.inner(), id);
    }
    db::delete_conversation(&state.db, &session_id);
    emit_conversation_changed(&app, &session_id, "deleted");
    Ok(())
}

/// Opens side chat `side_session_id` of `main_session_id` (see
/// `db::ensure_side_chat`): writes its hidden, owned row the first time, and
/// every time points it at the main chat's checkout for this run. The
/// frontend mints the id and calls this whenever the side chat's tab mounts,
/// so a tab restored after a restart works again. Unlike
/// `commands::set_conversation_root` it leaves the shown checkout alone: the
/// side chat is in the main chat's, which is already shown. A new side chat
/// starts in Ask (`useSessionPermissions` re-sends the saved mode on mount
/// too). Returns the side chat's row, so the tab can restore its agent pick
/// (a hidden row isn't in `list_conversations`).
#[tauri::command]
pub async fn open_side_chat(
    app: AppHandle,
    main_session_id: String,
    side_session_id: String,
) -> Result<db::ConversationSummary, String> {
    off_main(&app, move |_, state| {
        open_side_chat_blocking(state, &main_session_id, &side_session_id)
    })
    .await
}

fn open_side_chat_blocking(
    state: &AppState,
    main_session_id: &str,
    side_session_id: &str,
) -> Result<db::ConversationSummary, String> {
    let checkout = db::ensure_side_chat(&state.db, side_session_id, main_session_id)
        .ok_or("That chat is gone, or the id is already another chat's.")?;
    // Not `for_row`'s existence check on the worktree: the main chat is
    // running in it, so it's there.
    let root = if checkout.project_root.is_empty() {
        crate::state::ConversationRoot::for_row("", None)
    } else {
        let project_root = std::path::PathBuf::from(&checkout.project_root);
        let cwd = checkout
            .worktree_path
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| project_root.clone());
        crate::state::ConversationRoot { project_root, cwd }
    };
    state
        .conversation_roots
        .lock()
        .unwrap()
        .insert(side_session_id.to_string(), root);
    db::get_conversation(&state.db, side_session_id).ok_or_else(|| "The side chat is gone.".into())
}

/// Sub-agents spawned by one top-level conversation — the Sub Agents
/// sidebar's own scope, scoped to whichever conversation is currently
/// active (`SubAgentsTab.tsx` re-fetches this whenever `activeSessionId`
/// changes). See `db::list_sub_agents_for_parent`.
#[tauri::command]
pub async fn list_sub_agents(
    app: AppHandle,
    session_id: String,
) -> Result<Vec<db::SubAgentSummary>, String> {
    off_main(&app, move |_, state| {
        Ok(db::list_sub_agents_for_parent(
            &state.db,
            &session_id,
            usize::MAX,
        ))
    })
    .await
}

/// One sub-agent by its own id, whoever spawned it (`db::get_sub_agent`):
/// sub-agents aren't in `list_conversations`, so a chip for a referenced
/// one (`useChatSource`) gets its title and parent here, and `openChat`
/// opens its tab in that parent. `None` once it's deleted.
#[tauri::command]
pub async fn get_sub_agent(
    app: AppHandle,
    sub_session_id: String,
) -> Result<Option<db::SubAgentSummary>, String> {
    off_main(&app, move |_, state| {
        Ok(db::get_sub_agent(&state.db, &sub_session_id))
    })
    .await
}

/// The one sub-agent whose id starts with `handle`
/// (`db::find_sub_agent_by_handle`): an agent reply names a chat as
/// `@chat:<handle>`, and a sub-agent isn't in `list_conversations` to match
/// it against, so its chip looks it up here. `None` when no sub-agent, or
/// more than one, matches.
#[tauri::command]
pub async fn find_sub_agent(
    app: AppHandle,
    handle: String,
) -> Result<Option<db::SubAgentSummary>, String> {
    off_main(&app, move |_, state| {
        Ok(db::find_sub_agent_by_handle(&state.db, &handle))
    })
    .await
}

/// What runs under one chat while it may be idle itself: its running
/// sub-agents and the background commands it or they started.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RunningUnder {
    sub_agents: usize,
    commands: usize,
}

/// Every chat that has sub-agents or background commands running, by id —
/// the sidebar shows those chats as still working when no turn of their
/// own runs. One call for every row; the frontend refetches it on
/// `agent://lifecycle` and `bg-terminal://changed`.
#[tauri::command]
pub async fn list_running_under_chats(
    app: AppHandle,
) -> Result<std::collections::HashMap<String, RunningUnder>, String> {
    off_main(&app, move |_, state| {
        let mut out = std::collections::HashMap::<String, RunningUnder>::new();
        for (owner, n) in db::running_sub_agent_counts(&state.db) {
            out.entry(owner).or_default().sub_agents = n;
        }
        for owner in state.bg_terminals.running_owners() {
            out.entry(owner).or_default().commands += 1;
        }
        Ok(out)
    })
    .await
}

/// Removes one entry from the Sub Agents sidebar for good — see
/// `db::delete_sub_agent`. The frontend only offers this for sub-agents that
/// are no longer `running`, so there's no live turn that could still be
/// writing to this id's transcript.
#[tauri::command]
pub async fn delete_sub_agent(app: AppHandle, sub_session_id: String) -> Result<(), String> {
    off_main(&app, move |app, state| {
        db::delete_sub_agent(&state.db, &sub_session_id);
        // Its ledger rows no longer count as its owner's sub-agents'.
        let _ = app.emit("usage://changed", &sub_session_id);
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
            from_conversation_id: None,
            attachments: Vec::new(),
            notice: None,
            turn_report: None,
        }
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
                    "[Earlier conversation compacted to save context]\n\nSecond summary"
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
}
