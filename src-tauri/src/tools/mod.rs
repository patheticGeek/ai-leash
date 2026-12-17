pub(crate) mod action_tools;
pub(crate) mod attach_project;
pub(crate) mod board_tools;
pub(crate) mod chat_info;
mod fs_tools;
pub(crate) mod guidance;
pub(crate) mod guides;
pub(crate) mod main_chat;
pub(crate) mod memory_tools;
pub(crate) mod open_file;
// `pub(crate)` (not private): `lib.rs`'s `tauri::generate_handler!` list needs
// to name `respond_permission`/`set_permission_mode`/`run_shell_command` by
// their defining module path — the command macro's hidden per-command
// registration item lives next to the function itself, so a `pub use`
// re-export from here isn't enough for the macro to find it.
pub(crate) mod permissions;
mod schema;
pub(crate) mod shell_tools;
pub(crate) mod sub_agent_tools;

use crate::backend::Backend;
use crate::chat_context::AgentBackend;
use crate::commands;
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use similar::{ChangeTag, TextDiff};
use std::sync::Arc;
use tauri::{AppHandle, State};

pub(crate) use permissions::{request_permission, request_permission_with_reason};
pub use schema::tool_definitions;

#[derive(Clone, Serialize, Deserialize)]
pub struct ToolCall {
    #[serde(default)]
    pub id: Option<String>,
    pub function: ToolCallFunction,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct ToolCallFunction {
    pub name: String,
    #[serde(default)]
    pub arguments: Value,
}

/// What a tool that needs a project says in a projectless chat (see
/// `ChatKind::Projectless`), instead of failing on the home directory it
/// runs in. `what` is what it would have worked on: "board", "Actions", …
pub(crate) fn needs_project(what: &str) -> String {
    format!(
        "This chat isn't in a project, so it has no {what}. A projectless chat can be tied to a project with `attach_to_project`; then it gets the project's {what} from the next turn."
    )
}

/// What a helper is told when its tool limits don't allow `tool`.
pub(crate) fn helper_refusal(helper: &crate::helpers::HelperSpec, tool: &str) -> String {
    let who = helper
        .role
        .as_deref()
        .map(|r| format!("the {r} helper"))
        .unwrap_or_else(|| "this helper".into());
    format!(
        "`{tool}` isn't allowed for {who}: the chat that started you limited its tools. Do the job with the tools you have, and say in your reply what you'd have done with `{tool}`."
    )
}

/// The tools a chat manages its helpers with — not offered to helpers
/// themselves or to side chats.
pub(crate) const SUB_AGENT_TOOLS: &[&str] = &[
    "spawn_sub_agent",
    "start_helper",
    "message_sub_agent",
    "close_sub_agent",
    "list_sub_agents",
    "read_sub_agent",
    "list_agent_options",
];

/// The Actions tools (`action_tools`), which need a project.
pub(crate) const ACTION_TOOLS: &[&str] = &[
    "create_action",
    "run_action",
    "stop_action",
    "list_actions",
    "read_action",
];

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
/// own permission mode already gated the call, so `request_permission`
/// approves it without a second prompt.
#[allow(clippy::too_many_arguments)]
pub async fn execute_tool(
    app: &AppHandle,
    state: &State<'_, AppState>,
    caller: AgentBackend,
    session_id: &str,
    call_id: Option<&str>,
    backend: &Arc<dyn Backend>,
    name: &str,
    args: &Value,
) -> Result<String, String> {
    let root = commands::get_session_root(state.inner(), session_id)?;

    // Not offered to a side chat (`ChatContext::allows_sub_agents`), but an
    // agent may still call a name it remembers.
    if SUB_AGENT_TOOLS.contains(&name) {
        if crate::db::side_chat_main(&state.db, session_id).is_some() {
            return Err("A side chat can't spawn or manage helpers.".into());
        }
        if crate::db::is_sub_agent(&state.db, session_id) {
            return Err("A helper can't start or manage helpers of its own. Put what you'd hand off in your reply to the chat that started you.".into());
        }
    }

    // A helper's tool limits (`helpers::ToolRules`), as the spawning chat
    // set them. Checked here, not only in the offered list, since an agent
    // may call a name it remembers.
    if let Some(helper) = crate::db::sub_agent_helper(&state.db, session_id) {
        if !helper.tools.allows_tool(name) {
            return Err(helper_refusal(&helper, name));
        }
    }

    // A projectless chat runs in the home directory, which has no Actions.
    if ACTION_TOOLS.contains(&name) && !commands::session_has_project(state.inner(), session_id) {
        return Err(needs_project("Actions"));
    }

    match name {
        "read_file" => fs_tools::read_file(state, session_id, &root, args),
        "list_dir" => fs_tools::list_dir(state, session_id, &root, args),
        "grep" => fs_tools::grep(state, session_id, &root, args),
        "edit_file" => fs_tools::edit_file(app, state, caller, session_id, &root, args).await,
        "write_file" => fs_tools::write_file(app, state, caller, session_id, &root, args).await,
        "update_memory" => {
            memory_tools::update_memory(app, state, caller, session_id, &root, args).await
        }
        "shell" => shell_tools::shell(app, state, caller, session_id, &root, args).await,
        "spawn_sub_agent" | "start_helper" => sub_agent_tools::spawn_sub_agent(
            app,
            state,
            session_id,
            call_id,
            backend,
            args,
            name == "start_helper",
        ),
        "message_sub_agent" => sub_agent_tools::message_sub_agent(app, state, session_id, args),
        "close_sub_agent" => sub_agent_tools::close_sub_agent(app, state, session_id, args),
        "list_sub_agents" => sub_agent_tools::list_sub_agents(state, session_id),
        "read_sub_agent" => sub_agent_tools::read_sub_agent(state, session_id, args),
        "list_agent_options" => sub_agent_tools::list_agent_options(state, backend.native()).await,
        "load_skill" => memory_tools::load_skill(state, session_id, &root, args),
        "read_guide" => guides::read_guide(args),
        "open_file" => open_file::open_file(app, state.inner(), session_id, &root, args),
        "attach_to_project" => {
            attach_project::attach_to_project(app, state.inner(), session_id, args)
        }
        "chat_info" => Ok(chat_info::chat_info(&state.db, session_id, &root, caller)),
        "create_action" => {
            action_tools::create_action(app, state, caller, session_id, &root, args).await
        }
        "run_action" => action_tools::run_action(app, &root, args),
        "stop_action" => action_tools::stop_action(app, &root, args),
        "list_actions" => action_tools::list_actions(app, &root),
        "read_action" => action_tools::read_action(app, &root, args),
        main if main_chat::MAIN_CHAT_TOOLS.contains(&main) => {
            main_chat::execute(state.inner(), session_id, main, args)
        }
        board if board_tools::BOARD_TOOLS.contains(&board) => {
            board_tools::execute(app, session_id, board, args).await
        }
        other => Err(format!("unknown tool `{other}`")),
    }
}
