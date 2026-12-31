use super::{BridgeImage, BridgeRequest, BridgeResponse};
use crate::actions;
use crate::context;
use crate::paths::AppPaths;
use crate::thread_context::{BackendKind, ThreadContext, ThreadKind};
use crate::tools::{
    action_tools, attach_project, board_tools, browser_tools, cleanup, edit_files, explore,
    guidance, guides, main_thread, memory_tools, needs_project, open_file, sub_agent_tools,
    switch_worktree, terminal_tools, thread_info, ACTION_TOOLS, FILE_TOOLS,
};
use serde_json::{json, Value};
use std::io::{self, BufRead, BufReader, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::Arc;

enum RpcOutcome {
    Result(Value),
    Error { code: i64, message: String },
}

/// Entry point for the `--mcp-bridge` subcommand (see `main.rs`) — spawned
/// by an ACP agent as a stdio MCP server (`McpServer::Stdio` in
/// `acp::connection_v1`/`connection_v2`), giving it access to a handful of AI
/// Leash's own tools it otherwise has no way to reach. There's no need for a
/// tokio runtime in this short-lived helper process: it answers one request
/// after another. Only a call that waits for a text (`wait_for_text`) gets a
/// thread of its own, as that may take minutes and the agent may make other
/// calls meanwhile.
pub fn run() {
    let bridge = Arc::new(Bridge::from_env());
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let Ok(req) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if waits(&req) {
            let bridge = bridge.clone();
            std::thread::spawn(move || say(bridge.answer(&req)));
        } else {
            say(bridge.answer(&req));
        }
    }
}

/// Whether `req` is a tool call that may wait for minutes.
fn waits(req: &Value) -> bool {
    req["method"] == "tools/call" && req["params"]["arguments"]["wait_for_text"].is_string()
}

/// Writes a response, whole.
fn say(response: Option<Value>) {
    let Some(response) = response else { return };
    let mut out = io::stdout().lock();
    let _ = writeln!(out, "{response}");
    let _ = out.flush();
}

/// What the app handed over.
struct Bridge {
    port: u16,
    token: String,
    thread_id: String,
    root: PathBuf,
    thread: ThreadContext,
}

impl Bridge {
    fn from_env() -> Self {
        let root = PathBuf::from(env_var(super::PROJECT_ROOT_ENV));
        Self {
            port: env_var(super::PORT_ENV).parse().unwrap_or(0),
            token: env_var(super::TOKEN_ENV),
            thread_id: env_var(super::THREAD_ID_ENV),
            thread: thread_context(&root),
            root,
        }
    }

