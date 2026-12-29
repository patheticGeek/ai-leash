use super::{BridgeImage, BridgeRequest, BridgeResponse, McpBridgeInfo};
use crate::acp::AcpBackend;
use crate::app_context::AppContext;
use crate::backend::Backend;
use crate::thread_context::BackendKind;
use crate::tools::{self, ToolOutput};
use base64::{prelude::BASE64_STANDARD, Engine as _};
use std::io;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use uuid::Uuid;

/// Binds a loopback-only listener on an OS-assigned port and mints a
/// per-launch token — the `--mcp-bridge` subprocess (a separate OS process
/// with no access to this app's in-memory state) authenticates relayed tool
/// calls with this token, passed to it only via its own env block.
pub fn bind() -> io::Result<(std::net::TcpListener, McpBridgeInfo)> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    // Required before handing this to `tokio::net::TcpListener::from_std` —
    // tokio refuses to register a blocking-mode fd with its reactor.
    listener.set_nonblocking(true)?;
    let port = listener.local_addr()?.port();
    let token = Uuid::new_v4().to_string();
    Ok((listener, McpBridgeInfo { port, token }))
}

/// Takes the plain `std::net::TcpListener` (not yet adopted by tokio) and
/// converts it here, on first poll — `tokio::net::TcpListener::from_std`
/// registers with the current thread's reactor, which only exists once
/// this future is actually being polled by the tokio runtime. Doing the
/// conversion any earlier (e.g. synchronously inside Tauri's `.setup()`
/// hook, before this task is ever spawned/polled) panics with "there is no
/// reactor running".
pub async fn run(ctx: AppContext, std_listener: std::net::TcpListener, token: String) {
    let listener = match tokio::net::TcpListener::from_std(std_listener) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("mcp_bridge: failed to register listener with tokio: {e}");
            return;
        }
    };
    loop {
        let Ok((stream, _)) = listener.accept().await else {
            break;
        };
        ctx.spawn(handle_connection(ctx.clone(), stream, token.clone()));
    }
}

/// One request per connection: a `--mcp-bridge` subprocess dials in, writes
/// one `BridgeRequest` line, reads one `BridgeResponse` line back, and
/// closes — simplest framing that fits the subprocess's own strictly
/// request/response MCP stdio loop (see `client.rs`).
async fn handle_connection(ctx: AppContext, stream: TcpStream, token: String) {
    let (read_half, mut write_half) = stream.into_split();
    let mut line = String::new();
    if BufReader::new(read_half)
        .read_line(&mut line)
        .await
        .unwrap_or(0)
        == 0
    {
        return;
    }

    let response = match serde_json::from_str::<BridgeRequest>(&line) {
        Ok(req) if req.token != token => BridgeResponse::Err {
            message: "invalid bridge token".into(),
        },
        Ok(req) => dispatch(&ctx, &req).await,
        Err(e) => BridgeResponse::Err {
            message: format!("malformed bridge request: {e}"),
        },
    };

    let mut payload = serde_json::to_string(&response).unwrap_or_else(|_| {
        r#"{"status":"err","message":"failed to encode bridge response"}"#.to_string()
    });
    payload.push('\n');
    let _ = write_half.write_all(payload.as_bytes()).await;
}

/// The tool names this bridge is willing to relay from an ACP subprocess —
/// deliberately not the full native tool set (no `read_file`/`edit_file`,
/// which the ACP agent already has its own equivalents for as a normal ACP
/// client). Of the file tools only `tools::FILE_TOOLS`, which do many edits or
/// reads in one call; the bridge offers them to an agent that gives up its own
/// edits for them. The terminal tools are relayed: an agent's own shell runs out
/// of the user's sight, while `shell`'s background terminals show above
/// the composer.
const RELAYED_TOOLS: &[&str] = &[
    "shell",
    "read_terminal",
    "write_terminal",
    "stop_terminal",
    "list_terminals",
    "spawn_sub_agent",
    "message_sub_agent",
    "list_sub_agents",
    "read_sub_agent",
    "list_agent_options",
    "create_action",
    "run_action",
    "stop_action",
    "list_actions",
    "read_action",
    "thread_info",
    "open_file",
    "attach_to_project",
    "set_needs_cleanup",
    "switch_worktree",
    "read_main_thread",
    "read_main_thread_turn",
];

