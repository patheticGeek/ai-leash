//! An agent's `session/request_permission`, v1 or v2, as the one permission
//! prompt the frontend shows (`tools::PermissionRequest`): a shell command,
//! a file change as a diff, or anything else as text. The agent's options
//! are picked by their kind, never by position.

use super::mapping::{summarize_tool_call_content, summarize_v2};
use crate::state::AppState;
use crate::tools::{self, PermissionKind};
use agent_client_protocol::v1::schema::{
    PermissionOption, PermissionOptionId, PermissionOptionKind, RequestPermissionOutcome,
    RequestPermissionRequest, SelectedPermissionOutcome, ToolCallContent, ToolKind,
};
use agent_client_protocol::v2::schema as v2;
use tauri::{AppHandle, Manager};

/// What the prompt shows, whichever protocol asked.
#[derive(Debug, PartialEq)]
struct Ask {
    kind: PermissionKind,
    title: String,
    detail: String,
    /// The agent's own words about a command, shown under it.
    reason: Option<String>,
}

impl Ask {
    /// A shell command: the command as the code, the agent's description of
    /// it as the reason (the same shape as a native shell request).
    fn command(command: String, reason: Option<String>) -> Self {
        Self {
            kind: PermissionKind::Shell,
            title: "Run shell command".into(),
            detail: command,
            reason: reason.filter(|r| !r.trim().is_empty()),
        }
    }

    /// A file change, as the diff to approve.
    fn edit(title: String, diff: String) -> Self {
        Self {
            kind: PermissionKind::Edit,
            title,
            detail: diff,
            reason: None,
        }
    }

    fn other(title: String, detail: String) -> Self {
        Self {
            kind: PermissionKind::Acp,
            title,
            detail,
            reason: None,
        }
    }
}

/// Shows `ask` and waits for the user's yes or no.
async fn prompt(app: &AppHandle, session_id: &str, ask: Ask) -> bool {
    let state = app.state::<AppState>();
    tools::request_permission_with_reason(
        app, &state, session_id, ask.kind, ask.title, ask.detail, ask.reason,
    )
    .await
}

pub(super) async fn bridge_acp_permission(
    app: &AppHandle,
    session_id: &str,
    request: &RequestPermissionRequest,
) -> RequestPermissionOutcome {
    let approved = prompt(app, session_id, ask_v1(request)).await;
    match select_permission_option(&request.options, approved) {
        Some(option_id) => {
            RequestPermissionOutcome::Selected(SelectedPermissionOutcome::new(option_id))
        }
        None => RequestPermissionOutcome::Cancelled,
    }
}

/// A v1 request names only its tool call: an `execute` call is a command
/// (the call's own text as the reason), one with full-text diffs is a file
/// change, anything else its title and content (or, with no content, the
/// paths it names).
fn ask_v1(request: &RequestPermissionRequest) -> Ask {
    let fields = &request.tool_call.fields;
    let title = fields
        .title
        .clone()
        .unwrap_or_else(|| "ACP tool call".to_string());
    let content = fields.content.clone().unwrap_or_default();
    if fields.kind == Some(ToolKind::Execute) {
        let reason = (!content.is_empty()).then(|| summarize_tool_call_content(&content));
        return Ask::command(execute_command(fields.raw_input.as_ref(), &title), reason);
    }
    let diffs: Vec<String> = content
        .iter()
        .filter_map(|c| match c {
            ToolCallContent::Diff(d) => Some(format!(
                "{}\n{}",
                d.path.display(),
                tools::diff_text(d.old_text.as_deref().unwrap_or(""), &d.new_text)
            )),
            _ => None,
        })
        .collect();
    if !diffs.is_empty() && diffs.len() == content.len() {
        return Ask::edit(title, diffs.join("\n"));
    }
    // A call with no content yet is about its locations, if it names any
    // (nothing has run, so "(no output)" would be wrong), or else its
    // arguments.
    if content.is_empty() {
        let paths: Vec<String> = fields
            .locations
            .iter()
            .flatten()
            .map(|l| l.path.display().to_string())
            .collect();
        let detail = if paths.is_empty() {
            input_lines(fields.raw_input.as_ref())
        } else {
            paths.join("\n")
        };
        return Ask::other(title, detail);
    }
    Ask::other(title, summarize_tool_call_content(&content))
}

/// `bridge_acp_permission` for ACP v2, where the request names itself: a
/// required `title` (the prompt copy), an optional `description`, and a
/// `subject` saying what it's about.
pub(super) async fn bridge_acp_permission_v2(
    app: &AppHandle,
    session_id: &str,
    request: &v2::RequestPermissionRequest,
) -> v2::RequestPermissionOutcome {
    let approved = prompt(app, session_id, ask_v2(request)).await;
    let options: Vec<(OptionKind, String)> = request
        .options
        .iter()
        .map(|o| (OptionKind::of_v2(&o.kind), o.option_id.to_string()))
        .collect();
    match pick_option(&options, approved) {
        Some(id) => v2::RequestPermissionOutcome::Selected(v2::SelectedPermissionOutcome::new(
            v2::PermissionOptionId::new(id),
        )),
        None => v2::CancelledPermissionOutcome::new().into(),
    }
}