    /// `None` for a notification (no `id`, e.g. `notifications/initialized`),
    /// which gets no response at all per JSON-RPC.
    fn answer(&self, req: &Value) -> Option<Value> {
        let (root, thread) = (&self.root, &self.thread);
        let id = req.get("id")?;
        let method = req.get("method").and_then(Value::as_str).unwrap_or("");
        let outcome = match method {
            "initialize" => RpcOutcome::Result(initialize_result(req, root, thread)),
            "tools/list" => RpcOutcome::Result(tools_list_result(root, thread)),
            "tools/call" => {
                tools_call_result(req, self.port, &self.token, &self.thread_id, root, thread)
            }
            _ => RpcOutcome::Error {
                code: -32601,
                message: format!("method not found: {method}"),
            },
        };
        Some(match outcome {
            RpcOutcome::Result(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
            RpcOutcome::Error { code, message } => {
                json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
            }
        })
    }
}

fn env_var(name: &str) -> String {
    std::env::var(name).unwrap_or_default()
}

/// The `ThreadContext` the app handed over (`THREAD_CONTEXT_ENV`), or a plain
/// thread in `root` if it's missing — e.g. a bridge spawned by an older build.
fn thread_context(root: &Path) -> ThreadContext {
    serde_json::from_str(&env_var(super::THREAD_CONTEXT_ENV)).unwrap_or_else(|_| {
        let root = root.display().to_string();
        ThreadContext {
            kind: ThreadKind::Plain,
            backend: BackendKind::Acp,
            project_name: Path::new(&root)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(&root)
                .to_string(),
            in_worktree: false,
            elsewhere: false,
            file_tools: false,
            project_root: root,
        }
    })
}

fn initialize_result(req: &Value, root: &Path, thread: &ThreadContext) -> Value {
    // Just agree to whatever protocol version the agent asked for — this
    // server only relies on the `tools/list`/`tools/call` baseline, which
    // has been stable across MCP protocol revisions.
    let protocol_version = req
        .get("params")
        .and_then(|p| p.get("protocolVersion"))
        .and_then(Value::as_str)
        .unwrap_or("2024-11-05");
    json!({
        "protocolVersion": protocol_version,
        "capabilities": { "tools": {} },
        "serverInfo": { "name": "ai-leash", "version": env!("CARGO_PKG_VERSION") },
        "instructions": bridge_instructions(root, thread)
    })
}

/// Offered to every thread but sub-agents, which can't spawn their own.
const SUB_AGENT_TOOLS: &[&str] = &[
    "spawn_sub_agent",
    "message_sub_agent",
    "list_sub_agents",
    "read_sub_agent",
    "list_agent_options",
];

fn tools_list_result(root: &Path, thread: &ThreadContext) -> Value {
    let mut tools = vec![];
    if thread.file_tools {
        // In the prompt from the start: Claude Code hides an MCP server's tools
        // behind a search otherwise, and one that has to be looked up loses to
        // the shell.
        for definition in [edit_files::edit_files_def(), explore::explore_def()] {
            let mut tool = mcp_tool(definition);
            let is_explore = tool["name"] == explore::EXPLORE;
            tool["_meta"] = json!({ "anthropic/alwaysLoad": true });
            if is_explore {
                tool["_meta"]["anthropic/maxResultSizeChars"] = explore::MAX_ANSWER.into();
            }
            tool["annotations"] = json!({ "readOnlyHint": is_explore });
            tools.push(tool);
        }
    }
    if thread.allows_sub_agents() {
        tools.extend(
            [
                sub_agent_tools::spawn_sub_agent_def(),
                sub_agent_tools::message_sub_agent_def(),
                sub_agent_tools::list_sub_agents_def(),
                sub_agent_tools::read_sub_agent_def(),
                sub_agent_tools::list_agent_options_def(),
            ]
            .into_iter()
            .map(mcp_tool),
        );
    }
    tools.extend([
        json!({
            "name": "read_memory",
            "description": "Read AI Leash's persistent memory for this project or globally. Unlike AI Leash's native agent, these aren't injected into your context automatically — call this yourself at the start of a task in this project (and before update_memory, which replaces the whole file).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "scope": { "type": "string", "enum": ["project", "global"], "description": "\"project\" for memory specific to this project, \"global\" for memory that applies across all projects" }
                },
                "required": ["scope"]
            }
        }),
        json!({
            "name": "update_memory",
            "description": "Add to or update AI Leash's persistent memory for this project or globally, shown to its native agent in every future thread. Pass the complete new contents, not just an addition — this replaces the whole file, so call read_memory first and merge. Call it on your own as soon as the user states a lasting preference or corrects you in a way that should apply next time; don't wait to be asked.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "scope": { "type": "string", "enum": ["project", "global"] },
                    "content": { "type": "string", "description": "The complete new markdown contents of the memory file for this scope" }
                },
                "required": ["scope", "content"]
            }
        }),
    ]);

    // Always advertised (not gated on whether the project has any Actions
    // defined yet) — same as `tools::tool_definitions` — so the agent
    // knows this capability exists and can offer create_action itself. Not
    // in a projectless thread, which has no Actions or board but can be
    // attached to a project.
    if thread.has_project() {
        tools.extend(action_tools::action_defs().into_iter().map(mcp_tool));
    }
    tools.extend(terminal_tools::terminal_defs().into_iter().map(mcp_tool));
    tools.extend(
        board_tools::board_defs_for(thread)
            .into_iter()
            .map(mcp_tool),
    );
    if thread.can_attach_to_project() {
        tools.push(mcp_tool(attach_project::attach_to_project_def()));
    }
    if thread.can_need_cleanup() {
        tools.push(mcp_tool(cleanup::set_needs_cleanup_def()));
    }
    if thread.can_switch_worktree() {
        tools.push(mcp_tool(switch_worktree::switch_worktree_def()));
    }
    if thread.is_side_thread() {
        tools.push(mcp_tool(main_thread::read_main_thread_def()));
        tools.push(mcp_tool(main_thread::read_main_thread_turn_def()));
    }
    tools.push(mcp_tool(guides::read_guide_def()));
    tools.push(mcp_tool(thread_info::thread_info_def()));
    tools.push(mcp_tool(open_file::open_file_def()));
    tools.extend(browser_tools::browser_defs().into_iter().map(mcp_tool));

    // Gated like the native list: only worth a tool slot if there's a skill
    // to load. A snapshot from connect time, same as the instructions' count.
    if !context::list_skills(&paths(), project_scope(root, thread), &[]).is_empty() {
        tools.push(mcp_tool(list_skills_def()));
        tools.push(mcp_tool(memory_tools::load_skill_def()));
    }

    json!({ "tools": tools })
}

