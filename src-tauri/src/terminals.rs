//! Interactive terminal tabs' memory: each one's scrollback, cwd and last
//! program, kept in memory while its shell runs and written to the
//! `terminals` table (`db/terminals.rs`) every `FLUSH_EVERY` ticks, when the
//! shell ends, and when the app exits, never per output chunk. A tab that
//! mounts again over a saved row (an app restart, switching back to its
//! conversation) gets that output back above its new shell, under a
//! "restored from …" divider (`restore_prelude`).
//!
//! One background thread (`ensure_poller`) also watches what each shell is
//! doing: the terminal's foreground process group against the shell's own
//! pid says whether a program is running, and on Linux `/proc` gives that
//! program's command line and the shell's cwd. Changes go to the tab as
//! `pty://{id}/status` (`TerminalPanel.tsx`), which titles the tab from them
//! when nothing has set a title and marks it running.
//!
//! Action terminals aren't tracked here; `run.rs` keeps their last run.

use crate::db;
use crate::state::AppState;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

/// Output kept per terminal. Trimmed back to this from the front, at a line
/// break, once it runs a quarter over.
pub const SCROLLBACK_CAP: usize = 256 * 1024;
const TICK: Duration = Duration::from_secs(1);
/// Flush dirty scrollback every this many ticks.
const FLUSH_EVERY: u32 = 5;
const MAX_PROGRAM_LEN: usize = 120;

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalStatus {
    /// A program other than the shell holds the terminal's foreground.
    pub running: bool,
    /// That program's command line (Linux only).
    pub program: Option<String>,
    /// The shell's cwd, `~`-shortened (Linux only).
    pub cwd: Option<String>,
}

#[derive(Default)]
struct LiveState {
    buf: Vec<u8>,
    dirty: bool,
    ended: bool,
    status: Option<TerminalStatus>,
    last_command: Option<String>,
}

pub struct LiveTerminal {
    terminal_id: String,
    state: Mutex<LiveState>,
}

impl LiveTerminal {
    pub fn new(terminal_id: String, seed: Vec<u8>) -> Arc<Self> {
        Arc::new(Self {
            terminal_id,
            state: Mutex::new(LiveState {
                buf: seed,
                ..Default::default()
            }),
        })
    }

    pub fn append(&self, data: &[u8]) {
        let mut s = self.state.lock().unwrap();
        append_capped(&mut s.buf, data, SCROLLBACK_CAP);
        s.dirty = true;
    }
}

/// Live terminals by pty id — see the module doc.
#[derive(Default)]
pub struct LiveTerminals {
    by_pty: Mutex<HashMap<String, Arc<LiveTerminal>>>,
    poller: OnceLock<()>,
}

fn append_capped(buf: &mut Vec<u8>, data: &[u8], cap: usize) {
    buf.extend_from_slice(data);
    if buf.len() <= cap + cap / 4 {
        return;
    }
    let mut cut = buf.len() - cap;
    // Start the kept part on a fresh line, so it doesn't open mid-sequence
    // or mid-word, unless there's no line break anywhere near.
    if let Some(nl) = buf[cut..].iter().take(cap / 4).position(|&b| b == b'\n') {
        cut += nl + 1;
    }
    buf.drain(..cut);
}

