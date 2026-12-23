use crate::commands;
use crate::db;
use crate::state::AppState;
use crate::terminals;
use base64::{engine::general_purpose, Engine as _};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::io::{Read, Write};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

pub struct PtyHandle {
    writer: Box<dyn Write + Send>,
    master: Box<dyn MasterPty + Send>,
    child: Box<dyn Child + Send + Sync>,
}

impl PtyHandle {
    /// Writes `data` to the process's input, as if typed.
    pub(crate) fn write(&mut self, data: &[u8]) -> Result<(), String> {
        self.writer.write_all(data).map_err(|e| e.to_string())?;
        self.writer.flush().map_err(|e| e.to_string())
    }
}

/// Called with each raw output chunk as it's read — `actions.rs` uses this
/// to buffer output for `read_action`/backlog replay; `terminal_spawn`'s plain
/// interactive terminals pass `None`.
pub(crate) type PtyDataCallback = Box<dyn Fn(&[u8]) + Send + 'static>;

/// Called once when the pty's output ends, with the process's exit code if
/// it could be read — `None` if it was killed through `terminal_kill` (which
/// removes the handle) or didn't report one in time. `actions.rs` uses this
/// to record how a run ended.
pub(crate) type PtyExitCallback = Box<dyn FnOnce(Option<u32>) + Send + 'static>;

/// What `terminal_spawn` hands back: the new pty's id and, for a tab that had
/// saved output (see `terminals.rs`), that output plus a "restored from …"
/// divider to write above the new shell, and the tab's last saved title.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtySpawned {
    id: String,
    /// The tab's saved output (an xterm snapshot, base64), to show above the
    /// new shell.
    restored: Option<String>,
    /// When the shell that output came from ended (unix seconds).
    restored_ended_at: Option<i64>,
    title: Option<String>,
}

/// Opens in whichever checkout `thread_id`'s thread is pinned to
/// (primary or worktree) — same resolution tools/shell/ACP and Actions
/// already use, via `commands::get_thread_cwd` — or, with no thread (a
/// still-unsent new thread), the checkout currently shown.
///
/// `terminal_id` is the tab's own id: its output is kept under it (see
/// `terminals.rs`), and a tab reopening over saved output (after a restart)
/// gets it back.
#[tauri::command]
pub fn terminal_spawn(
    app: AppHandle,
    state: State<AppState>,
    thread_id: Option<String>,
    cols: u16,
    rows: u16,
    terminal_id: Option<String>,
) -> Result<PtySpawned, String> {
    let mut cmd = CommandBuilder::new(crate::platform::interactive_shell());
    cmd.env("TERM", "xterm-256color");
    let dir = match &thread_id {
        Some(id) => commands::get_thread_cwd(state.inner(), id),
        None => commands::get_view_root(state.inner()),
    };
    if let Ok(dir) = dir {
        cmd.cwd(dir);
    }
    let Some(terminal_id) = terminal_id else {
        let id = spawn_pty(&app, &state, cmd, cols, rows, None, None)?;
        return Ok(PtySpawned {
            id,
            restored: None,
            restored_ended_at: None,
            title: None,
        });
    };

    let saved = db::load_terminal(&state.db, &terminal_id);
    db::start_terminal(&state.db, &terminal_id, thread_id.as_deref());
    let live = terminals::LiveTerminal::new(terminal_id);
    let exit_live = live.clone();
    let exit_app = app.clone();
    // Filled in once the pty id exists; the exit callback only runs after
    // the reader ends, which is after `spawn_pty` has returned it.
    let exit_id = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
    let exit_id_cb = exit_id.clone();
    let id = spawn_pty(
        &app,
        &state,
        cmd,
        cols,
        rows,
        None,
        Some(Box::new(move |_| {
            let id = exit_id_cb.lock().unwrap().clone();
            terminals::finish(&exit_app, &id, &exit_live);
        })),
    )?;
    *exit_id.lock().unwrap() = id.clone();
    terminals::register(&app, &id, live);
    let (restored, restored_ended_at, title) = match saved {
        Some(s) if !s.scrollback.is_empty() => (
            Some(general_purpose::STANDARD.encode(&s.scrollback)),
            Some(s.ended_at),
            s.title,
        ),
        Some(s) => (None, None, s.title),
        None => (None, None, None),
    };
    Ok(PtySpawned {
        id,
        restored,
        restored_ended_at,
        title,
    })
}

/// Spawns an arbitrary command in the project's shell (`$SHELL -c
/// "{command}"`, matching `terminal_spawn`'s own shell resolution) — used by
/// `actions.rs` to run a user-defined Action, as opposed to `terminal_spawn`'s
/// interactive `$SHELL` with no arguments. Not a terminal tab's doing until
/// one is opened, so there's no real size yet — a fixed default is resized
/// to the real value the same way any terminal already is, via
/// `terminal_resize`, once a tab actually mounts.
pub(crate) fn spawn_command_pty(
    app: &AppHandle,
    state: &AppState,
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
    spawn_pty(app, state, cmd, 120, 30, Some(on_data), Some(on_exit))
}

