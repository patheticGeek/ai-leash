//! Terminals: the user's shells, and following, typing into and sizing whatever
//! runs in one (the topic `terminal` and the `terminals.…` methods). Actions'
//! runs are kept by `actions.rs`, agents' background terminals by
//! `bg_terminals.rs`.
//!
//! A shell lives until its terminal is closed, its thread is deleted or the app
//! quits. What it says is kept as for any run (`run.rs`), which is enough to go
//! on with it from another client, or after the window was loaded anew. What's
//! shown again after a restart isn't that, but a snapshot of the screen that the
//! window saves (`terminals.save_screen`, `lib/terminalSessions.ts`) into the
//! `terminals` table: replaying a shell's raw output at another size misplaces
//! its cursor moves (prompt themes redraw with them), and the erases that follow
//! wipe the lines above. It can go back further, too.
//!
//! One background thread (`ensure_poller`) watches what each shell is doing:
//! the terminal's foreground process group against the shell's own pid says
//! whether a program is running, and `sysinfo` gives that program's command
//! line and the shell's cwd (Linux and macOS).

use crate::app_context::AppContext;
use crate::checkouts;
use crate::db;
use crate::host::paging::{cost, size};
use crate::host::{blocking, Answer, Caller, Follow, Handle, Join};
use crate::pty;
use crate::run::{self, Activity, Run, RunHandle, MAX_OUTPUT_BYTES, STOP_GRACE};
use crate::state::AppState;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::terminals::*;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use sysinfo::System;
#[cfg(unix)]
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, UpdateKind};

const TICK: Duration = Duration::from_secs(1);
#[cfg_attr(not(unix), allow(dead_code))]
const MAX_PROGRAM_LEN: usize = 120;

/// A shell in a terminal, there until that's closed or started again.
struct Shell {
    /// The thread it goes away with. One that's started before its thread is
    /// made gets it later.
    thread_id: Mutex<Option<String>>,
    /// Where it was started.
    folder: PathBuf,
    /// Its id is the terminal's.
    run: RunHandle,
    earlier: Option<EarlierScreen>,
    /// The screen that was saved when the window was last loaded anew, once
    /// it's needed (`save_screen`).
    before: Mutex<Option<String>>,
}

/// The shells by their terminal's id.
#[derive(Default)]
pub struct Shells {
    by_id: Mutex<HashMap<String, Arc<Shell>>>,
    /// Held while one is started, so that two who ask get the same, and while
    /// one is closed: it can't be before it's in `by_id`.
    starting: Mutex<()>,
    poller: OnceLock<()>,
}

impl Shells {
    fn get(&self, id: &str) -> Option<Arc<Shell>> {
        self.by_id.lock().unwrap().get(id).cloned()
    }

    fn all(&self) -> Vec<Arc<Shell>> {
        self.by_id.lock().unwrap().values().cloned().collect()
    }
}

fn now() -> i64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH);
    since.map_or(0, |since| since.as_secs() as i64)
}

/// What runs, or ran, in the terminal with this id.
fn find(state: &AppState, id: &str) -> Option<RunHandle> {
    let shell = state.terminals.get(id).map(|shell| shell.run.clone());
    shell
        .or_else(|| state.bg_terminals.run(id))
        .or_else(|| state.runs.by_id(id))
}

fn gone() -> HostError {
    HostError::not_found("That terminal is gone.")
}

/// The process in a terminal, for as long as it runs.
fn pty_of(state: &AppState, id: &str) -> Answer<(RunHandle, String)> {
    let run = find(state, id).ok_or_else(gone)?;
    let pty_id = {
        let run = run.lock().unwrap();
        run.is_running().then(|| run.pty_id.clone())
    };
    let ended = || "What ran in that terminal has ended.".to_string();
    Ok((run, pty_id.ok_or_else(ended)?))
}

fn read_size(cols: u16, rows: u16) -> Answer<(u16, u16)> {
    match cols > 0 && rows > 0 {
        true => Ok((cols, rows)),
        false => Err(HostError::invalid_params("That's no size for a terminal.")),
    }
}

fn resize(state: &AppState, id: &str, size: (u16, u16)) -> Answer<()> {
    let (run, pty_id) = pty_of(state, id)?;
    pty::resize(state, &pty_id, size)?;
    run::change(state, &run, |run| run.size = size);
    Ok(())
}

