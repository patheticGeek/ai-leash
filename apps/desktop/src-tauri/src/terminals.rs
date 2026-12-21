//! Interactive terminal tabs' live state on the Rust side. Their saved
//! output isn't captured here: the tab's xterm serializes what it shows
//! (`lib/terminalSessions.ts`) and saves that through `terminal_save_output`
//! into the `terminals` table (`db/terminals.rs`). A snapshot of the screen,
//! not the raw byte stream: replaying a shell's raw output at another size
//! misplaces its cursor moves (prompt themes redraw with them), and the
//! erases that follow wipe the lines above. A shell lives until its tab is
//! closed or the app quits; this module stamps when it ended, for the
//! "restored from …" divider after a restart.
//!
//! One background thread (`ensure_poller`) watches what each shell is doing:
//! the terminal's foreground process group against the shell's own pid says
//! whether a program is running, and `sysinfo` gives that program's command
//! line and the shell's cwd (Linux and macOS). Changes go to the tab as
//! `pty://{id}/status`, which titles the tab from them when nothing has set
//! a title and marks it running.
//!
//! Action terminals aren't tracked here; `run.rs` keeps their last run.

use crate::db;
use crate::state::AppState;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use sysinfo::System;
#[cfg(unix)]
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, UpdateKind};
use tauri::{AppHandle, Emitter, Manager};

const TICK: Duration = Duration::from_secs(1);
#[cfg_attr(not(unix), allow(dead_code))]
const MAX_PROGRAM_LEN: usize = 120;

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalStatus {
    /// A program other than the shell holds the terminal's foreground.
    pub running: bool,
    /// That program's command line (Linux and macOS).
    pub program: Option<String>,
    /// The shell's cwd, `~`-shortened (Linux and macOS).
    pub cwd: Option<String>,
}

#[derive(Default)]
struct LiveState {
    ended: bool,
    status: Option<TerminalStatus>,
}

pub struct LiveTerminal {
    terminal_id: String,
    state: Mutex<LiveState>,
}

impl LiveTerminal {
    pub fn new(terminal_id: String) -> Arc<Self> {
        Arc::new(Self {
            terminal_id,
            state: Mutex::new(LiveState::default()),
        })
    }
}

/// Live terminals by pty id — see the module doc.
#[derive(Default)]
pub struct LiveTerminals {
    by_pty: Mutex<HashMap<String, Arc<LiveTerminal>>>,
    poller: OnceLock<()>,
}

pub fn register(app: &AppHandle, pty_id: &str, live: Arc<LiveTerminal>) {
    let state = app.state::<AppState>();
    state
        .terminals
        .by_pty
        .lock()
        .unwrap()
        .insert(pty_id.to_string(), live);
    ensure_poller(app);
}

/// Terminal ids with a shell running now.
pub fn live_ids(app: &AppHandle) -> Vec<String> {
    let state = app.state::<AppState>();
    let map = state.terminals.by_pty.lock().unwrap();
    map.values().map(|l| l.terminal_id.clone()).collect()
}

/// The shell's output has ended (it exited, or the tab killed it): records
/// when, and stops tracking it.
pub fn finish(app: &AppHandle, pty_id: &str, live: &LiveTerminal) {
    {
        let mut s = live.state.lock().unwrap();
        if s.ended {
            return;
        }
        s.ended = true;
    }
    let state = app.state::<AppState>();
    db::end_terminal(&state.db, &live.terminal_id);
    let mut map = state.terminals.by_pty.lock().unwrap();
    if map
        .get(pty_id)
        .is_some_and(|l| std::ptr::eq(l.as_ref(), live))
    {
        map.remove(pty_id);
    }
}

/// App exit: every live terminal is marked ended. (Its output was saved by
/// the tab when the window closed.)
pub fn finish_all(app: &AppHandle) {
    let state = app.state::<AppState>();
    let all: Vec<(String, Arc<LiveTerminal>)> = state
        .terminals
        .by_pty
        .lock()
        .unwrap()
        .iter()
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    for (pty_id, live) in all {
        finish(app, &pty_id, &live);
    }
}

fn ensure_poller(app: &AppHandle) {
    let state = app.state::<AppState>();
    let app = app.clone();
    state.terminals.poller.get_or_init(move || {
        std::thread::spawn(move || poll_loop(app));
    });
}

