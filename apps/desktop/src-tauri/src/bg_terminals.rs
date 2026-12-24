//! Background terminals: commands an agent started to keep running while it
//! works — a dev server, a test watcher, a long build — through the `shell`
//! tool's `background` mode (native agents, and ACP agents over the MCP
//! bridge) or ACP's own `terminal/create` (`acp/terminals.rs`). Each one is
//! a pty (`pty::spawn_agent_pty`) whose output is captured in a `run::Run`,
//! the same bounded, offset-addressed buffer an Action's run uses, so the
//! frontend shows it with the same `run://output` stream and `run_snapshot`
//! (the run's id is the terminal's id).
//!
//! A terminal belongs to the thread that started it (`thread_id`) and is
//! listed under its owner (`owner_id`: the parent thread for a sub-agent's,
//! so it shows in the thread the user is looking at). It's kept after its
//! process ends so its output and exit code stay readable, up to
//! `MAX_FINISHED_PER_OWNER` finished ones per owner. Processes end with the
//! thread (`kill_for_session`, from `backend::close` when it's cleared or
//! deleted), with the ACP connection that created them (`release_acp`), and
//! with the app (`stop_all`).

use crate::app_context::AppContext;
use crate::legacy_app::LegacyApp;
use crate::pty::{self, PtyCommand};
use crate::run::{Run, RunHandle};
use crate::state::AppState;
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::watch;
use uuid::Uuid;

/// Finished terminals kept per owner; older ones are dropped as new ones
/// start. Running ones are never dropped.
pub const MAX_FINISHED_PER_OWNER: usize = 20;
/// How long a stopped process gets to end before its pty is dropped anyway.
const STOP_GRACE: Duration = Duration::from_secs(3);

/// How a terminal was started — an ACP terminal is only the agent's to
/// drive through `terminal/*` (and ends with its connection); a tool one
/// through the terminal tools.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Origin {
    Tool,
    Acp,
}

pub struct BgTerminal {
    pub id: String,
    pub thread_id: String,
    pub owner_id: String,
    /// The command as shown to the user (and to the agent in listings).
    pub command: String,
    /// A short name the agent gave it (`shell`'s `title`), shown instead of
    /// the command where space is short.
    pub title: Option<String>,
    pub cwd: String,
    pub origin: Origin,
    pub run: RunHandle,
    /// Flips to true once the process has ended — what `wait_exit` awaits.
    exited: watch::Sender<bool>,
    /// The ACP agent released it (`terminal/release`): it no longer answers
    /// `terminal/*`, but stays listed for the user.
    released: AtomicBool,
    /// Its thread no longer wants to hear that it ended: the agent stopped it
    /// itself, or the thread was closed (`watch_exit`).
    quiet: AtomicBool,
    /// The user stopped it from the UI (`stop_by_user`), which the agent is
    /// told so it doesn't take the kill for a crash.
    user_stopped: AtomicBool,
    /// ACP's `outputByteLimit`: how much of the end `terminal/output` keeps.
    pub output_byte_limit: Option<u64>,
}

impl BgTerminal {
    pub fn has_exited(&self) -> bool {
        *self.exited.borrow()
    }

    pub fn is_released(&self) -> bool {
        self.released.load(Ordering::Acquire)
    }

    pub fn release(&self) {
        self.released.store(true, Ordering::Release);
    }

    pub fn is_quiet(&self) -> bool {
        self.quiet.load(Ordering::Acquire)
    }

    /// Don't tell its thread when it ends (see `terminal_tools::watch_exit`).
    pub fn silence(&self) {
        self.quiet.store(true, Ordering::Release);
    }

    pub fn is_stopped_by_user(&self) -> bool {
        self.user_stopped.load(Ordering::Acquire)
    }

    /// Its status as the agent reads it. A user's stop leaves out the kill's
    /// exit code, which looks like a crash.
    pub fn describe_status(&self) -> String {
        if self.is_stopped_by_user() {
            return "stopped by the user".into();
        }
        self.run.lock().unwrap().describe_status()
    }

    /// Waits until the process has ended, or `timeout` passes. Returns
    /// whether it has ended.
    pub async fn wait_exit(&self, timeout: Option<Duration>) -> bool {
        let mut rx = self.exited.subscribe();
        let ended = rx.wait_for(|ended| *ended);
        match timeout {
            Some(t) => matches!(tokio::time::timeout(t, ended).await, Ok(Ok(_))),
            None => ended.await.is_ok(),
        }
    }