/// Starts a shell in `folder`, unless the one that's there still runs.
fn start(ctx: &AppContext, p: StartTerminalParams, folder: &Path) -> Answer<StartTerminalResult> {
    let _starting = ctx.state.terminals.starting.lock().unwrap();
    start_held(ctx, p, folder)
}

/// `start`, for who holds `starting`.
fn start_held(
    ctx: &AppContext,
    p: StartTerminalParams,
    folder: &Path,
) -> Answer<StartTerminalResult> {
    let state = &ctx.state;
    let size = read_size(p.cols, p.rows)?;
    let id = p.terminal_id;
    if id.is_empty() {
        return Err(HostError::invalid_params("A terminal needs an id."));
    }
    match state.terminals.get(&id) {
        Some(shell) if shell.run.lock().unwrap().is_running() => {
            resize(state, &id, size)?;
            *shell.before.lock().unwrap() = None;
            if let Some(thread_id) = p.thread_id {
                db::start_terminal(&state.db, &id, Some(&thread_id));
                *shell.thread_id.lock().unwrap() = Some(thread_id.clone());
                go_with_thread(state, &id, &thread_id)?;
            }
            return Ok(StartTerminalResult { is_resumed: true });
        }
        None if find(state, &id).is_some() => {
            return Err(HostError::invalid_params("That's no shell's terminal."));
        }
        _ => {}
    }

    let saved = db::load_terminal(&state.db, &id);
    let is_new = saved.is_none();
    let (title, earlier) = match saved {
        Some(saved) => (saved.title, earlier(&saved.scrollback, saved.ended_at)),
        None => (None, None),
    };
    db::start_terminal(&state.db, &id, p.thread_id.as_deref());
    let mut run = Run::with_label(id.clone(), now(), "process");
    (run.title, run.size) = (title, size);
    let run: RunHandle = Arc::new(Mutex::new(run));
    let (say_state, say_run) = (state.clone(), run.clone());
    let (end_state, end_run) = (state.clone(), run.clone());
    let spawned = pty::spawn_shell_pty(
        ctx,
        folder,
        size,
        Box::new(move |chunk| run::say(&say_state, &say_run, chunk)),
        Box::new(move |code| ended(&end_state, &end_run, code)),
    );
    let pty_id = spawned.inspect_err(|_| db::end_terminal(&state.db, &id))?;
    run::started(state, &run, pty_id.clone());
    let shell = Shell {
        thread_id: Mutex::new(p.thread_id.clone()),
        folder: folder.into(),
        run,
        earlier,
        before: Mutex::default(),
    };
    let mut shells = state.terminals.by_id.lock().unwrap();
    shells.insert(id.clone(), Arc::new(shell));
    drop(shells);
    if let Some(thread_id) = &p.thread_id {
        go_with_thread(state, &id, thread_id)?;
    }
    // Whoever followed the shell before it goes on with this one.
    state.topics.start_over::<TerminalTopic>(&id);
    ensure_poller(ctx);
    if let Some(input) = p.input.filter(|_| is_new) {
        pty::write(state, &pty_id, input.as_bytes())?;
    }
    Ok(StartTerminalResult { is_resumed: false })
}

fn earlier(scrollback: &[u8], ended_at: i64) -> Option<EarlierScreen> {
    let text = String::from_utf8_lossy(scrollback).into_owned();
    (!text.is_empty()).then_some(EarlierScreen {
        text,
        ended_at,
        is_cut: false,
    })
}

/// The shell's output has ended: it exited, or was killed.
fn ended(state: &AppState, run: &RunHandle, code: Option<u32>) {
    let id = run.lock().unwrap().id.clone();
    db::end_terminal(&state.db, &id);
    run::ended(state, run, |run| {
        // How the last command in it went is no failure of the shell's, so the
        // line at its end doesn't say.
        run.finish(None, now());
        run.exit_code = code;
    });
}

/// A shell whose thread was deleted while it was started ends right away:
/// `close_of_thread` may have been there before it. A thread that isn't made yet
/// is no such one.
fn go_with_thread(state: &AppState, id: &str, thread_id: &str) -> Answer<()> {
    if !db::is_deleted(&state.db, thread_id) {
        return Ok(());
    }
    close_held(state, id);
    Err(HostError::not_found("That thread is gone."))
}

