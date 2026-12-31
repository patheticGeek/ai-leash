//! The terminal tools: `shell` (a command run to completion, or with
//! `background: true` started in a background terminal and left running)
//! and the companions that drive a background terminal — `read_terminal`,
//! `write_terminal`, `stop_terminal`, `list_terminals`. Native agents call
//! them directly; ACP agents get the same tools over the MCP bridge, so
//! their long-running commands show above the composer too
//! (`bg_terminals.rs` holds the terminals themselves). When a background
//! command ends on its own, its thread is told with a new turn
//! (`watch_exit`), so the agent never has to poll.
//!
//! A terminal the user mentioned to a thread (`@terminal:`, `tab_mentions`),
//! the user's own shells included, can be read with `read_terminal` there, and
//! only read.

use super::wait_for_text::Wait;
use super::{request_permission, shell_tools, MAX_TOOL_OUTPUT};
use crate::app_context::AppContext;
use crate::backend::{Backend, BackgroundResult};
use crate::bg_terminals::{self, BgTerminal, Origin};
use crate::pty::PtyCommand;
use crate::run::{Run, RunHandle};
use crate::state::AppState;
use crate::tab_mentions;
use crate::thread_context::BackendKind;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

/// The names of every terminal tool.
pub(crate) const TERMINAL_TOOLS: &[&str] = &[
    "shell",
    "read_terminal",
    "write_terminal",
    "stop_terminal",
    "list_terminals",
];

/// A foreground `shell` call's time limit, unless it asks for another.
pub(crate) const DEFAULT_TIMEOUT_SECS: u64 = 120;
pub(crate) const MAX_TIMEOUT_SECS: u64 = 600;
/// How much of a finished command's output its exit notice carries.
const EXIT_NOTICE_OUTPUT: usize = 4_000;

/// `caller` is `execute_tool`'s: an ACP agent's call is approved without
/// our prompt (`permissions::needs_prompt`).
#[allow(clippy::too_many_arguments)]
pub(crate) async fn execute(
    ctx: &AppContext,
    caller: BackendKind,
    thread_id: &str,
    own_id: &str,
    root: &Path,
    backend: &Arc<dyn Backend>,
    name: &str,
    args: &Value,
) -> Result<String, String> {
    let state = &ctx.state;
    match name {
        "shell" => shell(ctx, caller, thread_id, root, backend, args).await,
        "read_terminal" => read_terminal(state, thread_id, own_id, args).await,
        "write_terminal" => write_terminal(ctx, caller, thread_id, args).await,
        "stop_terminal" => stop_terminal(ctx, thread_id, args),
        "list_terminals" => Ok(list_terminals(state, thread_id)),
        other => Err(format!("unknown tool `{other}`")),
    }
}

async fn shell(
    ctx: &AppContext,
    caller: BackendKind,
    thread_id: &str,
    root: &Path,
    backend: &Arc<dyn Backend>,
    args: &Value,
) -> Result<String, String> {
    let command = args
        .get("command")
        .and_then(Value::as_str)
        .ok_or("missing `command`")?;
    let background = args
        .get("background")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let approved = request_permission(
        ctx,
        caller,
        thread_id,
        super::PermissionKind::Shell,
        false,
        if background {
            match bg_terminals::clean_title(args.get("title").and_then(Value::as_str)) {
                Some(title) => format!("Run in the background: {title}"),
                None => "Run command in the background".into(),
            }
        } else {
            "Run shell command".into()
        },
        command.into(),
    )
    .await;
    if !approved {
        return Ok("The user denied permission to run this command.".into());
    }
    if !background {
        let timeout = args
            .get("timeout_secs")
            .and_then(Value::as_u64)
            .unwrap_or(DEFAULT_TIMEOUT_SECS)
            .clamp(1, MAX_TIMEOUT_SECS);
        return shell_tools::run_shell(command, root, Duration::from_secs(timeout)).await;
    }
    let term = bg_terminals::start(
        ctx,
        bg_terminals::Spec {
            thread_id: thread_id.to_string(),
            command: PtyCommand::Shell(command.to_string()),
            title: args
                .get("title")
                .and_then(Value::as_str)
                .map(str::to_string),
            cwd: root.to_path_buf(),
            env: Vec::new(),
            origin: Origin::Tool,
            output_byte_limit: None,
        },
    )?;
    watch_exit(ctx, backend, &term);
    Ok(format!(
        "Started background terminal `{id}` running `{command}`. It keeps running after this call; the user sees it above their message box and can stop it. When it ends you'll get a message with its exit status and last output, so don't poll or wait for that: carry on, or end your turn. read_terminal (id \"{id}\") shows its output so far, or waits for a text in it (`wait_for_text`, e.g. that a server is ready), write_terminal sends it input, stop_terminal ends it.",
        id = term.id
    ))
}

