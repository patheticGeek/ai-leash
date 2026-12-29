//! What runs in a terminal and what it said, kept after it ends: an Action's
//! run, a shell (`terminals.rs`) or what an agent runs in the background
//! (`bg_terminals.rs`). Those who follow it (the topic `terminal`) hear of what
//! `change` and `say` do to it.
//!
//! The runs of Actions are in the registry here, by checkout and Action (see
//! `actions.rs`'s `run_key` for why the checkout is part of it). It holds the
//! latest run of each: starting an Action again replaces the one before.

use crate::pty;
use crate::state::AppState;
use crate::terminal_screen::Screen;
use ai_leash_protocol::registry::TerminalTopic;
use ai_leash_protocol::terminals::{self, TerminalEvent, TerminalInfo, TerminalOutput};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::Notify;
use uuid::Uuid;

/// Output kept per run. Raw bytes, trimmed from the front once over the cap,
/// with the number of trimmed bytes remembered so offsets stay stable (see
/// `RunOutput`).
pub const MAX_OUTPUT_BYTES: usize = 256 * 1024;

/// How long a stopped process gets to end before its pty is dropped anyway.
pub const STOP_GRACE: Duration = Duration::from_secs(3);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum RunStatus {
    Running,
    /// The process ended on its own; `exit_code` says how.
    Exited,
    /// Killed by `stop_action` (or the app exiting).
    Stopped,
}

impl From<RunStatus> for terminals::RunStatus {
    fn from(status: RunStatus) -> Self {
        match status {
            RunStatus::Running => Self::Running,
            RunStatus::Exited => Self::Exited,
            RunStatus::Stopped => Self::Stopped,
        }
    }
}

/// A run's captured output, addressed by cumulative byte offset from the
/// start of the run. Offsets never shift when the front is trimmed, so a
/// reader can ask for "everything after offset N" across reads.
#[derive(Default)]
pub struct RunOutput {
    bytes: Vec<u8>,
    /// Where what's held begins in `bytes`. Moving all of it for every chunk
    /// over the cap would cost more than reading that.
    start: usize,
    /// Bytes trimmed from the front so far — the offset of `bytes[start]`.
    dropped: u64,
}

/// How many bytes to skip for `bytes` to begin with a whole character.
pub(crate) fn within_character(bytes: &[u8]) -> usize {
    let is_continued = |byte: &&u8| **byte & 0b1100_0000 == 0b1000_0000;
    bytes.iter().take(3).take_while(is_continued).count()
}

impl RunOutput {
    fn held(&self) -> &[u8] {
        &self.bytes[self.start..]
    }

    pub fn append(&mut self, chunk: &[u8]) {
        self.bytes.extend_from_slice(chunk);
        let excess = self.held().len().saturating_sub(MAX_OUTPUT_BYTES);
        if excess == 0 {
            return;
        }
        let excess = excess + within_character(&self.held()[excess..]);
        self.start += excess;
        self.dropped += excess as u64;
        if self.start > MAX_OUTPUT_BYTES {
            self.bytes.drain(..self.start);
            self.start = 0;
        }
    }

    /// Ends the output with a dimmed (or, for a failure, red) status line,
    /// on a line of its own, e.g. `[action failed] exit code: 1`. It's what
    /// the user sees at the bottom of the Action's terminal once the run is
    /// over, and `read_action` returns it too.
    pub fn append_end_line(&mut self, text: &str, is_failure: bool) {
        let starts_line = self.held().last().is_none_or(|&b| b == b'\n');
        let color = if is_failure { "31" } else { "90" };
        let line = format!(
            "{}\x1b[{color}m{text}\x1b[0m\r\n",
            if starts_line { "" } else { "\r\n" }
        );
        self.append(line.as_bytes());
    }

    /// Whether everything from `offset` on is still here.
    pub fn holds(&self, offset: u64) -> bool {
        (self.dropped..=self.end()).contains(&offset)
    }

    /// Offset just past the last byte captured so far.
    pub fn end(&self) -> u64 {
        self.dropped + self.held().len() as u64
    }

