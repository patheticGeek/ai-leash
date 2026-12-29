pub(crate) mod action_tools;
pub(crate) mod attach_project;
pub(crate) mod board_tools;
pub(crate) mod browser_tools;
pub(crate) mod cleanup;
pub(crate) mod edit_files;
pub(crate) mod explore;
mod fs_tools;
pub(crate) mod guidance;
pub(crate) mod guides;
pub(crate) mod main_thread;
pub(crate) mod memory_tools;
pub(crate) mod open_file;
pub mod permissions;
mod schema;
pub mod shell_tools;
pub mod sub_agent_tools;
pub(crate) mod switch_worktree;
pub(crate) mod terminal_tools;
pub(crate) mod thread_info;
mod wait_for_text;

use crate::app_context::AppContext;
use crate::backend::Backend;
use crate::commands;
use crate::thread_context::BackendKind;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use similar::{ChangeTag, TextDiff};
use std::sync::Arc;

pub(crate) use permissions::{
    level_of, map_level, request_permission, request_permission_with_reason, set_level,
    PermissionAnswer, PermissionKind, PermissionLevel,
};
pub use schema::tool_definitions;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct ToolCall {
    #[serde(default)]
    pub id: Option<String>,
    pub function: ToolCallFunction,
    /// An ACP call's tool kind (`ToolCallEvent::kind`), kept so a reload
    /// shows the same row. Never sent to a provider (`provider::wire`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// An ACP call's `locations`, likewise.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub locations: Vec<String>,
    /// What the call changed, as a git patch (`edit_files`). Never sent to a
    /// provider either.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diff: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct ToolCallFunction {
    pub name: String,
    #[serde(default)]
    pub arguments: Value,
}

/// What a tool gives back to the agent that called it.
#[derive(Debug, Default)]
pub struct ToolOutput {
    pub text: String,
    /// PNG or JPEG files, each whole.
    pub images: Vec<Vec<u8>>,
    /// What it changed, as a git patch: for the user, not the agent.
    pub diff: Option<String>,
}

impl<T: Into<String>> From<T> for ToolOutput {
    fn from(text: T) -> Self {
        Self {
            text: text.into(),
            images: Vec::new(),
            diff: None,
        }
    }
}

/// What a tool that needs a project says in a projectless thread (see
/// `ThreadKind::Projectless`), instead of failing on the home directory it
/// runs in. `what` is what it would have worked on: "board", "Actions", …
pub(crate) fn needs_project(what: &str) -> String {
    format!(
        "This thread isn't in a project, so it has no {what}. A projectless thread can be tied to a project with `attach_to_project`; then it gets the project's {what} from the next turn."
    )
}

/// The Actions tools (`action_tools`), which need a project.
pub(crate) const ACTION_TOOLS: &[&str] = &[
    "create_action",
    "run_action",
    "stop_action",
    "list_actions",
    "read_action",
];

/// The file tools an external agent may get (`ThreadContext::file_tools`).
pub(crate) const FILE_TOOLS: &[&str] = &[edit_files::EDIT_FILES, explore::EXPLORE];

pub(crate) const MAX_TOOL_OUTPUT: usize = 20_000;
pub(crate) const DEFAULT_READ_LIMIT: usize = 2000;

pub(crate) fn truncate(mut s: String) -> String {
    if s.len() > MAX_TOOL_OUTPUT {
        s.truncate(MAX_TOOL_OUTPUT);
        s.push_str("\n...[truncated]");
    }
    s
}

/// 1-based line-range windowing shared by `read_file` and `read_sub_agent` —
/// same semantics either way: a trailing `[showing lines A-B of N in
/// <label>; call <retry_hint> with offset=B+1 to continue]` note whenever the
/// returned range doesn't cover the whole thing.
pub(crate) fn paginate_lines(
    content: &str,
    offset: u64,
    limit: usize,
    label: &str,
    retry_hint: &str,
) -> String {
    let total_lines = content.lines().count();
    let offset = offset.max(1) as usize;
    let start_idx = offset - 1;
    if start_idx >= total_lines && total_lines > 0 {
        return format!("{label} has only {total_lines} lines; offset {offset} is beyond the end.");
    }

    let selected: Vec<&str> = content.lines().skip(start_idx).take(limit).collect();
    let end_line = start_idx + selected.len();
    let mut out = selected.join("\n");
    if start_idx > 0 || end_line < total_lines {
        out.push_str(&format!(
            "\n\n[showing lines {offset}-{end_line} of {total_lines} in {label}; call {retry_hint} with offset={} to continue]",
            end_line + 1,
        ));
    }
    out
}

/// Small local models sometimes emit tool-call string arguments where newlines
/// were double-escaped into literal backslash-n instead of real line breaks.
/// If a string has zero real newlines but does contain literal `\n`, that's a
/// reliable enough signal of the mis-escape to safely unescape it.
pub(crate) fn fix_literal_escapes(s: &str) -> String {
    if s.contains('\n') || !s.contains("\\n") {
        return s.to_string();
    }
    s.replace("\\r\\n", "\n")
        .replace("\\n", "\n")
        .replace("\\t", "\t")
}