async fn dispatch(ctx: &AppContext, req: &BridgeRequest) -> BridgeResponse {
    let name = req.name.as_str();
    let is_relayed = RELAYED_TOOLS.contains(&name)
        || tools::FILE_TOOLS.contains(&name)
        || tools::board_tools::BOARD_TOOLS.contains(&name)
        || tools::browser_tools::BROWSER_TOOLS.contains(&name);
    if !is_relayed {
        return BridgeResponse::Err {
            message: format!("tool `{}` is not relayed over the bridge", req.name),
        };
    }

    let state = &ctx.state;
    // Answered here rather than by `execute_tool`: it needs no ACP session.
    if name == "thread_info" {
        let root = crate::commands::get_thread_cwd(state, &req.thread_id).unwrap_or_default();
        let result =
            tools::thread_info::thread_info(&state.db, &req.thread_id, &root, BackendKind::Acp);
        return Ok(result).into();
    }
    // Needs no ACP session either, and mustn't depend on one: it drops it.
    if name == "attach_to_project" {
        return tools::attach_project::attach_to_project(ctx, &req.thread_id, &req.arguments)
            .into();
    }
    if name == "set_needs_cleanup" {
        return tools::cleanup::set_needs_cleanup(ctx, &req.thread_id, &req.arguments).into();
    }
    // The session it drops is its own (`reconnect_after_turn`).
    if name == "switch_worktree" {
        let (id, args) = (&req.thread_id, &req.arguments);
        let switched =
            tools::switch_worktree::switch_worktree(ctx, BackendKind::Acp, id, args).await;
        return switched.into();
    }
    // Database reads too, so no ACP session is needed.
    if tools::main_thread::MAIN_THREAD_TOOLS.contains(&name) {
        return tools::main_thread::execute(state, &req.thread_id, name, &req.arguments).into();
    }

    let Some(session) = state
        .acp_sessions
        .lock()
        .unwrap()
        .get(&req.thread_id)
        .cloned()
    else {
        return BridgeResponse::Err {
            message: "no active ACP session for this thread_id".into(),
        };
    };

    let backend: Arc<dyn Backend> = Arc::new(AcpBackend {
        launch_command: session.launch_command,
        model_value: None,
        effort_value: None,
        mode_value: None,
        native: session.native,
    });
    let output = tools::execute_tool(
        ctx,
        BackendKind::Acp,
        &req.thread_id,
        &req.thread_id,
        None,
        &backend,
        &req.name,
        &req.arguments,
    )
    .await;
    match output {
        Ok(ToolOutput { text, images, diff }) => {
            if let Some(diff) = diff {
                let diffs = &state.edit_diffs;
                diffs.keep(&req.thread_id, req.arguments.clone(), diff);
            }
            BridgeResponse::Ok {
                result: text,
                images: images.into_iter().filter_map(bridged).collect(),
            }
        }
        Err(message) => BridgeResponse::Err { message },
    }
}

fn bridged(image: Vec<u8>) -> Option<BridgeImage> {
    let (bytes, mime) = crate::attachments::fit_image(image).ok()?;
    Some(BridgeImage {
        data: BASE64_STANDARD.encode(bytes),
        mime_type: mime.into(),
    })
}

/// For what's only text.
impl From<Result<String, String>> for BridgeResponse {
    fn from(output: Result<String, String>) -> Self {
        match output {
            Ok(result) => Self::Ok {
                result,
                images: Vec::new(),
            },
            Err(message) => Self::Err { message },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{bind, RELAYED_TOOLS};

    #[test]
    fn every_terminal_tool_is_relayed() {
        for tool in crate::tools::terminal_tools::TERMINAL_TOOLS {
            assert!(RELAYED_TOOLS.contains(tool), "{tool}");
        }
    }

    #[test]
    fn a_tools_images_go_along_as_mcp_has_them() {
        let mut png = std::io::Cursor::new(Vec::new());
        let dot = image::DynamicImage::new_rgb8(1, 1);
        dot.write_to(&mut png, image::ImageFormat::Png).unwrap();
        let image = super::bridged(png.into_inner()).unwrap();
        let sent = serde_json::to_value(image).unwrap();
        assert_eq!(sent["mimeType"], "image/png");
        assert!(sent["data"].as_str().unwrap().starts_with("iVBOR"));
        assert!(super::bridged(b"text".to_vec()).is_none());
    }

    /// Regression test for a real startup panic: tokio refuses (as of
    /// tokio-rs/tokio#7172) to register a still-blocking-mode socket with
    /// its reactor — `bind()` must set the listener non-blocking before
    /// handing it to `tokio::net::TcpListener::from_std`, or this panics.
    #[tokio::test]
    async fn bind_produces_a_listener_tokio_can_register() {
        let (std_listener, _info) = bind().expect("bind should succeed");
        tokio::net::TcpListener::from_std(std_listener)
            .expect("registering the bound listener with tokio must not panic or error");
    }
}
