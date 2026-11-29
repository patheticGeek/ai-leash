//! Interactive terminal tabs' memory: each one's scrollback, kept in memory
//! while its shell runs and written to the
//! `terminals` table (`db/terminals.rs`) every `FLUSH_EVERY` ticks, when the
//! shell ends, and when the app exits, never per output chunk. A shell lives
//! until its tab is closed or the app quits (switching conversations keeps
//! it running, see `lib/terminalSessions.ts`); after a restart the tab gets
//! its saved output back above a new shell, under a "restored from …"
//! divider (`restore_prelude`).
//!
//! One background thread (`ensure_poller`) also watches what each shell is
//! doing: the terminal's foreground process group against the shell's own
//! pid says whether a program is running, and `sysinfo` gives that
//! program's command line and the shell's cwd (Linux and macOS). Changes go to the tab as
//! `pty://{id}/status` (`lib/terminalSessions.ts`), which titles the tab from them
//! when nothing has set a title and marks it running.
//!
//! Action terminals aren't tracked here; `run.rs` keeps their last run.

use crate::db;
use crate::state::AppState;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
use tauri::{AppHandle, Emitter, Manager};

/// A ceiling on output kept per terminal, whatever the line setting: a few
/// very long lines (minified output, a progress bar redrawn in place) can't
/// make one terminal's saved copy huge.
const MAX_BYTES: usize = 16 * 1024 * 1024;
const TICK: Duration = Duration::from_secs(1);
/// Flush dirty scrollback every this many ticks.
const FLUSH_EVERY: u32 = 5;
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
    buf: Vec<u8>,
    /// Line breaks in `buf`.
    lines: usize,
    /// Lines kept: Settings > Terminal > Scrollback, re-read every tick.
    cap_lines: usize,
    dirty: bool,
    ended: bool,
    status: Option<TerminalStatus>,
}

pub struct LiveTerminal {
    terminal_id: String,
    state: Mutex<LiveState>,
}

impl LiveTerminal {
    pub fn new(terminal_id: String, seed: Vec<u8>, cap_lines: usize) -> Arc<Self> {
        let mut state = LiveState {
            cap_lines,
            ..Default::default()
        };
        append_capped(&mut state, &seed);
        state.dirty = false;
        Arc::new(Self {
            terminal_id,
            state: Mutex::new(state),
        })
    }

    pub fn append(&self, data: &[u8]) {
        let mut s = self.state.lock().unwrap();
        append_capped(&mut s, data);
        s.dirty = true;
    }
}

/// Live terminals by pty id — see the module doc.
#[derive(Default)]
pub struct LiveTerminals {
    by_pty: Mutex<HashMap<String, Arc<LiveTerminal>>>,
    poller: OnceLock<()>,
}

fn count_lines(data: &[u8]) -> usize {
    data.iter().filter(|&&b| b == b'\n').count()
}

/// Appends, then trims from the front, at a line break, once the buffer runs
/// a quarter over its line cap (or over `MAX_BYTES`), so trimming isn't paid
/// on every chunk.
fn append_capped(s: &mut LiveState, data: &[u8]) {
    s.buf.extend_from_slice(data);
    s.lines += count_lines(data);
    let cap = s.cap_lines.max(1);
    if s.lines > cap + cap / 4 {
        let drop = s.lines - cap;
        let mut seen = 0;
        if let Some(pos) = s.buf.iter().position(|&b| {
            if b == b'\n' {
                seen += 1;
            }
            seen == drop
        }) {
            s.buf.drain(..=pos);
            s.lines -= drop;
        }
    }
    if s.buf.len() > MAX_BYTES {
        let mut cut = s.buf.len() - MAX_BYTES;
        if let Some(nl) = s.buf[cut..].iter().position(|&b| b == b'\n') {
            cut += nl + 1;
        }
        s.buf.drain(..cut);
        s.lines = count_lines(&s.buf);
    }
}

/// Whether `out` ends inside the alternate screen (a full-screen program
/// such as vim or htop was still open): the last alternate-screen switch in
/// it turned it on.
fn ends_in_alt_screen(out: &[u8]) -> bool {
    const SWITCHES: [(&[u8], bool); 6] = [
        (b"\x1b[?1049h", true),
        (b"\x1b[?1049l", false),
        (b"\x1b[?1047h", true),
        (b"\x1b[?1047l", false),
        (b"\x1b[?47h", true),
        (b"\x1b[?47l", false),
    ];
    SWITCHES
        .iter()
        .filter_map(|(seq, on)| {
            out.windows(seq.len())
                .rposition(|w| w == *seq)
                .map(|pos| (pos, *on))
        })
        .max_by_key(|(pos, _)| *pos)
        .is_some_and(|(_, on)| on)
}