/// Saved output to show above a new shell, ending in the divider; empty if
/// nothing was saved. Undoes any mode the old output left on (alternate
/// screen, mouse reporting, bracketed paste, colours) so the new shell
/// starts on a clean terminal.
pub fn restore_prelude(saved: &db::SavedTerminal) -> Vec<u8> {
    if saved.scrollback.is_empty() {
        return Vec::new();
    }
    let mut out = saved.scrollback.clone();
    out.extend_from_slice(
        b"\x1b[?1049l\x1b[!p\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[0m",
    );
    let when = chrono::DateTime::from_timestamp(saved.ended_at, 0)
        .map(|t| {
            t.with_timezone(&chrono::Local)
                .format("%b %-d, %H:%M")
                .to_string()
        })
        .unwrap_or_else(|| "an earlier session".into());
    out.extend_from_slice(
        format!("\r\n\x1b[2m— restored from {when}; previous session ended —\x1b[0m\r\n")
            .as_bytes(),
    );
    out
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

fn save(app: &AppHandle, live: &LiveTerminal, ended: bool) {
    let (buf, cwd, last_command) = {
        let mut s = live.state.lock().unwrap();
        if !s.dirty && !ended {
            return;
        }
        s.dirty = false;
        (
            s.buf.clone(),
            s.status.as_ref().and_then(|st| st.cwd.clone()),
            s.last_command.clone(),
        )
    };
    db::save_terminal_output(
        &app.state::<AppState>().db,
        &live.terminal_id,
        &buf,
        cwd.as_deref(),
        last_command.as_deref(),
        ended,
    );
}

/// The shell's output has ended (it exited, or the tab killed it): writes
/// it one last time and stops tracking it.
pub fn finish(app: &AppHandle, pty_id: &str, live: &LiveTerminal) {
    {
        let mut s = live.state.lock().unwrap();
        if s.ended {
            return;
        }
        s.ended = true;
    }
    save(app, live, true);
    let state = app.state::<AppState>();
    let mut map = state.terminals.by_pty.lock().unwrap();
    if map
        .get(pty_id)
        .is_some_and(|l| std::ptr::eq(l.as_ref(), live))
    {
        map.remove(pty_id);
    }
}

/// App exit: every live terminal's output is written, marked ended.
pub fn flush_all(app: &AppHandle) {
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
    let mut tick: u32 = 0;
    loop {
        std::thread::sleep(TICK);
        tick = tick.wrapping_add(1);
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
            let Some(status) = read_status(&state, &pty_id) else {
                continue;
            };
            let changed = {
                let mut s = live.state.lock().unwrap();
                if s.ended {
                    continue;
                }
                if status.running && status.program.is_some() {
                    s.last_command = status.program.clone();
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
            if tick.is_multiple_of(FLUSH_EVERY) {
                save(&app, &live, false);
            }
        }
    }
}

#[cfg(unix)]
fn read_status(state: &AppState, pty_id: &str) -> Option<TerminalStatus> {
    let (shell, fg) = crate::pty::shell_and_foreground(state, pty_id)?;
    let running = matches!((shell, fg), (Some(s), Some(f)) if f as u32 != s);
    Some(TerminalStatus {
        running,
        program: if running {
            fg.and_then(|pid| program_of(pid as u32))
        } else {
            None
        },
        cwd: shell.and_then(cwd_of),
    })
}

#[cfg(not(unix))]
fn read_status(_state: &AppState, _pty_id: &str) -> Option<TerminalStatus> {
    None
}

#[cfg(unix)]
fn program_of(pid: u32) -> Option<String> {
    let raw = std::fs::read(format!("/proc/{pid}/cmdline")).ok()?;
    let mut args = raw
        .split(|&b| b == 0)
        .filter(|a| !a.is_empty())
        .map(|a| String::from_utf8_lossy(a).into_owned());
    let first = args.next()?;
    let name = first.rsplit('/').next().unwrap_or(&first).to_string();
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
fn cwd_of(pid: u32) -> Option<String> {
    let path = std::fs::read_link(format!("/proc/{pid}/cwd")).ok()?;
    Some(tilde(&path.to_string_lossy()))
}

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
    fn caps_scrollback_at_a_line_break() {
        let mut buf = Vec::new();
        let line = b"0123456789\n";
        for _ in 0..20 {
            append_capped(&mut buf, line, 100);
        }
        assert!(buf.len() <= 125);
        assert!(buf.len() >= 90);
        assert!(buf.starts_with(b"0123"));
    }

    #[test]
    fn prelude_is_empty_without_output_and_ends_in_the_divider() {
        let empty = db::SavedTerminal {
            scrollback: Vec::new(),
            title: None,
            ended_at: 0,
        };
        assert!(restore_prelude(&empty).is_empty());
        let saved = db::SavedTerminal {
            scrollback: b"$ ls\r\n".to_vec(),
            title: None,
            ended_at: 1_700_000_000,
        };
        let text = String::from_utf8(restore_prelude(&saved)).unwrap();
        assert!(text.starts_with("$ ls\r\n"));
        assert!(text.contains("previous session ended"));
    }
}
