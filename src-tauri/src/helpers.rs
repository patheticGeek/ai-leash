//! Sub-agents and helpers: the agents a chat starts as it needs them.
//! Nothing is set up beforehand — the chat describes each one in its
//! `spawn_sub_agent` (one-shot) or `start_helper` (long-lived) call: a role ("reviewer"), instructions, and optionally the tools it may
//! use (`ToolRules`), alongside the agent/model/effort it runs on. That
//! description (`HelperSpec`) is stored on the helper's conversation row
//! (`db::sub_agents`), where its guidance (`tools::guidance`) and every tool
//! check — native tools, the MCP bridge, an ACP agent's permission
//! requests — read it.
//!
//! Both are hidden conversations owned by the chat that started them, whose
//! replies are sent back to that chat (`board::messaging::on_turn_end`). A
//! one-shot sub-agent closes itself after its first reply (its result); a
//! long-lived helper stays open, taking messages from the chat and the
//! user, until one of them closes it.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// What the spawning chat said about a helper.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HelperSpec {
    /// A short role name ("reviewer", "test-writer"), shown in the UI.
    #[serde(default)]
    pub role: Option<String>,
    /// Standing instructions for how it works, folded into its guidance.
    #[serde(default)]
    pub instructions: String,
    #[serde(default)]
    pub tools: ToolRules,
    /// Started with `start_helper`: it stays open after each reply. A
    /// `spawn_sub_agent` one closes itself after its first.
    #[serde(default)]
    pub long_lived: bool,
}

impl HelperSpec {
    /// Reads `role`, `instructions`, `tools` and `disallowed_tools` from one
    /// `spawn_sub_agent` task entry (falling back to the call's own, for a
    /// value the entry leaves out). `None` when none is given: a plain
    /// helper with no role or limits.
    pub fn from_args(task: &Value, call: &Value) -> Result<Option<Self>, String> {
        let text = |key: &str| {
            task.get(key)
                .or_else(|| call.get(key))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        };
        let list = |key: &str| -> Result<Vec<String>, String> {
            match task.get(key).or_else(|| call.get(key)) {
                None | Some(Value::Null) => Ok(vec![]),
                Some(Value::String(s)) => Ok(s
                    .split(',')
                    .map(|e| e.trim().to_string())
                    .filter(|e| !e.is_empty())
                    .collect()),
                Some(Value::Array(items)) => Ok(items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(|e| e.trim().to_string())
                    .filter(|e| !e.is_empty())
                    .collect()),
                Some(_) => Err(format!(
                    "`{key}` must be a list of tool names or groups (read, edit, execute)"
                )),
            }
        };
        let spec = HelperSpec {
            role: text("role").map(|r| r.chars().take(40).collect()),
            instructions: text("instructions").unwrap_or_default(),
            tools: ToolRules {
                allow: list("tools")?,
                deny: list("disallowed_tools")?,
            },
            long_lived: false,
        };
        Ok((spec != HelperSpec::default()).then_some(spec))
    }
}

/// Which tools a helper may use. Entries are tool names (`read_file`,
/// `shell`) or the groups below (`read`, `edit`, `execute`). An empty
/// `allow` means every tool; `deny` always wins.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ToolRules {
    #[serde(default)]
    pub allow: Vec<String>,
    #[serde(default)]
    pub deny: Vec<String>,
}

/// Tools every helper keeps whatever its rules say: they only read
/// AI Leash's own guides and this chat's facts.
const ALWAYS_ALLOWED: &[&str] = &["read_guide", "chat_info"];

/// The tool groups a rule can name, and the tools (native and MCP-bridge
/// names alike) in each. ACP tool kinds map onto the same groups
/// (`group_for_acp_kind`).
pub const TOOL_GROUPS: &[(&str, &[&str])] = &[
    (
        "read",
        &[
            "read_file",
            "list_dir",
            "grep",
            "load_skill",
            "list_skills",
            "read_memory",
            "list_actions",
            "read_action",
            "list_tasks",
            "read_task",
            "list_epics",
            "list_sub_agents",
            "read_sub_agent",
            "list_agent_options",
            "read_main_chat",
            "read_main_chat_turn",
            "open_file",
        ],
    ),
    ("edit", &["edit_file", "write_file", "update_memory"]),
    (
        "execute",
        &["shell", "create_action", "run_action", "stop_action"],
    ),
];

/// The group `tool` belongs to, if any.
pub fn group_of(tool: &str) -> Option<&'static str> {
    TOOL_GROUPS
        .iter()
        .find(|(_, tools)| tools.contains(&tool))
        .map(|(group, _)| *group)
}

/// The group an ACP `ToolKind` (as its wire name: `read`, `edit`, …) falls
/// in. `None` (`other`, `switch_mode`, anything new) is only refused when a
/// rule names `other` outright.
pub fn group_for_acp_kind(kind: &str) -> Option<&'static str> {
    match kind {
        "read" | "search" | "think" | "fetch" => Some("read"),
        "edit" | "delete" | "move" => Some("edit"),
        "execute" => Some("execute"),
        _ => None,
    }
}

impl ToolRules {
    pub fn is_unrestricted(&self) -> bool {
        self.allow.is_empty() && self.deny.is_empty()
    }

    fn names(list: &[String], tool: &str) -> bool {
        let group = group_of(tool);
        list.iter().any(|e| {
            e.eq_ignore_ascii_case(tool) || group.is_some_and(|g| e.eq_ignore_ascii_case(g))
        })
    }

