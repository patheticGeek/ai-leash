mod agent_loop;
pub(crate) mod history;
pub(crate) mod queue;
pub(crate) mod usage;

use crate::backend::{self, NativeBackend};
use crate::db;
use crate::state::AppState;
use crate::tools::ToolCall;
use history::emit_conversation_changed;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};

// `pub(crate)`, not `pub use`: `tools/shell_tools.rs`, `tools/sub_agent_tools.rs`,
// and `acp/events.rs`/`acp/process.rs` reference these by their
// `crate::chat::*` path directly, same reasoning as the
// `tools::permissions`/`tools::shell_tools` re-exports in `tools/mod.rs` — a
// plain re-export is enough here since nothing needs to name these through
// `generate_handler!`.
pub(crate) use agent_loop::{push_message, remember_in_memory, start_streaming_message};

#[derive(Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<ToolCall>>,
    /// Files the user attached to this (user) message — see
    /// `crate::attachments`. Never serialized: this struct doubles as the
    /// literal message a native provider gets, and each provider turns
    /// these into its own content parts (`provider::wire`).
    #[serde(default, skip_serializing)]
    pub attachments: Vec<crate::attachments::Attachment>,
}

pub struct TurnResult {
    pub content: String,
    pub tool_calls: Option<Vec<ToolCall>>,
    pub prompt_tokens: Option<u64>,
    pub completion_tokens: Option<u64>,
}

/// Marks a turn starting (`active`) or ending on `session_id` and tells the
/// frontend (`chat://generating`, one global event with the id in its
/// payload). Every turn, native or ACP, goes through here, so
/// `AppState::generating` always says what's running. `autonomous`: nobody
/// typed this turn (see `agent_loop::run_with_cancellation`).
pub(crate) fn set_generating(app: &AppHandle, session_id: &str, active: bool, autonomous: bool) {
    {
        let state = app.state::<AppState>();
        let mut generating = state.generating.lock().unwrap();
        if active {
            generating.insert(session_id.to_string());
            if !autonomous {
                state.message_queue.turn_started(session_id);
            }
        } else {
            generating.remove(session_id);
            drop(generating);
            if state
                .reconnect_after_turn
                .lock()
                .unwrap()
                .remove(session_id)
            {
                crate::backend::disconnect(&state, session_id);
            }
        }
    }
    helper_turn(app, session_id, active);
    let _ = app.emit(
        "chat://generating",
        json!({ "sessionId": session_id, "active": active, "autonomous": autonomous }),
    );
}

/// How long an open helper waits for its next message before its
/// connection (an ACP agent's subprocess) is dropped; the next message
/// reconnects and resumes it.
const HELPER_SLEEP_AFTER: std::time::Duration = std::time::Duration::from_secs(5 * 60);

/// A helper's turn started or ended: its `lifecycle` follows ("running" /
/// "idle", for the Helpers tab), and once it has been idle for
/// `HELPER_SLEEP_AFTER` its connection goes to sleep. A one-shot sub-agent
/// stays "running" until `messaging::on_turn_end` closes it with its result.
fn helper_turn(app: &AppHandle, session_id: &str, active: bool) {
    let state = app.state::<AppState>();
    let owner = crate::commands::top_level_session_id(&state, session_id);
    if owner == session_id || !crate::db::is_open_helper(&state.db, session_id) {
        return;
    }
    let lifecycle = if active { "running" } else { "idle" };
    crate::db::set_sub_agent_lifecycle(&state.db, session_id, lifecycle);
    crate::tools::sub_agent_tools::emit_agent_lifecycle(app, session_id, &owner, lifecycle);
    let turn = {
        let mut turns = state.helper_turns.lock().unwrap();
        let n = turns.entry(session_id.to_string()).or_insert(0);
        *n += 1;
        *n
    };
    if active {
        return;
    }
    let app = app.clone();
    let id = session_id.to_string();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(HELPER_SLEEP_AFTER).await;
        let state = app.state::<AppState>();
        let unchanged = state.helper_turns.lock().unwrap().get(&id) == Some(&turn);
        if unchanged && !is_generating(&state, &id) {
            crate::backend::disconnect(&state, &id);
        }
    });
}

/// Drops `session_id`'s live connection (`backend::disconnect`) so its next
/// turn reconnects — now if it's idle, else once its turn in flight ends
/// (`set_generating`), which a connection dropped mid-turn would cut short.
/// How a chat's new checkout (`tools::attach_project`) reaches an ACP agent.
pub(crate) fn reconnect_after_turn(state: &AppState, session_id: &str) {
    let generating = state.generating.lock().unwrap();
    if generating.contains(session_id) {
        state
            .reconnect_after_turn
            .lock()
            .unwrap()
            .insert(session_id.to_string());
    } else {
        drop(generating);
        crate::backend::disconnect(state, session_id);
    }
}