fn poll_loop(app: AppHandle) {
    // Without it (it couldn't start) the running cue still works; only the
    // program and cwd are missing.
    let mut sys = System::new().ok();
    loop {
        std::thread::sleep(TICK);
        let state = app.state::<AppState>();
        let all: Vec<(String, Arc<LiveTerminal>)> = state
            .terminals
            .by_pty
            .lock()
            .unwrap()
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        for (pty_id, live) in all {
            let Some(status) = read_status(&state, &pty_id, sys.as_mut()) else {
                continue;
            };
            let changed = {
                let mut s = live.state.lock().unwrap();
                if s.ended {
                    continue;
                }
                let changed = s.status.as_ref() != Some(&status);
                if changed {
                    s.status = Some(status.clone());
                }
                changed
            };
            if changed {
                let _ = app.emit(&format!("pty://{pty_id}/status"), &status);
            }
        }
    }
}

#[cfg(unix)]
fn read_status(state: &AppState, pty_id: &str, sys: Option<&mut System>) -> Option<TerminalStatus> {
    let (shell, fg) = crate::pty::shell_and_foreground(state, pty_id)?;
    let fg = fg.and_then(|pid| u32::try_from(pid).ok());
    let running = matches!((shell, fg), (Some(s), Some(f)) if f != s);
    let pids: Vec<Pid> = [shell, fg.filter(|_| running)]
        .into_iter()
        .flatten()
        .map(Pid::from_u32)
        .collect();
    let Some(sys) = sys else {
        return Some(TerminalStatus {
            running,
            ..Default::default()
        });
    };
    sys.refresh_processes_specifics(
        ProcessesToUpdate::Some(&pids),
        true,
        ProcessRefreshKind::nothing()
            .with_cmd(UpdateKind::Always)
            .with_cwd(UpdateKind::Always),
    );
    let process = |pid: u32| sys.process(Pid::from_u32(pid));
    Some(TerminalStatus {
        running,
        program: if running {
            fg.and_then(process).and_then(|p| program_line(p.cmd()))
        } else {
            None
        },
        cwd: shell
            .and_then(process)
            .and_then(|p| p.cwd())
            .map(|path| tilde(&path.to_string_lossy())),
    })
}

/// Windows' pseudo-console has no foreground process group to read, so a
/// tab there is never marked running or titled from its program.
#[cfg(not(unix))]
fn read_status(
    _state: &AppState,
    _pty_id: &str,
    _sys: Option<&mut System>,
) -> Option<TerminalStatus> {
    None
}

/// `npm run dev` from `["/usr/bin/npm", "run", "dev"]`: the program's file
/// name, then its arguments, cut to `MAX_PROGRAM_LEN`.
#[cfg_attr(not(unix), allow(dead_code))]
fn program_line(cmd: &[std::ffi::OsString]) -> Option<String> {
    let mut args = cmd
        .iter()
        .map(|a| a.to_string_lossy().into_owned())
        .filter(|a| !a.is_empty());
    let first = args.next()?;
    let name = std::path::Path::new(&first)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or(first);
    let mut line = std::iter::once(name)
        .chain(args)
        .collect::<Vec<_>>()
        .join(" ");
    if line.chars().count() > MAX_PROGRAM_LEN {
        line = line.chars().take(MAX_PROGRAM_LEN).collect();
    }
    Some(line)
}

#[cfg(unix)]
fn tilde(path: &str) -> String {
    match dirs::home_dir() {
        Some(home) => {
            let home = home.to_string_lossy();
            match path.strip_prefix(home.as_ref()) {
                Some("") => "~".into(),
                Some(rest) if rest.starts_with('/') => format!("~{rest}"),
                _ => path.to_string(),
            }
        }
        None => path.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn program_line_names_the_program_then_its_arguments() {
        let cmd: Vec<std::ffi::OsString> = ["/usr/bin/npm", "run", "dev"]
            .iter()
            .map(Into::into)
            .collect();
        assert_eq!(program_line(&cmd).as_deref(), Some("npm run dev"));
        assert_eq!(program_line(&[]), None);
    }

    #[cfg(unix)]
    #[test]
    fn reads_a_live_process_cmd_and_cwd() {
        let mut sys = System::new().expect("sysinfo");
        let pid = Pid::from_u32(std::process::id());
        sys.refresh_processes_specifics(
            ProcessesToUpdate::Some(&[pid]),
            true,
            ProcessRefreshKind::nothing()
                .with_cmd(UpdateKind::Always)
                .with_cwd(UpdateKind::Always),
        );
        let me = sys.process(pid).expect("own process");
        assert!(program_line(me.cmd()).is_some());
        assert_eq!(me.cwd(), std::env::current_dir().ok().as_deref());
    }
}