/// Bridge guidance plus how many Actions and skills this project has, with
/// the tool that lists each. Only counts, not the lists themselves: Claude
/// Code cuts `instructions` off at about 4K characters, so the whole text
/// is kept under `INSTRUCTIONS_BUDGET` however many there are. Snapshots
/// from connect time; the tools give the live set.
fn bridge_instructions(root: &Path, thread: &ThreadContext) -> String {
    let project = project_scope(root, thread);
    instructions_for(
        thread,
        project.map_or(0, |root| actions::load_actions(root).len()),
        context::list_skills(&paths(), project, &[]).len(),
    )
}

/// `root`, for the project-scoped sources (memory, skills, Actions), or
/// `None` in a projectless thread: its root is the home directory, not a
/// project.
fn project_scope<'a>(root: &'a Path, thread: &ThreadContext) -> Option<&'a Path> {
    thread.has_project().then_some(root)
}

/// Well under where Claude Code truncates (about 4,096 characters).
#[cfg(test)]
const INSTRUCTIONS_BUDGET: usize = 3_800;

fn instructions_for(thread: &ThreadContext, actions: usize, skills: usize) -> String {
    let mut out = guidance::guidance(thread);
    let mut lines = vec![];
    if actions > 0 {
        lines.push(format!(
            "- {actions} Action{} defined; `list_actions` shows them.",
            if actions == 1 { " is" } else { "s are" }
        ));
    }
    if skills > 0 {
        lines.push(format!(
            "- {skills} skill{} available; `list_skills` shows them, `load_skill` loads one.",
            if skills == 1 { " is" } else { "s are" }
        ));
    }
    if !lines.is_empty() {
        out.push_str("\n\n# In this project\n\n");
        out.push_str(&lines.join("\n"));
    }
    out
}

/// The skills' names and descriptions, which the native agent gets in its
/// system prompt; the bridge's instructions only count them.
fn list_skills_def() -> Value {
    json!({
        "name": "list_skills",
        "description": "List the skills available in this project (its own and the user's global ones): each one's name and what it's for. Load one with load_skill when it's relevant to the task.",
        "parameters": { "type": "object", "properties": {}, "required": [] }
    })
}

fn list_skills_tool(root: Option<&Path>) -> Result<String, String> {
    Ok(
        context::skills_section(&context::list_skills(&paths(), root, &[]))
            .unwrap_or_else(|| "There are no skills available in this project.".to_string()),
    )
}

/// This process has no `AppContext`; it finds the same files itself.
fn paths() -> AppPaths {
    AppPaths::platform()
}

fn mcp_tool(mut definition: Value) -> Value {
    let parameters = definition
        .as_object_mut()
        .and_then(|object| object.remove("parameters"))
        .unwrap_or_else(|| json!({ "type": "object", "properties": {}, "required": [] }));
    if let Some(object) = definition.as_object_mut() {
        object.insert("inputSchema".to_string(), parameters);
    }
    definition
}