/// Whether `session_id` has a turn in flight.
pub(crate) fn is_generating(state: &AppState, session_id: &str) -> bool {
    state.generating.lock().unwrap().contains(session_id)
}

/// Stops `session_id`'s turn. `take_over`: stopping it takes a followed
/// task over from the project chat — released before the cancel, so the
/// stopped turn's end doesn't wake the project chat.
#[tauri::command]
pub fn cancel_prompt(
    app: AppHandle,
    state: State<AppState>,
    session_id: String,
    take_over: bool,
) -> Result<(), String> {
    if take_over {
        crate::board::messaging::on_user_message(&app, &session_id);
    }
    // Stopped means "don't keep going": its end doesn't send the next
    // queued message (see `queue`).
    state.message_queue.hold(&session_id);
    backend::cancel(state.inner(), &session_id);
    Ok(())
}

/// Signals cancellation like `cancel_prompt`, then actually waits for any
/// turn currently running for `session_id` to stop before returning — i.e.
/// for `run_with_cancellation`'s per-session lock (`state.session_locks`) to
/// be released, which only happens once the turn's loop observes the flag
/// (or finishes on its own) and returns. A no-op, near-instant wait when
/// nothing is running for this session (the lock is either absent or
/// uncontended).
///
/// Used by `history::delete_conversation` so a still-running turn's
/// `push_message`/`save_message` calls can never land *after* the
/// conversation's rows are gone — without this, `upsert_conversation`'s
/// `INSERT ... ON CONFLICT DO UPDATE` would silently resurrect the row a
/// moment after it was deleted.
pub(crate) async fn cancel_and_await_idle(state: &AppState, session_id: &str) {
    backend::cancel(state, session_id);
    let lock = state.session_locks.lock().unwrap().get(session_id).cloned();
    if let Some(lock) = lock {
        let _guard = lock.lock().await;
    }
}

/// The local "/clear" command — see `ChatPanel.tsx`'s `LOCAL_COMMANDS`. No
/// ACP agent implements a matching request (the protocol doesn't define
/// one), so this is entirely our own bookkeeping, not anything sent over
/// the wire: wipes the on-disk and in-memory transcript for `session_id`
/// *and* every sub-agent it spawned (sub-agents are scoped to whichever
/// conversation spawned them, so clearing/deleting one takes its sub-agents
/// with it — see `db::clear_conversation`'s doc comment), and — if an ACP
/// subprocess is currently attached to any of them — drops our handle to it
/// too. That subprocess isn't killed outright (a turn could still be in
/// flight); it just winds down on its own once idle, the same as switching
/// to a different agent does (see `ensure_acp_session`'s doc comment) — the
/// *next* prompt for this session then starts a genuinely fresh
/// `session/new` instead of continuing a conversation the agent still
/// remembers everything about, since ACP has no session/truncate. That
/// guarantee depends on `db::clear_conversation` also dropping this
/// conversation's `acp_agent_sessions` row — without it, the stored
/// agent-native session id would survive the clear and the next connection
/// would `session/load` straight back into the same agent-side context.
/// The frontend only calls this while nothing is generating (mirroring
/// `retry_last`), so there's no live turn whose `push_message` calls could
/// otherwise land in the freshly-cleared history right after this runs.
#[tauri::command]
pub async fn clear_conversation(app: AppHandle, session_id: String) -> Result<(), String> {
    crate::state::off_main(&app, move |app, state| {
        clear_conversation_blocking(app, state, &session_id);
        Ok(())
    })
    .await
}

fn clear_conversation_blocking(app: &AppHandle, state: &AppState, session_id: &str) {
    // Sub-agent ids must be read *before* the DB wipe below deletes their
    // conversation rows — there'd be nothing left to query afterward.
    let sub_agent_ids: Vec<String> =
        db::list_sub_agents_for_parent(&state.db, session_id, usize::MAX)
            .into_iter()
            .map(|s| s.id)
            .collect();
    for id in std::iter::once(session_id.to_string()).chain(sub_agent_ids) {
        backend::close(state, &id, false);
        usage::forget(app, state, &id);
    }
    db::clear_conversation(&state.db, session_id);
    // The row itself stays (see `db::clear_conversation`), but its sub-agents
    // and activity don't — let the sidebar refresh.
    emit_conversation_changed(app, session_id, "cleared");
}