    /// Everything from `offset` on, plus the offset it actually starts at —
    /// later than asked if that part was already trimmed. `None` means from
    /// the oldest byte held.
    pub fn since(&self, offset: Option<u64>) -> (u64, &[u8]) {
        let from = offset
            .unwrap_or(self.dropped)
            .clamp(self.dropped, self.end());
        (from, &self.held()[(from - self.dropped) as usize..])
    }
}

pub struct Run {
    pub id: String,
    /// This run's own. A shell's `id` is its terminal's, which the next shell in
    /// that has too.
    run_id: String,
    /// Indexes `AppState.ptys` for the process/IO. Empty until the pty has
    /// been spawned (the run is created first so the output callback has
    /// somewhere to write).
    pub pty_id: String,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub exit_code: Option<u32>,
    pub status: RunStatus,
    /// The process is gone and everything about the run is final — set by
    /// `finish`/`finish_stopped`, not by `mark_stopped`, which happens before
    /// the kill lands.
    pub process_ended: bool,
    pub output: RunOutput,
    /// Names the run in its end line: `[action exited]` for an Action,
    /// `[command exited]` for an agent's background terminal, `[process
    /// exited]` for a shell.
    pub label: &'static str,
    /// The command line this run was started with, which its terminal shows
    /// above the output. Kept here because an Action's command can be edited
    /// after it ran. `None` for a shell.
    pub command: Option<String>,
    /// What a shell's tab is titled, as last saved.
    pub title: Option<String>,
    /// What the user named a shell.
    pub name: Option<String>,
    /// The N of a shell's "Terminal N".
    pub number: Option<u32>,
    /// What a shell shows. `None` for anything else.
    pub screen: Option<Box<Screen>>,
    /// The client whose size it has (`TerminalInfo.sized_by`).
    pub sized_by: Option<String>,
    /// How large it draws, in columns and rows.
    pub size: (u16, u16),
    /// What goes on in a shell.
    pub activity: Activity,
    /// Offset where the process's own output ended — just before the end
    /// line. `None` while it's still running. What agent-facing reads use
    /// so they don't repeat the status the header already gives.
    pub content_end: Option<u64>,
    /// Told of all that `say` and `change` do to it.
    pub changed: Arc<Notify>,
}

pub type RunHandle = Arc<Mutex<Run>>;

/// What a shell is doing, as far as the system tells.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Activity {
    /// A program other than the shell holds the terminal's foreground.
    pub is_busy: bool,
    /// That program's command line (Linux and macOS).
    pub program: Option<String>,
    /// The shell's cwd, `~`-shortened (Linux and macOS).
    pub cwd: Option<String>,
}

/// The size of a terminal that nobody shows yet. It gets a real one when
/// somebody does (`terminals.resize`).
pub const SIZE: (u16, u16) = (120, 30);

impl Run {
    pub fn new(id: String, started_at: i64) -> Self {
        Self {
            id,
            run_id: Uuid::new_v4().to_string(),
            pty_id: String::new(),
            started_at,
            ended_at: None,
            exit_code: None,
            status: RunStatus::Running,
            process_ended: false,
            output: RunOutput::default(),
            label: "action",
            command: None,
            title: None,
            name: None,
            number: None,
            screen: None,
            sized_by: None,
            size: SIZE,
            activity: Activity::default(),
            content_end: None,
            changed: Arc::default(),
        }
    }

    /// A run whose end line names it `label` instead of `action`.
    pub fn with_label(id: String, started_at: i64, label: &'static str) -> Self {
        Self {
            label,
            ..Self::new(id, started_at)
        }
    }

    /// Offset just past the process's own output (excluding the end line).
    pub fn output_end(&self) -> u64 {
        self.content_end.unwrap_or_else(|| self.output.end())
    }

    pub fn is_running(&self) -> bool {
        self.status == RunStatus::Running
    }

