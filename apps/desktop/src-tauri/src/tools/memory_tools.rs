use super::{diff_text, fix_literal_escapes, request_permission};
use crate::chat_context::AgentBackend;
use crate::context;
use crate::state::AppState;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, State};

pub(super) async fn update_memory(
    app: &AppHandle,
    state: &State<'_, AppState>,
    caller: AgentBackend,
    session_id: &str,
    root: &Path,
    args: &Value,
) -> Result<String, String> {
    let scope = args
        .get("scope")
        .and_then(|v| v.as_str())
        .ok_or("missing `scope`")?;
    let global = match scope {
        "project" => false,
        "global" => true,
        other => {
            return Err(format!(
                "invalid `scope` {other:?}, expected \"project\" or \"global\""
            ))
        }
    };
    if !global && !crate::commands::session_has_project(state.inner(), session_id) {
        return Err(super::needs_project("project memory"));
    }
    let new_content = args
        .get("content")
        .and_then(|v| v.as_str())
        .map(fix_literal_escapes)
        .ok_or("missing `content`")?;
    let path = context::memory_path(root, global)
        .ok_or("could not determine the global memory file location")?;
    let old_content = std::fs::read_to_string(&path).unwrap_or_default();

    let detail = diff_text(&old_content, &new_content);
    let approved = request_permission(
        app,
        state,
        caller,
        session_id,
        super::PermissionKind::Edit,
        false,
        format!("Update {scope} memory"),
        detail,
    )
    .await;
    if !approved {
        return Ok("The user denied permission to update memory.".into());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, &new_content).map_err(|e| e.to_string())?;
    Ok(format!(
        "Updated {scope} memory ({} bytes)",
        new_content.len()
    ))
}

pub(super) fn load_skill(
    state: &State<'_, AppState>,
    session_id: &str,
    root: &Path,
    args: &Value,
) -> Result<String, String> {
    let name = args
        .get("name")
        .and_then(|v| v.as_str())
        .ok_or("missing `name`")?;
    let touched: Vec<PathBuf> = state
        .touched_dirs
        .lock()
        .unwrap()
        .get(session_id)
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .collect();
    let project = crate::commands::session_has_project(state.inner(), session_id).then_some(root);
    match context::load_skill_body(project, &touched, name) {
        Some(body) => Ok(body),
        None => {
            let available: Vec<String> = context::list_skills(project, &touched)
                .into_iter()
                .map(|s| s.name)
                .collect();
            let hint = if available.is_empty() {
                "There are no skills available in this project.".to_string()
            } else {
                format!("Available skills: {}.", available.join(", "))
            };
            Ok(format!(
                "No skill named `{name}` found. {hint} Tools (read_file, edit_file, write_file, list_dir, grep, shell) are called directly and are never loaded as skills."
            ))
        }
    }
}

/// Shared by the native tool list and the MCP bridge (see
/// `action_tools::action_defs`), so both describe skills identically.
pub(crate) fn load_skill_def() -> Value {
    json!({
        "name": "load_skill",
        "description": "Load the full instructions for a skill listed under \"Available skills\" in your system prompt (or, for an external agent, in this server's instructions), by its exact name. Only use this for names listed there — your other tools are called directly and are never loaded as skills.",
        "parameters": {
            "type": "object",
            "properties": {
                "name": { "type": "string", "description": "Exact name of the skill to load" }
            },
            "required": ["name"]
        }
    })
}
