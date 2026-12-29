use crate::context;
use crate::paths::AppPaths;
use crate::thread_context::ThreadContext;
use crate::tools::{
    action_tools, attach_project, board_tools, browser_tools, cleanup, edit_files, explore, guides,
    main_thread, memory_tools, open_file, sub_agent_tools, switch_worktree, terminal_tools,
    thread_info,
};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub fn tool_definitions(
    paths: &AppPaths,
    root: Option<&Path>,
    touched_dirs: &[PathBuf],
    thread: &ThreadContext,
) -> Value {
    let mut tools = json!([
        {
            "type": "function",
            "function": {
                "name": "read_file",
                "description": "Read a file's contents. Always call this before edit_file so you know the file's exact current contents. For large files, prefer reading a specific range with `offset`/`limit` instead of the whole file at once: start with a small `limit` or use `grep` to find the area you care about, then read just that range.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Path relative to the project root" },
                        "offset": { "type": "integer", "description": "1-based line number to start reading from. Omit to start at line 1." },
                        "limit": { "type": "integer", "description": "Maximum number of lines to return. Defaults to 2000." }
                    },
                    "required": ["path"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "edit_file",
                "description": "Replace one exact snippet of text in an existing file with new text, leaving the rest of the file untouched. You must call read_file first and copy `old_string` verbatim from its output (matching whitespace and indentation exactly) so it matches exactly one location; include a line or two of surrounding context if the snippet isn't unique on its own. Do not use this to create a new file, use write_file instead.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Path relative to the project root" },
                        "old_string": { "type": "string", "description": "The exact existing text to replace, copied verbatim from read_file's output" },
                        "new_string": { "type": "string", "description": "The text to replace it with" }
                    },
                    "required": ["path", "old_string", "new_string"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "write_file",
                "description": "Create a new file, or completely overwrite an existing one, with the given full contents. Prefer edit_file for changing part of a file that already exists. If the file already exists, call read_file first so you know what you're replacing.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Path relative to the project root" },
                        "content": { "type": "string", "description": "The complete contents to write to the file" }
                    },
                    "required": ["path", "content"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "list_dir",
                "description": "List files and directories at a given path in the project. Use this to orient yourself in an unfamiliar area instead of guessing paths.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Path relative to the project root, use \".\" for the root" }
                    },
                    "required": ["path"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "grep",
                "description": "Search for a regular expression pattern across project files (respects .gitignore). Use this to find where something is defined or used before reading whole files.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "pattern": { "type": "string", "description": "Regular expression to search for" },
                        "path": { "type": "string", "description": "Subdirectory relative to project root to search, defaults to the root" },
                        "globs": { "type": "array", "items": { "type": "string" }, "description": "Only files that match one of these, e.g. [\"*.rs\"]. With ! in front: not these." },
                        "context": { "type": "integer", "description": "How many lines to show around each match" },
                        "offset": { "type": "integer", "description": "The first match to show, from 1, when an answer says there are more" }
                    },
                    "required": ["pattern"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "update_memory",
                "description": "Add to or update your persistent memory, which is shown back to you under \"# Project memory\" / \"# Global memory\" in the system prompt at the start of every future thread. Use this for durable facts worth remembering across threads (user preferences, project conventions, ongoing context) — not scratch state for the current task. Call it on your own as soon as the user states a lasting preference or corrects you in a way that should apply next time; don't wait to be asked. Pass the complete new contents for the given scope, not just an addition: this replaces the whole file, and you can see its current contents (if any) already in your system prompt.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "scope": { "type": "string", "enum": ["project", "global"], "description": "\"project\" for memory specific to this project only, \"global\" for memory that should apply across all projects" },
                        "content": { "type": "string", "description": "The complete new markdown contents of the memory file for this scope" }
                    },
                    "required": ["scope", "content"]
                }
            }
        }
    ]);

    // Always offered: the built-in guides the system prompt points at, and
    // this thread's live facts.
    if let Value::Array(arr) = &mut tools {
        arr.push(json!({ "type": "function", "function": edit_files::edit_files_def() }));
        arr.push(json!({ "type": "function", "function": explore::explore_def() }));
        for definition in terminal_tools::terminal_defs() {
            arr.push(json!({ "type": "function", "function": definition }));
        }
        arr.push(json!({ "type": "function", "function": guides::read_guide_def() }));
        arr.push(json!({ "type": "function", "function": thread_info::thread_info_def() }));
        arr.push(json!({ "type": "function", "function": open_file::open_file_def() }));
        for definition in browser_tools::browser_defs() {
            arr.push(json!({ "type": "function", "function": definition }));
        }
    }

    // A projectless thread's root is the home directory: global skills only.
    let project = root.filter(|_| thread.has_project());
    let has_skills = (root.is_some() || !thread.has_project())
        && !context::list_skills(paths, project, touched_dirs).is_empty();
    if has_skills {
        if let Value::Array(arr) = &mut tools {
            arr.push(json!({ "type": "function", "function": memory_tools::load_skill_def() }));
        }
    }

    if thread.allows_sub_agents() {
        if let Value::Array(arr) = &mut tools {
            for definition in [
                sub_agent_tools::spawn_sub_agent_def(),
                sub_agent_tools::message_sub_agent_def(),
                sub_agent_tools::list_sub_agents_def(),
                sub_agent_tools::read_sub_agent_def(),
                sub_agent_tools::list_agent_options_def(),
            ] {
                arr.push(json!({ "type": "function", "function": definition }));
            }
        }
    }

    // A side thread's way into its main thread — only side threads have one.
    if thread.is_side_thread() {
        if let Value::Array(arr) = &mut tools {
            for definition in [
                main_thread::read_main_thread_def(),
                main_thread::read_main_thread_turn_def(),
            ] {
                arr.push(json!({ "type": "function", "function": definition }));
            }
        }
    }

    // Always advertised (not gated on whether any Actions are defined yet)
    // so the agent knows this capability exists at all and can offer to set
    // one up via create_action — list_actions itself says "No actions
    // defined for this project" when there are none.
    // A projectless thread has neither, but can be attached to a project.
    if let Value::Array(arr) = &mut tools {
        if thread.has_project() {
            for definition in action_tools::action_defs() {
                arr.push(json!({ "type": "function", "function": definition }));
            }
        }
        // The project's board — always on, same reasoning as Actions, but
        // only the tools this kind of thread may use.
        for definition in board_tools::board_defs_for(thread) {
            arr.push(json!({ "type": "function", "function": definition }));
        }
        if thread.can_need_cleanup() {
            arr.push(json!({ "type": "function", "function": cleanup::set_needs_cleanup_def() }));
        }
        if thread.can_switch_worktree() {
            let definition = switch_worktree::switch_worktree_def();
            arr.push(json!({ "type": "function", "function": definition }));
        }
        if thread.can_attach_to_project() {
            arr.push(
                json!({ "type": "function", "function": attach_project::attach_to_project_def() }),
            );
        }
    }

    tools
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::thread_context::{BackendKind, ThreadKind};

    fn ctx(kind: ThreadKind) -> ThreadContext {
        ThreadContext {
            kind,
            backend: BackendKind::Native,
            project_name: "demo".into(),
            project_root: "/proj/demo".into(),
            in_worktree: false,
            elsewhere: false,
            file_tools: false,
        }
    }

    /// A config folder that doesn't exist: no global skills.
    fn no_paths() -> AppPaths {
        AppPaths::at(&crate::test_support::scratch_dir().join("no-config"))
    }

    fn names_for(thread: &ThreadContext) -> Vec<String> {
        tool_definitions(&no_paths(), None, &[], thread)
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["function"]["name"].as_str().unwrap().to_string())
            .collect()
    }

    fn names(kind: ThreadKind) -> Vec<String> {
        let thread = ctx(kind);
        tool_definitions(&no_paths(), None, &[], &thread)
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["function"]["name"].as_str().unwrap().to_string())
            .collect()
    }

    fn board(kind: ThreadKind) -> Vec<String> {
        names(kind)
            .into_iter()
            .filter(|n| board_tools::BOARD_TOOLS.contains(&n.as_str()))
            .collect()
    }

    #[test]
    fn board_tools_offered_per_thread_kind() {
        let task = ThreadKind::Task {
            name: "Task 1".into(),
            title: "t".into(),
            started_by_project: false,
        };
        let sub = ThreadKind::SubAgent { owner: "p".into() };
        for kind in [ThreadKind::Project, ThreadKind::Plain, task, sub.clone()] {
            assert_eq!(
                board(kind.clone()),
                board_tools::board_tools_for(&ctx(kind.clone())),
                "{kind:?}"
            );
        }
        assert!(board(ThreadKind::Project).contains(&"start_task".to_string()));
        assert!(!board(ThreadKind::Plain).contains(&"start_task".to_string()));
        assert_eq!(board(sub.clone()), ["list_tasks", "read_task"]);
        assert!(!names(sub).contains(&"spawn_sub_agent".to_string()));
        assert!(names(ThreadKind::Plain).contains(&"spawn_sub_agent".to_string()));
    }

    #[test]
    fn only_side_threads_read_a_main_thread() {
        let side = ThreadKind::Side {
            main: "m".into(),
            main_label: "a thread".into(),
        };
        let has = |kind: ThreadKind| names(kind).contains(&"read_main_thread".to_string());
        assert!(has(side.clone()));
        assert!(names(side.clone()).contains(&"read_main_thread_turn".to_string()));
        assert!(names(side.clone()).contains(&"spawn_sub_agent".to_string()));
        assert_eq!(
            board(side),
            [
                "list_tasks",
                "read_task",
                "send_message",
                "list_threads",
                "read_thread"
            ]
        );
        for kind in [
            ThreadKind::Project,
            ThreadKind::Plain,
            ThreadKind::SubAgent { owner: "p".into() },
        ] {
            assert!(!has(kind.clone()), "{kind:?}");
        }
    }

    #[test]
    fn thread_info_offered_to_every_kind() {
        let task = ThreadKind::Task {
            name: "Task 1".into(),
            title: "t".into(),
            started_by_project: false,
        };
        let sub = ThreadKind::SubAgent { owner: "p".into() };
        for kind in [ThreadKind::Project, ThreadKind::Plain, task, sub] {
            assert!(
                names(kind.clone()).contains(&"thread_info".to_string()),
                "{kind:?}"
            );
        }
    }

    #[test]
    fn a_projectless_thread_can_attach_but_has_no_actions_or_board() {
        let loose = |kind: ThreadKind| ThreadContext {
            project_name: String::new(),
            project_root: String::new(),
            ..ctx(kind)
        };
        let names = names_for(&loose(ThreadKind::Projectless));
        assert!(
            names.contains(&"attach_to_project".to_string()),
            "{names:?}"
        );
        assert!(names.contains(&"spawn_sub_agent".to_string()), "{names:?}");
        assert!(names.contains(&"update_memory".to_string()), "{names:?}");
        for missing in ["run_action", "list_actions", "list_tasks", "create_tasks"] {
            assert!(
                !names.contains(&missing.to_string()),
                "{missing}: {names:?}"
            );
        }
        let sub = names_for(&loose(ThreadKind::SubAgent { owner: "p".into() }));
        assert!(!sub.contains(&"attach_to_project".to_string()), "{sub:?}");
        assert!(!sub.contains(&"list_tasks".to_string()), "{sub:?}");
        for kind in [ThreadKind::Plain, ThreadKind::Project] {
            assert!(!names_for(&ctx(kind)).contains(&"attach_to_project".to_string()));
        }
        assert!(names_for(&ctx(ThreadKind::Plain)).contains(&"run_action".to_string()));
    }
}