    /// The process's own output from `since` on (everything held if
    /// `None`), as plain text (`plain_text`), without the run's end line.
    /// Returns the offset it actually starts at and the offset it ends at.
    pub fn plain_output(&self, since: Option<u64>) -> (u64, u64, String) {
        let run = self.run.lock().unwrap();
        let end = run.output_end();
        let (from, bytes) = run.output.since(since);
        let from = from.min(end);
        let bytes = &bytes[..(end - from) as usize];
        (from, end, plain_text(bytes))
    }

    /// Writes `input` to the process, as if typed.
    pub fn write(&self, state: &AppState, input: &str) -> Result<(), String> {
        let pty_id = {
            let run = self.run.lock().unwrap();
            if !run.is_running() {
                return Err(format!("Terminal `{}` has already ended.", self.id));
            }
            run.pty_id.clone()
        };
        let mut ptys = state.ptys.lock().unwrap();
        let handle = ptys.get_mut(&pty_id).ok_or("the terminal has ended")?;
        handle.write(input.as_bytes())
    }
}

/// Every agent background terminal, by id — see the module doc.
#[derive(Default)]
pub struct BgTerminals {
    by_id: Mutex<HashMap<String, Arc<BgTerminal>>>,
}

impl BgTerminals {
    pub fn get(&self, id: &str) -> Option<Arc<BgTerminal>> {
        self.by_id.lock().unwrap().get(id).cloned()
    }

    fn all(&self) -> Vec<Arc<BgTerminal>> {
        self.by_id.lock().unwrap().values().cloned().collect()
    }

    /// The terminals listed under `owner_id`, oldest first.
    pub fn for_owner(&self, owner_id: &str) -> Vec<Arc<BgTerminal>> {
        let mut list: Vec<_> = self
            .all()
            .into_iter()
            .filter(|t| t.owner_id == owner_id)
            .collect();
        list.sort_by_key(|t| (t.run.lock().unwrap().started_at, t.id.clone()));
        list
    }

    /// The owner of each running terminal, once per terminal.
    pub fn running_owners(&self) -> Vec<String> {
        self.all()
            .into_iter()
            .filter(|t| t.run.lock().unwrap().is_running())
            .map(|t| t.owner_id.clone())
            .collect()
    }

    /// The terminals `thread_id` itself started, oldest first.
    pub fn for_session(&self, thread_id: &str) -> Vec<Arc<BgTerminal>> {
        let mut list: Vec<_> = self
            .all()
            .into_iter()
            .filter(|t| t.thread_id == thread_id)
            .collect();
        list.sort_by_key(|t| (t.run.lock().unwrap().started_at, t.id.clone()));
        list
    }

    /// A terminal's run, for `run_snapshot`.
    pub fn run(&self, id: &str) -> Option<RunHandle> {
        self.get(id).map(|t| t.run.clone())
    }

    /// A short id nothing else has: the agent types it back.
    fn new_id(&self) -> String {
        let map = self.by_id.lock().unwrap();
        loop {
            let id = Uuid::new_v4().simple().to_string()[..8].to_string();
            if !map.contains_key(&id) {
                return id;
            }
        }
    }
}

/// What to start.
pub struct Spec {
    pub thread_id: String,
    pub command: PtyCommand,
    /// See `BgTerminal::title`.
    pub title: Option<String>,
    pub cwd: PathBuf,
    pub env: Vec<(String, String)>,
    pub origin: Origin,
    pub output_byte_limit: Option<u64>,
}

/// Payload of `bg-terminal://changed`: a terminal started, changed status or
/// was removed. The frontend refetches the owner's list.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ChangedEvent<'a> {
    owner_id: &'a str,
    thread_id: &'a str,
    terminal_id: &'a str,
}

