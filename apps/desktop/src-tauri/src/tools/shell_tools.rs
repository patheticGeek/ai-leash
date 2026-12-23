use super::{truncate, ToolCall, ToolCallFunction};
use crate::app_context::AppContext;
use crate::commands;
use crate::platform::NoWindow;
use crate::thread;
use serde_json::json;
use std::path::Path;
use std::time::Duration;
use tauri::State;
use uuid::Uuid;

/// Runs `command` to completion through `sh -c` (PowerShell on Windows,
/// `platform::shell_command`) in `cwd`, killed after
/// `timeout` — the foreground half of the `shell` tool
/// (`terminal_tools.rs`) and the `!command` thread escape. Its stdin is
/// closed, so a command waiting for input fails instead of hanging.
pub(super) async fn run_shell(
    command: &str,
    cwd: &Path,
    timeout: Duration,
) -> Result<String, String> {
    let (shell, args) = crate::platform::shell_command(command, false);
    let output = tokio::time::timeout(
        timeout,
        tokio::process::Command::new(shell)
            .args(args)
            .no_window()
            .current_dir(cwd)
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| {
        format!(
            "command timed out after {}s and was killed; run it with background: true to keep it running",
            timeout.as_secs()
        )
    })?
    .map_err(|e| e.to_string())?;

    let mut combined = String::new();
    combined.push_str(&String::from_utf8_lossy(&output.stdout));
    if !output.stderr.is_empty() {
        combined.push_str("\n[stderr]\n");
        combined.push_str(&String::from_utf8_lossy(&output.stderr));
    }
    combined.push_str(&format!(
        "\n[exit code: {}]",
        output.status.code().unwrap_or(-1)
    ));
    Ok(truncate(combined))
}

/// The `!command` composer escape (see `ThreadView.tsx`'s `send()`) — runs
/// `command` the same way the agent's own `shell` tool would, but skips
/// `request_permission` entirely: the user just typed it into their own
/// composer, which *is* the approval, the same way a real shell doesn't ask
/// "are you sure?" before running what you typed. Recorded as a real
/// assistant-tool_call/tool message pair (not a bare injected message) so
/// it renders and persists exactly like an agent-issued `shell` call — see
/// `thread::record_sub_agent_result`, which uses the same
/// pattern for the same reason.
pub(crate) async fn run_user_command(
    ctx: &AppContext,
    thread_id: &str,
    command: &str,
) -> Result<String, String> {
    let state = &ctx.state;
    let root = commands::get_thread_cwd(state, thread_id)?;
    let result = run_shell(
        command,
        &root,
        Duration::from_secs(super::terminal_tools::DEFAULT_TIMEOUT_SECS),
    )
    .await
    .unwrap_or_else(|e| format!("Error: {e}"));

    let call_id = Uuid::new_v4().to_string();
    let arguments = json!({ "command": command });

    thread::push_message(
        state,
        thread_id,
        thread::ChatMessage {
            role: "assistant".into(),
            content: String::new(),
            tool_calls: Some(vec![ToolCall {
                id: Some(call_id.clone()),
                function: ToolCallFunction {
                    name: "shell".into(),
                    arguments: arguments.clone(),
                },
                ..Default::default()
            }]),
            attachments: Vec::new(),
        },
    );
    let _ = ctx.emit(
        &format!("thread://{thread_id}/tool_call"),
        crate::thread::events::ToolCallEvent::native(&call_id, "shell", arguments),
    );

    thread::push_message(
        state,
        thread_id,
        thread::ChatMessage {
            role: "tool".into(),
            content: result.clone(),
            tool_calls: None,
            attachments: Vec::new(),
        },
    );
    let _ = ctx.emit(
        &format!("thread://{thread_id}/tool_result"),
        crate::thread::events::ToolResultEvent::new(&call_id, result.clone()),
    );
    // No turn ran, so no turn end sends what was queued behind it.
    thread::queue::drain(ctx, thread_id);

    Ok(result)
}

#[tauri::command]
pub async fn run_shell_command(
    ctx: State<'_, AppContext>,
    thread_id: String,
    command: String,
) -> Result<String, String> {
    run_user_command(&ctx, &thread_id, &command).await
}