/// The native backend's "/compact" (`Backend::compact`). An ACP agent's
/// real context lives inside its own subprocess — nothing to compact from
/// out here — and some agents implement a genuine `/compact` of their own
/// that intercepting the name locally would otherwise shadow.
///
/// Asks the model itself for a summary of the existing transcript — a
/// plain one-shot completion (`ModelClient::complete`, no tools, no
/// streaming) — then wipes the on-disk/in-memory history exactly like
/// `clear_conversation` does and reseeds it with a single synthetic `user`
/// message carrying that summary, so the *next* real turn still has it as
/// context. (`user`, not `assistant`, because it's not something the model
/// actually said — but the frontend renders it as a distinct info banner
/// rather than a normal chat bubble either way; see `runLocalCommand`.)
/// Returns the summary text directly so the frontend can show it without a
/// second round-trip through `load_conversation_history`.
pub(crate) async fn compact(
    state: &State<'_, AppState>,
    session_id: &str,
    native: &NativeBackend,
) -> Result<String, String> {
    let history = history::load_and_hydrate(state, session_id);
    if history.is_empty() {
        return Err("Nothing to compact yet.".to_string());
    }

    let mut prompt_history: Vec<ChatMessage> = history
        .into_iter()
        .map(|m| ChatMessage {
            role: m.role,
            content: m.content,
            tool_calls: m.tool_calls,
            attachments: m.attachments,
        })
        .collect();
    prompt_history.push(ChatMessage {
        role: "user".into(),
        content: "Summarize this conversation so far in a concise paragraph that preserves \
                  important context, decisions, and any unresolved tasks, so it can be used as \
                  the starting context for continuing it. Write only the summary itself, no \
                  preamble or heading."
            .into(),
        tool_calls: None,
        attachments: Vec::new(),
    });

    let summary = native
        .provider
        .client()
        .complete(&native.model, &prompt_history, &native.settings)
        .await
        .map_err(|e| e.message().to_string())?;

    state.chat_sessions.lock().unwrap().remove(session_id);
    state.touched_dirs.lock().unwrap().remove(session_id);
    // The old figure counted the transcript that's just been replaced by
    // its summary; the next turn reports a fresh one.
    state.context_usage.lock().unwrap().remove(session_id);
    db::clear_conversation(&state.db, session_id);
    push_message(
        state,
        session_id,
        ChatMessage {
            role: "user".into(),
            content: format!("[Earlier conversation compacted to save context]\n\n{summary}"),
            tool_calls: None,
            attachments: Vec::new(),
        },
    );

    Ok(summary)
}

/// One turn of the native agent loop on a top-level conversation, holding
/// its per-session lock — shared by a typed message, a retry and a
/// finished sub-agent's result (`autonomous`).
pub(crate) async fn run_turn(
    app: &AppHandle,
    state: &State<'_, AppState>,
    session_id: &str,
    native: &NativeBackend,
    autonomous: bool,
) -> Result<(), String> {
    agent_loop::run_with_cancellation(app, state, session_id, session_id, native, autonomous).await
}

