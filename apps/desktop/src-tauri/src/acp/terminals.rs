//! ACP's client-side terminals (`terminal/create`, `terminal/output`,
//! `terminal/wait_for_exit`, `terminal/kill`, `terminal/release`). The
//! client advertises `clientCapabilities.terminal`, so an agent that
//! supports it runs its shell commands through AI Leash instead of its own
//! subprocesses: each one becomes a background terminal (`bg_terminals.rs`,
//! origin `Acp`) the user sees in the Background terminals tab, can watch
//! and can stop. Plain protocol, nothing agent-specific: whether an agent
//! uses it is up to the agent.
//!
//! A terminal answers only the connection's own session, and only until
//! it's released; the connection ending releases (and kills) the rest
//! (`bg_terminals::release_acp`, from `connection_v1::drive`).

use crate::bg_terminals::{self, BgTerminal, Origin};
use crate::pty::PtyCommand;
use crate::shell::AppHandleExt;
use crate::state::AppState;
use agent_client_protocol::v1::schema::{
    CreateTerminalRequest, CreateTerminalResponse, KillTerminalRequest, KillTerminalResponse,
    ReleaseTerminalRequest, ReleaseTerminalResponse, TerminalExitStatus, TerminalId,
    TerminalOutputRequest, TerminalOutputResponse,
};
use agent_client_protocol::Error;
use std::path::Path;
use std::sync::Arc;
use tauri::{AppHandle, Manager};

fn not_found(id: &TerminalId) -> Error {
    Error::invalid_params().data(serde_json::json!(format!("no terminal `{id}`")))
}

/// The session's own, unreleased ACP terminal `id`.
pub(super) fn find(
    app: &AppHandle,
    thread_id: &str,
    id: &TerminalId,
) -> Result<Arc<BgTerminal>, Error> {
    app.state::<AppState>()
        .bg_terminals
        .get(&id.to_string())
        .filter(|t| t.thread_id == thread_id && t.origin == Origin::Acp && !t.is_released())
        .ok_or_else(|| not_found(id))
}

/// The command to run: with `args`, the program itself; without, the
/// command line through the shell, so `npm run dev` works either way.
fn pty_command(req: &CreateTerminalRequest) -> PtyCommand {
    if req.args.is_empty() {
        PtyCommand::Shell(req.command.clone())
    } else {
        PtyCommand::Exec {
            program: req.command.clone(),
            args: req.args.clone(),
        }
    }
}

pub(super) fn create(
    app: &AppHandle,
    thread_id: &str,
    default_cwd: &Path,
    req: &CreateTerminalRequest,
) -> Result<CreateTerminalResponse, Error> {
    let cwd = req
        .cwd
        .clone()
        .filter(|c| c.is_absolute())
        .unwrap_or_else(|| default_cwd.to_path_buf());
    let term = bg_terminals::start(
        app.ctx(),
        bg_terminals::Spec {
            thread_id: thread_id.to_string(),
            command: pty_command(req),
            title: None,
            cwd,
            env: req
                .env
                .iter()
                .map(|v| (v.name.clone(), v.value.clone()))
                .collect(),
            origin: Origin::Acp,
            output_byte_limit: req.output_byte_limit,
        },
    )
    .map_err(|e| Error::internal_error().data(serde_json::json!(e)))?;
    Ok(CreateTerminalResponse::new(TerminalId::new(
        term.id.clone(),
    )))
}

pub(super) fn exit_status(term: &BgTerminal) -> Option<TerminalExitStatus> {
    term.has_exited().then(|| {
        let code = term.run.lock().unwrap().exit_code;
        TerminalExitStatus::new().exit_code(code)
    })
}

/// Everything still held, as plain text, cut from the front to the agent's
/// `outputByteLimit`. Truncated if either that or the buffer's own cap cut
/// anything.
pub(super) fn output_of(term: &BgTerminal) -> TerminalOutputResponse {
    let (from, _end, mut text) = term.plain_output(None);
    // The exit status alone would read as a crash.
    if term.is_stopped_by_user() {
        text.push_str("\n[The user stopped this command on purpose; it didn't crash. Don't start it again unless they ask.]");
    }
    let mut truncated = from > 0;
    if let Some(limit) = term.output_byte_limit {
        truncated |= bg_terminals::keep_tail(&mut text, limit as usize);
    }
    TerminalOutputResponse::new(text, truncated).exit_status(exit_status(term))
}

pub(super) fn output(
    app: &AppHandle,
    thread_id: &str,
    req: &TerminalOutputRequest,
) -> Result<TerminalOutputResponse, Error> {
    let term = find(app, thread_id, &req.terminal_id)?;
    Ok(output_of(&term))
}

/// Kills the command; the terminal stays valid for `output` and
/// `wait_for_exit` until released.
pub(super) fn kill(
    app: &AppHandle,
    thread_id: &str,
    req: &KillTerminalRequest,
) -> Result<KillTerminalResponse, Error> {
    let term = find(app, thread_id, &req.terminal_id)?;
    bg_terminals::stop(app.ctx(), &term);
    Ok(KillTerminalResponse::new())
}

/// Kills the command if it's still running and stops answering for it. It
/// stays in the Background terminals tab, output and all.
pub(super) fn release(
    app: &AppHandle,
    thread_id: &str,
    req: &ReleaseTerminalRequest,
) -> Result<ReleaseTerminalResponse, Error> {
    let term = find(app, thread_id, &req.terminal_id)?;
    term.release();
    bg_terminals::stop(app.ctx(), &term);
    Ok(ReleaseTerminalResponse::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_says_the_user_stopped_it() {
        let t = crate::bg_terminals::tests::user_stopped("ab12");
        assert!(output_of(&t).output.contains("The user stopped"));
    }

    #[test]
    fn a_bare_command_runs_through_the_shell_and_args_run_it_directly() {
        let bare = CreateTerminalRequest::new("s", "npm run dev");
        assert!(matches!(pty_command(&bare), PtyCommand::Shell(ref l) if l == "npm run dev"));
        let with_args = CreateTerminalRequest::new("s", "npm").args(vec!["test".into()]);
        assert!(matches!(
            pty_command(&with_args),
            PtyCommand::Exec { ref program, ref args } if program == "npm" && args == &["test"]
        ));
    }
}
