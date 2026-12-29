//! An agent's `session/request_permission`, v1 or v2, as the one permission
//! prompt the frontend shows (`tools::PermissionRequest`): a shell command,
//! a file change as a diff, or anything else as text. The agent's options
//! are picked by their kind, never by position.

use super::extension::NAMESPACE;
use super::mapping::{summarize_tool_call_content, summarize_v2};
use crate::app_context::AppContext;
use crate::tools::{self, edit_files, PermissionAnswer, PermissionKind};
use agent_client_protocol::v1::schema::{
    PermissionOptionId, PermissionOptionKind, RequestPermissionOutcome, RequestPermissionRequest,
    SelectedPermissionOutcome, ToolCallContent, ToolKind,
};
use agent_client_protocol::v2::schema as v2;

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

    /// A plan-mode proposal: an agent asking to leave plan mode (a
    /// `switch_mode` tool call) with the plan as its text. Answered from the
    /// thread's Plan tab; a rejection goes back as the agent's reject option,
    /// so it can revise the plan, with the user's feedback.
    fn plan(title: String, plan: String) -> Self {
        Self {
            kind: PermissionKind::Plan,
            title,
            detail: plan,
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

/// Shows `ask` and waits for the user's answer.
async fn prompt(ctx: &AppContext, thread_id: &str, ask: Ask) -> PermissionAnswer {
    tools::request_permission_with_reason(
        ctx, thread_id, ask.kind, ask.title, ask.detail, ask.reason,
    )
    .await
}

pub(super) async fn bridge_acp_permission(
    ctx: &AppContext,
    thread_id: &str,
    request: &RequestPermissionRequest,
) -> RequestPermissionOutcome {
    let fields = &request.tool_call.fields;
    let edits = edits_ask(
        ctx,
        thread_id,
        fields.title.as_deref(),
        fields.raw_input.as_ref(),
    );
    let ask = edits.await.unwrap_or_else(|| ask_v1(request));
    let kind = ask.kind;
    let answer = prompt(ctx, thread_id, ask).await;
    let options: Vec<(OptionKind, String)> = request
        .options
        .iter()
        .map(|o| (OptionKind::of_v1(&o.kind), o.option_id.to_string()))
        .collect();
    match answer_option(&options, kind, &answer) {
        Some(id) => RequestPermissionOutcome::Selected(
            SelectedPermissionOutcome::new(PermissionOptionId::new(id))
                .meta(feedback_meta(&answer)),
        ),
        None => RequestPermissionOutcome::Cancelled,
    }
}

/// A call of our own `edit_files`, as the diff it would make: the agent only
/// has the call's arguments to show. `None` for any other call.
async fn edits_ask(
    ctx: &AppContext,
    thread_id: &str,
    title: Option<&str>,
    input: Option<&serde_json::Value>,
) -> Option<Ask> {
    // "ai-leash: edit_files", "mcp__ai-leash__edit_files": each agent has its
    // own way to name a server's tool.
    title.filter(|t| t.contains("ai-leash") && t.contains(edit_files::EDIT_FILES))?;
    let input = input.filter(|input| input.get("edits").is_some())?;
    let root = crate::commands::get_thread_cwd(&ctx.state, thread_id).ok()?;
    Some(match edit_files::plan_soon(&root, input).await {
        Ok(plan) => Ask::edit(plan.title(), plan.diff()),
        // They may fit by the time the call runs, so it's still asked.
        Err(why) => Ask {
            reason: Some(format!(
                "As the files are now, these edits don't fit. {why}"
            )),
            ..Ask::other("Edit files".into(), input_lines(Some(input)))
        },
    })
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
    if fields.kind == Some(ToolKind::SwitchMode) && !content.is_empty() {
        return Ask::plan(title, summarize_tool_call_content(&content));
    }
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
/// `subject` saying what it's about. Also says whether the user said no, for
/// the turn's denial count (`acp::ledger`): a refusal usually goes back as a
/// cancel, which the outcome alone doesn't tell apart from one.
pub(super) async fn bridge_acp_permission_v2(
    ctx: &AppContext,
    thread_id: &str,
    request: &v2::RequestPermissionRequest,
) -> (v2::RequestPermissionOutcome, bool) {
    let call = match &request.subject {
        Some(v2::RequestPermissionSubject::ToolCall(subject)) => Some(&subject.tool_call),
        _ => None,
    };
    let title = call.and_then(|call| call.title.value()).map(String::as_str);
    let input = call.and_then(|call| call.raw_input.value());
    let edits = edits_ask(ctx, thread_id, title, input).await;
    let ask = edits.unwrap_or_else(|| ask_v2(request));
    let kind = ask.kind;
    let answer = prompt(ctx, thread_id, ask).await;
    let options: Vec<(OptionKind, String)> = request
        .options
        .iter()
        .map(|o| (OptionKind::of_v2(&o.kind), o.option_id.to_string()))
        .collect();
    let outcome = match answer_option(&options, kind, &answer) {
        Some(id) => v2::RequestPermissionOutcome::Selected(
            v2::SelectedPermissionOutcome::new(v2::PermissionOptionId::new(id))
                .meta(feedback_meta(&answer)),
        ),
        None => v2::CancelledPermissionOutcome::new().into(),
    };
    (outcome, !answer.approved)
}

/// The option an answer picks: approving picks as `pick_option` does; a
/// rejected plan picks the agent's reject-once option, so the agent hears
/// "not this plan" and can revise it (not a cancel, which ends the turn);
/// any other refusal, or a plan with no such option, is a cancel (`None`).
fn answer_option(
    options: &[(OptionKind, String)],
    kind: PermissionKind,
    answer: &PermissionAnswer,
) -> Option<String> {
    if answer.approved || kind != PermissionKind::Plan {
        return pick_option(options, answer.approved);
    }
    options
        .iter()
        .find(|(k, _)| *k == OptionKind::RejectOnce)
        .map(|(_, id)| id.clone())
}

/// The user's feedback on a rejected plan, under our namespace in the
/// selected outcome's `_meta` (`feedback`); an agent that doesn't read it
/// just sees the rejection.
fn feedback_meta(answer: &PermissionAnswer) -> Option<serde_json::Map<String, serde_json::Value>> {
    let feedback = answer.feedback.as_ref()?;
    let mut meta = serde_json::Map::new();
    meta.insert(
        NAMESPACE.into(),
        serde_json::json!({ "feedback": feedback }),
    );
    Some(meta)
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
            if call.kind.value() == Some(&v2::ToolKind::SwitchMode) {
                let content = call.content.value().cloned().unwrap_or_default();
                let plan = description
                    .clone()
                    .or_else(|| (!content.is_empty()).then(|| summarize_v2(&content)));
                if let Some(plan) = plan {
                    return Ask::plan(request.title.clone(), plan);
                }
            }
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

/// A permission option's kind, as far as picking one goes.
#[derive(PartialEq, Clone, Copy, Debug)]
enum OptionKind {
    AllowOnce,
    AllowAlways,
    RejectOnce,
    Other,
}

impl OptionKind {
    fn of_v1(kind: &PermissionOptionKind) -> Self {
        match kind {
            PermissionOptionKind::AllowOnce => Self::AllowOnce,
            PermissionOptionKind::AllowAlways => Self::AllowAlways,
            PermissionOptionKind::RejectOnce => Self::RejectOnce,
            _ => Self::Other,
        }
    }

    fn of_v2(kind: &v2::PermissionOptionKind) -> Self {
        match kind {
            v2::PermissionOptionKind::AllowOnce => Self::AllowOnce,
            v2::PermissionOptionKind::AllowAlways => Self::AllowAlways,
            v2::PermissionOptionKind::RejectOnce => Self::RejectOnce,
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
    use agent_client_protocol::v1::schema::PermissionOption;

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
            .map(|o| (OptionKind::of_v1(&o.kind), o.option_id.to_string()))
            .collect();
        pick_option(&kinds, approved).map(PermissionOptionId::new)
    }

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

    /// An agent asking to leave plan mode (a `switch_mode` call) with the
    /// plan as its text is a plan prompt, on v2 and v1 alike.
    #[test]
    fn a_switch_mode_request_with_a_plan_is_a_plan_prompt() {
        let v2: v2::RequestPermissionRequest = serde_json::from_value(serde_json::json!({
            "sessionId": "s",
            "title": "Approve this plan?",
            "description": "# Plan\n- a",
            "subject": { "type": "tool_call", "toolCall": {
                "toolCallId": "c1", "title": "Present the plan", "kind": "switch_mode",
            }},
            "options": [{ "optionId": "yes", "name": "Yes", "kind": "allow_once" }],
        }))
        .unwrap();
        assert_eq!(
            ask_v2(&v2),
            Ask::plan("Approve this plan?".into(), "# Plan\n- a".into())
        );
        let v1: RequestPermissionRequest = serde_json::from_value(serde_json::json!({
            "sessionId": "s",
            "toolCall": {
                "toolCallId": "c1", "title": "Ready to code?", "kind": "switch_mode",
                "content": [{ "type": "content", "content": { "type": "text", "text": "Do a" } }],
            },
            "options": [{ "optionId": "yes", "name": "Yes", "kind": "allow_once" }],
        }))
        .unwrap();
        assert_eq!(ask_v1(&v1).kind, PermissionKind::Plan);
        assert_eq!(ask_v1(&v1).detail, "Do a");
        // With nothing to read, it's an ordinary prompt.
        let bare: v2::RequestPermissionRequest = serde_json::from_value(serde_json::json!({
            "sessionId": "s",
            "title": "Switch mode?",
            "subject": { "type": "tool_call", "toolCall": {
                "toolCallId": "c1", "title": "Switch", "kind": "switch_mode",
            }},
            "options": [{ "optionId": "yes", "name": "Yes", "kind": "allow_once" }],
        }))
        .unwrap();
        assert_eq!(ask_v2(&bare).kind, PermissionKind::Acp);
    }

    /// A rejected plan picks the agent's reject option (so it can revise),
    /// with the feedback in `_meta`; any other refusal is a cancel.
    #[test]
    fn a_rejected_plan_picks_reject_with_feedback() {
        let options = vec![
            (OptionKind::AllowOnce, "yes".to_string()),
            (OptionKind::RejectOnce, "no".to_string()),
        ];
        let rejected = PermissionAnswer {
            approved: false,
            is_always: false,
            feedback: Some("Use SQLite".into()),
        };
        assert_eq!(
            answer_option(&options, PermissionKind::Plan, &rejected).as_deref(),
            Some("no")
        );
        assert_eq!(
            answer_option(&options, PermissionKind::Acp, &rejected),
            None
        );
        assert_eq!(
            answer_option(
                &options,
                PermissionKind::Plan,
                &PermissionAnswer::approved()
            )
            .as_deref(),
            Some("yes")
        );
        // No reject option to pick: a cancel.
        let allow_only = vec![(OptionKind::AllowOnce, "yes".to_string())];
        assert_eq!(
            answer_option(&allow_only, PermissionKind::Plan, &rejected),
            None
        );
        let outcome = v2::SelectedPermissionOutcome::new(v2::PermissionOptionId::new("no"))
            .meta(feedback_meta(&rejected));
        assert_eq!(
            serde_json::to_value(&outcome).unwrap(),
            serde_json::json!({
                "optionId": "no",
                "_meta": { "sh.pgd.ai-leash": { "feedback": "Use SQLite" } },
            })
        );
        assert!(feedback_meta(&PermissionAnswer::approved()).is_none());
    }

    /// Asks as an agent does for its call `title` with `input`, and answers
    /// yes. What the prompt showed.
    async fn asked(
        title: &str,
        input: serde_json::Value,
    ) -> ai_leash_protocol::prompts::PermissionRequest {
        use crate::thread::live::tests::{open_thread, THREAD};
        let t = crate::app_context::tests::test_context();
        open_thread(&t);
        std::fs::write(t.ctx.paths.config_dir().join("a.txt"), "one\n").unwrap();
        let request: v2::RequestPermissionRequest = serde_json::from_value(serde_json::json!({
            "sessionId": "s",
            "title": title,
            "subject": { "type": "tool_call", "toolCall": {
                "toolCallId": "c", "title": title, "kind": "other", "rawInput": input,
            } },
            "options": [{ "optionId": "yes", "name": "Yes", "kind": "allow_once" }],
        }))
        .unwrap();
        let (_, shown) = tokio::join!(
            bridge_acp_permission_v2(&t.ctx, THREAD, &request),
            crate::test_support::answer_next(&t.ctx, true),
        );
        shown
    }

    #[tokio::test]
    async fn our_own_edits_are_asked_as_the_diff_they_make() {
        let edits = |old: &str| {
            serde_json::json!({ "edits": [
                { "path": "a.txt", "old_text": old, "new_text": "two" },
                { "path": "b.txt", "action": "create", "new_text": "b\n" },
            ] })
        };
        let shown = asked("ai-leash: edit_files", edits("one")).await;
        assert_eq!(shown.kind, PermissionKind::Edit);
        assert_eq!(shown.title, "Edit 2 files");
        assert!(shown.detail.contains("-one\n+two\n"), "{}", shown.detail);
        assert!(shown.detail.contains("+++ b/b.txt\n"), "{}", shown.detail);

        let shown = asked("ai-leash: edit_files", edits("three")).await;
        assert_eq!(shown.kind, PermissionKind::Acp);
        assert!(shown.detail.contains("three"), "{}", shown.detail);
        assert!(shown
            .reason
            .unwrap()
            .contains("`old_text` isn't in the file"));

        // Another server's tool of that name is none of ours.
        let shown = asked("files: edit_files", edits("one")).await;
        assert_eq!(shown.kind, PermissionKind::Acp);
        assert_eq!(shown.reason, None);
    }
}