/// What an agent's background terminal runs (`bg_terminals.rs`): a command
/// line for the shell, or — from an ACP `terminal/create` that passed
/// `args` — a program run directly with its arguments.
pub(crate) enum PtyCommand {
    Shell(String),
    Exec { program: String, args: Vec<String> },
}

/// Spawns an agent's background terminal. Like `spawn_command_pty`, plus
/// the caller's extra environment, and with pagers turned off: nobody is at
/// this terminal to press `q`, so `git log` paging into `less` would just
/// hang.
pub(crate) fn spawn_agent_pty(
    app: &AppHandle,
    state: &AppState,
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
    spawn_pty(app, state, cmd, 120, 30, Some(on_data), Some(on_exit))
}

/// Shared by `terminal_spawn` (interactive `$SHELL`) and `spawn_command_pty` (an
/// Action's fixed command, with a callback that buffers output for
/// `read_action`/backlog replay — see `actions.rs`). `on_data` takes the
/// output instead of the `pty://{id}/data` event.
fn spawn_pty(
    app: &AppHandle,
    state: &AppState,
    cmd: CommandBuilder,
    cols: u16,
    rows: u16,
    on_data: Option<PtyDataCallback>,
    on_exit: Option<PtyExitCallback>,
) -> Result<String, String> {
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())?;

    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let id = Uuid::new_v4().to_string();
    let data_event = format!("pty://{}/data", id);
    // Fires once the reader hits EOF/an error — either the process actually
    // exited, or `terminal_kill` closed the pty out from under it, since either
    // way there's nothing left to read. `lib/terminalSessions.ts` is the one
    // consumer that cares (an interactive shell going silent with no
    // explanation); it unsubscribes before calling `terminal_kill` itself when
    // its tab is closed, same as its `data_event` listener, so a deliberate
    // close never shows a stray "process exited". `ActionTerminalTab.tsx` doesn't
    // listen to this — it gets running/stopped status from the Actions list,
    // which `run.rs` keeps current via `on_exit`.
    let exit_event = format!("pty://{}/exit", id);

    // Registered before the reader starts: a command that exits instantly
    // would otherwise hit EOF before its handle exists, and
    // `wait_for_exit_code` would read "no handle" as "killed".
    state.ptys.lock().unwrap().insert(
        id.clone(),
        PtyHandle {
            writer,
            master: pair.master,
            child,
        },
    );
    let app_handle = app.clone();
    let reader_id = id.clone();
    // A terminal tab's output goes through `batch_output` on a thread of its
    // own, which also sends the exit event once the last of it is out. An
    // Action's pty hands its output to `on_data` instead — `run.rs` streams
    // it as offset-addressed `run://output`, batched there (see
    // `actions.rs`).
    let batched = on_data.is_none().then(|| {
        let (tx, rx) = std::sync::mpsc::channel::<Vec<u8>>();
        let emitter = app.clone();
        let exit_event = exit_event.clone();
        std::thread::spawn(move || {
            batch_output(rx, OUTPUT_BATCH_INTERVAL, |bytes| {
                let encoded = general_purpose::STANDARD.encode(bytes);
                emitter.emit(&data_event, encoded).is_ok()
            });
            let _ = emitter.emit(&exit_event, ());
        });
        tx
    });
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if let Some(cb) = &on_data {
                        cb(&buf[..n]);
                    } else if let Some(tx) = &batched {
                        // The emitter gave up (the webview's gone).
                        if tx.send(buf[..n].to_vec()).is_err() {
                            break;
                        }
                    }
                }
                Err(_) => break,
            }
        }
        if let Some(on_exit) = on_exit {
            on_exit(wait_for_exit_code(&app_handle, &reader_id));
        }
        // A terminal tab's exit event follows its last output, from the
        // emitter, once this sender is dropped.
        if batched.is_none() {
            let _ = app_handle.emit(&exit_event, ());
        }
    });

    Ok(id)
}

/// How often a terminal tab's output is emitted at most: about one event a
/// frame, like `run.rs`'s Actions, rather than one per read — a program
/// printing a flood (a build, `cat` of a big file) otherwise sends thousands
/// of tiny events a second, each one an IPC message and an xterm write.
const OUTPUT_BATCH_INTERVAL: Duration = Duration::from_millis(16);