fn emit_changed(app: &AppHandle, term: &BgTerminal) {
    let _ = app.emit(
        "bg-terminal://changed",
        ChangedEvent {
            owner_id: &term.owner_id,
            thread_id: &term.thread_id,
            terminal_id: &term.id,
        },
    );
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// The command line shown for `command`.
/// Longest title kept, in characters; the UI cuts it shorter to fit.
const MAX_TITLE_CHARS: usize = 80;

/// An agent-given title on one line, trimmed and capped; `None` if blank.
pub fn clean_title(title: Option<&str>) -> Option<String> {
    let one_line = title?.split_whitespace().collect::<Vec<_>>().join(" ");
    if one_line.is_empty() {
        return None;
    }
    Some(match one_line.char_indices().nth(MAX_TITLE_CHARS) {
        Some((cut, _)) => format!("{}…", one_line[..cut].trim_end()),
        None => one_line,
    })
}

pub fn display_command(command: &PtyCommand) -> String {
    match command {
        PtyCommand::Shell(line) => line.clone(),
        PtyCommand::Exec { program, args } => std::iter::once(program.as_str())
            .chain(args.iter().map(String::as_str))
            .map(shell_quote)
            .collect::<Vec<_>>()
            .join(" "),
    }
}

fn shell_quote(word: &str) -> String {
    let plain = !word.is_empty()
        && word
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_./=:,+@%".contains(c));
    if plain {
        word.to_string()
    } else {
        format!("'{}'", word.replace('\'', "'\\''"))
    }
}

/// Starts a background terminal and registers it.
pub fn start(ctx: &AppContext, spec: Spec) -> Result<Arc<BgTerminal>, String> {
    let app = ctx.legacy_app();
    let state = &ctx.state;
    let id = state.bg_terminals.new_id();
    let owner_id = state
        .sub_agent_parents
        .lock()
        .unwrap()
        .get(&spec.thread_id)
        .cloned()
        .unwrap_or_else(|| spec.thread_id.clone());
    let command = display_command(&spec.command);
    let mut run = Run::with_label(id.clone(), now(), "command");
    run.command = Some(command.clone());
    let run: RunHandle = Arc::new(Mutex::new(run));
    let (exited, _) = watch::channel(false);
    let term = Arc::new(BgTerminal {
        id: id.clone(),
        thread_id: spec.thread_id,
        owner_id,
        command,
        title: clean_title(spec.title.as_deref()),
        cwd: spec.cwd.display().to_string(),
        origin: spec.origin,
        run: run.clone(),
        exited,
        released: AtomicBool::new(false),
        quiet: AtomicBool::new(false),
        user_stopped: AtomicBool::new(false),
        output_byte_limit: spec.output_byte_limit,
    });

    let data_run = run.clone();
    let exit_app = app.clone();
    let exit_term = term.clone();
    let pty_id = pty::spawn_agent_pty(
        app,
        state,
        &spec.cwd,
        &spec.command,
        &spec.env,
        Box::new(move |chunk: &[u8]| data_run.lock().unwrap().output.append(chunk)),
        Box::new(move |code| on_process_end(&exit_app, &exit_term, code)),
    )?;
    let ended_already = {
        let mut run = run.lock().unwrap();
        run.pty_id = pty_id.clone();
        run.process_ended
    };
    // A command that ended before its pty id was recorded couldn't drop
    // its handle in `on_process_end`.
    if ended_already {
        pty::kill(state, &pty_id);
    }

    state
        .bg_terminals
        .by_id
        .lock()
        .unwrap()
        .insert(id, term.clone());
    crate::run::spawn_output_flusher(app.clone(), run);
    prune(&state.bg_terminals, &term.owner_id);
    emit_changed(app, &term);
    Ok(term)
}

/// The process ended (on its own, or after `stop`): records how, wakes
/// `wait_exit`ers and drops the pty.
fn on_process_end(app: &AppHandle, term: &BgTerminal, code: Option<u32>) {
    let pty_id = {
        let mut run = term.run.lock().unwrap();
        if !run.finish(code, now()) {
            run.finish_stopped(code);
        }
        run.pty_id.clone()
    };
    term.exited.send_replace(true);
    if !pty_id.is_empty() {
        let _ = pty::terminal_kill(app.state::<AppState>(), pty_id);
    }
    emit_changed(app, term);
}

/// Kills a running terminal's process; it stays listed, `stopped`. Returns
/// false if it wasn't running.
pub fn stop(ctx: &AppContext, term: &Arc<BgTerminal>) -> bool {
    let app = ctx.legacy_app();
    let state = &ctx.state;
    let Some(pty_id) = mark_stopped(state, term, false) else {
        return false;
    };
    finish_stop(app, term, pty_id);
    true
}

/// `stop`, asked for by the user: the agent is told it was them.
fn stop_by_user(app: &AppHandle, term: &Arc<BgTerminal>) {
    if let Some(pty_id) = mark_stopped(&app.state::<AppState>(), term, true) {
        finish_stop(app, term, pty_id);
    }
}

/// Ends a just-stopped terminal whose process hasn't gone by `STOP_GRACE`.
fn finish_stop(app: &AppHandle, term: &Arc<BgTerminal>, pty_id: String) {
    emit_changed(app, term);
    let app = app.clone();
    let term = term.clone();
    std::thread::spawn(move || {
        std::thread::sleep(STOP_GRACE);
        let finished = term.run.lock().unwrap().finish_stopped(None);
        if finished {
            term.exited.send_replace(true);
            let _ = pty::terminal_kill(app.state::<AppState>(), pty_id);
            emit_changed(&app, &term);
        }
    });
}

/// Marks a running terminal stopped and kills its process (its pty is
/// dropped once the process has ended, in `on_process_end`). Returns its
/// pty id, or `None` if it wasn't running.
fn mark_stopped(state: &AppState, term: &BgTerminal, by_user: bool) -> Option<String> {
    let pty_id = {
        let mut run = term.run.lock().unwrap();
        if !run.is_running() {
            return None;
        }
        run.mark_stopped(now());
        // Before the kill, so whoever waits on the exit sees it.
        if by_user {
            term.user_stopped.store(true, Ordering::Release);
        }
        run.pty_id.clone()
    };
    pty::kill_child(state, &pty_id);
    Some(pty_id)
}

/// The thread was cleared or deleted (`backend::close`): its terminals'
/// processes are killed, and with `forget` the terminals themselves are
/// dropped too.
pub fn kill_for_session(state: &AppState, thread_id: &str, forget: bool) {
    for term in state.bg_terminals.for_session(thread_id) {
        term.silence();
        mark_stopped(state, &term, false);
        if forget {
            state.bg_terminals.by_id.lock().unwrap().remove(&term.id);
        }
    }
}

/// An ACP connection ended: the terminals it created (`ids`) are released
/// and their processes killed, as ACP expects of a client. They stay listed.
pub fn release_acp(ctx: &AppContext, ids: &[String]) {
    let state = &ctx.state;
    for id in ids {
        if let Some(term) = state.bg_terminals.get(id) {
            term.release();
            stop(ctx, &term);
        }
    }
}

/// App exit: every running process is killed.
pub fn stop_all(state: &AppState) {
    for term in state.bg_terminals.all() {
        term.silence();
        if let Some(pty_id) = mark_stopped(state, &term, false) {
            state.ptys.lock().unwrap().remove(&pty_id);
        }
    }
}

/// Drops the oldest finished terminals of `owner_id` beyond
/// `MAX_FINISHED_PER_OWNER`.
fn prune(terminals: &BgTerminals, owner_id: &str) {
    let mut finished: Vec<(i64, String)> = terminals
        .for_owner(owner_id)
        .into_iter()
        .filter_map(|t| {
            let run = t.run.lock().unwrap();
            (!run.is_running()).then(|| (run.ended_at.unwrap_or(0), t.id.clone()))
        })
        .collect();
    if finished.len() <= MAX_FINISHED_PER_OWNER {
        return;
    }
    finished.sort();
    let excess = finished.len() - MAX_FINISHED_PER_OWNER;
    let mut map = terminals.by_id.lock().unwrap();
    for (_, id) in finished.into_iter().take(excess) {
        map.remove(&id);
    }
}

/// Terminal output as an agent should read it: escape sequences (colours,
/// cursor moves, titles) removed, `\r\n` as `\n`, and a line redrawn with
/// `\r` (a progress bar) kept only as its last state. Backspaces erase.
pub fn plain_text(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\x1b' => match chars.next() {
                // CSI: parameters, then one final byte in @..~.
                Some('[') => {
                    for c in chars.by_ref() {
                        if ('@'..='~').contains(&c) {
                            break;
                        }
                    }
                }
                // OSC, DCS, SOS, PM, APC: up to BEL or ST (ESC \).
                Some(']' | 'P' | 'X' | '^' | '_') => {
                    while let Some(c) = chars.next() {
                        if c == '\x07' {
                            break;
                        }
                        if c == '\x1b' && chars.peek() == Some(&'\\') {
                            chars.next();
                            break;
                        }
                    }
                }
                // Character-set selection takes one more character.
                Some('(' | ')' | '*' | '+') => {
                    chars.next();
                }
                _ => {}
            },
            '\x08' => {
                if !out.ends_with('\n') {
                    out.pop();
                }
            }
            '\n' | '\t' | '\r' => out.push(c),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out.split('\n')
        .map(|line| {
            let line = line.strip_suffix('\r').unwrap_or(line);
            line.rsplit('\r').next().unwrap_or(line)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// The last `max` bytes of `text`, cut forward to a character boundary.
/// Returns whether anything was cut.
pub fn keep_tail(text: &mut String, max: usize) -> bool {
    if text.len() <= max {
        return false;
    }
    let mut cut = text.len() - max;
    while !text.is_char_boundary(cut) {
        cut += 1;
    }
    text.drain(..cut);
    true
}

// --- Frontend-facing Tauri commands ---

/// One row of the Background terminals tab.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BgTerminalSummary {
    pub id: String,
    pub thread_id: String,
    pub command: String,
    pub title: Option<String>,
    pub cwd: String,
    /// `tool` (the `shell` tool's background mode) or `acp` (the agent's own
    /// terminal, through ACP).
    pub origin: &'static str,
    pub status: &'static str,
    pub exit_code: Option<u32>,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    /// The live process's pty, for typing and resizes; `None` once ended.
    pub pty_id: Option<String>,
}

fn summary(term: &BgTerminal) -> BgTerminalSummary {
    let run = term.run.lock().unwrap();
    BgTerminalSummary {
        id: term.id.clone(),
        thread_id: term.thread_id.clone(),
        command: term.command.clone(),
        title: term.title.clone(),
        cwd: term.cwd.clone(),
        origin: match term.origin {
            Origin::Tool => "tool",
            Origin::Acp => "acp",
        },
        status: run.status.as_str(),
        exit_code: run.exit_code,
        started_at: run.started_at,
        ended_at: run.ended_at,
        pty_id: run.is_running().then(|| run.pty_id.clone()),
    }
}

/// The background terminals listed under a thread, newest first.
#[tauri::command]
pub fn list_bg_terminals(state: State<AppState>, owner_id: String) -> Vec<BgTerminalSummary> {
    let mut list: Vec<_> = state
        .bg_terminals
        .for_owner(&owner_id)
        .iter()
        .map(|t| summary(t))
        .collect();
    list.reverse();
    list
}

#[tauri::command]
pub fn stop_bg_terminal(app: AppHandle, state: State<AppState>, id: String) -> Result<(), String> {
    let term = state.bg_terminals.get(&id).ok_or("no such terminal")?;
    stop_by_user(&app, &term);
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn plain_text_drops_colours_and_titles() {
        let raw = b"\x1b]0;npm run dev\x07\x1b[32mready\x1b[0m in \x1b[1m120ms\x1b[22m\r\n";
        assert_eq!(plain_text(raw), "ready in 120ms\n");
    }

    #[test]
    fn plain_text_keeps_a_redrawn_lines_last_state() {
        assert_eq!(
            plain_text(b"building 10%\rbuilding 50%\rbuilding 100%\r\ndone\r\n"),
            "building 100%\ndone\n"
        );
    }

    #[test]
    fn plain_text_handles_backspace_and_st_terminated_osc() {
        assert_eq!(plain_text(b"ab\x08c"), "ac");
        assert_eq!(plain_text(b"\x1b]2;title\x1b\\x"), "x");
        assert_eq!(plain_text(b"\x1b(Bok\x1b=\x1b>"), "ok");
    }

    #[test]
    fn plain_text_keeps_unicode() {
        assert_eq!(plain_text("✓ passed ✨\r\n".as_bytes()), "✓ passed ✨\n");
    }

    #[test]
    fn keep_tail_cuts_on_a_char_boundary() {
        let mut s = "ééé".to_string();
        assert!(keep_tail(&mut s, 3));
        assert_eq!(s, "é");
        let mut s = "abc".to_string();
        assert!(!keep_tail(&mut s, 3));
        assert_eq!(s, "abc");
    }

    #[test]
    fn exec_commands_are_shown_quoted() {
        let cmd = PtyCommand::Exec {
            program: "bash".into(),
            args: vec!["-c".into(), "echo it's here".into()],
        };
        assert_eq!(display_command(&cmd), "bash -c 'echo it'\\''s here'");
        assert_eq!(
            display_command(&PtyCommand::Shell("npm run dev".into())),
            "npm run dev"
        );
    }

    #[test]
    fn titles_are_one_trimmed_line_and_capped() {
        assert_eq!(clean_title(None), None);
        assert_eq!(clean_title(Some("  \n ")), None);
        assert_eq!(
            clean_title(Some(" Dev\n server ")).as_deref(),
            Some("Dev server")
        );
        let long = "x".repeat(MAX_TITLE_CHARS + 5);
        let cut = clean_title(Some(&long)).unwrap();
        assert_eq!(cut.chars().count(), MAX_TITLE_CHARS + 1);
        assert!(cut.ends_with('…'));
    }

    pub(crate) fn term_titled(id: &str, title: Option<&str>) -> Arc<BgTerminal> {
        let t = term(id, "thread", 0, None);
        Arc::new(BgTerminal {
            id: t.id.clone(),
            thread_id: t.thread_id.clone(),
            owner_id: t.owner_id.clone(),
            command: t.command.clone(),
            title: clean_title(title),
            cwd: t.cwd.clone(),
            origin: t.origin,
            run: t.run.clone(),
            exited: watch::channel(false).0,
            released: AtomicBool::new(false),
            quiet: AtomicBool::new(false),
            user_stopped: AtomicBool::new(false),
            output_byte_limit: None,
        })
    }

    pub(crate) fn term(id: &str, owner: &str, started: i64, ended: Option<i64>) -> Arc<BgTerminal> {
        let mut run = Run::with_label(id.into(), started, "command");
        if let Some(at) = ended {
            run.finish(Some(0), at);
        }
        let (exited, _) = watch::channel(ended.is_some());
        Arc::new(BgTerminal {
            id: id.into(),
            thread_id: owner.into(),
            owner_id: owner.into(),
            command: "true".into(),
            title: None,
            cwd: "/".into(),
            origin: Origin::Tool,
            run: Arc::new(Mutex::new(run)),
            exited,
            released: AtomicBool::new(false),
            quiet: AtomicBool::new(false),
            user_stopped: AtomicBool::new(false),
            output_byte_limit: None,
        })
    }

    /// As `stop_by_user` leaves it, once the killed process has ended.
    pub(crate) fn user_stopped(id: &str) -> Arc<BgTerminal> {
        let t = term(id, "thread", 0, None);
        t.run.lock().unwrap().mark_stopped(5);
        t.user_stopped.store(true, Ordering::Release);
        t.run.lock().unwrap().finish_stopped(Some(137));
        t
    }

    fn registry(terms: Vec<Arc<BgTerminal>>) -> BgTerminals {
        let reg = BgTerminals::default();
        for t in terms {
            reg.by_id.lock().unwrap().insert(t.id.clone(), t);
        }
        reg
    }

    #[test]
    fn prune_drops_only_the_oldest_finished_beyond_the_cap() {
        let mut terms: Vec<_> = (0..MAX_FINISHED_PER_OWNER + 3)
            .map(|i| term(&format!("f{i}"), "thread", i as i64, Some(100 + i as i64)))
            .collect();
        terms.push(term("live", "thread", 0, None));
        terms.push(term("other", "elsewhere", 0, Some(1)));
        let reg = registry(terms);
        prune(&reg, "thread");
        let ids: Vec<String> = reg
            .for_owner("thread")
            .iter()
            .map(|t| t.id.clone())
            .collect();
        assert_eq!(ids.len(), MAX_FINISHED_PER_OWNER + 1);
        assert!(ids.contains(&"live".to_string()), "running is kept");
        for gone in ["f0", "f1", "f2"] {
            assert!(!ids.contains(&gone.to_string()), "{gone} should be pruned");
        }
        assert!(reg.get("other").is_some(), "other owners untouched");
    }

    #[test]
    fn plain_output_leaves_out_the_end_line() {
        let t = term("t", "thread", 0, None);
        t.run
            .lock()
            .unwrap()
            .output
            .append(b"\x1b[31mboom\x1b[0m\r\n");
        t.run.lock().unwrap().finish(Some(1), 5);
        let (from, end, text) = t.plain_output(None);
        assert_eq!((from, end), (0, 15));
        assert_eq!(text, "boom\n");
        let (_, _, rest) = t.plain_output(Some(end));
        assert_eq!(rest, "");
    }

    #[tokio::test]
    async fn wait_exit_wakes_when_the_process_ends() {
        let t = term("t", "thread", 0, None);
        assert!(!t.wait_exit(Some(Duration::from_millis(10))).await);
        let waiter = {
            let t = t.clone();
            tokio::spawn(async move { t.wait_exit(Some(Duration::from_secs(5))).await })
        };
        t.exited.send_replace(true);
        assert!(waiter.await.unwrap());
        assert!(t.has_exited());
    }
}