fn tools_call_result(
    req: &Value,
    port: u16,
    token: &str,
    thread_id: &str,
    root: &Path,
    thread: &ThreadContext,
) -> RpcOutcome {
    let params = req.get("params").cloned().unwrap_or(Value::Null);
    let name = params
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let arguments = params
        .get("arguments")
        .cloned()
        .unwrap_or_else(|| json!({}));

    let outcome: Result<BridgeResponse, String> = match name {
        sub if SUB_AGENT_TOOLS.contains(&sub) && !thread.allows_sub_agents() => {
            Err("this thread can't spawn or manage sub-agents: it is a sub-agent itself".to_string())
        }
        main if main_thread::MAIN_THREAD_TOOLS.contains(&main) => {
            if thread.is_side_thread() {
                // Read from the app's database, which this process can't open.
                relay_over_tcp(port, token, thread_id, name, arguments)
            } else {
                Err(format!("`{main}` is only for side threads, and this isn't one"))
            }
        }
        "read_memory" | "update_memory"
            if !thread.has_project()
                && arguments.get("scope").and_then(Value::as_str) != Some("global") =>
        {
            Err(needs_project("project memory"))
        }
        action if ACTION_TOOLS.contains(&action) && !thread.has_project() => {
            Err(needs_project("Actions"))
        }
        "attach_to_project" if !thread.can_attach_to_project() => Err(if thread.has_project() {
            format!(
                "This thread already belongs to the project **{}** (`{}`); only a thread without a project can be attached to one.",
                thread.project_name, thread.project_root
            )
        } else {
            "Only the projectless thread itself can be attached to a project, not its sub-agents or side threads.".to_string()
        }),
        "read_memory" => Ok(read_memory_tool(root, &arguments).into()),
        "load_skill" => Ok(load_skill_tool(project_scope(root, thread), &arguments).into()),
        "list_skills" => Ok(list_skills_tool(project_scope(root, thread)).into()),
        "read_guide" => Ok(guides::read_guide(&arguments).into()),
        "update_memory" => Ok(update_memory_tool(root, &arguments).into()),
        "spawn_sub_agent" | "message_sub_agent" | "list_sub_agents" | "read_sub_agent"
        | "list_agent_options" | "create_action" | "run_action" | "stop_action" | "list_actions" | "read_action"
        // Run in the app, where the background terminals live.
        | "shell" | "read_terminal" | "write_terminal" | "stop_terminal" | "list_terminals"
        // Live from the app: the env-var context is a connect-time snapshot.
        | "thread_info"
        // Needs the app's window to open the file in.
        | "open_file"
        // Changes the app's database and live state.
        | "attach_to_project" | "set_needs_cleanup" | "switch_worktree" => {
            relay_over_tcp(port, token, thread_id, name, arguments)
        }
        board if board_tools::BOARD_TOOLS.contains(&board) => {
            match board_tools::refusal(thread, board) {
                Some(why) => Err(why),
                None => relay_over_tcp(port, token, thread_id, name, arguments),
            }
        }
        file if FILE_TOOLS.contains(&file) && thread.file_tools => {
            relay_over_tcp(port, token, thread_id, name, arguments)
        }
        browser if browser_tools::BROWSER_TOOLS.contains(&browser) => {
            relay_over_tcp(port, token, thread_id, name, arguments)
        }
        other => Err(format!("unknown tool `{other}`")),
    };

    // Tool-execution failures are a *successful* JSON-RPC response shaped
    // as `isError: true`, per MCP convention — a JSON-RPC-level error is
    // reserved for protocol failures (unknown method, malformed request),
    // not a tool doing something the model asked wrong.
    match outcome.unwrap_or_else(|message| BridgeResponse::Err { message }) {
        BridgeResponse::Ok { result, images } => {
            let mut content = vec![json!({ "type": "text", "text": result })];
            for BridgeImage { data, mime_type } in images {
                content.push(json!({ "type": "image", "data": data, "mimeType": mime_type }));
            }
            RpcOutcome::Result(json!({ "content": content, "isError": false }))
        }
        BridgeResponse::Err { message } => RpcOutcome::Result(json!({
            "content": [{ "type": "text", "text": message }],
            "isError": true
        })),
    }
}