/// Once `term` ends, hands its exit status and last output to the thread
/// that started it as a new turn (`Backend::deliver_background_result`),
/// unless that thread stopped it itself or was closed (`BgTerminal::silence`).
/// A sub-agent is a one-shot job that may have finished by then, so its
/// terminals end quietly; it reads them with `read_terminal`.
fn watch_exit(ctx: &AppContext, backend: &Arc<dyn Backend>, term: &Arc<BgTerminal>) {
    let state = &ctx.state;
    if state
        .sub_agent_parents
        .lock()
        .unwrap()
        .contains_key(&term.thread_id)
    {
        return;
    }
    let (task_ctx, backend, term) = (ctx.clone(), backend.clone(), term.clone());
    ctx.spawn(async move {
        term.wait_exit(None).await;
        if term.is_quiet() {
            return;
        }
        backend
            .deliver_background_result(&task_ctx, &term.thread_id, exit_notice(&term))
            .await;
    });
}

/// Follows the status line of a terminal the user stopped, in place of its
/// output: they know why it ended, and its output isn't news.
const USER_STOPPED_NOTE: &str = "The user stopped it on purpose; it didn't crash. Don't look into why it ended or start it again unless they ask.";

fn exit_notice(term: &BgTerminal) -> BackgroundResult {
    let (_, _, mut text) = term.plain_output(None);
    let cut = bg_terminals::keep_tail(&mut text, EXIT_NOTICE_OUTPUT);
    let mut result = header(term);
    if term.is_stopped_by_user() {
        result.push_str(&format!("\n{USER_STOPPED_NOTE}"));
    } else if text.trim().is_empty() {
        result.push_str("\n(no output)");
    } else {
        result.push_str(&format!(
            "\n{}---\n{}",
            if cut {
                "Last part of its output:\n"
            } else {
                ""
            },
            text.trim_end()
        ));
    }
    BackgroundResult {
        tool: "terminal_exited",
        arguments: json!({ "id": term.id, "command": term.command, "title": term.title }),
        header: if term.is_stopped_by_user() {
            format!("[The user stopped background terminal `{}`]", term.id)
        } else {
            format!("[Background terminal `{}` ended]", term.id)
        },
        result,
    }
}

/// A terminal the caller may drive: one it started, or one its sub-agents
/// started.
fn find(state: &AppState, thread_id: &str, args: &Value) -> Result<Arc<BgTerminal>, String> {
    let id = args
        .get("id")
        .and_then(Value::as_str)
        .ok_or("missing `id`")?;
    state
        .bg_terminals
        .get(id)
        .filter(|t| t.thread_id == thread_id || t.owner_id == thread_id)
        .ok_or_else(|| {
            format!("No background terminal `{id}` in this thread; list_terminals shows them.")
        })
}

fn header(term: &BgTerminal) -> String {
    let status = term.describe_status();
    match &term.title {
        Some(title) => format!(
            "Terminal `{}` \"{title}\" (`{}`): {status}",
            term.id, term.command
        ),
        None => format!("Terminal `{}` (`{}`): {status}", term.id, term.command),
    }
}

/// The `id` argument, also when it's given as the whole mention.
fn mentioned_handle(args: &Value) -> Option<&str> {
    let id = args.get("id")?.as_str()?.trim_start_matches('@');
    Some(id.strip_prefix("terminal:").unwrap_or(id))
}