pub(crate) fn diff_text(old: &str, new: &str) -> String {
    let diff = TextDiff::from_lines(old, new);
    let mut out = String::new();
    for change in diff.iter_all_changes() {
        let prefix = match change.tag() {
            ChangeTag::Delete => "- ",
            ChangeTag::Insert => "+ ",
            ChangeTag::Equal => "  ",
        };
        out.push_str(prefix);
        out.push_str(change.value());
    }
    out
}

/// `caller` says which loop is asking: the native agent loop, or an ACP agent
/// through the MCP bridge (`mcp_bridge::server::dispatch`). An ACP agent's
/// own permission level already gated the call, so `request_permission`
/// approves it without a second prompt.
///
/// `own_id` is the thread whose agent calls it. `thread_id` is the same, but for
/// a native sub-agent: then it's the thread that spawned it, which asks the user
/// and shows the terminals.
#[allow(clippy::too_many_arguments)]
pub async fn execute_tool(
    ctx: &AppContext,
    caller: BackendKind,
    thread_id: &str,
    own_id: &str,
    call_id: Option<&str>,
    backend: &Arc<dyn Backend>,
    name: &str,
    args: &Value,
) -> Result<ToolOutput, String> {
    let state = &ctx.state;
    let root = commands::get_thread_cwd(state, own_id)?;

    // A turn being stopped with its thread mustn't start anything more.
    if crate::db::is_deleted(&state.db, thread_id) {
        return Err("This thread was deleted.".into());
    }

    // Not offered to a sub-agent (`ThreadContext::allows_sub_agents`), but an
    // agent may still call a name it remembers.
    if matches!(
        name,
        "spawn_sub_agent"
            | "message_sub_agent"
            | "list_sub_agents"
            | "read_sub_agent"
            | "list_agent_options"
    ) && crate::db::is_sub_agent(&state.db, own_id)
    {
        return Err("A sub-agent can't spawn or manage sub-agents.".into());
    }

    // A projectless thread runs in the home directory, which has no Actions.
    if ACTION_TOOLS.contains(&name) && !commands::thread_has_project(state, thread_id) {
        return Err(needs_project("Actions"));
    }

    if name == edit_files::EDIT_FILES {
        return edit_files::edit_files(ctx, caller, thread_id, &root, args).await;
    }

    if browser_tools::BROWSER_TOOLS.contains(&name) {
        return browser_tools::execute(ctx, caller, thread_id, name, args).await;
    }

    let text = match name {
        "read_file" => fs_tools::read_file(state, thread_id, &root, args),
        "list_dir" => fs_tools::list_dir(state, thread_id, &root, args),
        "grep" => explore::grep(state, thread_id, own_id, args).await,
        explore::EXPLORE => explore::explore(state, thread_id, own_id, args).await,
        "edit_file" => fs_tools::edit_file(ctx, caller, thread_id, &root, args).await,
        "write_file" => fs_tools::write_file(ctx, caller, thread_id, &root, args).await,
        "update_memory" => memory_tools::update_memory(ctx, caller, thread_id, &root, args).await,
        term if terminal_tools::TERMINAL_TOOLS.contains(&term) => {
            terminal_tools::execute(ctx, caller, thread_id, own_id, &root, backend, term, args)
                .await
        }
        "spawn_sub_agent" => {
            sub_agent_tools::spawn_sub_agent(ctx, thread_id, call_id, backend, args)
        }
        "message_sub_agent" => sub_agent_tools::message_sub_agent(ctx, thread_id, args),
        "list_sub_agents" => sub_agent_tools::list_sub_agents(state, thread_id),
        "read_sub_agent" => sub_agent_tools::read_sub_agent(state, thread_id, args),
        "list_agent_options" => sub_agent_tools::list_agent_options(state, backend.native()).await,
        "load_skill" => memory_tools::load_skill(ctx, thread_id, &root, args),
        "read_guide" => guides::read_guide(args),
        "open_file" => open_file::open_file(ctx, thread_id, &root, args),
        "attach_to_project" => attach_project::attach_to_project(ctx, thread_id, args),
        "set_needs_cleanup" => cleanup::set_needs_cleanup(ctx, own_id, args),
        "switch_worktree" => switch_worktree::switch_worktree(ctx, caller, own_id, args).await,
        "thread_info" => Ok(thread_info::thread_info(&state.db, own_id, &root, caller)),
        "create_action" => action_tools::create_action(ctx, caller, thread_id, &root, args).await,
        "run_action" => action_tools::run_action(ctx, &root, args),
        "stop_action" => action_tools::stop_action(ctx, &root, args),
        "list_actions" => action_tools::list_actions(ctx, &root),
        "read_action" => action_tools::read_action(ctx, own_id, &root, args).await,
        main if main_thread::MAIN_THREAD_TOOLS.contains(&main) => {
            main_thread::execute(state, thread_id, main, args)
        }
        board if board_tools::BOARD_TOOLS.contains(&board) => {
            board_tools::execute(ctx, thread_id, board, args).await
        }
        other => Err(format!("unknown tool `{other}`")),
    };
    text.map(ToolOutput::from)
}