/// `update_memory`/`read_memory` need no permission-popup gating the way
/// the native `update_memory` tool has (`request_permission` in tools.rs) —
/// this subprocess is spoken to by the ACP agent itself, which already has
/// unrestricted filesystem access to this exact path via its own tools (or
/// a shell command) regardless of what AI Leash does here. The MCP tool is
/// a discoverability/convenience surface, not a security boundary.
fn read_memory_tool(root: &Path, args: &Value) -> Result<String, String> {
    let global = args.get("scope").and_then(Value::as_str) == Some("global");
    let path =
        context::memory_path(&paths(), root, global).ok_or("could not resolve memory path")?;
    Ok(std::fs::read_to_string(&path).unwrap_or_default())
}

fn update_memory_tool(root: &Path, args: &Value) -> Result<String, String> {
    let global = args.get("scope").and_then(Value::as_str) == Some("global");
    let content = args
        .get("content")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let path =
        context::memory_path(&paths(), root, global).ok_or("could not resolve memory path")?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok("Memory updated.".to_string())
}

fn load_skill_tool(root: Option<&Path>, args: &Value) -> Result<String, String> {
    let name = args
        .get("name")
        .and_then(Value::as_str)
        .ok_or("missing `name`")?;
    context::load_skill_body(&paths(), root, &[], name).ok_or_else(|| {
        let available: Vec<String> = context::list_skills(&paths(), root, &[])
            .into_iter()
            .map(|s| s.name)
            .collect();
        if available.is_empty() {
            format!("No skill named `{name}` found; there are no skills available in this project.")
        } else {
            format!(
                "No skill named `{name}` found. Available skills: {}.",
                available.join(", ")
            )
        }
    })
}