async fn read_terminal(
    state: &AppState,
    thread_id: &str,
    own_id: &str,
    args: &Value,
) -> Result<String, String> {
    let since = args.get("since").and_then(Value::as_u64);
    let wait = Wait::from_args(args)?;
    let waited = async |run: &RunHandle, since| match &wait {
        Some(wait) => wait.on(state, own_id, run, since).await + "\n",
        None => String::new(),
    };
    let missing = match find(state, thread_id, args) {
        Ok(term) => return Ok(waited(&term.run, since).await + &read_text(&term, since)),
        Err(missing) => missing,
    };
    let handle = mentioned_handle(args).ok_or_else(|| missing.clone())?;
    let named = tab_mentions::granted(state, thread_id, handle).ok_or(missing)?;
    let waited = match tab_mentions::run_of(state, thread_id, &named) {
        // A shell is read as its screen, whatever `since` says.
        Some(run) => waited(&run, since.filter(|_| !named.is_shell())).await,
        None => String::new(),
    };
    Ok(waited + &tab_mentions::read(state, thread_id, &named, since)?)
}

/// Why `args` names no terminal the caller may type into or stop.
fn not_its_own(state: &AppState, thread_id: &str, args: &Value, missing: String) -> String {
    let handle = mentioned_handle(args).unwrap_or_default();
    match tab_mentions::granted(state, thread_id, handle) {
        Some(_) => format!(
            "The user mentioned terminal `{handle}` to you: you can read it with read_terminal, \
             but not type into it or stop it."
        ),
        None => missing,
    }
}

/// `read_terminal`'s reply: a status header, then the output from byte
/// offset `since` on as plain text. Over the tool-output cap it keeps the
/// end — the newest lines say whether a server is up or a build failed.
pub(crate) fn read_text(term: &BgTerminal, since: Option<u64>) -> String {
    let (from, end, text) = term.plain_output(since);
    reply(&header(term), from, end, since, text)
}

/// `read_text` of any other run (a mentioned Action's).
pub(crate) fn read_run(header: &str, run: &Run, since: Option<u64>) -> String {
    let end = run.output_end();
    let (from, bytes) = run.output.since(since);
    let from = from.min(end);
    let text = bg_terminals::plain_text(&bytes[..(end - from) as usize]);
    reply(header, from, end, since, text)
}

fn reply(header: &str, from: u64, end: u64, since: Option<u64>, mut text: String) -> String {
    let mut notes = Vec::new();
    if since.is_some_and(|s| s < from) {
        notes.push("older output was already discarded");
    }
    if bg_terminals::keep_tail(&mut text, MAX_TOOL_OUTPUT) {
        notes.push("only the newest part is shown");
    }
    let mut out = format!("{header}\nOutput bytes {from}-{end}");
    if !notes.is_empty() {
        out.push_str(&format!(" ({})", notes.join("; ")));
    }
    out.push_str(&format!(
        ". Call read_terminal with since={end} to read only newer output."
    ));
    if text.trim().is_empty() {
        out.push_str("\n---\n(no new output)");
    } else {
        out.push_str(&format!("\n---\n{text}"));
    }
    out
}

async fn write_terminal(
    ctx: &AppContext,
    caller: BackendKind,
    thread_id: &str,
    args: &Value,
) -> Result<String, String> {
    let state = &ctx.state;
    let term = find(state, thread_id, args)
        .map_err(|missing| not_its_own(state, thread_id, args, missing))?;
    let input = args
        .get("input")
        .and_then(Value::as_str)
        .ok_or("missing `input`")?;
    let approved = request_permission(
        ctx,
        caller,
        thread_id,
        super::PermissionKind::Shell,
        false,
        format!("Type into background terminal `{}`", term.command),
        input.escape_debug().to_string(),
    )
    .await;
    if !approved {
        return Ok("The user denied permission to send this input.".into());
    }
    term.write(state, input)?;
    Ok(format!(
        "Sent {} bytes to terminal `{}`. Read its response with read_terminal.",
        input.len(),
        term.id
    ))
}

fn stop_terminal(ctx: &AppContext, thread_id: &str, args: &Value) -> Result<String, String> {
    let state = &ctx.state;
    let term = find(state, thread_id, args)
        .map_err(|missing| not_its_own(state, thread_id, args, missing))?;
    // The agent asked for this; it needn't be told the command ended.
    term.silence();
    if bg_terminals::stop(ctx, &term) {
        Ok(format!(
            "Stopped terminal `{}`. Its output stays readable with read_terminal.",
            term.id
        ))
    } else {
        Ok(format!("{}; nothing to stop.", header(&term)))
    }
}

