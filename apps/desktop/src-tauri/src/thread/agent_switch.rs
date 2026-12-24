//! A thread moving to another agent between turns (Claude Code to Copilot,
//! an ACP agent to the native one, …).
//!
//! Each turn records the agent it ran on (`db::thread_turns`). When a turn
//! is about to run on another agent than the thread's last turn, `note`
//! adds an `agent_switch` row (an `AgentSwitchEvent` as JSON: who and which
//! model before, who and which model now) and sends it as
//! `thread://{id}/agent_switch`; the transcript shows it as a divider, like
//! a compaction. Model switches within one agent don't add one: the
//! transcript shows the model that replied when it isn't the one picked.
//!
//! How the new agent gets the earlier thread is the connection's business
//! (`acp::connection_v2`: imported into its new session when it takes our
//! `seedHistory`, else a handoff note); `set_handoff` records how on the
//! divider. The divider row is never sent to a model (`history`).

use super::events::{AgentSide, AgentSwitchEvent, Handoff};
use crate::app_context::AppContext;
use crate::backend::registry::BackendKind;
use crate::db;
use crate::legacy_app::LegacyApp;
use crate::shell::AppHandleExt;
use crate::state::AppState;
use tauri::{AppHandle, Emitter, Manager};

/// The transcript row's role.
pub(crate) const ROLE: &str = "agent_switch";

/// `backend_id`'s name in Settings > Agents, else the id (an agent since
/// removed).
pub(crate) fn agent_label(state: &AppState, backend_id: &str) -> String {
    state
        .backends
        .lock()
        .unwrap()
        .get(backend_id)
        .map(|b| b.label.clone())
        .unwrap_or_else(|| backend_id.to_string())
}

/// `model`'s name, when the thread's live connection to `backend_id` lists
/// it; the id otherwise (the native agent's models are their ids).
fn model_label(app: &AppHandle, thread_id: &str, backend_id: &str, model: &str) -> Option<String> {
    if model.is_empty() {
        return None;
    }
    let launch = match app
        .state::<AppState>()
        .backends
        .lock()
        .unwrap()
        .get(backend_id)
        .map(|b| b.kind.clone())
    {
        Some(BackendKind::Acp { launch_command }) => Some(launch_command),
        _ => None,
    };
    launch
        .and_then(|launch| crate::acp::model_name(app.ctx(), thread_id, &launch, model))
        .or_else(|| Some(model.to_string()))
}

/// Before a turn on `backend_id` (with `model` picked) starts on
/// `thread_id`: adds the divider when its last turn ran on another agent.
/// Returns whether it did.
pub(crate) fn note(app: &AppHandle, thread_id: &str, backend_id: &str, model: &str) -> bool {
    let state = app.state::<AppState>();
    db::note_turn_backend(&state.db, thread_id, backend_id, model);
    let Some(last) = db::last_turn(&state.db, thread_id, None) else {
        return false;
    };
    let Some(previous) = last.backend_id.as_deref().filter(|p| *p != backend_id) else {
        return false;
    };
    let launch = match state
        .backends
        .lock()
        .unwrap()
        .get(backend_id)
        .map(|b| b.kind.clone())
    {
        Some(BackendKind::Acp { launch_command }) => Some(launch_command),
        _ => None,
    };
    // Already connected and seeded (the agent was picked, which warms it up,
    // before this message).
    let seeded = launch
        .as_deref()
        .is_some_and(|launch| crate::acp::seeded(app.ctx(), thread_id, launch));
    let event = AgentSwitchEvent {
        from: AgentSide {
            agent: agent_label(&state, previous),
            model: last.model_label.clone().or(last.model.clone()),
        },
        to: AgentSide {
            agent: agent_label(&state, backend_id),
            model: model_label(app, thread_id, backend_id, model),
        },
        handoff: seeded.then_some(Handoff::Seeded),
        note: None,
        error: None,
    };
    let Some(row) = super::start_streaming_message(&state, thread_id, ROLE) else {
        return false;
    };
    db::update_streaming_message(
        &state.db,
        row,
        &serde_json::to_string(&event).unwrap_or_default(),
    );
    let _ = app.emit(&format!("thread://{thread_id}/agent_switch"), &event);
    true
}

/// The new agent's connection is ready (`launch_command`, its history
/// ending at `end`): the divider for the turn about to run names its model
/// as the agent lists it, when it only had the id (the agent wasn't
/// connected yet when the divider was written).
pub(crate) fn name_new_model(
    ctx: &AppContext,
    thread_id: &str,
    launch_command: &str,
    end: Option<i64>,
) {
    let app = ctx.legacy_app();
    update(app, thread_id, end, |event| {
        let id = event.to.model.clone()?;
        let name = crate::acp::model_name(ctx, thread_id, launch_command, &id)?;
        (name != id).then(|| event.to.model = Some(name))
    });
}

