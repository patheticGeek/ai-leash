//! Terminals: the user's shells, and following, typing into and sizing whatever
//! runs in one (the topics `terminal` and `terminals`, and the `terminals.…`
//! methods). Actions' runs are kept by `actions.rs`, agents' background
//! terminals by `bg_terminals.rs`.
//!
//! The shells are the host's: every device sees them all (`terminals`) and can
//! open any. One lives until it's closed, its thread is deleted or the app
//! quits. What it shows is kept here by an emulator of its own
//! (`terminal_screen.rs`), with as much scrollback as Settings > Terminal says.
//! That's what a client is given when it opens one, and what's saved into the
//! `terminals` table, every few seconds while it changes, to be shown again
//! after a restart. A shell has one size: that of the client that typed in it or
//! opened it last (`TerminalInfo.sized_by`).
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
use crate::terminal_screen::Screen;
use ai_leash_protocol::checkouts::CheckoutRef;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::terminals::*;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use sysinfo::System;
#[cfg(unix)]
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, UpdateKind};

const TICK: Duration = Duration::from_secs(1);
/// How often what a shell shows is saved while it changes, in ticks.
const SAVE_EVERY: u32 = 5;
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
    /// How many bytes it had said when its screen was last saved.
    saved: AtomicU64,
}

/// The shells by their terminal's id.
#[derive(Default)]
pub struct Shells {
    by_id: Mutex<HashMap<String, Arc<Shell>>>,
    /// Held while one is started, so that two who ask get the same, and while
    /// one is closed: it can't be before it's in `by_id`.
    starting: Mutex<()>,
    /// Those closed since the app started: a client that hasn't heard yet must
    /// not start one anew.
    closed: Mutex<HashSet<String>>,
    /// The list has changed in a way that can wait for the next tick.
    is_list_stale: AtomicBool,
    poller: OnceLock<()>,
}

impl Shells {
    fn get(&self, id: &str) -> Option<Arc<Shell>> {
        self.by_id.lock().unwrap().get(id).cloned()
    }

    fn all(&self) -> Vec<Arc<Shell>> {
        self.by_id.lock().unwrap().values().cloned().collect()
    }

    /// What the list says of a shell changes often (its title, what runs).
    pub(crate) fn list_is_stale(&self) {
        self.is_list_stale.store(true, Ordering::Relaxed);
    }
}

/// Tells who follows the list of shells that it isn't what it was.
pub(crate) fn changed(state: &AppState) {
    state.topics.start_over::<TerminalsTopic>("");
}

fn now() -> i64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH);
    since.map_or(0, |since| since.as_secs() as i64)
}

/// What the shell with this id shows, as plain text, and how it is, for an
/// agent that was given its mention (`tab_mentions`). `None`: it was closed.
pub(crate) fn shown(state: &AppState, id: &str) -> Option<(String, String)> {
    if let Some(shell) = state.terminals.get(id) {
        let mut run = shell.run.lock().unwrap();
        let info = run.info();
        let status = match info.program {
            Some(program) => format!("{}, running `{program}`", run.describe_status()),
            None => run.describe_status(),
        };
        let text = run.screen.as_mut().map(|screen| screen.text());
        return Some((status, text.unwrap_or_default()));
    }
    // Not started again since AI Leash did: what was saved of it.
    let saved = db::load_terminal(&state.db, id)?;
    let mut screen = Screen::new(run::SIZE, scrollback(state));
    screen.feed(&saved.scrollback);
    Some(("not running".into(), screen.text()))
}