/// A `command` subject is a command; a `tool_call` subject an `execute`
/// call's command, a change with a patch as that patch, or else the
/// request's description, or the call's content when it has none (a
/// change without a patch named in the present tense: it hasn't happened).
fn ask_v2(request: &v2::RequestPermissionRequest) -> Ask {
    let description = request.description.clone().filter(|d| !d.trim().is_empty());
    match &request.subject {
        Some(v2::RequestPermissionSubject::Command(command)) => Ask::command(
            command.command.clone(),
            description.or_else(|| Some(request.title.clone())),
        ),
        Some(v2::RequestPermissionSubject::ToolCall(subject)) => {
            let call = &subject.tool_call;
            if call.kind.value() == Some(&v2::ToolKind::Execute) {
                let call_title = call.title.value().cloned().unwrap_or_default();
                return Ask::command(
                    execute_command(call.raw_input.value(), &call_title),
                    description.or_else(|| Some(request.title.clone())),
                );
            }
            let content = call.content.value().cloned().unwrap_or_default();
            let patches: Vec<&str> = content
                .iter()
                .filter_map(|c| match c {
                    v2::ToolCallContent::Diff(d) => d.patch.as_ref().map(|p| p.text.as_str()),
                    _ => None,
                })
                .collect();
            if !patches.is_empty() {
                return Ask::edit(request.title.clone(), patches.join("\n"));
            }
            let detail = description.unwrap_or_else(|| {
                let changes: Vec<String> = content.iter().filter_map(planned_change).collect();
                if changes.is_empty() {
                    if content.is_empty() {
                        input_lines(call.raw_input.value())
                    } else {
                        summarize_v2(&content)
                    }
                } else {
                    changes.join("\n")
                }
            });
            Ask::other(request.title.clone(), detail)
        }
        _ => Ask::other(request.title.clone(), description.unwrap_or_default()),
    }
}