/// Relays a tool call the subprocess can't execute itself (it needs the
/// main process's live `AppState`/DB/window) over the loopback bridge —
/// see `server::handle_connection`. One TCP connection per call: dial,
/// write one `BridgeRequest` line, read one `BridgeResponse` line, close.
fn relay_over_tcp(
    port: u16,
    token: &str,
    thread_id: &str,
    name: &str,
    arguments: Value,
) -> Result<BridgeResponse, String> {
    let mut stream = TcpStream::connect(("127.0.0.1", port))
        .map_err(|e| format!("bridge connect failed: {e}"))?;
    let req = BridgeRequest {
        token: token.to_string(),
        thread_id: thread_id.to_string(),
        name: name.to_string(),
        arguments,
    };
    let mut payload = serde_json::to_string(&req).map_err(|e| e.to_string())?;
    payload.push('\n');
    stream
        .write_all(payload.as_bytes())
        .map_err(|e| e.to_string())?;
    stream.flush().map_err(|e| e.to_string())?;

    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).map_err(|e| e.to_string())?;
    serde_json::from_str(&line).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::thread_context::BackendKind;

    fn kinds() -> Vec<ThreadKind> {
        vec![
            ThreadKind::Plain,
            ThreadKind::Project,
            ThreadKind::Task {
                name: "Task 12345".into(),
                title: "A fairly long task title, as titles on a real board tend to get".into(),
                started_by_project: true,
            },
            ThreadKind::SubAgent { owner: "p".into() },
            ThreadKind::Side {
                main: "m".into(),
                main_label: "the thread of Task 12345, *A fairly long task title, as titles on a real board tend to get*".into(),
            },
        ]
    }

    #[test]
    fn worst_case_instructions_stay_under_budget() {
        let both = |kind| [(kind, false), (kind, true)];
        for (kind, file_tools) in kinds().iter().flat_map(both) {
            let thread = ThreadContext {
                kind: kind.clone(),
                backend: BackendKind::Acp,
                project_name: "some-project-with-a-long-name".into(),
                project_root: "/home/someone/Projects/some-project-with-a-long-name".into(),
                in_worktree: true,
                elsewhere: false,
                file_tools,
            };
            let text = instructions_for(&thread, 250, 250);
            let len = text.chars().count();
            assert!(len < INSTRUCTIONS_BUDGET, "{kind:?}: {len} chars\n{text}");
            assert!(text.contains("250 Actions are defined; `list_actions`"));
            assert!(text.contains("250 skills are available; `list_skills`"));
            assert!(text.contains("`read_guide`"));
            assert!(text.contains("`thread_info`"));
        }
    }

    #[test]
    fn nothing_to_count_adds_no_section() {
        let thread = thread_context(Path::new("/tmp/x"));
        assert!(!instructions_for(&thread, 0, 0).contains("# In this project"));
        let one = instructions_for(&thread, 1, 1);
        assert!(one.contains("1 Action is defined"));
        assert!(one.contains("1 skill is available"));
    }

    #[test]
    fn read_guide_is_always_offered_and_answered_locally() {
        let root = Path::new("/nonexistent/ai-leash-test");
        let thread = thread_context(root);
        let list = tools_list_result(root, &thread);
        let names: Vec<&str> = list["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        assert!(names.contains(&"read_guide"));
        assert!(!names.contains(&"list_skills"));
        for tool in terminal_tools::TERMINAL_TOOLS {
            assert!(names.contains(tool), "{tool} offered over the bridge");
        }
        let req = json!({ "params": { "name": "read_guide", "arguments": { "topic": "board" } } });
        // Port 0: a relayed call would fail, so this proves it's local.
        let RpcOutcome::Result(r) = tools_call_result(&req, 0, "", "", root, &thread) else {
            panic!("expected a result");
        };
        assert_eq!(r["isError"], false);
        assert!(r["content"][0]["text"]
            .as_str()
            .unwrap()
            .starts_with("# The board"));
    }

    #[test]
    fn file_tools_are_only_for_an_agent_that_gives_up_its_own() {
        let root = Path::new("/nonexistent/ai-leash-test");
        let mut thread = thread_context(root);
        let always = |thread: &ThreadContext| -> Vec<String> {
            let list = tools_list_result(root, thread);
            let tools = list["tools"].as_array().unwrap().iter();
            let loaded = tools.filter(|t| t["_meta"]["anthropic/alwaysLoad"] == true);
            loaded.map(|t| t["name"].as_str().unwrap().into()).collect()
        };
        assert!(always(&thread).is_empty());
        let list = tools_list_result(root, &thread).to_string();
        assert!(!list.contains("\"edit_files\"") && !list.contains("\"explore\""));
        let req = json!({ "params": { "name": "edit_files", "arguments": {} } });
        let RpcOutcome::Result(r) = tools_call_result(&req, 0, "", "", root, &thread) else {
            panic!("expected a result");
        };
        assert_eq!(r["content"][0]["text"], "unknown tool `edit_files`");

        thread.file_tools = true;
        assert_eq!(always(&thread), FILE_TOOLS);
        assert!(instructions_for(&thread, 0, 0).contains("`edit_files`"));
    }

    #[test]
    fn only_a_call_that_waits_for_text_gets_a_thread() {
        let call = |arguments: Value| {
            json!({ "id": 1, "method": "tools/call",
                "params": { "name": "read_terminal", "arguments": arguments } })
        };
        assert!(waits(&call(json!({ "id": "a", "wait_for_text": "ready" }))));
        assert!(!waits(&call(json!({ "id": "a" }))));
        assert!(!waits(&json!({ "id": 1, "method": "tools/list" })));
    }

    #[test]
    fn a_notification_gets_no_answer() {
        let root = PathBuf::from("/nonexistent/ai-leash-test");
        let bridge = Bridge {
            port: 0,
            token: String::new(),
            thread_id: String::new(),
            thread: thread_context(&root),
            root,
        };
        let ask = |req: Value| bridge.answer(&req);
        assert!(ask(json!({ "method": "notifications/initialized" })).is_none());
        let list = ask(json!({ "id": 7, "method": "tools/list" })).unwrap();
        assert!(list["id"] == 7 && list["result"]["tools"].is_array());
        let unknown = ask(json!({ "id": 8, "method": "nope" })).unwrap();
        assert_eq!(unknown["error"]["code"], -32601);
    }

    fn with_kind(kind: ThreadKind) -> ThreadContext {
        ThreadContext {
            kind,
            ..thread_context(Path::new("/nonexistent/ai-leash-test"))
        }
    }

    #[test]
    fn board_tools_listed_per_thread_kind() {
        let root = Path::new("/nonexistent/ai-leash-test");
        for kind in kinds() {
            let list = tools_list_result(root, &with_kind(kind.clone()));
            let board: Vec<&str> = list["tools"]
                .as_array()
                .unwrap()
                .iter()
                .map(|t| t["name"].as_str().unwrap())
                .filter(|n| board_tools::BOARD_TOOLS.contains(n))
                .collect();
            assert_eq!(
                board,
                board_tools::board_tools_for(&with_kind(kind.clone())),
                "{kind:?}"
            );
            assert_eq!(
                board.contains(&"start_task"),
                kind == ThreadKind::Project,
                "{kind:?}"
            );
        }
    }

    #[test]
    fn thread_info_is_listed_for_every_kind_and_relayed() {
        let root = Path::new("/nonexistent/ai-leash-test");
        for kind in kinds() {
            let thread = with_kind(kind.clone());
            let list = tools_list_result(root, &thread);
            assert!(
                list["tools"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|t| t["name"] == "thread_info"),
                "{kind:?}"
            );
            // Relayed, not answered from the connect-time snapshot: port 0
            // makes the relay fail.
            let req = json!({ "params": { "name": "thread_info", "arguments": {} } });
            let RpcOutcome::Result(r) = tools_call_result(&req, 0, "", "", root, &thread) else {
                panic!("expected a result");
            };
            let text = r["content"][0]["text"].as_str().unwrap();
            assert!(
                text.starts_with("bridge connect failed"),
                "{kind:?}: {text}"
            );
        }
    }

    #[test]
    fn a_stale_board_tool_call_is_refused_locally() {
        let root = Path::new("/nonexistent/ai-leash-test");
        let call = |kind: ThreadKind, name: &str| {
            let req = json!({ "params": { "name": name, "arguments": { "task": "Task 1" } } });
            // Port 0: a relayed call fails with "bridge connect failed".
            let RpcOutcome::Result(r) = tools_call_result(&req, 0, "", "", root, &with_kind(kind))
            else {
                panic!("expected a result");
            };
            (
                r["isError"].as_bool().unwrap(),
                r["content"][0]["text"].as_str().unwrap().to_string(),
            )
        };
        let task = kinds()[2].clone();
        let (err, text) = call(task, "start_task");
        assert!(err);
        assert!(
            text.contains("can only be used from the project thread"),
            "{text}"
        );
        let sub = ThreadKind::SubAgent { owner: "p".into() };
        let (err, text) = call(sub.clone(), "update_task");
        assert!(err);
        assert!(text.contains("can't be used by a sub-agent"), "{text}");
        // An allowed one goes on to the relay.
        let (_, text) = call(sub, "read_task");
        assert!(text.starts_with("bridge connect failed"), "{text}");
        let (_, text) = call(ThreadKind::Project, "start_task");
        assert!(text.starts_with("bridge connect failed"), "{text}");
        let side = kinds()[4].clone();
        let (err, text) = call(side.clone(), "update_task");
        assert!(err);
        assert!(text.contains("can't be used from a side thread"), "{text}");
        // A side thread messages other threads; a sub-agent doesn't.
        let (_, text) = call(side, "send_message");
        assert!(text.starts_with("bridge connect failed"), "{text}");
        let (err, text) = call(ThreadKind::SubAgent { owner: "p".into() }, "send_message");
        assert!(err);
        assert!(
            text.contains("only answer the thread that spawned you"),
            "{text}"
        );
        // So does reading one: it's relayed for a side thread, refused for a
        // sub-agent.
        let (_, text) = call(kinds()[4].clone(), "read_thread");
        assert!(text.starts_with("bridge connect failed"), "{text}");
        let (err, text) = call(ThreadKind::SubAgent { owner: "p".into() }, "read_thread");
        assert!(err);
        assert!(
            text.contains("`read_thread` can't be used by a sub-agent"),
            "{text}"
        );
    }

    #[test]
    fn main_thread_tools_are_listed_and_relayed_only_for_side_threads() {
        let root = Path::new("/nonexistent/ai-leash-test");
        for kind in kinds() {
            let thread = with_kind(kind.clone());
            let side = thread.is_side_thread();
            let list = tools_list_result(root, &thread);
            let listed = |name: &str| {
                list["tools"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|t| t["name"] == name)
            };
            assert_eq!(listed("read_main_thread"), side, "{kind:?}");
            assert_eq!(listed("read_main_thread_turn"), side, "{kind:?}");
            assert_eq!(
                listed("spawn_sub_agent"),
                thread.allows_sub_agents(),
                "{kind:?}"
            );
            let req = json!({ "params": { "name": "read_main_thread", "arguments": {} } });
            let RpcOutcome::Result(r) = tools_call_result(&req, 0, "", "", root, &thread) else {
                panic!("expected a result");
            };
            let text = r["content"][0]["text"].as_str().unwrap();
            if side {
                assert!(text.starts_with("bridge connect failed"), "{text}");
            } else {
                assert!(text.contains("only for side threads"), "{text}");
            }
        }
    }

    #[test]
    fn a_projectless_thread_is_offered_attach_and_refused_project_tools() {
        let root = Path::new("/nonexistent/ai-leash-test");
        let loose = |kind: ThreadKind| ThreadContext {
            kind,
            project_name: String::new(),
            project_root: String::new(),
            ..thread_context(root)
        };
        let names = |thread: &ThreadContext| -> Vec<String> {
            tools_list_result(root, thread)["tools"]
                .as_array()
                .unwrap()
                .iter()
                .map(|t| t["name"].as_str().unwrap().to_string())
                .collect()
        };
        let call = |thread: &ThreadContext, name: &str, arguments: Value| {
            let req = json!({ "params": { "name": name, "arguments": arguments } });
            let RpcOutcome::Result(r) = tools_call_result(&req, 0, "", "", root, thread) else {
                panic!("expected a result");
            };
            r["content"][0]["text"].as_str().unwrap().to_string()
        };

        let thread = loose(ThreadKind::Projectless);
        let listed = names(&thread);
        assert!(
            listed.contains(&"attach_to_project".to_string()),
            "{listed:?}"
        );
        for missing in ["list_actions", "run_action", "list_tasks"] {
            assert!(
                !listed.contains(&missing.to_string()),
                "{missing}: {listed:?}"
            );
        }
        // Relayed to the app (port 0 makes that fail).
        assert!(call(&thread, "attach_to_project", json!({})).starts_with("bridge connect failed"));
        for (name, arguments) in [
            ("list_actions", json!({})),
            ("read_memory", json!({ "scope": "project" })),
            (
                "update_memory",
                json!({ "scope": "project", "content": "x" }),
            ),
            ("list_tasks", json!({})),
        ] {
            let text = call(&thread, name, arguments);
            assert!(text.contains("isn't in a project"), "{name}: {text}");
        }

        let sub = loose(ThreadKind::SubAgent { owner: "p".into() });
        assert!(!names(&sub).contains(&"attach_to_project".to_string()));
        assert!(call(&sub, "attach_to_project", json!({})).contains("not its sub-agents"));
        let plain = with_kind(ThreadKind::Plain);
        assert!(!names(&plain).contains(&"attach_to_project".to_string()));
        assert!(call(&plain, "attach_to_project", json!({})).contains("already belongs"));
    }
}
