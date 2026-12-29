//! What kind of thread a thread is, for the guidance's "This thread"
//! section (`tools::guidance::guidance`): a project's board thread, a task's
//! thread, a sub-agent, a side thread, or a plain thread. Built from the thread row
//! (`role`, `task_id`, whether it has a `worktree_path`) plus the task and sub-agent tables,
//! so it's the same facts whether the native loop (`thread::agent_loop`)
//! rebuilds its system prompt or an ACP agent's MCP bridge is spawned
//! (`acp::discovery::mcp_servers_for`, which hands it over as JSON in
//! `mcp_bridge::THREAD_CONTEXT_ENV`).

use crate::db::{self, Db};
use crate::thread::worktree::is_same;
use serde::{Deserialize, Serialize};
use std::path::Path;

/// Which kind of agent reads the guidance. The native loop has AI Leash's
/// own file/shell tools; an ACP agent has its own and reaches AI Leash's
/// through the MCP bridge, so the tool rules differ.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum BackendKind {
    Native,
    Acp,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ThreadKind {
    /// A thread with no role on the board.
    Plain,
    /// A thread that belongs to no project at all (an empty `project_root`),
    /// run in `commands::threads_root`. It can be tied to one with
    /// `attach_to_project` (`tools::attach_project`). Its sub-agents and side
    /// threads keep their own kind; `ThreadContext::has_project` says they're
    /// projectless too.
    Projectless,
    /// The project's board thread (`role = 'project'`).
    Project,
    /// A board task's own thread. Whether it has its own worktree is
    /// `ThreadContext::in_worktree`. `started_by_project`: the project thread
    /// started it (`start_task`), so it reports back there when it's done.
    Task {
        /// Its ID, or `Task 12` (`Task::name`).
        name: String,
        title: String,
        #[serde(default)]
        started_by_project: bool,
    },
    /// A one-shot sub-agent; `owner` is the thread that spawned it.
    SubAgent { owner: String },
    /// A throwaway thread for a side question (`db::ensure_side_thread`), opened
    /// from `main`. `main_label` names that thread for the guidance: "the
    /// project thread", "the thread of Task 12, *Fix it*", or "the thread
    /// *Its title*".
    Side { main: String, main_label: String },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ThreadContext {
    pub kind: ThreadKind,
    pub backend: BackendKind,
    /// Empty, like `project_root`, when the thread has no project.
    pub project_name: String,
    /// The project folder, or empty when the thread has no project (see
    /// `has_project`).
    pub project_root: String,
    /// Whether this thread works in a worktree of its own (a sub-agent: mostly
    /// its parent's) rather than the project's main checkout. Only the fact is
    /// passed on, not the path or branch: the agent's working folder is the
    /// worktree, and `git branch` names the branch.
    pub in_worktree: bool,
    /// Whether it works where one of its kind doesn't: a thread in a worktree
    /// that isn't its own, as it was there already, a sub-agent in another
    /// checkout than its owner's.
    #[serde(default)]
    pub elsewhere: bool,
    /// Whether an external agent gets our `edit_files` and `explore`
    /// (`tools::FILE_TOOLS`): only one that turns its own edits off for them
    /// (`acp::extension::replaces`). It would have two ways to edit otherwise.
    #[serde(default)]
    pub file_tools: bool,
}

impl ThreadContext {
    /// Whether the thread may move to another worktree
    /// (`tools::switch_worktree`): a sub-agent stays where it was started, a
    /// side thread with its main thread, and the project thread beside the
    /// board.
    pub fn can_switch_worktree(&self) -> bool {
        self.has_project() && matches!(self.kind, ThreadKind::Plain | ThreadKind::Task { .. })
    }

    /// Every thread but a sub-agent gets `spawn_sub_agent` and friends:
    /// sub-agents are capped at one level deep.
    pub fn allows_sub_agents(&self) -> bool {
        !matches!(self.kind, ThreadKind::SubAgent { .. })
    }

    /// Whether the thread belongs to a project. A projectless thread, and its
    /// sub-agents and side threads, get no project AGENTS.md, memory, skills,
    /// Actions or board.
    pub fn has_project(&self) -> bool {
        !self.project_root.is_empty()
    }

    /// Only a projectless thread itself gets `attach_to_project`.
    pub fn can_attach_to_project(&self) -> bool {
        matches!(self.kind, ThreadKind::Projectless)
    }

    /// The project thread is never done, so nobody would be asked about what it
    /// left behind (`tools::cleanup`).
    pub fn can_need_cleanup(&self) -> bool {
        !matches!(self.kind, ThreadKind::Project)
    }

    /// Only side threads get `read_main_thread`/`read_main_thread_turn`.
    pub fn is_side_thread(&self) -> bool {
        matches!(self.kind, ThreadKind::Side { .. })
    }

    /// The context of `thread_id`. `backend` is the agent actually running
    /// it (the row's stored backend is only the last one used).
    /// `fallback_root` is used when the row doesn't exist yet.
    pub fn load(db: &Db, thread_id: &str, fallback_root: &Path, backend: BackendKind) -> Self {
        let thread = db::get_thread(db, thread_id);
        // A row with an empty root is a projectless thread; no row yet means
        // the fallback.
        let project_root = thread
            .as_ref()
            .map(|c| c.project_root.clone())
            .unwrap_or_else(|| fallback_root.display().to_string());
        let worktree = thread.as_ref().and_then(|c| c.worktree_path.clone());
        let mut elsewhere = db::borrows_worktree(db, thread_id);

        let (kind, worktree) = match thread.as_ref().and_then(|c| c.role.as_deref()) {
            Some("project") => (ThreadKind::Project, worktree),
            Some("sub-agent") => {
                let owner = db::sub_agent_parent(db, thread_id).unwrap_or_default();
                // Its owner may have been somewhere else, or be by now.
                let owners = db::thread_worktree(db, &owner);
                let own = worktree.filter(|path| Path::new(path).is_dir());
                elsewhere = own.as_deref().is_some_and(|own| {
                    let owners = owners.as_deref().unwrap_or(&project_root);
                    !is_same(Path::new(own), Path::new(owners))
                });
                (ThreadKind::SubAgent { owner }, own.or(owners))
            }
            Some("side") => {
                let main = db::side_thread_main(db, thread_id).unwrap_or_default();
                let main_label = thread_label(db, &main);
                (ThreadKind::Side { main, main_label }, worktree)
            }
            _ => match db::task_for_thread(db, thread_id) {
                Some(task) => {
                    let kind = ThreadKind::Task {
                        name: task.name(),
                        title: task.title,
                        started_by_project: task.started_by_project,
                    };
                    (kind, worktree)
                }
                None if project_root.is_empty() => (ThreadKind::Projectless, worktree),
                None => (ThreadKind::Plain, worktree),
            },
        };

        let in_worktree = !project_root.is_empty()
            && worktree.is_some_and(|w| !w.is_empty() && w != project_root);
        ThreadContext {
            kind,
            backend,
            project_name: project_name(&project_root),
            in_worktree,
            elsewhere,
            file_tools: false,
            project_root,
        }
    }
}

/// How another thread is named to an agent.
pub(crate) fn thread_label(db: &Db, main: &str) -> String {
    let thread = db::get_thread(db, main);
    if thread.as_ref().and_then(|c| c.role.as_deref()) == Some("project") {
        return "the project thread".into();
    }
    if let Some(task) = db::task_for_thread(db, main) {
        return format!("the thread of {}, *{}*", task.name(), task.title);
    }
    match thread.and_then(|c| c.title).filter(|t| !t.is_empty()) {
        Some(title) => format!("the thread *{title}*"),
        None => "a thread".into(),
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
    use crate::db::{
        create_task, ensure_project_thread, record_sub_agent_started, save_message,
        set_task_thread, set_thread_worktree, NewTask,
    };
    use crate::thread::ChatMessage;

    fn temp_db() -> Db {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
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

    fn load(db: &Db, id: &str) -> ThreadContext {
        ThreadContext::load(db, id, Path::new("/elsewhere"), BackendKind::Native)
    }

    #[test]
    fn a_new_thread_is_plain_in_the_fallback_root() {
        let ctx = load(&temp_db(), "missing");
        assert_eq!(ctx.kind, ThreadKind::Plain);
        assert_eq!(ctx.project_root, "/elsewhere");
        assert_eq!(ctx.project_name, "elsewhere");
        assert!(!ctx.in_worktree);
    }

    #[test]
    fn reads_each_kind_from_the_rows() {
        let db = temp_db();
        say(&db, "plain");
        assert_eq!(load(&db, "plain").kind, ThreadKind::Plain);
        assert_eq!(load(&db, "plain").project_name, "demo");

        let project = ensure_project_thread(&db, "/proj/demo");
        assert_eq!(load(&db, &project).kind, ThreadKind::Project);

        let task = create_task(
            &db,
            "/proj/demo",
            NewTask {
                title: "Fix it".into(),
                ..Default::default()
            },
        )
        .unwrap();
        say(&db, "task-thread");
        set_task_thread(&db, &task.id, Some("task-thread"), false);
        set_thread_worktree(&db, "task-thread", "/proj/demo", Some("/nowhere/wt"));
        let ctx = load(&db, "task-thread");
        assert_eq!(
            ctx.kind,
            ThreadKind::Task {
                name: task.name(),
                title: "Fix it".into(),
                started_by_project: false,
            }
        );
        assert!(ctx.in_worktree);

        record_sub_agent_started(&db, "sub", "task-thread", "look around", "m", None);
        let ctx = load(&db, "sub");
        assert_eq!(
            ctx.kind,
            ThreadKind::SubAgent {
                owner: "task-thread".into()
            }
        );
        assert!(ctx.in_worktree);
        assert!(!ctx.allows_sub_agents());
        assert!(!load(&db, &project).in_worktree);

        // Side threads name their main thread, and share its checkout.
        db::ensure_side_thread(&db, "side-of-task", "task-thread").unwrap();
        let ctx = load(&db, "side-of-task");
        assert_eq!(
            ctx.kind,
            ThreadKind::Side {
                main: "task-thread".into(),
                main_label: format!("the thread of Task {}, *Fix it*", task.number),
            }
        );
        assert!(ctx.in_worktree);
        assert!(ctx.is_side_thread());
        assert!(ctx.allows_sub_agents());

        // A side thread's sub-agent works in that checkout too, and can't
        // spawn its own.
        record_sub_agent_started(&db, "sub-of-side", "side-of-task", "look", "m", None);
        let ctx = load(&db, "sub-of-side");
        assert_eq!(
            ctx.kind,
            ThreadKind::SubAgent {
                owner: "side-of-task".into()
            }
        );
        assert!(ctx.in_worktree);
        assert!(!ctx.allows_sub_agents());
        db::ensure_side_thread(&db, "side-of-project", &project).unwrap();
        assert!(matches!(
            load(&db, "side-of-project").kind,
            ThreadKind::Side { main_label, .. } if main_label == "the project thread"
        ));
        db::ensure_side_thread(&db, "side-of-plain", "plain").unwrap();
        assert!(matches!(
            load(&db, "side-of-plain").kind,
            ThreadKind::Side { main_label, .. } if main_label == "the thread *hi*"
        ));
    }

    #[test]
    fn a_thread_without_a_project_is_projectless_and_so_is_what_it_owns() {
        let db = temp_db();
        let message = ChatMessage {
            role: "user".into(),
            content: "hi".into(),
            tool_calls: None,
            attachments: Vec::new(),
        };
        save_message(&db, "loose", "", &message);
        let ctx = load(&db, "loose");
        assert_eq!(ctx.kind, ThreadKind::Projectless);
        assert!(!ctx.has_project());
        assert!(ctx.can_attach_to_project());
        assert!(ctx.allows_sub_agents());
        assert_eq!(ctx.project_name, "");
        assert!(!ctx.in_worktree);

        record_sub_agent_started(&db, "sub", "loose", "look around", "m", None);
        let sub = load(&db, "sub");
        assert!(matches!(sub.kind, ThreadKind::SubAgent { .. }));
        assert!(!sub.has_project());
        assert!(!sub.can_attach_to_project());
        db::ensure_side_thread(&db, "side", "loose").unwrap();
        let side = load(&db, "side");
        assert!(side.is_side_thread());
        assert!(!side.has_project());
        assert!(!side.can_attach_to_project());

        // Attached, it's a plain thread in that project.
        db::attach_thread_to_project(&db, "loose", "/proj/demo").unwrap();
        let ctx = load(&db, "loose");
        assert_eq!(ctx.kind, ThreadKind::Plain);
        assert!(ctx.has_project());
        assert_eq!(ctx.project_name, "demo");
        assert!(load(&db, "sub").has_project());
    }

    #[test]
    fn round_trips_through_json() {
        let ctx = ThreadContext {
            kind: ThreadKind::Task {
                name: "Task 3".into(),
                title: "t".into(),
                started_by_project: false,
            },
            backend: BackendKind::Acp,
            project_name: "p".into(),
            project_root: "/p".into(),
            in_worktree: true,
            elsewhere: false,
            file_tools: false,
        };
        let json = serde_json::to_string(&ctx).unwrap();
        assert_eq!(serde_json::from_str::<ThreadContext>(&json).unwrap(), ctx);
    }
}