fn list_terminals(state: &AppState, thread_id: &str) -> String {
    let app_state: &AppState = state;
    let owner = app_state
        .sub_agent_parents
        .lock()
        .unwrap()
        .get(thread_id)
        .cloned()
        .unwrap_or_else(|| thread_id.to_string());
    let own: Vec<Arc<BgTerminal>> = app_state
        .bg_terminals
        .for_owner(&owner)
        .into_iter()
        .filter(|t| t.thread_id == thread_id || t.owner_id == thread_id)
        .collect();
    let mut out = if own.is_empty() {
        "No background terminals in this thread. Start one with shell and background: true."
            .to_string()
    } else {
        let lines: Vec<String> = own.iter().map(|t| format!("- {}", header(t))).collect();
        lines.join("\n")
    };
    let is_own = |handle: &str| own.iter().any(|t| t.id == handle);
    let mentioned: Vec<String> = tab_mentions::terminals_of(state, thread_id)
        .iter()
        .filter(|m| !is_own(&m.handle))
        .map(|m| format!("- Terminal `{}` \"{}\"", m.handle, m.title))
        .collect();
    if !mentioned.is_empty() {
        out.push_str("\n\nMentioned by the user (read with read_terminal):\n");
        out.push_str(&mentioned.join("\n"));
    }
    out
}