/// Applies `change` to `thread_id`'s divider for the turn about to run (no
/// turn opened between it and `end`), saves and sends it again when it
/// changed something (`Some`).
fn update(
    app: &AppHandle,
    thread_id: &str,
    end: Option<i64>,
    change: impl FnOnce(&mut AgentSwitchEvent) -> Option<()>,
) {
    let state = app.state::<AppState>();
    let Some((row, content)) = db::latest_row_since_turn(&state.db, thread_id, ROLE, end) else {
        return;
    };
    let Ok(mut event) = serde_json::from_str::<AgentSwitchEvent>(&content) else {
        return;
    };
    if change(&mut event).is_none() {
        return;
    }
    db::update_streaming_message(
        &state.db,
        row,
        &serde_json::to_string(&event).unwrap_or_default(),
    );
    let _ = app.emit(&format!("thread://{thread_id}/agent_switch"), &event);
}

/// Records how the new agent got the earlier thread on `thread_id`'s
/// latest divider, when it belongs to the turn about to run (no turn opened
/// between it and `end`, where the history the connection handed over
/// ends), and sends it again. A connection opened before the divider was
/// written (warmed up when the agent was picked) is asked by `note` instead.
pub(crate) fn set_handoff(ctx: &AppContext, thread_id: &str, handoff: Handoff, end: Option<i64>) {
    let app = ctx.legacy_app();
    update(app, thread_id, end, |event| {
        event.handoff = Some(handoff);
        Some(())
    });
}

/// What the previous agent is asked for (`handoff_note`).
const HANDOFF_REQUEST: &str = "The user is moving this thread to another AI agent, which won't see any of this conversation. Write a handoff note for it: what the user wants, what has been done so far (files changed, commands run, decisions and why), what's still open or next, and anything it needs to know to carry on without asking again. Reply with the note only, in Markdown. Don't use any tools and don't change anything.";

/// For a new agent that can't take the earlier thread as history (no
/// `seedHistory`): the thread's previous agent writes it a handoff note, in
/// a hidden thread of its own (`db::create_handoff_thread`: its own saved
/// session resumed, or the same history for the native agent), and the note
/// goes ahead of the user's message. Neither the request nor the note shows
/// in the transcript; the divider says "Generating handoff…" meanwhile.
/// `end` is where the history the connection hands over ends. Returns the
/// prompt to send: `prompt` alone when there was no note to be had.
pub(crate) async fn with_handoff(
    ctx: &AppContext,
    thread_id: &str,
    end: Option<i64>,
    prompt: String,
) -> String {
    let app = ctx.legacy_app();
    let state = &ctx.state;
    let Some(previous) = db::last_turn(&state.db, thread_id, end.map(|e| e + 1)) else {
        return prompt;
    };
    let Some(backend_id) = previous.backend_id.clone() else {
        return prompt;
    };
    let agent = agent_label(state, &backend_id);
    set_handoff(ctx, thread_id, Handoff::Generating, end);
    let backend = crate::backend::registry::resolve(
        state,
        &backend_id,
        previous.model.as_deref().unwrap_or_default(),
        None,
        None,
    );
    let note = match backend {
        Ok(backend) => {
            let helper = format!(
                "{thread_id}~handoff~{}",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or_default()
            );
            db::create_handoff_thread(
                &state.db,
                &helper,
                thread_id,
                end,
                &backend_id,
                previous.model.as_deref(),
            );
            let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
            let result = backend
                .run_task(ctx, thread_id, &helper, HANDOFF_REQUEST, &cancel)
                .await;
            crate::backend::disconnect(state, &helper);
            db::finish_handoff_thread(&state.db, &helper, thread_id);
            match result.map(|note| note.trim().to_string()) {
                Ok(note) if note.is_empty() => Err(format!("{agent} wrote no handoff note.")),
                Ok(note) => match note.strip_prefix("Error:") {
                    Some(error) => Err(format!("{agent}: {}", error.trim())),
                    None => Ok(note),
                },
                Err(error) => Err(format!("{agent}: {error}")),
            }
        }
        Err(error) => Err(format!("{agent}: {error}")),
    };
    let note = match note {
        Ok(note) => note,
        Err(error) => {
            update(app, thread_id, end, |event| {
                event.handoff = Some(Handoff::Failed);
                event.error = Some(error);
                Some(())
            });
            return prompt;
        }
    };
    update(app, thread_id, end, |event| {
        event.handoff = Some(Handoff::HandedOff);
        event.note = Some(note.clone());
        Some(())
    });
    format!(
        "[AI Leash: this thread moved here from {agent}. Its earlier conversation isn't in your history; this is the handoff note {agent} wrote for you.]\n\n{note}\n\n[End of the handoff note. The user's message follows.]\n\n{prompt}"
    )
}
