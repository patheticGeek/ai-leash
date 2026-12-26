//! The processes behind terminals. What they say and how they end goes to
//! callbacks; what's kept of that is a `run::Run`.

use crate::app_context::AppContext;
use crate::run;
use crate::state::AppState;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::io::{Read, Write};
use std::path::Path;
use uuid::Uuid;

pub struct PtyHandle {
    writer: Box<dyn Write + Send>,
    master: Box<dyn MasterPty + Send>,
    child: Box<dyn Child + Send + Sync>,
}

/// Called with each raw output chunk as it's read.
pub(crate) type PtyDataCallback = Box<dyn Fn(&[u8]) + Send + 'static>;

/// Called once when the pty's output ends, with the process's exit code if
/// it could be read — `None` if it was killed through `kill` (which removes the
/// handle) or didn't report one in time.
pub(crate) type PtyExitCallback = Box<dyn FnOnce(Option<u32>) + Send + 'static>;

/// Spawns the user's shell in `folder`.
pub(crate) fn spawn_shell_pty(
    ctx: &AppContext,
    folder: &Path,
    size: (u16, u16),
    on_data: PtyDataCallback,
    on_exit: PtyExitCallback,
) -> Result<String, String> {
    let mut cmd = CommandBuilder::new(crate::platform::interactive_shell());
    cmd.env("TERM", "xterm-256color");
    cmd.cwd(folder);
    spawn_pty(ctx, cmd, size, on_data, on_exit)
}

/// Spawns an arbitrary command in the project's shell (`$SHELL -c
/// "{command}"`, matching `spawn_shell_pty`'s own shell resolution) — used by
/// `actions.rs` to run a user-defined Action, as opposed to an interactive
/// `$SHELL` with no arguments.
pub(crate) fn spawn_command_pty(
    ctx: &AppContext,
    cwd: Option<String>,
    command: &str,
    on_data: PtyDataCallback,
    on_exit: PtyExitCallback,
) -> Result<String, String> {
    let (shell, args) = crate::platform::shell_command(command, true);
    let mut cmd = CommandBuilder::new(shell);
    cmd.args(args);
    cmd.env("TERM", "xterm-256color");
    if let Some(dir) = cwd {
        cmd.cwd(dir);
    }
    spawn_pty(ctx, cmd, run::SIZE, on_data, on_exit)
}

/// What an agent's background terminal runs (`bg_terminals.rs`): a command
/// line for the shell, or — from an ACP `terminal/create` that passed
/// `args` — a program run directly with its arguments.
pub enum PtyCommand {
    Shell(String),
    Exec { program: String, args: Vec<String> },
}

/// Spawns an agent's background terminal. Like `spawn_command_pty`, plus
/// the caller's extra environment, and with pagers turned off: nobody is at
/// this terminal to press `q`, so `git log` paging into `less` would just
/// hang.
pub(crate) fn spawn_agent_pty(
    ctx: &AppContext,
    cwd: &std::path::Path,
    command: &PtyCommand,
    env: &[(String, String)],
    on_data: PtyDataCallback,
    on_exit: PtyExitCallback,
) -> Result<String, String> {
    let mut cmd = match command {
        PtyCommand::Shell(line) => {
            let (shell, args) = crate::platform::shell_command(line, true);
            let mut cmd = CommandBuilder::new(shell);
            cmd.args(args);
            cmd
        }
        PtyCommand::Exec { program, args } => {
            let program = crate::platform::resolve_program(std::path::Path::new(program));
            let mut cmd = CommandBuilder::new(program);
            cmd.args(args);
            cmd
        }
    };
    cmd.env("TERM", "xterm-256color");
    cmd.env("PAGER", "cat");
    cmd.env("GIT_PAGER", "cat");
    for (name, value) in env {
        cmd.env(name, value);
    }
    cmd.cwd(cwd);
    spawn_pty(ctx, cmd, run::SIZE, on_data, on_exit)
}

fn spawn_pty(
    ctx: &AppContext,
    cmd: CommandBuilder,
    size: (u16, u16),
    on_data: PtyDataCallback,
    on_exit: PtyExitCallback,
) -> Result<String, String> {
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(pty_size(size))
        .map_err(|e| e.to_string())?;

    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let id = Uuid::new_v4().to_string();

    // Registered before the reader starts: a command that exits instantly
    // would otherwise hit EOF before its handle exists, and
    // `wait_for_exit_code` would read "no handle" as "killed".
    ctx.state.ptys.lock().unwrap().insert(
        id.clone(),
        PtyHandle {
            writer,
            master: pair.master,
            child,
        },
    );
    let reader_ctx = ctx.clone();
    let reader_id = id.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => on_data(&buf[..n]),
            }
        }
        on_exit(wait_for_exit_code(&reader_ctx.state, &reader_id));
    });

    Ok(id)
}

fn pty_size((cols, rows): (u16, u16)) -> PtySize {
    PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}

/// Once a pty's output has ended, its process has exited or is about to —
/// polls briefly for the exit status rather than blocking in `wait()`, which
/// would need the `ptys` lock held (and `kill` needs it too). `None` if
/// the handle is gone (killed via `kill`) or nothing arrives in ~2s.
fn wait_for_exit_code(state: &AppState, id: &str) -> Option<u32> {
    for _ in 0..100 {
        {
            let mut ptys = state.ptys.lock().unwrap();
            let handle = ptys.get_mut(id)?;
            if let Ok(Some(status)) = handle.child.try_wait() {
                return Some(status.exit_code());
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    None
}

/// The shell's pid and the terminal's foreground process group, for
/// `terminals.rs` to tell a running program from an idle prompt.
#[cfg(unix)]
pub(crate) fn shell_and_foreground(
    state: &AppState,
    id: &str,
) -> Option<(Option<u32>, Option<i32>)> {
    let ptys = state.ptys.lock().unwrap();
    let handle = ptys.get(id)?;
    Some((
        handle.child.process_id(),
        handle.master.process_group_leader(),
    ))
}

/// Writes `data` to the process's input, as if typed.
pub(crate) fn write(state: &AppState, id: &str, data: &[u8]) -> Result<(), String> {
    let mut ptys = state.ptys.lock().unwrap();
    let handle = ptys.get_mut(id).ok_or("the terminal has ended")?;
    handle.writer.write_all(data).map_err(|e| e.to_string())?;
    handle.writer.flush().map_err(|e| e.to_string())
}

pub(crate) fn resize(state: &AppState, id: &str, size: (u16, u16)) -> Result<(), String> {
    let ptys = state.ptys.lock().unwrap();
    let handle = ptys.get(id).ok_or("the terminal has ended")?;
    let resized = handle.master.resize(pty_size(size));
    resized.map_err(|e| e.to_string())
}

/// Kills a pty's process but keeps its handle, so whoever reads its output
/// can still collect the exit status (`wait_for_exit_code`) once the reader
/// ends. The caller removes the handle afterwards (`kill`).
pub fn kill_child(state: &AppState, id: &str) {
    if let Some(handle) = state.ptys.lock().unwrap().get_mut(id) {
        let _ = handle.child.kill();
    }
}

/// Kills the process behind `id` and drops its handle.
pub fn kill(state: &AppState, id: &str) {
    if let Some(mut handle) = state.ptys.lock().unwrap().remove(id) {
        let _ = handle.child.kill();
    }
}