/// The definitions of every terminal tool, shared by the native tool list
/// (`schema.rs`) and the MCP bridge (`mcp_bridge::client`).
pub(crate) fn terminal_defs() -> Vec<Value> {
    vec![
        json!({
            "name": "shell",
            "description": format!("Run a shell command in the project root. Requires user approval. By default it runs to completion and returns its combined stdout/stderr and exit code (time limit `timeout_secs`, default {DEFAULT_TIMEOUT_SECS}, max {MAX_TIMEOUT_SECS}; it's killed if it runs over). With `background: true` it starts in a background terminal the user sees above their message box and returns its id at once: use that for anything that keeps running or takes a while (dev server, watcher, `--watch` build, a long test suite); give it a short `title` the user sees instead of the command. When it ends you get a message with its exit status and last output, so don't poll it; if you need something it prints first, such as that a server is ready, use read_terminal's `wait_for_text`, not `sleep`. Prefer this over your own shell's background mode so the user can see and stop what you run."),
            "parameters": {
                "type": "object",
                "properties": {
                    "command": { "type": "string", "description": "The shell command to execute" },
                    "background": { "type": "boolean", "description": "Start it in a background terminal and return its id immediately instead of waiting for it to finish" },
                    "title": { "type": "string", "description": "Background only: a short name for it, shown to the user instead of the full command (e.g. \"Dev server\", \"Unit tests\")" },
                    "timeout_secs": { "type": "integer", "description": format!("Foreground only: seconds to wait before killing it (default {DEFAULT_TIMEOUT_SECS}, max {MAX_TIMEOUT_SECS})") }
                },
                "required": ["command"]
            }
        }),
        Wait::add_to(json!({
            "name": "read_terminal",
            "description": "Read a background terminal's status (running, stopped, stopped by the user, or exited with its exit code) and its output as plain text. It also reads a terminal the user mentioned to you as @terminal:<handle> (one of their own shells: its screen and scrollback as they are now; an Action's output; another background terminal), by that handle. The header gives byte offsets: pass `since` from a previous read to get only newer output. You don't need it to learn that a command ended: that arrives as a message.",
            "parameters": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "The terminal's id, from shell or list_terminals, or a mentioned terminal's handle" },
                    "since": { "type": "integer", "description": "Optional byte offset from a previous read_terminal's header; returns only output after it" }
                },
                "required": ["id"]
            }
        })),
        json!({
            "name": "write_terminal",
            "description": "Type input into a running background terminal, e.g. an answer to a prompt or a key for a watcher. Include \"\\n\" to press Enter; \"\\u0003\" is Ctrl+C. Requires user approval.",
            "parameters": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "The terminal's id" },
                    "input": { "type": "string", "description": "The text to send" }
                },
                "required": ["id", "input"]
            }
        }),
        json!({
            "name": "stop_terminal",
            "description": "Stop a background terminal's command. Its output stays readable with read_terminal.",
            "parameters": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "The terminal's id" }
                },
                "required": ["id"]
            }
        }),
        json!({
            "name": "list_terminals",
            "description": "List this thread's background terminals: each one's id, command and status.",
            "parameters": { "type": "object", "properties": {}, "required": [] }
        }),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exit_notice_carries_status_and_last_output() {
        let t = crate::bg_terminals::tests::term("ab12", "thread", 0, None);
        t.run.lock().unwrap().output.append(b"tests failed\r\n");
        t.run.lock().unwrap().finish(Some(1), 5);
        let notice = exit_notice(&t);
        assert_eq!(notice.tool, "terminal_exited");
        assert_eq!(notice.arguments["id"], "ab12");
        assert!(notice.header.contains("`ab12` ended"));
        assert!(notice.result.starts_with("Terminal `ab12` (`true`): "));
        assert!(
            notice.result.ends_with("---\ntests failed"),
            "{}",
            notice.result
        );
    }

    #[test]
    fn exit_notice_says_the_user_stopped_it() {
        let t = crate::bg_terminals::tests::user_stopped("ab12");
        t.run.lock().unwrap().output.append(b"serving on :1420\r\n");
        let notice = exit_notice(&t);
        assert!(notice.header.contains("The user stopped"));
        assert!(notice
            .result
            .starts_with("Terminal `ab12` (`true`): stopped by the user\n"));
        assert!(
            notice.result.ends_with(USER_STOPPED_NOTE),
            "{}",
            notice.result
        );
        assert!(!notice.result.contains("137"), "{}", notice.result);
        assert!(!notice.result.contains("serving"), "{}", notice.result);
        assert!(read_text(&t, None).contains("stopped by the user"));
    }

    #[test]
    fn exit_notice_doesnt_blame_the_user_for_other_stops() {
        let t = crate::bg_terminals::tests::term("ab12", "thread", 0, None);
        t.run.lock().unwrap().mark_stopped(5);
        t.run.lock().unwrap().finish_stopped(Some(137));
        let notice = exit_notice(&t);
        assert!(!notice.header.contains("user"));
        assert!(!notice.result.contains("user"), "{}", notice.result);
    }

    #[tokio::test]
    async fn read_terminal_waits_for_text_and_then_reads() {
        let ctx = crate::app_context::tests::test_context();
        let state = &ctx.ctx.state;
        let t = crate::bg_terminals::tests::term("ab12", "thread", 0, None);
        state.bg_terminals.add(t.clone());
        let args = json!({ "id": "ab12", "wait_for_text": "serving" });
        let serve = async {
            tokio::time::sleep(Duration::from_millis(80)).await;
            crate::run::say(state, &t.run, b"serving on :1420\r\n");
        };
        let (read, ()) = tokio::join!(read_terminal(state, "thread", "thread", &args), serve);
        let read = read.unwrap();
        assert!(read.starts_with("`serving` is in the output.\nTerminal `ab12` (`true`): running"));
        assert!(read.ends_with("---\nserving on :1420\n"), "{read}");
        // As ever without it.
        let args = json!({ "id": "ab12" });
        let read = read_terminal(state, "thread", "thread", &args).await;
        assert!(read.unwrap().starts_with("Terminal `ab12`"));
    }

    #[test]
    fn defs_cover_every_terminal_tool() {
        let names: Vec<String> = terminal_defs()
            .iter()
            .map(|d| d["name"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(names, TERMINAL_TOOLS);
    }

    #[test]
    fn shell_def_steers_to_background_for_long_commands() {
        let shell = &terminal_defs()[0];
        let text = shell["description"].as_str().unwrap();
        assert!(text.contains("background: true"));
        assert!(text.contains("above their message box"));
        assert!(text.contains("don't poll it"));
        assert!(text.contains("`wait_for_text`, not `sleep`"));
        let read = &terminal_defs()[1]["parameters"]["properties"];
        assert!(read["wait_for_text"].is_object() && read["timeout_secs"].is_object());
        assert!(shell["parameters"]["properties"]["background"].is_object());
        assert!(shell["parameters"]["properties"]["title"].is_object());
        assert!(text.contains("short `title`"));
    }

    #[test]
    fn a_titled_terminal_names_its_title_in_its_header() {
        let t = crate::bg_terminals::tests::term_titled("cd34", Some("Unit tests"));
        assert!(header(&t).starts_with("Terminal `cd34` \"Unit tests\" (`true`): "));
        assert_eq!(exit_notice(&t).arguments["title"], "Unit tests");
    }
}