/// Ends a shell, and forgets it with what's saved of it.
fn close(state: &AppState, id: &str) {
    let _starting = state.terminals.starting.lock().unwrap();
    close_held(state, id);
}

/// `close`, for who holds `starting`.
fn close_held(state: &AppState, id: &str) {
    let shell = state.terminals.by_id.lock().unwrap().remove(id);
    db::delete_terminal(&state.db, id);
    if let Some(shell) = shell {
        let pty_id = shell.run.lock().unwrap().pty_id.clone();
        pty::kill(state, &pty_id);
        // Whoever still follows it hears that it's gone.
        state.topics.start_over::<TerminalTopic>(id);
    }
}

/// `thread_id` is deleted: its shells go with it.
pub(crate) fn close_of_thread(state: &AppState, thread_id: &str) {
    let _starting = state.terminals.starting.lock().unwrap();
    for shell in state.terminals.all() {
        if shell.thread_id.lock().unwrap().as_deref() == Some(thread_id) {
            let id = shell.run.lock().unwrap().id.clone();
            close_held(state, &id);
        }
    }
}

/// Ends the shells that were started in a folder that `is_there`. Their
/// terminals stay, with what they show: the thread goes on elsewhere, and so can
/// they. Those it ended.
pub(crate) fn end_in(state: &AppState, is_there: impl Fn(&Path) -> bool) -> Vec<RunHandle> {
    let _starting = state.terminals.starting.lock().unwrap();
    let mut runs = Vec::new();
    for shell in state.terminals.all() {
        let pty_id = {
            let run = shell.run.lock().unwrap();
            run.is_running().then(|| run.pty_id.clone())
        };
        let Some(pty_id) = pty_id.filter(|_| is_there(&shell.folder)) else {
            continue;
        };
        pty::kill(state, &pty_id);
        runs.push(shell.run.clone());
        // Something it started may hold on to the terminal.
        let (state, run) = (state.clone(), shell.run.clone());
        std::thread::spawn(move || {
            std::thread::sleep(STOP_GRACE);
            if run.lock().unwrap().is_running() {
                ended(&state, &run, None);
            }
        });
    }
    runs
}

/// App exit: every shell ends with it.
pub fn finish_all(state: &AppState) {
    for shell in state.terminals.all() {
        let run = shell.run.lock().unwrap();
        if run.is_running() {
            db::end_terminal(&state.db, &run.id);
        }
    }
}

/// Forgets the shells that ended and what's saved of any, but for `ids`.
fn keep(state: &AppState, ids: &[String]) {
    // One that's being started is saved before it's in `by_id`.
    let _starting = state.terminals.starting.lock().unwrap();
    let mut shells = state.terminals.by_id.lock().unwrap();
    shells.retain(|id, shell| ids.contains(id) || shell.run.lock().unwrap().is_running());
    let there = Vec::from_iter(shells.keys().cloned());
    drop(shells);
    db::prune_terminals(&state.db, ids, &there);
}

/// Saves what a shell's terminal shows. After the window was loaded anew that
/// can be less than what was saved before: only the last of what the shell said
/// is kept (`MAX_OUTPUT_BYTES`), while a screen goes back as far as the
/// scrollback. Then what's new goes below that one.
fn save_screen(state: &AppState, p: SaveScreenParams) {
    let id = &p.terminal_id;
    let mut text = p.text;
    if let Some(shell) = state.terminals.get(id) {
        let mut before = shell.before.lock().unwrap();
        if let Some(rest) = p.rest {
            let before = before.get_or_insert_with(|| {
                let saved = db::load_terminal(&state.db, id).map(|saved| saved.scrollback);
                String::from_utf8_lossy(&saved.unwrap_or_default()).into_owned()
            });
            let whole = continued(before, &rest);
            let whole = last_lines(&whole, scrollback(state)).to_string();
            if whole.lines().count() > text.lines().count() {
                text = whole;
            }
        } else {
            *before = None;
        }
    }
    db::save_terminal_output(&state.db, id, text.as_bytes());
}