    /// The process ended. Leaves a run already marked stopped alone: a
    /// killed process also ends, but "stopped" is the more useful outcome.
    /// Returns whether it changed anything (false if it was already stopped).
    pub fn finish(&mut self, exit_code: Option<u32>, at: i64) -> bool {
        if self.status != RunStatus::Running {
            return false;
        }
        self.status = RunStatus::Exited;
        self.exit_code = exit_code;
        self.ended_at = Some(at);
        self.content_end = Some(self.output.end());
        let label = self.label;
        match exit_code {
            Some(0) => self
                .output
                .append_end_line(&format!("[{label} exited] exit code: 0"), false),
            Some(code) => self
                .output
                .append_end_line(&format!("[{label} failed] exit code: {code}"), true),
            None => self
                .output
                .append_end_line(&format!("[{label} exited]"), false),
        }
        self.process_ended = true;
        true
    }

    /// A stopped run's process has now actually ended: records its exit code
    /// and ends the output with a line saying so, which is what the user
    /// sees in the Action's terminal. Returns whether it changed anything
    /// (false unless stopped and not already finished).
    pub fn finish_stopped(&mut self, exit_code: Option<u32>) -> bool {
        if self.status != RunStatus::Stopped || self.process_ended {
            return false;
        }
        self.exit_code = exit_code;
        self.process_ended = true;
        self.content_end = Some(self.output.end());
        let code = exit_code.map_or_else(|| "unknown".to_string(), |c| c.to_string());
        self.output.append_end_line(
            &format!("[{} stopped] exit code: {code}", self.label),
            false,
        );
        true
    }

    pub fn mark_stopped(&mut self, at: i64) {
        if self.status == RunStatus::Running {
            self.status = RunStatus::Stopped;
            self.ended_at = Some(at);
        }
    }

    /// One-line outcome for tool output, e.g. `exited with code 1`.
    pub fn describe_status(&self) -> String {
        match (self.status, self.exit_code) {
            (RunStatus::Running, _) => "running".to_string(),
            (RunStatus::Stopped, Some(code)) => format!("stopped (exit code {code})"),
            (RunStatus::Stopped, None) => "stopped".to_string(),
            (RunStatus::Exited, Some(code)) => format!("exited with code {code}"),
            (RunStatus::Exited, None) => "exited".to_string(),
        }
    }
}

impl Run {
    pub fn info(&self) -> TerminalInfo {
        let Activity {
            is_busy,
            program,
            cwd,
        } = self.activity.clone();
        let is_running = self.is_running();
        TerminalInfo {
            command: self.command.clone(),
            title: self.title.clone(),
            status: self.status.into(),
            exit_code: self.exit_code,
            run_id: self.run_id.clone(),
            started_at: self.started_at,
            cols: self.size.0,
            rows: self.size.1,
            is_busy: is_busy && is_running,
            program: program.filter(|_| is_running),
            cwd,
            name: self.name.clone(),
            number: self.number,
            osc: self.screen.as_ref().and_then(|screen| screen.title()),
            sized_by: self.sized_by.clone(),
        }
    }

    /// What it said from `offset` on, as far as that's still held.
    pub fn output_since(&self, offset: Option<u64>) -> TerminalOutput {
        let (offset, data) = self.output.since(offset);
        TerminalOutput {
            offset,
            data: data.to_vec(),
        }
    }

    /// Has its screen take in what it said from `offset` on.
    fn show(&mut self, offset: u64) {
        if let Some(screen) = &mut self.screen {
            screen.feed(self.output.since(Some(offset)).1);
        }
    }

    /// The run is held while its followers are told, so they hear of its
    /// output in order.
    fn tell(&self, state: &AppState, event: TerminalEvent) {
        state.topics.tell::<TerminalTopic>(&self.id, event);
    }
}

/// The process said more.
pub fn say(state: &AppState, run: &RunHandle, chunk: &[u8]) {
    let mut run = run.lock().unwrap();
    let said = run.output.end();
    let title = run.screen.as_ref().and_then(|screen| screen.title());
    run.output.append(chunk);
    run.changed.notify_waiters();
    // All of it, though the output may have been cut to less.
    if let Some(screen) = &mut run.screen {
        screen.feed(chunk);
    }
    if state.topics.is_followed::<TerminalTopic>(&run.id) {
        let output = run.output_since(Some(said));
        run.tell(state, TerminalEvent::Output { output });
        if run.screen.as_ref().and_then(|screen| screen.title()) != title {
            let info = run.info();
            run.tell(state, TerminalEvent::Info { info });
        }
    }
    if run.screen.as_ref().and_then(|screen| screen.title()) != title {
        state.terminals.list_is_stale();
    }
}