    /// Whether a tool AI Leash runs (native, or relayed over the MCP
    /// bridge) may be called.
    pub fn allows_tool(&self, tool: &str) -> bool {
        if ALWAYS_ALLOWED.contains(&tool) {
            return true;
        }
        if Self::names(&self.deny, tool) {
            return false;
        }
        self.allow.is_empty() || Self::names(&self.allow, tool)
    }

    /// Whether an ACP agent's own tool call of `kind` may go ahead — checked
    /// when the agent asks permission for it, ACP's only hook into its tools.
    pub fn allows_acp_kind(&self, kind: &str) -> bool {
        let Some(group) = group_for_acp_kind(kind) else {
            return !self.deny.iter().any(|e| e.eq_ignore_ascii_case("other"));
        };
        let in_group = |e: &String| e.eq_ignore_ascii_case(group) || group_of(e) == Some(group);
        if self.deny.iter().any(|e| e.eq_ignore_ascii_case(group)) {
            return false;
        }
        self.allow.is_empty() || self.allow.iter().any(in_group)
    }

    /// One sentence for the helper's guidance, or `None` when it may use
    /// everything.
    pub fn describe(&self) -> Option<String> {
        if self.is_unrestricted() {
            return None;
        }
        let mut parts = vec![];
        if !self.allow.is_empty() {
            parts.push(format!(
                "You may only use these tools or tool groups: {}.",
                self.allow.join(", ")
            ));
        }
        if !self.deny.is_empty() {
            parts.push(format!("You may not use: {}.", self.deny.join(", ")));
        }
        parts.push(
            "(`read` covers reading and searching files, `edit` changing files, `execute` running commands.) Calls outside this are refused, so don't attempt them; say in your result what you'd have done instead."
                .to_string(),
        );
        Some(parts.join(" "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_spec_comes_from_the_task_then_the_call() {
        let call = json!({ "role": "reviewer", "tools": ["read", "execute"] });
        let task = json!({ "instructions": "Look for races.", "disallowed_tools": "edit, shell" });
        let spec = HelperSpec::from_args(&task, &call).unwrap().unwrap();
        assert_eq!(spec.role.as_deref(), Some("reviewer"));
        assert_eq!(spec.instructions, "Look for races.");
        assert_eq!(spec.tools.allow, ["read", "execute"]);
        assert_eq!(spec.tools.deny, ["edit", "shell"]);
        // The task's own value wins.
        let spec = HelperSpec::from_args(&json!({ "role": "planner" }), &call)
            .unwrap()
            .unwrap();
        assert_eq!(spec.role.as_deref(), Some("planner"));
        // Nothing said: a plain helper.
        assert_eq!(HelperSpec::from_args(&json!({}), &json!({})).unwrap(), None);
        assert!(HelperSpec::from_args(&json!({ "tools": 3 }), &json!({})).is_err());
    }

    #[test]
    fn tool_rules_allow_and_deny_by_name_and_group() {
        let read_only = ToolRules {
            allow: vec!["read".into()],
            deny: vec![],
        };
        assert!(read_only.allows_tool("read_file"));
        assert!(read_only.allows_tool("grep"));
        assert!(!read_only.allows_tool("edit_file"));
        assert!(!read_only.allows_tool("shell"));
        assert!(!read_only.allows_tool("create_tasks"));
        // Guides and chat facts stay.
        assert!(read_only.allows_tool("read_guide"));
        assert!(read_only.allows_tool("chat_info"));

        let no_edits = ToolRules {
            allow: vec![],
            deny: vec!["edit".into(), "shell".into()],
        };
        assert!(no_edits.allows_tool("read_file"));
        assert!(no_edits.allows_tool("run_action"));
        assert!(!no_edits.allows_tool("write_file"));
        assert!(!no_edits.allows_tool("shell"));

        // Deny wins over allow.
        let both = ToolRules {
            allow: vec!["execute".into()],
            deny: vec!["shell".into()],
        };
        assert!(both.allows_tool("run_action"));
        assert!(!both.allows_tool("shell"));

        assert!(ToolRules::default().allows_tool("write_file"));
    }

    #[test]
    fn acp_kinds_follow_the_groups() {
        let read_only = ToolRules {
            allow: vec!["read".into()],
            deny: vec![],
        };
        assert!(read_only.allows_acp_kind("read"));
        assert!(read_only.allows_acp_kind("search"));
        assert!(!read_only.allows_acp_kind("edit"));
        assert!(!read_only.allows_acp_kind("delete"));
        assert!(!read_only.allows_acp_kind("execute"));
        assert!(read_only.allows_acp_kind("other"));

        // Naming one tool of a group lets the agent's kind through.
        let shell_only = ToolRules {
            allow: vec!["shell".into()],
            deny: vec![],
        };
        assert!(shell_only.allows_acp_kind("execute"));
        assert!(!shell_only.allows_acp_kind("edit"));

        let reviewer = ToolRules {
            allow: vec!["read".into(), "execute".into()],
            deny: vec!["edit".into()],
        };
        assert!(!reviewer.allows_acp_kind("edit"));
        assert!(reviewer.allows_acp_kind("execute"));
        assert!(!ToolRules {
            allow: vec![],
            deny: vec!["other".into()]
        }
        .allows_acp_kind("other"));
    }
}