/// Hands what arrives on `rx` to `emit`, coalesced: a chunk that arrives
/// after a quiet spell goes out at once (a keystroke's echo isn't delayed),
/// and whatever arrives within `interval` of the last emit waits and goes
/// out with the rest of that interval's output. Returns once `rx`'s sender
/// is dropped and everything it sent has been emitted, or once `emit`
/// returns false (nobody's listening any more).
fn batch_output(
    rx: std::sync::mpsc::Receiver<Vec<u8>>,
    interval: Duration,
    mut emit: impl FnMut(&[u8]) -> bool,
) {
    use std::sync::mpsc::RecvTimeoutError;
    let mut pending: Vec<u8> = Vec::new();
    let mut last_emit: Option<Instant> = None;
    loop {
        let received = if pending.is_empty() {
            rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
        } else {
            let due = last_emit.map_or(Instant::now(), |t| t + interval);
            rx.recv_timeout(due.saturating_duration_since(Instant::now()))
        };
        match received {
            Ok(bytes) => {
                pending.extend_from_slice(&bytes);
                let due = last_emit.is_none_or(|t| t.elapsed() >= interval);
                if !due {
                    continue;
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => {
                if !pending.is_empty() {
                    emit(&pending);
                }
                return;
            }
        }
        if !emit(&pending) {
            return;
        }
        pending.clear();
        last_emit = Some(Instant::now());
    }
}

/// Once a pty's output has ended, its process has exited or is about to —
/// polls briefly for the exit status rather than blocking in `wait()`, which
/// would need the `ptys` lock held (and `terminal_kill` needs it too). `None` if
/// the handle is gone (killed via `terminal_kill`) or nothing arrives in ~2s.
fn wait_for_exit_code(app: &AppHandle, id: &str) -> Option<u32> {
    let state = app.state::<AppState>();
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

#[tauri::command]
pub fn terminal_write(state: State<AppState>, id: String, data: String) -> Result<(), String> {
    let mut ptys = state.ptys.lock().unwrap();
    let handle = ptys.get_mut(&id).ok_or("no such pty")?;
    handle
        .writer
        .write_all(data.as_bytes())
        .map_err(|e| e.to_string())?;
    handle.writer.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn terminal_resize(
    state: State<AppState>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let ptys = state.ptys.lock().unwrap();
    let handle = ptys.get(&id).ok_or("no such pty")?;
    handle
        .master
        .resize(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())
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

#[tauri::command]
pub fn terminal_kill(state: State<AppState>, id: String) -> Result<(), String> {
    kill(&state, &id);
    Ok(())
}

/// A terminal tab's title changed (the user's name, or what its shell set);
/// `lib/terminalSessions.ts` debounces it. Kept for the tab's restore.
#[tauri::command]
pub fn terminal_set_title(state: State<AppState>, terminal_id: String, title: String) {
    db::set_terminal_title(&state.db, &terminal_id, &title);
}

/// A terminal tab's output, as its xterm serialized it — saved every few
/// seconds while it changes and when the window closes
/// (`lib/terminalSessions.ts`), and shown again after a restart.
#[tauri::command]
pub fn terminal_save_output(state: State<AppState>, terminal_id: String, output: String) {
    db::save_terminal_output(&state.db, &terminal_id, output.as_bytes());
}

/// The user closed a terminal tab: its saved output is deleted, so it isn't
/// restored (the tab kills its shell itself, through `terminal_kill`).
#[tauri::command]
pub fn terminal_close(state: State<AppState>, terminal_id: String) {
    db::delete_terminal(&state.db, &terminal_id);
}

/// At startup: forgets saved output of every terminal tab not in `keep`
/// (the app's saved tabs) and not running now.
#[tauri::command]
pub fn terminal_prune(app: AppHandle, state: State<AppState>, keep: Vec<String>) {
    db::prune_terminals(&state.db, &keep, &terminals::live_ids(&app));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;

    #[test]
    fn batch_output_sends_a_lone_chunk_at_once_and_coalesces_a_burst() {
        let (tx, rx) = channel::<Vec<u8>>();
        let emitter = std::thread::spawn(move || {
            let mut emitted: Vec<Vec<u8>> = Vec::new();
            batch_output(rx, Duration::from_millis(100), |bytes| {
                emitted.push(bytes.to_vec());
                true
            });
            emitted
        });
        // The first chunk goes straight out; the burst right behind it
        // waits for the interval and goes out as one.
        tx.send(b"a".to_vec()).unwrap();
        std::thread::sleep(Duration::from_millis(10));
        for chunk in [b"b", b"c", b"d"] {
            tx.send(chunk.to_vec()).unwrap();
        }
        std::thread::sleep(Duration::from_millis(300));
        tx.send(b"e".to_vec()).unwrap();
        drop(tx);
        let emitted = emitter.join().unwrap();
        assert_eq!(emitted, vec![b"a".to_vec(), b"bcd".to_vec(), b"e".to_vec()]);
    }

    #[test]
    fn batch_output_flushes_what_is_pending_when_the_sender_closes() {
        let (tx, rx) = channel::<Vec<u8>>();
        tx.send(b"x".to_vec()).unwrap();
        tx.send(b"y".to_vec()).unwrap();
        drop(tx);
        let mut emitted: Vec<Vec<u8>> = Vec::new();
        batch_output(rx, Duration::from_secs(10), |bytes| {
            emitted.push(bytes.to_vec());
            true
        });
        assert_eq!(emitted.concat(), b"xy".to_vec());
    }
}