/// The run's process is in that pty.
pub fn started(state: &AppState, run: &RunHandle, pty_id: String) {
    let has_ended = {
        let mut run = run.lock().unwrap();
        run.pty_id = pty_id.clone();
        run.process_ended
    };
    // `ended` didn't know which to let go of yet.
    if has_ended {
        pty::kill(state, &pty_id);
    }
}

/// The run's process has ended: `finish` says how.
pub fn ended(state: &AppState, run: &RunHandle, finish: impl FnOnce(&mut Run)) {
    let pty_id = change(state, run, |run| {
        finish(run);
        run.pty_id.clone()
    });
    pty::kill(state, &pty_id);
}

/// Changes a run in any other way.
pub fn change<R>(state: &AppState, run: &RunHandle, change: impl FnOnce(&mut Run) -> R) -> R {
    let mut run = run.lock().unwrap();
    let (said, before) = (run.output.end(), run.info());
    let result = change(&mut run);
    run.changed.notify_waiters();
    // An end line.
    if run.output.end() > said {
        run.show(said);
        let output = run.output_since(Some(said));
        run.tell(state, TerminalEvent::Output { output });
    }
    let info = run.info();
    if info != before {
        run.tell(state, TerminalEvent::Info { info });
    }
    result
}

/// Waits until the processes of `runs`, which were stopped, are gone, but no
/// longer than `STOP_GRACE`.
pub fn await_ends(runs: &[RunHandle]) {
    let until = Instant::now() + STOP_GRACE;
    let has_ended = |run: &RunHandle| run.lock().unwrap().process_ended;
    while !runs.iter().all(has_ended) && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[derive(Default)]
pub struct RunRegistry {
    by_key: Mutex<HashMap<(String, String), RunHandle>>,
    /// Held while a checkout's Actions are read and told, so that older ones
    /// can't follow newer ones.
    pub told: Mutex<()>,
    /// Held while one is started, so that two who ask don't get one each.
    pub starting: Mutex<()>,
    /// See `changing`.
    changing: Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>,
}

impl RunRegistry {
    /// To be held while the Actions of the checkout in `root` are read, changed
    /// and saved.
    pub fn changing(&self, root: &Path) -> Arc<Mutex<()>> {
        let root = root.canonicalize().unwrap_or_else(|_| root.into());
        self.changing
            .lock()
            .unwrap()
            .entry(root)
            .or_default()
            .clone()
    }

    pub fn get(&self, key: &(String, String)) -> Option<RunHandle> {
        self.by_key.lock().unwrap().get(key).cloned()
    }

    pub fn insert(&self, key: (String, String), run: RunHandle) {
        self.by_key.lock().unwrap().insert(key, run);
    }

    pub fn remove(&self, key: &(String, String)) {
        self.by_key.lock().unwrap().remove(key);
    }

    pub fn by_id(&self, run_id: &str) -> Option<RunHandle> {
        self.by_key
            .lock()
            .unwrap()
            .values()
            .find(|r| r.lock().unwrap().id == run_id)
            .cloned()
    }

    pub fn all(&self) -> Vec<RunHandle> {
        self.by_key.lock().unwrap().values().cloned().collect()
    }

    /// Each with the folder of its checkout.
    pub fn with_folders(&self) -> Vec<(PathBuf, RunHandle)> {
        let by_key = self.by_key.lock().unwrap();
        let all = by_key.iter();
        all.map(|((folder, _), run)| (folder.into(), run.clone()))
            .collect()
    }

    /// The checkout in `folder` is gone.
    pub fn forget(&self, folder: &Path) {
        let mut by_key = self.by_key.lock().unwrap();
        by_key.retain(|(of, _), _| Path::new(of) != folder);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offsets_survive_trimming_the_front() {
        let mut out = RunOutput::default();
        out.append(&vec![b'a'; MAX_OUTPUT_BYTES]);
        out.append(b"tail");
        assert_eq!(out.end(), MAX_OUTPUT_BYTES as u64 + 4);
        assert_eq!(out.since(None).0, 4, "oldest held byte");
        let (from, bytes) = out.since(Some(MAX_OUTPUT_BYTES as u64));
        assert_eq!(from, MAX_OUTPUT_BYTES as u64);
        assert_eq!(bytes, b"tail");
    }

    #[test]
    fn since_clamps_to_what_is_still_held() {
        let mut out = RunOutput::default();
        out.append(&vec![b'a'; MAX_OUTPUT_BYTES + 10]);
        let (from, bytes) = out.since(Some(0));
        assert_eq!(from, 10, "trimmed bytes are skipped, not an error");
        assert_eq!(bytes.len(), MAX_OUTPUT_BYTES);
        let (from, bytes) = out.since(Some(u64::MAX));
        assert_eq!(from, out.end());
        assert!(bytes.is_empty());
    }

    #[test]
    fn a_stopped_run_stays_stopped_when_its_process_then_ends() {
        let mut run = Run::new("r".into(), 1);
        run.mark_stopped(2);
        run.finish(Some(137), 3);
        assert_eq!(run.status, RunStatus::Stopped);
        assert_eq!(run.exit_code, None);
        assert_eq!(run.ended_at, Some(2));
    }

    #[test]
    fn a_stopped_run_records_its_exit_code_and_says_so_in_its_output() {
        let mut run = Run::new("r".into(), 1);
        run.output.append(b"serving");
        run.mark_stopped(2);
        assert!(!run.process_ended);
        assert!(run.finish_stopped(Some(137)));
        assert_eq!(run.exit_code, Some(137));
        assert_eq!(run.describe_status(), "stopped (exit code 137)");
        assert_eq!(
            run.output.since(None).1,
            b"serving\r\n\x1b[90m[action stopped] exit code: 137\x1b[0m\r\n"
        );
        assert!(!run.finish_stopped(Some(1)), "only once");
    }

    #[test]
    fn output_is_trimmed_between_characters() {
        let mut out = RunOutput::default();
        // Three bytes each, and the cap isn't a multiple of that.
        out.append("✓".repeat(MAX_OUTPUT_BYTES / 3 + 2).as_bytes());
        let (from, bytes) = out.since(None);
        assert!(std::str::from_utf8(bytes).is_ok());
        assert!(bytes.len() <= MAX_OUTPUT_BYTES && from % 3 == 0);
        // Bytes that aren't text can't make it skip more than a character.
        assert_eq!(within_character(&[0x80; 9]), 3);
        // The same once what was trimmed is let go.
        for _ in 0..3 {
            out.append(&vec![b'a'; MAX_OUTPUT_BYTES]);
            assert_eq!(out.since(None).1, vec![b'a'; MAX_OUTPUT_BYTES]);
        }
        out.append(b"b");
        assert_eq!(out.since(Some(out.end() - 2)).1, b"ab");
        assert!(out.bytes.len() <= 2 * MAX_OUTPUT_BYTES + 1);
    }

    #[test]
    fn a_run_that_exits_records_its_code() {
        let mut run = Run::new("r".into(), 1);
        run.finish(Some(1), 5);
        assert_eq!(run.status, RunStatus::Exited);
        assert_eq!(run.describe_status(), "exited with code 1");
        assert_eq!(run.ended_at, Some(5));
        assert_eq!(
            run.output.since(None).1,
            b"\x1b[31m[action failed] exit code: 1\x1b[0m\r\n"
        );
    }

    #[test]
    fn a_clean_exit_says_so_on_its_own_line() {
        let mut run = Run::new("r".into(), 1);
        run.output.append(b"done\r\n");
        run.finish(Some(0), 5);
        assert_eq!(
            run.output.since(None).1,
            b"done\r\n\x1b[90m[action exited] exit code: 0\x1b[0m\r\n"
        );
    }
}