/// How many lines the window's terminals go back.
fn scrollback(state: &AppState) -> usize {
    let preferences = state.device_preferences.lock().unwrap();
    preferences.terminal_scrollback_lines as usize
}

/// `rest` begins with the line that `screen` leaves the cursor on, so it's
/// written over that and whatever is below.
fn continued(screen: &str, rest: &str) -> String {
    match rest {
        "" => screen.to_string(),
        rest => format!("{screen}\x1b[0m\r\x1b[J{rest}"),
    }
}

fn last_lines(text: &str, most: usize) -> &str {
    let mut ends = text.rmatch_indices('\n').skip(most.saturating_sub(1));
    ends.next().map_or(text, |(at, _)| &text[at + 1..])
}

/// `earlier` without its first lines, so that it takes `most` bytes of a
/// message.
fn cut_to(earlier: &mut EarlierScreen, most: usize) {
    if cost(most, &earlier.text) <= most {
        return;
    }
    let mut left = most;
    let lines = earlier.text.split_inclusive('\n').rev();
    let fits = lines.take_while(|line| {
        let is_room = size(line) <= left;
        left = left.saturating_sub(size(line));
        is_room
    });
    let kept: usize = fits.map(str::len).sum();
    earlier.text.drain(..earlier.text.len() - kept);
    earlier.is_cut = true;
}

/// `next` after what waits. No more than a terminal keeps: a client that can't
/// take it as fast misses some.
fn join_output(waiting: &mut TerminalOutput, next: TerminalOutput) {
    let end = waiting.end();
    if next.offset > end {
        *waiting = next;
        return;
    }
    let had = (end - next.offset) as usize;
    waiting
        .data
        .extend_from_slice(next.data.get(had..).unwrap_or_default());
    // Not for each piece that's one too many.
    if waiting.data.len() > 2 * MAX_OUTPUT_BYTES {
        trim(waiting);
    }
}

fn trim(output: &mut TerminalOutput) {
    let excess = output.data.len().saturating_sub(MAX_OUTPUT_BYTES);
    if excess > 0 {
        let excess = excess + run::within_character(&output.data[excess..]);
        output.data.drain(..excess);
        output.offset += excess as u64;
    }
}

impl Follow for TerminalTopic {
    fn stream(p: &TerminalParams) -> String {
        p.terminal_id.clone()
    }

    async fn state(ctx: &AppContext, caller: &Caller, p: &TerminalParams) -> Answer<TerminalState> {
        let (state, most, id) = (ctx.state.clone(), caller.max_bytes(), p.terminal_id.clone());
        blocking(move || {
            let run = find(&state, &id).ok_or_else(gone)?;
            let mut earlier = state.terminals.get(&id).and_then(|s| s.earlier.clone());
            let (info, output) = {
                let run = run.lock().unwrap();
                (run.info(), run.output_since(None))
            };
            if let Some(earlier) = &mut earlier {
                cut_to(earlier, most.saturating_sub(cost(most, &output)));
            }
            Ok(TerminalState {
                info,
                earlier,
                output,
            })
        })
        .await
    }

    fn join(waiting: &mut TerminalEvent, next: TerminalEvent) -> Join<TerminalEvent> {
        use TerminalEvent::{Info, Output};
        match (waiting, next) {
            (Output { output }, Output { output: next }) => join_output(output, next),
            (Info { info }, Info { info: next }) => *info = next,
            // Neither says anything of the other.
            (_, next) => return Join::Unrelated(next),
        }
        Join::Joined
    }
}

impl Handle for TerminalsStart {
    async fn handle(
        ctx: &AppContext,
        _: &Caller,
        p: StartTerminalParams,
    ) -> Answer<StartTerminalResult> {
        let ctx = ctx.clone();
        blocking(move || {
            let folder = checkouts::resolve(&ctx.state, &p.checkout)?.cwd;
            start(&ctx, p, &folder)
        })
        .await
    }
}