fn strip_all(data: &[u8], find: &[u8], with: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len());
    let mut i = 0;
    while i < data.len() {
        if data[i..].starts_with(find) {
            out.extend_from_slice(with);
            i += find.len();
        } else {
            out.push(data[i]);
            i += 1;
        }
    }
    out
}

/// Saved output to show above a new shell, ending in the divider; empty if
/// nothing was saved. Undoes any mode the old output left on (alternate
/// screen, mouse reporting, bracketed paste, colours) so the new shell
/// starts on a clean terminal. The alternate screen is only left if the old
/// output is in it: leaving it otherwise restores the saved cursor, which is
/// the top-left corner, and the new prompt's erase-below then wipes the
/// restored text.
pub fn restore_prelude(saved: &db::SavedTerminal) -> Vec<u8> {
    if saved.scrollback.is_empty() {
        return Vec::new();
    }
    // Restores saved by an earlier build left the alternate screen whether
    // or not it was on (see above); drop those, recognisable by the soft
    // reset that followed.
    let mut out = strip_all(&saved.scrollback, b"\x1b[?1049l\x1b[!p", b"\x1b[!p");
    if ends_in_alt_screen(&out) {
        out.extend_from_slice(b"\x1b[?1049l");
    }
    out.extend_from_slice(b"\x1b[!p\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[0m");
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

/// Settings > Terminal > Scrollback.
pub fn scrollback_lines(state: &AppState) -> usize {
    state.preferences.lock().unwrap().terminal_scrollback_lines as usize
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
    let buf = {
        let mut s = live.state.lock().unwrap();
        if !s.dirty && !ended {
            return;
        }
        s.dirty = false;
        s.buf.clone()
    };
    db::save_terminal_output(&app.state::<AppState>().db, &live.terminal_id, &buf, ended);
}

/// Terminal ids with a shell running now.
pub fn live_ids(app: &AppHandle) -> Vec<String> {
    let state = app.state::<AppState>();
    let map = state.terminals.by_pty.lock().unwrap();
    map.values().map(|l| l.terminal_id.clone()).collect()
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
    // Without it (it couldn't start) the running cue still works; only the
    // program and cwd are missing.
    let mut sys = System::new().ok();
    loop {
        std::thread::sleep(TICK);
        tick = tick.wrapping_add(1);
        let state = app.state::<AppState>();
        let cap_lines = scrollback_lines(&state);
        let all: Vec<(String, Arc<LiveTerminal>)> = state
            .terminals
            .by_pty
            .lock()
            .unwrap()
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        for (pty_id, live) in all {
            live.state.lock().unwrap().cap_lines = cap_lines;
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
            if tick.is_multiple_of(FLUSH_EVERY) {
                save(&app, &live, false);
            }
        }
    }
}

/// What a terminal's shell is doing: a program other than the shell in the
/// terminal's foreground process group means one is running. The program's
/// command line and the shell's cwd come from `sysinfo` (`/proc` on Linux,
/// `proc_pidinfo`/`sysctl` on macOS).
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

/// Windows isn't a build target (`tauri.conf.json` bundles deb and dmg), and
/// its pseudo-console has no foreground process group to read.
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

    #[test]
    fn caps_scrollback_by_lines() {
        let mut s = LiveState {
            cap_lines: 10,
            ..Default::default()
        };
        for i in 0..100 {
            append_capped(&mut s, format!("line {i}\n").as_bytes());
        }
        assert!(s.lines >= 10 && s.lines <= 12);
        assert_eq!(s.lines, count_lines(&s.buf));
        assert!(s.buf.starts_with(b"line "));
        assert!(s.buf.ends_with(b"line 99\n"));
    }

    #[test]
    fn leaves_the_alternate_screen_only_when_in_it() {
        let saved = |bytes: &[u8]| db::SavedTerminal {
            scrollback: bytes.to_vec(),
            title: None,
            ended_at: 0,
        };
        let plain = restore_prelude(&saved(b"$ ls\r\n"));
        assert!(!plain.windows(7).any(|w| w == b"\x1b[?1049"));
        let in_vim = restore_prelude(&saved(b"$ vim\r\n\x1b[?1049h~"));
        assert!(in_vim.windows(8).any(|w| w == b"\x1b[?1049l"));
        let after_vim = restore_prelude(&saved(b"\x1b[?1049hx\x1b[?1049l$ "));
        assert_eq!(
            after_vim.windows(7).filter(|w| *w == b"\x1b[?1049").count(),
            2
        );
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