/// What runs, or ran, in the terminal with this id.
pub(crate) fn find(state: &AppState, id: &str) -> Option<RunHandle> {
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

/// `viewer`: the client it's sized for.
fn resize(state: &AppState, id: &str, size: (u16, u16), viewer: Option<String>) -> Answer<()> {
    let (run, pty_id) = pty_of(state, id)?;
    pty::resize(state, &pty_id, size)?;
    run::change(state, &run, |run| {
        run.size = size;
        run.sized_by = viewer;
        if let Some(screen) = &mut run.screen {
            screen.resize(size);
        }
    });
    Ok(())
}

/// Starts a shell in `folder`, unless the one that's there still runs.
/// `device`: the phone that asks.
fn start(
    ctx: &AppContext,
    p: StartTerminalParams,
    folder: &Path,
    device: Option<&str>,
) -> Answer<StartTerminalResult> {
    let _starting = ctx.state.terminals.starting.lock().unwrap();
    start_held(ctx, p, folder, device)
}

/// `start`, for who holds `starting`.
fn start_held(
    ctx: &AppContext,
    p: StartTerminalParams,
    folder: &Path,
    device: Option<&str>,
) -> Answer<StartTerminalResult> {
    let state = &ctx.state;
    let size = read_size(p.cols, p.rows)?;
    let id = p.terminal_id;
    if id.is_empty() {
        return Err(HostError::invalid_params("A terminal needs an id."));
    }
    if state.terminals.closed.lock().unwrap().contains(&id) {
        return Err(HostError::not_found("That terminal was closed."));
    }
    match state.terminals.get(&id) {
        Some(shell) if shell.run.lock().unwrap().is_running() => {
            resize(state, &id, size, p.viewer)?;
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

    // What's there says more than what's saved of it.
    if let Some(shell) = state.terminals.get(&id) {
        save(state, &shell);
    }
    let saved = db::load_terminal(&state.db, &id);
    let is_new = saved.is_none();
    let mut screen = Screen::new(size, scrollback(state));
    let (mut title, mut name, mut number) = (None, None, None);
    if let Some(saved) = saved {
        (title, name, number) = (saved.title, saved.name, saved.number);
        if !saved.scrollback.is_empty() {
            screen.feed(&saved.scrollback);
            screen.feed(divider(saved.ended_at).as_bytes());
        }
    }
    db::start_terminal(&state.db, &id, p.thread_id.as_deref());
    let place = folder.to_string_lossy();
    let number = number.unwrap_or_else(|| db::free_terminal_number(&state.db, &place, &id));
    db::place_terminal(&state.db, &id, &place, number, device);
    let mut run = Run::with_label(id.clone(), now(), "process");
    (run.title, run.name, run.number) = (title, name, Some(number));
    (run.size, run.sized_by) = (size, p.viewer);
    run.screen = Some(Box::new(screen));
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
    // One that exited runs again: the thread it was in stays.
    let thread_id = p.thread_id.clone().or_else(|| {
        let shell = state.terminals.get(&id)?;
        let thread_id = shell.thread_id.lock().unwrap().clone();
        thread_id
    });
    let shell = Shell {
        thread_id: Mutex::new(thread_id),
        folder: folder.into(),
        run,
        saved: AtomicU64::new(0),
    };
    let mut shells = state.terminals.by_id.lock().unwrap();
    shells.insert(id.clone(), Arc::new(shell));
    drop(shells);
    if let Some(thread_id) = &p.thread_id {
        go_with_thread(state, &id, thread_id)?;
    }
    // Whoever followed the shell before it goes on with this one.
    state.topics.start_over::<TerminalTopic>(&id);
    changed(state);
    ensure_poller(ctx);
    if let Some(input) = p.input.filter(|_| is_new) {
        pty::write(state, &pty_id, input.as_bytes())?;
    }
    Ok(StartTerminalResult { is_resumed: false })
}

/// The line under what a shell showed before it was started again.
fn divider(ended_at: i64) -> String {
    let when = chrono::DateTime::from_timestamp(ended_at, 0).unwrap_or_default();
    let when = when.with_timezone(&chrono::Local).format("%b %-d, %H:%M");
    format!("\x1b[0m\r\n\x1b[2m— restored from {when}; previous session ended —\x1b[0m\r\n")
}

/// Saves what a shell shows, if it said anything since that was last done.
fn save(state: &AppState, shell: &Shell) {
    let mut run = shell.run.lock().unwrap();
    let said = run.output.end();
    if said == shell.saved.load(Ordering::Relaxed) {
        return;
    }
    let id = run.id.clone();
    if let Some(screen) = &mut run.screen {
        db::save_terminal_output(&state.db, &id, screen.lines().as_bytes());
        shell.saved.store(said, Ordering::Relaxed);
    }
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
    // Not one that another shell took the place of.
    if let Some(shell) = state.terminals.get(&id) {
        if Arc::ptr_eq(&shell.run, run) {
            save(state, &shell);
        }
    }
    changed(state);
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
    let was_saved = db::delete_terminal(&state.db, id);
    if shell.is_none() && !was_saved {
        return;
    }
    state
        .terminals
        .closed
        .lock()
        .unwrap()
        .insert(id.to_string());
    if let Some(shell) = shell {
        let pty_id = shell.run.lock().unwrap().pty_id.clone();
        pty::kill(state, &pty_id);
        // Whoever still follows it hears that it's gone.
        state.topics.start_over::<TerminalTopic>(id);
    }
    changed(state);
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
        save(state, &shell);
        let run = shell.run.lock().unwrap();
        if run.is_running() {
            db::end_terminal(&state.db, &run.id);
        }
    }
}

/// How many lines the computer's terminals go back (Settings > Terminal).
fn scrollback(state: &AppState) -> usize {
    let preferences = state.device_preferences.lock().unwrap();
    preferences.terminal_scrollback_lines as usize
}

/// `screen` without its first lines, so that it takes `most` bytes of a
/// message.
fn cut_to(screen: &mut String, most: usize) {
    if cost(most, screen) <= most {
        return;
    }
    let mut left = most;
    let lines = screen.split_inclusive('\n').rev();
    let fits = lines.take_while(|line| {
        let is_room = size(line) <= left;
        left = left.saturating_sub(size(line));
        is_room
    });
    let kept: usize = fits.map(str::len).sum();
    screen.drain(..screen.len() - kept);
}

/// The shells, of the checkout in `folder` if one is said.
fn list(state: &AppState, folder: Option<&Path>) -> Vec<TerminalEntry> {
    let same = |a: &Path, b: &Path| {
        let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.into());
        real(a) == real(b)
    };
    let phones: HashMap<String, String> = db::list_phones(&state.db)
        .unwrap_or_default()
        .into_iter()
        .map(|phone| (phone.id, phone.name))
        .collect();
    let mut terminals = Vec::new();
    for row in db::list_terminals(&state.db) {
        let shell = state.terminals.get(&row.id);
        if let Some(folder) = folder {
            let in_folder = shell
                .as_ref()
                .map(|shell| shell.folder.clone())
                .or_else(|| row.folder.as_ref().map(PathBuf::from))
                // One from before shells had a folder.
                .or_else(|| {
                    let checkout = CheckoutRef {
                        thread_id: Some(row.thread_id.clone()?),
                        ..Default::default()
                    };
                    Some(checkouts::resolve(state, &checkout).ok()?.cwd)
                });
            if !in_folder.is_some_and(|it| same(&it, folder)) {
                continue;
            }
        }
        let info = shell.map(|shell| shell.run.lock().unwrap().info());
        let opened_on = row.device_id.map(|id| {
            let name = phones.get(&id).cloned();
            name.unwrap_or_else(|| "An unpaired phone".into())
        });
        let mut entry = TerminalEntry {
            terminal_id: row.id,
            thread_id: row.thread_id,
            opened_on,
            // Saved by an AI Leash that ran before this one.
            status: ai_leash_protocol::terminals::RunStatus::Exited,
            name: row.name,
            number: row.number,
            title: row.title,
            osc: None,
            is_busy: false,
            program: None,
            cwd: None,
        };
        if let Some(info) = info {
            entry.status = info.status;
            (entry.osc, entry.is_busy) = (info.osc, info.is_busy);
            (entry.program, entry.cwd) = (info.program, info.cwd);
        }
        terminals.push(entry);
    }
    terminals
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
    fn stream(p: &FollowTerminalParams) -> String {
        p.terminal_id.clone()
    }

    async fn state(
        ctx: &AppContext,
        caller: &Caller,
        p: &FollowTerminalParams,
    ) -> Answer<TerminalState> {
        let (state, most, p) = (ctx.state.clone(), caller.max_bytes(), p.clone());
        blocking(move || {
            let run = find(&state, &p.terminal_id).ok_or_else(gone)?;
            let mut run = run.lock().unwrap();
            let info = run.info();
            // All a client lacks of a shell may be what it said since.
            let held = p
                .have
                .filter(|have| have.run_id == info.run_id && run.output.holds(have.offset));
            let (screen, output) = match (held, run.screen.is_some()) {
                (Some(have), true) => (None, run.output_since(Some(have.offset))),
                (_, true) => {
                    let mut screen = run
                        .screen
                        .as_mut()
                        .map_or_else(String::new, |s| s.snapshot());
                    cut_to(&mut screen, most);
                    let offset = run.output.end();
                    let data = Vec::new();
                    (Some(screen), TerminalOutput { offset, data })
                }
                (_, false) => (None, run.output_since(None)),
            };
            Ok(TerminalState {
                info,
                earlier: None,
                output,
                screen,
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

impl Follow for TerminalsTopic {
    /// One for all, each told what it asked for anew (`changed`).
    fn stream(_: &TerminalsParams) -> String {
        String::new()
    }

    async fn state(ctx: &AppContext, _: &Caller, p: &TerminalsParams) -> Answer<TerminalList> {
        let (ctx, checkout) = (ctx.clone(), p.checkout.clone());
        // Also for what was saved by an AI Leash that ran before.
        ensure_poller(&ctx);
        blocking(move || {
            let folder = checkout
                .map(|checkout| checkouts::resolve(&ctx.state, &checkout))
                .transpose()?
                .map(|checkout| checkout.cwd);
            let terminals = list(&ctx.state, folder.as_deref());
            Ok(TerminalList { terminals })
        })
        .await
    }
}

impl Handle for TerminalsStart {
    async fn handle(
        ctx: &AppContext,
        caller: &Caller,
        p: StartTerminalParams,
    ) -> Answer<StartTerminalResult> {
        let ctx = ctx.clone();
        let device = match caller {
            Caller::Window => None,
            Caller::Phone { id, .. } => Some(id.clone()),
        };
        blocking(move || {
            let folder = checkouts::resolve(&ctx.state, &p.checkout)?.cwd;
            start(&ctx, p, &folder, device.as_deref())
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
            let size = read_size(p.cols, p.rows)?;
            resize(&state, &p.terminal_id, size, p.viewer)?;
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
            state.terminals.list_is_stale();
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

impl Handle for TerminalsSetName {
    async fn handle(ctx: &AppContext, _: &Caller, p: SetTerminalNameParams) -> Answer<Empty> {
        let state = ctx.state.clone();
        blocking(move || {
            let name = p.name.map(|name| name.trim().to_string());
            let name = name.filter(|name| !name.is_empty());
            if !db::set_terminal_name(&state.db, &p.terminal_id, name.as_deref()) {
                return Err(gone());
            }
            if let Some(shell) = state.terminals.get(&p.terminal_id) {
                run::change(&state, &shell.run, |run| run.name = name);
            }
            changed(&state);
            Ok(Empty {})
        })
        .await
    }
}

/// The host keeps what a shell shows itself.
impl Handle for TerminalsSaveScreen {
    async fn handle(_: &AppContext, _: &Caller, _: SaveScreenParams) -> Answer<Empty> {
        Ok(Empty {})
    }
}

/// A shell is kept until it's closed, whoever's tabs it's in.
impl Handle for TerminalsKeep {
    async fn handle(_: &AppContext, _: &Caller, _: KeepTerminalsParams) -> Answer<Empty> {
        Ok(Empty {})
    }
}

fn ensure_poller(ctx: &AppContext) {
    ctx.state.terminals.poller.get_or_init(|| {
        let state = ctx.state.downgrade();
        std::thread::spawn(move || {
            // Without it (it couldn't start) whether something runs is still
            // known; only the program and cwd are missing.
            let mut sys = System::new().ok();
            for tick in (1..=SAVE_EVERY).cycle() {
                std::thread::sleep(TICK);
                let Some(state) = state.upgrade() else {
                    return;
                };
                let lines = scrollback(&state);
                for shell in state.terminals.all() {
                    poll(&state, &shell.run, sys.as_mut());
                    if let Some(screen) = &mut shell.run.lock().unwrap().screen {
                        screen.set_scrollback(lines);
                    }
                    if tick == SAVE_EVERY {
                        save(&state, &shell);
                    }
                }
                if state.terminals.is_list_stale.swap(false, Ordering::Relaxed) {
                    changed(&state);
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
        let is_news = run.lock().unwrap().activity != activity;
        if is_news {
            run::change(state, run, |run| run.activity = activity);
            state.terminals.list_is_stale();
        }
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
    fn a_screen_is_cut_to_its_last_lines() {
        let mut screen = String::from("one\r\ntwo\r\nthree");
        cut_to(&mut screen, usize::MAX);
        assert_eq!(screen, "one\r\ntwo\r\nthree");
        cut_to(&mut screen, size(&"three") + size(&"two\r\n"));
        assert_eq!(screen, "two\r\nthree");
        cut_to(&mut screen, 0);
        assert_eq!(screen, "");
    }

    /// What `following` is told a terminal says, until that has `wanted` in it.
    #[cfg(unix)]
    async fn hear(following: &mut Following, wanted: &str) -> String {
        let mut heard = Vec::new();
        loop {
            let (state, events) = following.next().await;
            if let Some(screen) = state["screen"].as_str() {
                heard.extend_from_slice(screen.as_bytes());
            }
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

        // It exits, and is started anew below what it showed.
        let exit = json!({ "terminalId": "t1", "text": "exit 3\r" });
        ask(&t.ctx, by, "terminals.write", exit.clone())
            .await
            .unwrap();
        let ended = following.until(|e| e["info"]["status"] == "exited").await;
        assert_eq!(ended["info"]["exitCode"], 3);
        assert!(ask(&t.ctx, by, "terminals.write", exit).await.is_err());
        ask(&t.ctx, by, "terminals.start", start.clone())
            .await
            .unwrap();
        let anew = loop {
            let (state, _) = following.next().await;
            if !state.is_null() {
                break state;
            }
        };
        let screen = anew["screen"].as_str().unwrap();
        let (before, after) = screen.split_once("— restored from ").unwrap();
        assert!(before.contains("a42"), "{screen:?}");
        assert!(after.contains("previous session ended"), "{screen:?}");
        assert_eq!(anew["info"]["title"], "Mine");
        assert_eq!(anew["info"]["status"], "running");

        // What a window still says of screens changes nothing.
        let none = json!({ "terminalIds": [] });
        ask(&t.ctx, by, "terminals.keep", none).await.unwrap();
        let screen = json!({ "terminalId": "t1", "text": "other" });
        ask(&t.ctx, by, "terminals.save_screen", screen)
            .await
            .unwrap();
        assert!(db::load_terminal(t.ctx.db(), "t1").is_some());
        ask(&t.ctx, by, "terminals.close", terminal).await.unwrap();
        assert!(db::load_terminal(t.ctx.db(), "t1").is_none());
        assert!(find(&t.ctx.state, "t1").is_none());
        assert!(t.ctx.state.ptys.lock().unwrap().is_empty());
        // One who hadn't heard yet doesn't bring it back.
        let refused = ask(&t.ctx, by, "terminals.start", start).await;
        assert_eq!(refused.unwrap_err().code, ErrorCode::NotFound);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn every_device_sees_a_checkout_s_shells() {
        let t = test_context();
        let (root, other) = (temp_repo(), temp_repo());
        let project = db::ensure_project(t.ctx.db(), root.to_str().unwrap());
        let elsewhere = db::ensure_project(t.ctx.db(), other.to_str().unwrap());
        let by = &Caller::Window;
        let phone = phone(Access::ReadWrite);
        let Caller::Phone { id: phone_id, .. } = &phone else {
            panic!("not a phone");
        };
        db::save_phone(t.ctx.db(), phone_id, "Pixel", "hash").unwrap();
        let params = |id: &str, project: &str, viewer: &str| {
            json!({
                "terminalId": id, "checkout": { "projectId": project }, "cols": 90, "rows": 20,
                "viewer": viewer,
            })
        };
        let start = |caller: &Caller, params: Value| {
            let (ctx, caller) = (t.ctx.clone(), caller.clone());
            async move { ask(&ctx, &caller, "terminals.start", params).await.unwrap() }
        };
        let here = json!({ "checkout": { "projectId": project } });
        let mut listed = follow(&t.ctx, phone.clone(), "terminals", here);
        let listing = |state: &Value| state["terminals"].as_array().cloned().unwrap_or_default();
        assert!(listing(&listed.next().await.0).is_empty());

        start(by, params("t1", &project, "desk")).await;
        start(&phone, params("t2", &project, "pocket")).await;
        start(by, params("t3", &elsewhere, "desk")).await;
        let entries = loop {
            let entries = listing(&listed.next().await.0);
            if entries.len() == 2 {
                break entries;
            }
        };
        let of = |e: &Value| {
            (
                e["terminalId"].clone(),
                e["number"].clone(),
                e["openedOn"].clone(),
            )
        };
        assert_eq!(of(&entries[0]), (json!("t1"), json!(1), Value::Null));
        assert_eq!(of(&entries[1]), (json!("t2"), json!(2), json!("Pixel")));

        // The size is that of whoever typed in it or opened it last.
        let terminal = json!({ "terminalId": "t1" });
        let mut following = follow(&t.ctx, phone.clone(), "terminal", terminal.clone());
        let (state, _) = following.next().await;
        assert_eq!(state["info"]["sizedBy"], "desk");
        let size = json!({ "terminalId": "t1", "cols": 40, "rows": 30, "viewer": "pocket" });
        ask(&t.ctx, &phone, "terminals.resize", size).await.unwrap();
        let sized = |e: &Value| e["info"]["cols"] == 40 && e["info"]["sizedBy"] == "pocket";
        following.until(sized).await;

        // A name shows everywhere, until it's taken back.
        let name = json!({ "terminalId": "t1", "name": "  Server " });
        ask(&t.ctx, &phone, "terminals.set_name", name)
            .await
            .unwrap();
        following.until(|e| e["info"]["name"] == "Server").await;
        while listing(&listed.next().await.0)[0]["name"] != "Server" {}
        ask(&t.ctx, by, "terminals.set_name", terminal.clone())
            .await
            .unwrap();
        while !listing(&listed.next().await.0)[0]["name"].is_null() {}

        // What a client has isn't sent again, unless it's gone.
        let type_in = json!({ "terminalId": "t1", "text": "echo b$((40 + 2))\r" });
        ask(&t.ctx, by, "terminals.write", type_in).await.unwrap();
        hear(&mut following, "b42").await;
        let (run_id, end) = {
            let run = find(&t.ctx.state, "t1").unwrap();
            let run = run.lock().unwrap();
            (run.info().run_id, run.output.end())
        };
        for (offset, has_screen) in [(end, false), (end + 1000, true)] {
            let have = json!({ "terminalId": "t1", "have": { "runId": run_id, "offset": offset } });
            let (state, _) = follow(&t.ctx, phone.clone(), "terminal", have).next().await;
            assert_eq!(state["screen"].is_string(), has_screen, "{state}");
        }

        // An AI Leash started anew lists what it saved.
        finish_all(&t.ctx.state);
        for id in ["t1", "t2", "t3"] {
            let shell = t.ctx.state.terminals.by_id.lock().unwrap().remove(id);
            let pty_id = shell.unwrap().run.lock().unwrap().pty_id.clone();
            pty::kill(&t.ctx.state, &pty_id);
        }
        let entries = list(&t.ctx.state, Some(&root));
        assert_eq!(entries.len(), 2);
        assert_eq!(
            entries[0].status,
            ai_leash_protocol::terminals::RunStatus::Exited
        );
        assert_eq!(list(&t.ctx.state, None).len(), 3);
        let saved = db::load_terminal(t.ctx.db(), "t1").unwrap().scrollback;
        assert!(String::from_utf8_lossy(&saved).contains("b42"));
        for id in ["t1", "t2", "t3"] {
            close(&t.ctx.state, id);
        }
        assert!(list(&t.ctx.state, None).is_empty());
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

    #[cfg(unix)]
    fn shell(terminal_id: &str, thread_id: Option<&str>) -> StartTerminalParams {
        StartTerminalParams {
            terminal_id: terminal_id.into(),
            thread_id: thread_id.map(Into::into),
            checkout: Default::default(),
            cols: 80,
            rows: 24,
            input: None,
            viewer: None,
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
        type Close = fn(&AppState, &str);
        let ways: [(&str, Close); 2] = [("t1", close), ("t2", |s, _| close_of_thread(s, "th"))];
        for (id, close) in ways {
            let starting = state.terminals.starting.lock().unwrap();
            let closing = std::thread::spawn({
                let state = state.clone();
                move || close(&state, id)
            });
            std::thread::sleep(Duration::from_millis(100));
            let started = start_held(&t.ctx, shell(id, Some("th")), &std::env::temp_dir(), None);
            started.unwrap();
            assert!(find(state, id).is_some());
            drop(starting);
            closing.join().unwrap();
            assert!(is_nothing_left(state, id));
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_shell_goes_with_the_thread_it_was_given_last() {
        let t = test_context();
        let state = &t.ctx.state;
        let start = |p| start(&t.ctx, p, &std::env::temp_dir(), None);
        start(shell("t1", None)).unwrap();
        close_of_thread(state, "th");
        assert!(find(state, "t1").is_some());
        // Its thread is made, and the window was loaded anew.
        assert!(start(shell("t1", Some("th"))).unwrap().is_resumed);
        close_of_thread(state, "th");
        assert!(is_nothing_left(state, "t1"));

        // Asked for when its thread is gone already, by one who didn't hear.
        start(shell("t2", None)).unwrap();
        db::mark_deleted(&state.db, "th");
        for id in ["t2", "t3"] {
            let refused = start(shell(id, Some("th"))).unwrap_err();
            assert_eq!(refused.code, ErrorCode::NotFound);
            assert!(is_nothing_left(state, id));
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
            viewer: None,
        };
        assert!(start(&t.ctx, params, &std::env::temp_dir(), None).is_err());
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