/// A call's arguments as `key: value` lines, for a request that says nothing
/// else about itself (an MCP tool with no description or content): what the
/// user is asked to approve. Strings as they are, anything else as JSON.
fn input_lines(raw_input: Option<&serde_json::Value>) -> String {
    match raw_input {
        Some(serde_json::Value::Object(fields)) => fields
            .iter()
            .filter(|(_, v)| !v.is_null())
            .map(|(k, v)| match v {
                serde_json::Value::String(s) => format!("{k}: {s}"),
                other => format!("{k}: {other}"),
            })
            .collect::<Vec<_>>()
            .join("\n"),
        Some(serde_json::Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    }
}

/// A diff the call would make, before it's made: "Create a.rs".
fn planned_change(content: &v2::ToolCallContent) -> Option<String> {
    let v2::ToolCallContent::Diff(d) = content else {
        return None;
    };
    let lines: Vec<String> = d
        .changes
        .iter()
        .map(|c| match &c.operation {
            v2::DiffChangeOperation::Add(p) => format!("Create {}", p.path.0.display()),
            v2::DiffChangeOperation::Delete(p) => format!("Delete {}", p.path.0.display()),
            v2::DiffChangeOperation::Modify(p) => format!("Edit {}", p.path.0.display()),
            v2::DiffChangeOperation::Move(p) => {
                format!("Move {} to {}", p.old_path.0.display(), p.path.0.display())
            }
            v2::DiffChangeOperation::Copy(p) => {
                format!("Copy {} to {}", p.old_path.0.display(), p.path.0.display())
            }
            _ => "Change files".to_string(),
        })
        .collect();
    (!lines.is_empty()).then(|| lines.join("\n"))
}

/// The command of an `execute` tool call: `rawInput.command` when the agent
/// sends one (a string, or an argv array joined with spaces), else the title
/// with a surrounding Markdown code span (`` `cmd` ``) stripped.
fn execute_command(raw_input: Option<&serde_json::Value>, title: &str) -> String {
    let from_input = raw_input
        .and_then(|v| v.get("command"))
        .and_then(|c| match c {
            serde_json::Value::String(s) => Some(s.clone()),
            serde_json::Value::Array(a) => Some(
                a.iter()
                    .filter_map(|p| p.as_str())
                    .collect::<Vec<_>>()
                    .join(" "),
            ),
            _ => None,
        });
    from_input
        .filter(|c| !c.trim().is_empty())
        .unwrap_or_else(|| {
            let t = title.trim();
            t.strip_prefix('`')
                .and_then(|t| t.strip_suffix('`'))
                .unwrap_or(t)
                .to_string()
        })
}

/// Collapses ACP's multi-option permission request down to our existing
/// boolean approve/deny UI. Approve prefers `AllowOnce`, falls back to
/// `AllowAlways`, and — if the agent offers no Allow* option at all — falls
/// back to the first option offered. Deny always maps to `None` (the caller
/// turns that into `RequestPermissionOutcome::Cancelled`, a legitimate
/// protocol response), regardless of what options were offered.
fn select_permission_option(
    options: &[PermissionOption],
    approved: bool,
) -> Option<PermissionOptionId> {
    let kinds: Vec<(OptionKind, String)> = options
        .iter()
        .map(|o| {
            let kind = match o.kind {
                PermissionOptionKind::AllowOnce => OptionKind::AllowOnce,
                PermissionOptionKind::AllowAlways => OptionKind::AllowAlways,
                _ => OptionKind::Other,
            };
            (kind, o.option_id.to_string())
        })
        .collect();
    pick_option(&kinds, approved).map(PermissionOptionId::new)
}

/// A permission option's kind, as far as picking one goes.
#[derive(PartialEq, Clone, Copy)]
enum OptionKind {
    AllowOnce,
    AllowAlways,
    Other,
}

impl OptionKind {
    fn of_v2(kind: &v2::PermissionOptionKind) -> Self {
        match kind {
            v2::PermissionOptionKind::AllowOnce => Self::AllowOnce,
            v2::PermissionOptionKind::AllowAlways => Self::AllowAlways,
            _ => Self::Other,
        }
    }
}

/// `select_permission_option`'s rule over either version's options.
fn pick_option(options: &[(OptionKind, String)], approved: bool) -> Option<String> {
    if !approved {
        return None;
    }
    options
        .iter()
        .find(|(k, _)| *k == OptionKind::AllowOnce)
        .or_else(|| options.iter().find(|(k, _)| *k == OptionKind::AllowAlways))
        .or_else(|| options.first())
        .map(|(_, id)| id.clone())
}

#[cfg(test)]
mod tests {
    #[test]
    fn execute_command_prefers_raw_input() {
        let input = serde_json::json!({ "command": "npm run build", "description": "Build it" });
        assert_eq!(
            execute_command(Some(&input), "`npm run build`"),
            "npm run build"
        );
        let argv = serde_json::json!({ "command": ["git", "status"] });
        assert_eq!(execute_command(Some(&argv), "Run"), "git status");
    }

    #[test]
    fn execute_command_falls_back_to_the_title() {
        assert_eq!(execute_command(None, "`ls -la`"), "ls -la");
        assert_eq!(execute_command(None, "cargo test"), "cargo test");
        let empty = serde_json::json!({ "command": "" });
        assert_eq!(execute_command(Some(&empty), "`pwd`"), "pwd");
    }

    use super::*;

    fn option(id: &str, kind: PermissionOptionKind) -> PermissionOption {
        PermissionOption::new(id.to_string(), id.to_string(), kind)
    }

    #[test]
    fn prefers_allow_once_when_approved() {
        let options = vec![
            option("allow-always", PermissionOptionKind::AllowAlways),
            option("allow-once", PermissionOptionKind::AllowOnce),
        ];
        let picked = select_permission_option(&options, true).unwrap();
        assert_eq!(picked.to_string(), "allow-once");
    }

    #[test]
    fn falls_back_to_allow_always_when_no_allow_once() {
        let options = vec![option("allow-always", PermissionOptionKind::AllowAlways)];
        let picked = select_permission_option(&options, true).unwrap();
        assert_eq!(picked.to_string(), "allow-always");
    }

    #[test]
    fn falls_back_to_first_option_when_no_allow_kind_offered() {
        let options = vec![option("reject-once", PermissionOptionKind::RejectOnce)];
        let picked = select_permission_option(&options, true).unwrap();
        assert_eq!(picked.to_string(), "reject-once");
    }

    #[test]
    fn v2_picks_by_kind_not_position() {
        let request: v2::RequestPermissionRequest = serde_json::from_value(serde_json::json!({
            "sessionId": "s",
            "title": "Run the tests?",
            "subject": { "type": "command", "command": "cargo test", "cwd": "/p" },
            "options": [
                { "optionId": "no", "name": "No", "kind": "reject_once" },
                { "optionId": "always", "name": "Always", "kind": "allow_always" },
                { "optionId": "yes", "name": "Yes", "kind": "allow_once" },
            ],
        }))
        .unwrap();
        let options: Vec<(OptionKind, String)> = request
            .options
            .iter()
            .map(|o| (OptionKind::of_v2(&o.kind), o.option_id.to_string()))
            .collect();
        assert_eq!(pick_option(&options, true).as_deref(), Some("yes"));
        assert_eq!(pick_option(&options, false), None);
        assert!(matches!(
            request.subject,
            Some(v2::RequestPermissionSubject::Command(ref c)) if c.command == "cargo test"
        ));
    }

    #[test]
    fn deny_always_maps_to_none() {
        let options = vec![option("allow-once", PermissionOptionKind::AllowOnce)];
        assert!(select_permission_option(&options, false).is_none());
    }

    /// A v2 write: its patch is the diff to approve; without one, the change
    /// is named as it will be ("Create", not "Created": it hasn't happened).
    #[test]
    fn v2_changes_show_as_diffs_or_planned_changes() {
        let request = |content: serde_json::Value| -> v2::RequestPermissionRequest {
            serde_json::from_value(serde_json::json!({
                "sessionId": "s",
                "title": "Create file: notes.md",
                "subject": { "type": "tool_call", "toolCall": {
                    "toolCallId": "c1", "title": "Create notes.md", "kind": "edit",
                    "content": content,
                }},
                "options": [{ "optionId": "yes", "name": "Yes", "kind": "allow_once" }],
            }))
            .unwrap()
        };
        let with_patch = ask_v2(&request(serde_json::json!([{
            "type": "diff",
            "changes": [{ "operation": "add", "path": "/p/notes.md" }],
            "patch": { "format": "git_patch", "text": "+hello" },
        }])));
        assert_eq!(
            with_patch,
            Ask::edit("Create file: notes.md".into(), "+hello".into())
        );
        let without = ask_v2(&request(serde_json::json!([{
            "type": "diff",
            "changes": [{ "operation": "add", "path": "/p/notes.md" }],
        }])));
        assert_eq!(
            without,
            Ask::other("Create file: notes.md".into(), "Create /p/notes.md".into())
        );
    }

    /// A tool call that says nothing else about itself (an MCP tool) shows
    /// its arguments in the order the agent sent them, on v2 and v1 alike.
    #[test]
    fn a_bare_tool_call_shows_its_arguments() {
        let v2: v2::RequestPermissionRequest = serde_json::from_value(serde_json::json!({
            "sessionId": "s",
            "title": "ai-leash: shell",
            "subject": { "type": "tool_call", "toolCall": {
                "toolCallId": "c1", "title": "ai-leash: shell",
                "rawInput": { "command": "pnpm test", "background": false, "title": null },
            }},
            "options": [{ "optionId": "yes", "name": "Yes", "kind": "allow_once" }],
        }))
        .unwrap();
        assert_eq!(
            ask_v2(&v2),
            Ask::other(
                "ai-leash: shell".into(),
                "command: pnpm test\nbackground: false".into()
            )
        );
        let v1: RequestPermissionRequest = serde_json::from_value(serde_json::json!({
            "sessionId": "s",
            "toolCall": {
                "toolCallId": "c1", "title": "ai-leash: shell",
                "rawInput": { "command": "pnpm test" },
            },
            "options": [{ "optionId": "yes", "name": "Yes", "kind": "allow_once" }],
        }))
        .unwrap();
        assert_eq!(
            ask_v1(&v1),
            Ask::other("ai-leash: shell".into(), "command: pnpm test".into())
        );
    }

    /// A v1 write with full texts is a diff; an `execute` call a command.
    #[test]
    fn v1_requests_map_to_the_same_prompts() {
        let request = |call: serde_json::Value| -> RequestPermissionRequest {
            serde_json::from_value(serde_json::json!({
                "sessionId": "s",
                "toolCall": call,
                "options": [{ "optionId": "yes", "name": "Yes", "kind": "allow_once" }],
            }))
            .unwrap()
        };
        let write = ask_v1(&request(serde_json::json!({
            "toolCallId": "w1", "title": "Write a.txt", "kind": "edit",
            "content": [{ "type": "diff", "path": "/p/a.txt", "oldText": null, "newText": "hi\n" }],
        })));
        assert_eq!(
            write,
            Ask::edit("Write a.txt".into(), "/p/a.txt\n+ hi\n".into())
        );
        let run = ask_v1(&request(serde_json::json!({
            "toolCallId": "r1", "title": "`ls`", "kind": "execute",
        })));
        assert_eq!(run, Ask::command("ls".into(), None));
        // No content (a file write announced only by its location).
        let bare = ask_v1(&request(serde_json::json!({
            "toolCallId": "c1", "title": "Create file", "kind": "edit",
            "rawInput": { "fileName": "/p/hello.txt" },
            "locations": [{ "path": "/p/hello.txt" }],
        })));
        assert_eq!(
            bare,
            Ask::other("Create file".into(), "/p/hello.txt".into())
        );
    }
}