/// Drops trailing assistant/tool messages back to the last user message, then
/// re-runs generation on the existing history. Used for both "regenerate this
/// response" (last message is assistant/tool) and "retry this message" (last
/// message is already the user's, e.g. a previous attempt errored before any
/// reply came back) — in both cases the effect is "answer the last user
/// message again from scratch".
pub(crate) async fn retry(
    app: &AppHandle,
    state: &State<'_, AppState>,
    session_id: &str,
    native: &NativeBackend,
) -> Result<(), String> {
    {
        let mut sessions = state.chat_sessions.lock().unwrap();
        if let Some(history) = sessions.get_mut(session_id) {
            while matches!(history.last(), Some(m) if m.role != "user") {
                history.pop();
            }
        }
    }
    run_turn(app, state, session_id, native, false).await
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::db::Db;
    use std::collections::{HashMap, HashSet};
    use std::sync::atomic::AtomicBool;
    use std::sync::{Arc, Mutex};
    use tokio::sync::Mutex as AsyncMutex;

    fn temp_db() -> Db {
        let path = std::env::temp_dir().join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        Db::open(path)
    }

    // Built field-by-field rather than `AppState::default()` — `Db`'s
    // `Default` impl opens the *real* app config-dir database, which a test
    // must never touch.
    pub(crate) fn test_state() -> AppState {
        AppState {
            project_root: Mutex::new(None),
            conversation_roots: Mutex::new(HashMap::new()),
            sub_agent_parents: Mutex::new(HashMap::new()),
            helper_turns: Mutex::new(HashMap::new()),
            ptys: Mutex::new(HashMap::new()),
            terminals: Default::default(),
            chat_sessions: Mutex::new(HashMap::new()),
            pending_permissions: Mutex::new(HashMap::new()),
            pending_elicitations: Mutex::new(HashMap::new()),
            cancellations: Mutex::new(HashMap::new()),
            generating: Mutex::new(HashSet::new()),
            mailroom: Default::default(),
            message_queue: Default::default(),
            touched_dirs: Mutex::new(HashMap::new()),
            context_usage: Mutex::new(HashMap::new()),
            session_locks: Mutex::new(HashMap::new()),
            fs_watcher: Mutex::new(None),
            fs_watch_target: Mutex::new(None),
            view_root: Mutex::new(None),
            git_watchers: Mutex::new(HashMap::new()),
            db: temp_db(),
            acp_sessions: Mutex::new(HashMap::new()),
            rate_limit_timers: Mutex::new(HashMap::new()),
            preferences: Mutex::new(Default::default()),
            acp_agent_catalog: Mutex::new(Vec::new()),
            acp_catalog_refresh_started: AtomicBool::new(false),
            mcp_bridge: Mutex::new(None),
            permission_bypass: Mutex::new(HashSet::new()),
            backends: Mutex::new(Default::default()),
            key_storage_error: Mutex::new(None),
            runs: Default::default(),
            reconnect_after_turn: Mutex::new(HashSet::new()),
        }
    }

    #[test]
    fn a_helper_finds_its_parent_after_a_restart() {
        let state = test_state();
        crate::db::record_sub_agent_started(&state.db, "helper", "conv-1", "d", "m", None);
        // Nothing in memory: read from its row, then cached.
        assert_eq!(
            crate::commands::top_level_session_id(&state, "helper"),
            "conv-1"
        );
        assert_eq!(
            state
                .sub_agent_parents
                .lock()
                .unwrap()
                .get("helper")
                .map(String::as_str),
            Some("conv-1")
        );
    }

    #[test]
    fn top_level_session_id_resolves_a_registered_sub_agent_to_its_parent() {
        let state = test_state();
        state
            .sub_agent_parents
            .lock()
            .unwrap()
            .insert("sub-1".into(), "conv-1".into());

        assert_eq!(
            crate::commands::top_level_session_id(&state, "sub-1"),
            "conv-1"
        );
        assert_eq!(
            crate::commands::top_level_session_id(&state, "conv-1"),
            "conv-1"
        );
        // Ids are opaque — a lookalike that was never registered is its own root.
        assert_eq!(
            crate::commands::top_level_session_id(&state, "conv-1::spawn_sub_agent::x"),
            "conv-1::spawn_sub_agent::x"
        );
    }

    #[test]
    fn cancel_sets_the_flag_for_a_known_session() {
        let state = test_state();
        let flag = Arc::new(AtomicBool::new(false));
        state
            .cancellations
            .lock()
            .unwrap()
            .insert("sess".to_string(), flag.clone());

        backend::cancel(&state, "sess");

        assert!(flag.load(std::sync::atomic::Ordering::SeqCst));
    }

    #[tokio::test]
    async fn cancel_and_await_idle_returns_immediately_when_nothing_is_running() {
        let state = test_state();
        // No entry in `session_locks` for this id at all — must not hang.
        cancel_and_await_idle(&state, "sess").await;
    }

    #[tokio::test]
    async fn cancel_and_await_idle_waits_for_an_in_flight_turn_to_release_its_lock() {
        let state = test_state();
        let lock = Arc::new(AsyncMutex::new(()));
        state
            .session_locks
            .lock()
            .unwrap()
            .insert("sess".to_string(), lock.clone());

        // Simulate `run_with_cancellation` holding the session lock for the
        // duration of an in-flight turn.
        let guard = lock.clone().lock_owned().await;
        let released = Arc::new(AtomicBool::new(false));
        let released_writer = released.clone();
        let turn = tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(30)).await;
            released_writer.store(true, std::sync::atomic::Ordering::SeqCst);
            drop(guard);
        });

        cancel_and_await_idle(&state, "sess").await;

        assert!(
            released.load(std::sync::atomic::Ordering::SeqCst),
            "must not return before the in-flight turn actually released the lock"
        );
        turn.await.unwrap();
    }
}
