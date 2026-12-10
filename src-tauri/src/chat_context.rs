//! What kind of chat a conversation is, for the guidance's "This chat"
//! section (`tools::guidance::guidance`): a project's board chat, a task's
//! chat, a sub-agent, a side chat, or a plain chat. Built from the conversation row
//! (`role`, `task_id`, whether it has a `worktree_path`) plus the task and sub-agent tables,
//! so it's the same facts whether the native loop (`chat::agent_loop`)
//! rebuilds its system prompt or an ACP agent's MCP bridge is spawned
//! (`acp::discovery::mcp_servers_for`, which hands it over as JSON in
//! `mcp_bridge::CHAT_CONTEXT_ENV`).

use crate::db::{self, Db};
use crate::helpers::{HelperSpec, ToolRules};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// Which kind of agent reads the guidance. The native loop has AI Leash's
/// own file/shell tools; an ACP agent has its own and reaches AI Leash's
/// through the MCP bridge, so the tool rules differ.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AgentBackend {
    Native,
    Acp,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ChatKind {
    /// A chat with no role on the board.
    Plain,
    /// A chat that belongs to no project at all (an empty `project_root`),
    /// run in `commands::chats_root`. It can be tied to one with
    /// `attach_to_project` (`tools::attach_project`). Its sub-agents and side
    /// chats keep their own kind; `ChatContext::has_project` says they're
    /// projectless too.
    Projectless,
    /// The project's board chat (`role = 'project'`).
    Project,
    /// A board task's own chat. Whether it has its own worktree is
    /// `ChatContext::in_worktree`.
    Task { number: i64, title: String },
    /// A helper (`crate::helpers`): a long-lived sub-agent; `parent` is the
    /// conversation that spawned it, `helper` what that chat said about it
    /// (role, instructions, tool limits), if anything.
    SubAgent {
        parent: String,
        #[serde(default)]
        helper: Option<Box<HelperSpec>>,
    },
    /// A throwaway chat for a side question (`db::ensure_side_chat`), opened
    /// from `main`. `main_label` names that chat for the guidance: "the
    /// project chat", "the chat of Task 12, *Fix it*", or "the chat
    /// *Its title*".
    Side { main: String, main_label: String },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatContext {
    pub kind: ChatKind,
    pub backend: AgentBackend,
    /// Empty, like `project_root`, when the chat has no project.
    pub project_name: String,
    /// The project folder, or empty when the chat has no project (see
    /// `has_project`).
    pub project_root: String,
    /// Whether this chat works in a worktree of its own (a sub-agent: its
    /// parent's) rather than the project's main checkout. Only the fact is
    /// passed on, not the path or branch: the agent's working folder is the
    /// worktree, and `git branch` names the branch.
    pub in_worktree: bool,
}

impl ChatContext {
    /// Sub-agents and side chats don't get `spawn_sub_agent` and friends:
    /// a sub-agent can't nest them, and a side chat is a quick question.
    pub fn allows_sub_agents(&self) -> bool {
        !matches!(self.kind, ChatKind::SubAgent { .. } | ChatKind::Side { .. })
    }

    /// The tool limits the spawning chat gave this helper; `None` for
    /// anything but a helper spawned with some.
    pub fn tool_rules(&self) -> Option<&ToolRules> {
        match &self.kind {
            ChatKind::SubAgent {
                helper: Some(h), ..
            } if !h.tools.is_unrestricted() => Some(&h.tools),
            _ => None,
        }
    }

    /// Whether this chat may call `tool` at all under its helper's limits.
    pub fn allows_tool(&self, tool: &str) -> bool {
        self.tool_rules().is_none_or(|r| r.allows_tool(tool))
    }

    /// Whether the chat belongs to a project. A projectless chat, and its
    /// sub-agents and side chats, get no project AGENTS.md, memory, skills,
    /// Actions or board.
    pub fn has_project(&self) -> bool {
        !self.project_root.is_empty()
    }

    /// Only a projectless chat itself gets `attach_to_project`.
    pub fn can_attach_to_project(&self) -> bool {
        matches!(self.kind, ChatKind::Projectless)
    }

    /// Only side chats get `read_main_chat`/`read_main_chat_turn`.
    pub fn is_side_chat(&self) -> bool {
        matches!(self.kind, ChatKind::Side { .. })
    }

    /// The context of `session_id`. `backend` is the agent actually running
    /// it (the row's stored backend is only the last one used).
    /// `fallback_root` is used when the row doesn't exist yet.
    pub fn load(db: &Db, session_id: &str, fallback_root: &Path, backend: AgentBackend) -> Self {
        let conversation = db::get_conversation(db, session_id);
        // A row with an empty root is a projectless chat; no row yet means
        // the fallback.
        let project_root = conversation
            .as_ref()
            .map(|c| c.project_root.clone())
            .unwrap_or_else(|| fallback_root.display().to_string());
        let worktree = conversation.as_ref().and_then(|c| c.worktree_path.clone());

        let (kind, worktree) = match conversation.as_ref().and_then(|c| c.role.as_deref()) {
            Some("project") => (ChatKind::Project, worktree),
            Some("sub-agent") => {
                let parent = db::sub_agent_parent(db, session_id).unwrap_or_default();
                // A sub-agent works in its parent's checkout.
                let checkout = db::conversation_worktree(db, &parent);
                let helper = db::sub_agent_helper(db, session_id).map(Box::new);
                (ChatKind::SubAgent { parent, helper }, checkout)
            }
            Some("side") => {
                let main = db::side_chat_main(db, session_id).unwrap_or_default();
                let main_label = main_chat_label(db, &main);
                (ChatKind::Side { main, main_label }, worktree)
            }
            _ => match db::task_for_conversation(db, session_id) {
                Some(task) => {
                    let kind = ChatKind::Task {
                        number: task.number,
                        title: task.title,
                    };
                    (kind, worktree)
                }
                None if project_root.is_empty() => (ChatKind::Projectless, worktree),
                None => (ChatKind::Plain, worktree),
            },
        };

        ChatContext {
            kind,
            backend,
            project_name: project_name(&project_root),
            in_worktree: !project_root.is_empty()
                && worktree.is_some_and(|w| !w.is_empty() && w != project_root),
            project_root,
        }
    }
}

/// How a side chat's guidance names its main chat.
fn main_chat_label(db: &Db, main: &str) -> String {
    let conversation = db::get_conversation(db, main);
    if conversation.as_ref().and_then(|c| c.role.as_deref()) == Some("project") {
        return "the project chat".into();
    }
    if let Some(task) = db::task_for_conversation(db, main) {
        return format!("the chat of Task {}, *{}*", task.number, task.title);
    }
    match conversation.and_then(|c| c.title).filter(|t| !t.is_empty()) {
        Some(title) => format!("the chat *{title}*"),
        None => "a chat".into(),
    }
}

fn project_name(root: &str) -> String {
    if root.is_empty() {
        return String::new();
    }
    Path::new(root)
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty())
        .unwrap_or(root)
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat::ChatMessage;
    use crate::db::{
        create_task, ensure_project_chat, record_sub_agent_started, save_message,
        set_conversation_worktree, set_task_conversation, NewTask,
    };

    fn temp_db() -> Db {
        let path = std::env::temp_dir().join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        Db::open(path)
    }

    fn say(db: &Db, id: &str) {
        let message = ChatMessage {
            role: "user".into(),
            content: "hi".into(),
            tool_calls: None,
            attachments: Vec::new(),
        };
        save_message(db, id, "/proj/demo", &message);
    }

    fn load(db: &Db, id: &str) -> ChatContext {
        ChatContext::load(db, id, Path::new("/elsewhere"), AgentBackend::Native)
    }

    #[test]
    fn a_new_chat_is_plain_in_the_fallback_root() {
        let ctx = load(&temp_db(), "missing");
        assert_eq!(ctx.kind, ChatKind::Plain);
        assert_eq!(ctx.project_root, "/elsewhere");
        assert_eq!(ctx.project_name, "elsewhere");
        assert!(!ctx.in_worktree);
    }

    #[test]
    fn reads_each_kind_from_the_rows() {
        let db = temp_db();
        say(&db, "plain");
        assert_eq!(load(&db, "plain").kind, ChatKind::Plain);
        assert_eq!(load(&db, "plain").project_name, "demo");

        let project = ensure_project_chat(&db, "/proj/demo");
        assert_eq!(load(&db, &project).kind, ChatKind::Project);

        let task = create_task(
            &db,
            "/proj/demo",
            NewTask {
                title: "Fix it".into(),
                ..Default::default()
            },
        )
        .unwrap();
        say(&db, "task-chat");
        set_task_conversation(&db, &task.id, Some("task-chat"), false);
        set_conversation_worktree(&db, "task-chat", "/proj/demo", Some("/nowhere/wt"));
        let ctx = load(&db, "task-chat");
        assert_eq!(
            ctx.kind,
            ChatKind::Task {
                number: task.number,
                title: "Fix it".into(),
            }
        );
        assert!(ctx.in_worktree);

        record_sub_agent_started(&db, "sub", "task-chat", "look around", "m", None);
        let ctx = load(&db, "sub");
        assert_eq!(
            ctx.kind,
            ChatKind::SubAgent {
                parent: "task-chat".into(),
                helper: None,
            }
        );
        assert!(ctx.in_worktree);
        assert!(!ctx.allows_sub_agents());
        assert!(!load(&db, &project).in_worktree);

        // Side chats name their main chat, and share its checkout.
        db::ensure_side_chat(&db, "side-of-task", "task-chat").unwrap();
        let ctx = load(&db, "side-of-task");
        assert_eq!(
            ctx.kind,
            ChatKind::Side {
                main: "task-chat".into(),
                main_label: format!("the chat of Task {}, *Fix it*", task.number),
            }
        );
        assert!(ctx.in_worktree);
        assert!(ctx.is_side_chat());
        assert!(!ctx.allows_sub_agents());
        db::ensure_side_chat(&db, "side-of-project", &project).unwrap();
        assert!(matches!(
            load(&db, "side-of-project").kind,
            ChatKind::Side { main_label, .. } if main_label == "the project chat"
        ));
        db::ensure_side_chat(&db, "side-of-plain", "plain").unwrap();
        assert!(matches!(
            load(&db, "side-of-plain").kind,
            ChatKind::Side { main_label, .. } if main_label == "the chat *hi*"
        ));
    }

    #[test]
    fn a_chat_without_a_project_is_projectless_and_so_is_what_it_owns() {
        let db = temp_db();
        let message = ChatMessage {
            role: "user".into(),
            content: "hi".into(),
            tool_calls: None,
            attachments: Vec::new(),
        };
        save_message(&db, "loose", "", &message);
        let ctx = load(&db, "loose");
        assert_eq!(ctx.kind, ChatKind::Projectless);
        assert!(!ctx.has_project());
        assert!(ctx.can_attach_to_project());
        assert!(ctx.allows_sub_agents());
        assert_eq!(ctx.project_name, "");
        assert!(!ctx.in_worktree);

        record_sub_agent_started(&db, "sub", "loose", "look around", "m", None);
        let sub = load(&db, "sub");
        assert!(matches!(sub.kind, ChatKind::SubAgent { .. }));
        assert!(!sub.has_project());
        assert!(!sub.can_attach_to_project());
        db::ensure_side_chat(&db, "side", "loose").unwrap();
        let side = load(&db, "side");
        assert!(side.is_side_chat());
        assert!(!side.has_project());
        assert!(!side.can_attach_to_project());

        // Attached, it's a plain chat in that project.
        db::attach_conversation_to_project(&db, "loose", "/proj/demo").unwrap();
        let ctx = load(&db, "loose");
        assert_eq!(ctx.kind, ChatKind::Plain);
        assert!(ctx.has_project());
        assert_eq!(ctx.project_name, "demo");
        assert!(load(&db, "sub").has_project());
    }

    #[test]
    fn round_trips_through_json() {
        let ctx = ChatContext {
            kind: ChatKind::Task {
                number: 3,
                title: "t".into(),
            },
            backend: AgentBackend::Acp,
            project_name: "p".into(),
            project_root: "/p".into(),
            in_worktree: true,
        };
        let json = serde_json::to_string(&ctx).unwrap();
        assert_eq!(serde_json::from_str::<ChatContext>(&json).unwrap(), ctx);
    }
}