impl Handle for TerminalsWrite {
    async fn handle(ctx: &AppContext, _: &Caller, p: WriteTerminalParams) -> Answer<Empty> {
        let state = ctx.state.clone();
        blocking(move || {
            let (_, pty_id) = pty_of(&state, &p.terminal_id)?;
            pty::write(&state, &pty_id, p.text.as_bytes())?;
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for TerminalsResize {
    async fn handle(ctx: &AppContext, _: &Caller, p: ResizeTerminalParams) -> Answer<Empty> {
        let state = ctx.state.clone();
        blocking(move || {
            resize(&state, &p.terminal_id, read_size(p.cols, p.rows)?)?;
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for TerminalsSetTitle {
    async fn handle(ctx: &AppContext, _: &Caller, p: SetTerminalTitleParams) -> Answer<Empty> {
        let state = ctx.state.clone();
        blocking(move || {
            // One that wasn't started again yet has a title, too.
            if !db::set_terminal_title(&state.db, &p.terminal_id, &p.title) {
                return Err(gone());
            }
            let title = Some(p.title).filter(|title| !title.is_empty());
            if let Some(shell) = state.terminals.get(&p.terminal_id) {
                run::change(&state, &shell.run, |run| run.title = title);
            }
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for TerminalsClose {
    async fn handle(ctx: &AppContext, _: &Caller, p: TerminalParams) -> Answer<Empty> {
        let state = ctx.state.clone();
        blocking(move || {
            close(&state, &p.terminal_id);
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for TerminalsSaveScreen {
    async fn handle(ctx: &AppContext, _: &Caller, p: SaveScreenParams) -> Answer<Empty> {
        let state = ctx.state.clone();
        blocking(move || {
            save_screen(&state, p);
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for TerminalsKeep {
    async fn handle(ctx: &AppContext, _: &Caller, p: KeepTerminalsParams) -> Answer<Empty> {
        let state = ctx.state.clone();
        blocking(move || {
            keep(&state, &p.terminal_ids);
            Ok(Empty {})
        })
        .await
    }
}

fn ensure_poller(ctx: &AppContext) {
    ctx.state.terminals.poller.get_or_init(|| {
        let state = ctx.state.downgrade();
        std::thread::spawn(move || {
            // Without it (it couldn't start) whether something runs is still
            // known; only the program and cwd are missing.
            let mut sys = System::new().ok();
            loop {
                std::thread::sleep(TICK);
                let Some(state) = state.upgrade() else {
                    return;
                };
                for shell in state.terminals.all() {
                    poll(&state, &shell.run, sys.as_mut());
                }
            }
        });
    });
}

fn poll(state: &AppState, run: &RunHandle, sys: Option<&mut System>) {
    let pty_id = {
        let run = run.lock().unwrap();
        run.is_running().then(|| run.pty_id.clone())
    };
    let activity = pty_id.and_then(|pty_id| read_activity(state, &pty_id, sys));
    if let Some(activity) = activity {
        run::change(state, run, |run| run.activity = activity);
    }
}

#[cfg(unix)]
fn read_activity(state: &AppState, pty_id: &str, sys: Option<&mut System>) -> Option<Activity> {
    let (shell, fg) = crate::pty::shell_and_foreground(state, pty_id)?;
    let fg = fg.and_then(|pid| u32::try_from(pid).ok());
    let is_busy = matches!((shell, fg), (Some(s), Some(f)) if f != s);
    let pids: Vec<Pid> = [shell, fg.filter(|_| is_busy)]
        .into_iter()
        .flatten()
        .map(Pid::from_u32)
        .collect();
    let Some(sys) = sys else {
        return Some(Activity {
            is_busy,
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
    Some(Activity {
        is_busy,
        program: if is_busy {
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
fn read_activity(_state: &AppState, _pty_id: &str, _sys: Option<&mut System>) -> Option<Activity> {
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
    use crate::app_context::tests::test_context;
    #[cfg(unix)]
    use crate::test_support::{ask, follow, phone, temp_repo, Following};
    #[cfg(unix)]
    use ai_leash_protocol::{envelope::ErrorCode, host::Access};
    #[cfg(unix)]
    use serde_json::{json, Value};

    fn said(offset: u64, data: &[u8]) -> TerminalOutput {
        TerminalOutput {
            offset,
            data: data.to_vec(),
        }
    }

    #[test]
    fn output_that_waits_goes_as_one_piece() {
        let mut waiting = said(5, b"ab");
        join_output(&mut waiting, said(7, b"cd"));
        assert_eq!(waiting, said(5, b"abcd"));
        // Some of it was there already.
        join_output(&mut waiting, said(8, b"def"));
        join_output(&mut waiting, said(6, b"b"));
        assert_eq!(waiting, said(5, b"abcdef"));
        // What's between is gone, so what was before is no use.
        join_output(&mut waiting, said(20, b"x"));
        assert_eq!(waiting, said(20, b"x"));
        // Of too much, the last stays: whole characters.
        let more = "é".repeat(MAX_OUTPUT_BYTES);
        join_output(&mut waiting, said(21, more.as_bytes()));
        assert!(waiting.data.len() <= MAX_OUTPUT_BYTES);
        assert_eq!(waiting.end(), 21 + more.len() as u64);
        assert!(std::str::from_utf8(&waiting.data).is_ok());
    }

    #[test]
    fn news_of_a_terminal_only_waits_for_its_own_kind() {
        let run = Run::new("t".into(), 0).info();
        let info = |is_busy| TerminalEvent::Info {
            info: TerminalInfo {
                is_busy,
                ..run.clone()
            },
        };
        let output = || TerminalEvent::Output {
            output: said(0, b"a"),
        };
        let mut waiting = info(false);
        let joined = TerminalTopic::join(&mut waiting, info(true));
        assert!(matches!(joined, Join::Joined));
        assert_eq!(waiting, info(true));
        for (mut waiting, next) in [(output(), info(true)), (info(true), output())] {
            let joined = TerminalTopic::join(&mut waiting, next.clone());
            assert!(matches!(joined, Join::Unrelated(unrelated) if unrelated == next));
        }
    }

    #[test]
    fn an_earlier_screen_is_cut_to_its_last_lines() {
        let screen = |text: &str| EarlierScreen {
            text: text.into(),
            ended_at: 1,
            is_cut: false,
        };
        let mut all = screen("one\ntwo\nthree");
        cut_to(&mut all, usize::MAX);
        assert_eq!(all, screen("one\ntwo\nthree"));
        cut_to(&mut all, size(&"three") + size(&"two\n"));
        assert_eq!((all.text.as_str(), all.is_cut), ("two\nthree", true));
        cut_to(&mut all, 0);
        assert_eq!(all.text, "");
    }

    /// What `following` is told a terminal says, until that has `wanted` in it.
    #[cfg(unix)]
    async fn hear(following: &mut Following, wanted: &str) -> String {
        let mut heard = Vec::new();
        loop {
            let (state, events) = following.next().await;
            let told = events.iter().map(|event| &event["output"]);
            for output in std::iter::once(&state["output"]).chain(told) {
                if !output.is_null() {
                    let output: TerminalOutput = serde_json::from_value(output.clone()).unwrap();
                    heard.extend(output.data);
                }
            }
            let text = String::from_utf8_lossy(&heard);
            if text.contains(wanted) {
                return text.into_owned();
            }
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_shell_lives_until_its_terminal_is_closed() {
        let t = test_context();
        let root = temp_repo();
        let project = db::ensure_project(t.ctx.db(), root.to_str().unwrap());
        let by = &Caller::Window;
        let start = json!({
            "terminalId": "t1", "checkout": { "projectId": project }, "cols": 90, "rows": 20,
            "input": "echo a$((40 + 2))\r",
        });
        let terminal = json!({ "terminalId": "t1" });
        let gone = ask(
            &t.ctx,
            by,
            "terminals.write",
            json!({ "terminalId": "t1", "text": "x" }),
        );
        assert_eq!(gone.await.unwrap_err().code, ErrorCode::NotFound);
        let sees = phone(Access::Read);
        let refused = ask(&t.ctx, &sees, "terminals.start", start.clone()).await;
        assert_eq!(refused.unwrap_err().code, ErrorCode::NotAllowed);

        let started = ask(&t.ctx, by, "terminals.start", start.clone()).await;
        assert_eq!(started.unwrap(), json!({}));
        let mut following = follow(&t.ctx, sees, "terminal", terminal.clone());
        hear(&mut following, "a42").await;

        // Started again, it's the same shell in another size.
        let mut again = start.clone();
        again["cols"] = json!(100);
        let resumed = ask(&t.ctx, by, "terminals.start", again).await;
        assert_eq!(resumed.unwrap(), json!({ "isResumed": true }));
        let sized = |event: &Value| event["info"]["cols"] == 100 && event["info"]["rows"] == 20;
        following.until(sized).await;
        let title = json!({ "terminalId": "t1", "title": "Mine" });
        ask(&t.ctx, by, "terminals.set_title", title).await.unwrap();
        following.until(|e| e["info"]["title"] == "Mine").await;
        let size = json!({ "terminalId": "t1", "cols": 0, "rows": 20 });
        let refused = ask(&t.ctx, by, "terminals.resize", size).await.unwrap_err();
        assert_eq!(refused.code, ErrorCode::InvalidParams);

        // It exits, and is started anew over what the window saved.
        let screen = json!({ "terminalId": "t1", "text": "before\r\n" });
        ask(&t.ctx, by, "terminals.save_screen", screen)
            .await
            .unwrap();
        let exit = json!({ "terminalId": "t1", "text": "exit 3\r" });
        ask(&t.ctx, by, "terminals.write", exit.clone())
            .await
            .unwrap();
        let ended = following.until(|e| e["info"]["status"] == "exited").await;
        assert_eq!(ended["info"]["exitCode"], 3);
        assert!(ask(&t.ctx, by, "terminals.write", exit).await.is_err());
        ask(&t.ctx, by, "terminals.start", start).await.unwrap();
        let anew = loop {
            let (state, _) = following.next().await;
            if !state.is_null() {
                break state;
            }
        };
        assert_eq!(anew["earlier"]["text"], "before\r\n");
        assert_eq!(anew["info"]["title"], "Mine");
        assert_eq!(anew["info"]["status"], "running");

        // Nothing is pruned that runs.
        let none = json!({ "terminalIds": [] });
        ask(&t.ctx, by, "terminals.keep", none).await.unwrap();
        assert!(db::load_terminal(t.ctx.db(), "t1").is_some());
        ask(&t.ctx, by, "terminals.close", terminal).await.unwrap();
        assert!(db::load_terminal(t.ctx.db(), "t1").is_none());
        assert!(find(&t.ctx.state, "t1").is_none());
        assert!(t.ctx.state.ptys.lock().unwrap().is_empty());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_thread_s_shells_go_with_it() {
        let t = test_context();
        assert!(db::create_thread(t.ctx.db(), "th", "", None));
        for (id, thread_id) in [("t1", json!("th")), ("t2", Value::Null)] {
            let params = json!({
                "terminalId": id, "threadId": thread_id, "checkout": {}, "cols": 90, "rows": 20,
            });
            let started = ask(&t.ctx, &Caller::Window, "terminals.start", params);
            started.await.unwrap();
        }
        let id = json!({ "threadId": "th" });
        let deleted = ask(&t.ctx, &Caller::Window, "threads.delete", id);
        deleted.await.unwrap();
        assert!(find(&t.ctx.state, "t1").is_none());
        assert!(find(&t.ctx.state, "t2").is_some());
        close(&t.ctx.state, "t2");
    }

    #[test]
    fn a_screen_is_cut_to_its_last_lines() {
        assert_eq!(last_lines("a\nb\nc", 2), "b\nc");
        assert_eq!(last_lines("a\nb\nc", 3), "a\nb\nc");
        assert_eq!(last_lines("a", 9), "a");
    }

    /// The window was loaded anew and has only the last lines of a long screen.
    #[cfg(unix)]
    #[test]
    fn a_screen_that_lacks_its_beginning_goes_below_the_one_before() {
        let t = test_context();
        let state = &t.ctx.state;
        let start = || start(&t.ctx, shell("t1", None), &std::env::temp_dir());
        let save = |text: &str, rest: Option<&str>| {
            let params = SaveScreenParams {
                terminal_id: "t1".into(),
                text: text.into(),
                rest: rest.map(Into::into),
            };
            save_screen(state, params);
            let saved = db::load_terminal(&state.db, "t1").unwrap().scrollback;
            String::from_utf8(saved).unwrap()
        };
        assert!(!start().unwrap().is_resumed);
        assert_eq!(save("1\r\n2\r\n3\r\n$ ", None), "1\r\n2\r\n3\r\n$ ");
        assert!(start().unwrap().is_resumed);
        let over = "\x1b[0m\r\x1b[J";
        let both = format!("1\r\n2\r\n3\r\n$ {over}$ a\r\n$ ");
        assert_eq!(save("3\r\n$ a\r\n$ ", Some("$ a\r\n$ ")), both);
        // Below the same one again, not below itself.
        assert_eq!(save("3\r\n$ a\r\n$ ", Some("$ a\r\n$ ")), both);
        // Nothing new.
        assert!(start().unwrap().is_resumed);
        assert_eq!(save("$ ", Some("")), both);
        // As much as the scrollback goes back.
        let most = scrollback(state);
        let long = "x\r\n".repeat(most);
        let kept = save("$ ", Some(&long));
        assert!(kept.starts_with("x\r\n") && kept.lines().count() == most - 1);
        // What it shows is more by now, or all there is.
        assert_eq!(
            save("5\r\n".repeat(most).as_str(), Some("5")).len(),
            3 * most
        );
        assert_eq!(save("$ ", None), "$ ");
        close(state, "t1");
    }

    #[cfg(unix)]
    fn shell(terminal_id: &str, thread_id: Option<&str>) -> StartTerminalParams {
        StartTerminalParams {
            terminal_id: terminal_id.into(),
            thread_id: thread_id.map(Into::into),
            checkout: Default::default(),
            cols: 80,
            rows: 24,
            input: None,
        }
    }

    #[cfg(unix)]
    fn is_nothing_left(state: &AppState, id: &str) -> bool {
        let is_shell = find(state, id).is_some() || !state.ptys.lock().unwrap().is_empty();
        !is_shell && db::load_terminal(&state.db, id).is_none()
    }

    /// Closing one waits for it to be started, or it would go on unseen.
    #[cfg(unix)]
    #[test]
    fn a_shell_that_is_closed_while_it_starts_ends() {
        let t = test_context();
        let state = &t.ctx.state;
        type Close = fn(&AppState);
        let ways: [Close; 2] = [|state| close(state, "t1"), |s| close_of_thread(s, "th")];
        for close in ways {
            let starting = state.terminals.starting.lock().unwrap();
            let closing = std::thread::spawn({
                let state = state.clone();
                move || close(&state)
            });
            std::thread::sleep(Duration::from_millis(100));
            let started = start_held(&t.ctx, shell("t1", Some("th")), &std::env::temp_dir());
            started.unwrap();
            assert!(find(state, "t1").is_some());
            drop(starting);
            closing.join().unwrap();
            assert!(is_nothing_left(state, "t1"));
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_shell_goes_with_the_thread_it_was_given_last() {
        let t = test_context();
        let state = &t.ctx.state;
        let start = |p| start(&t.ctx, p, &std::env::temp_dir());
        start(shell("t1", None)).unwrap();
        close_of_thread(state, "th");
        assert!(find(state, "t1").is_some());
        // Its thread is made, and the window was loaded anew.
        assert!(start(shell("t1", Some("th"))).unwrap().is_resumed);
        close_of_thread(state, "th");
        assert!(is_nothing_left(state, "t1"));

        // Asked for when its thread is gone already, by one who didn't hear.
        start(shell("t1", None)).unwrap();
        db::mark_deleted(&state.db, "th");
        for _ in ["one that runs", "a new one"] {
            let refused = start(shell("t1", Some("th"))).unwrap_err();
            assert_eq!(refused.code, ErrorCode::NotFound);
            assert!(is_nothing_left(state, "t1"));
        }
    }

    /// An Action's run has a terminal, but isn't started as one.
    #[test]
    fn only_a_shell_is_started_or_kept_by_its_terminal() {
        let t = test_context();
        let run = Arc::new(Mutex::new(Run::new("r1".into(), 0)));
        t.ctx.state.runs.insert(("/p".into(), "a".into()), run);
        let params = StartTerminalParams {
            terminal_id: "r1".into(),
            thread_id: None,
            checkout: Default::default(),
            cols: 80,
            rows: 24,
            input: None,
        };
        assert!(start(&t.ctx, params, &std::env::temp_dir()).is_err());
        close(&t.ctx.state, "r1");
        assert!(find(&t.ctx.state, "r1").is_some());
    }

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
