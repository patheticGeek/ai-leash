//! `attach_to_project`: ties a projectless thread (`ThreadKind::Projectless`)
//! to a project, either one AI Leash already knows (by name or folder) or a
//! new one added from a folder. Offered only in a projectless thread itself,
//! natively (`tools::execute_tool`) and over the MCP bridge, which relays it
//! to the app (`mcp_bridge::server`). Called with no `project`, it lists the
//! known projects to pick from.
//!
//! Attaching moves the thread's row (and its sub-agents' and side threads') into
//! the project (`db::attach_thread_to_project`), points its checkout at
//! the project folder (`AppState::thread_roots`), so AI Leash's own
//! tools use it at once, and drops its ACP connection once the current turn
//! ends (`AppState::reconnect_after_turn`), so the next turn starts the agent
//! in the project folder with fresh project context — a plain
//! `session/load`/`session/resume` with the new `cwd`, nothing agent-specific. The native
//! loop rebuilds its system prompt every turn, so it needs nothing more. The
//! clients are told the thread's row anew, which puts it under its project.

use crate::app_context::AppContext;
use crate::commands;
use crate::db::{self, ProjectSummary};
use crate::state::{AppState, ThreadRoot};
use crate::thread_context::{BackendKind, ThreadContext, ThreadKind};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub fn attach_to_project_def() -> Value {
    json!({
        "name": "attach_to_project",
        "description": "Tie this thread, which belongs to no project, to a project: one AI Leash already knows (by its name or folder path) or a new one added from a folder. It then shows under that project in the user's nav panel and works like any thread there: its working directory becomes the project folder, and it gets the project's AGENTS.md, memory, skills, Actions and board from your next turn. Call it without `project` to list the known projects. Only do this when the user asks for it or agrees.",
        "parameters": {
            "type": "object",
            "properties": {
                "project": {
                    "type": "string",
                    "description": "A known project's name or folder path, or the absolute path of a folder to add as a new project (`~` is your home folder). Omit it to list the known projects."
                }
            },
            "required": []
        }
    })
}

/// What `project` names among the known projects.
#[derive(Debug, PartialEq)]
enum Target {
    /// A project AI Leash already knows.
    Known(ProjectSummary),
    /// A folder that isn't a project yet.
    New(PathBuf),
    /// Several known projects share the name.
    Ambiguous(Vec<ProjectSummary>),
}

/// Resolves `query` against `projects`. Anything shaped like a path (it has
/// a separator or starts with `~`) is a folder: a known project's, or else a
/// new one, which must exist. Anything else is a project name, matched
/// without regard to case.
fn resolve(projects: &[ProjectSummary], query: &str, home: &Path) -> Result<Target, String> {
    let query = query.trim();
    if query.is_empty() {
        return Err("`project` is empty".into());
    }
    let looks_like_path = query.starts_with('~') || query.contains('/') || query.contains('\\');
    if !looks_like_path {
        let matches: Vec<ProjectSummary> = projects
            .iter()
            .filter(|p| p.name.eq_ignore_ascii_case(query))
            .cloned()
            .collect();
        return match matches.len() {
            0 => Err(format!(
                "No known project is named \"{query}\".\n\n{}\n\nPass one of these names or paths, or the absolute path of a folder to add as a new project.",
                list(projects)
            )),
            1 => Ok(Target::Known(matches.into_iter().next().unwrap())),
            _ => Ok(Target::Ambiguous(matches)),
        };
    }

    let path = expand_home(query, home);
    if !path.is_absolute() {
        return Err(format!(
            "`{query}` isn't an absolute path. Give the folder's full path (`~` is the home folder)."
        ));
    }
    let path = trim_trailing_separators(&path);
    let canonical = std::fs::canonicalize(&path).ok();
    let known = projects.iter().find(|p| {
        let root = Path::new(&p.root_path);
        root == path || canonical.is_some() && std::fs::canonicalize(root).ok() == canonical
    });
    if let Some(project) = known {
        return Ok(Target::Known(project.clone()));
    }
    if !path.is_dir() {
        return Err(format!(
            "`{}` isn't a folder. Give an existing folder to add as a project.",
            path.display()
        ));
    }
    if canonical.as_deref() == Some(home) || path == home {
        return Err(
            "The home folder can't be a project: it's where threads without a project already run. Pick a project folder inside it.".into(),
        );
    }
    Ok(Target::New(path))
}

fn expand_home(query: &str, home: &Path) -> PathBuf {
    if query == "~" {
        return home.to_path_buf();
    }
    match query.strip_prefix("~/") {
        Some(rest) => home.join(rest),
        None => PathBuf::from(query),
    }
}

fn trim_trailing_separators(path: &Path) -> PathBuf {
    let text = path.display().to_string();
    let trimmed = text.trim_end_matches(['/', '\\']);
    if trimmed.is_empty() {
        path.to_path_buf()
    } else {
        PathBuf::from(trimmed)
    }
}

/// The known projects, one per line, most recently opened first.
fn list(projects: &[ProjectSummary]) -> String {
    if projects.is_empty() {
        return "AI Leash knows no projects yet.".into();
    }
    let mut out = String::from("Known projects:");
    for p in projects {
        out.push_str(&format!("\n- **{}** (`{}`)", p.name, p.root_path));
    }
    out
}

/// Why `thread` can't be attached, or `None` if it can.
fn refusal(thread: &ThreadContext) -> Option<String> {
    if thread.can_attach_to_project() {
        return None;
    }
    Some(match &thread.kind {
        _ if thread.has_project() => format!(
            "This thread already belongs to the project **{}** (`{}`); only a thread without a project can be attached to one.",
            thread.project_name, thread.project_root
        ),
        ThreadKind::SubAgent { .. } => "A sub-agent can't attach its thread to a project. Suggest it in your result for the thread that spawned you.".into(),
        ThreadKind::Side { .. } => "A side thread can't attach its main thread to a project. Tell the user to ask from the main thread.".into(),
        _ => "This thread can't be attached to a project.".into(),
    })
}

/// What `attach` did.
#[derive(Debug, PartialEq)]
enum Outcome {
    /// No `project` given: the known projects, for the agent to pick from.
    Listed(String),
    Attached {
        root: String,
        project_id: String,
    },
}

pub fn attach_to_project(
    ctx: &AppContext,
    thread_id: &str,
    args: &Value,
) -> Result<String, String> {
    let state = &ctx.state;
    let root = match attach(state, thread_id, args, &commands::threads_root())? {
        Outcome::Listed(text) => return Ok(text),
        Outcome::Attached { root, .. } => root,
    };
    // First, so that a client has the project when it hears of the thread.
    crate::projects::list_changed(ctx);
    crate::thread::list::changed(ctx, thread_id);
    // They went along.
    for side in db::side_threads_of(&state.db, thread_id) {
        crate::thread::list::changed(ctx, &side);
    }

    let name = Path::new(&root)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(&root)
        .to_string();
    Ok(format!(
        "Attached this thread to the project **{name}** (`{root}`). It now shows under that project in the user's nav panel. AI Leash's tools work in the project folder right away. Your own working directory, and the project's AGENTS.md, memory, skills, Actions and board, take effect from your next turn."
    ))
}

/// Everything `attach_to_project` does but tell anyone. `home` is
/// `commands::threads_root`.
fn attach(state: &AppState, thread_id: &str, args: &Value, home: &Path) -> Result<Outcome, String> {
    let thread = ThreadContext::load(&state.db, thread_id, home, BackendKind::Native);
    if let Some(why) = refusal(&thread) {
        return Err(why);
    }
    let projects = db::list_projects(&state.db);
    let Some(query) = args.get("project").and_then(Value::as_str) else {
        return Ok(Outcome::Listed(format!(
            "{}\n\nCall `attach_to_project` again with one of these names or paths, or the absolute path of a folder to add as a new project.",
            list(&projects)
        )));
    };
    let root = match resolve(&projects, query, home)? {
        Target::Known(project) => project.root_path,
        Target::New(path) => path.display().to_string(),
        Target::Ambiguous(matches) => {
            return Err(format!(
                "More than one known project is named \"{}\". Pass the folder path of the one you mean:\n{}",
                query.trim(),
                matches
                    .iter()
                    .map(|p| format!("- `{}`", p.root_path))
                    .collect::<Vec<_>>()
                    .join("\n")
            ));
        }
    };

    let project_id = db::attach_thread_to_project(&state.db, thread_id, &root)
        .ok_or("This thread couldn't be attached: it has no saved messages yet, or it already belongs to a project.")?;
    db::add_projects(&state.db, std::slice::from_ref(&root));
    move_live_state(state, thread_id, &root);
    Ok(Outcome::Attached { root, project_id })
}

/// Points the thread's (and its side threads') checkout at `root`, and makes
/// their next turn reconnect so an ACP agent starts there.
fn move_live_state(state: &AppState, thread_id: &str, root: &str) {
    let mut ids = vec![thread_id.to_string()];
    ids.extend(db::side_threads_of(&state.db, thread_id));
    let root = PathBuf::from(root);
    {
        let mut roots = state.thread_roots.lock().unwrap();
        for id in &ids {
            roots.insert(
                id.clone(),
                ThreadRoot {
                    project_root: root.clone(),
                    cwd: root.clone(),
                },
            );
        }
    }
    for id in &ids {
        // Folders touched in the home directory say nothing about the
        // project.
        state.touched_dirs.lock().unwrap().remove(id);
        crate::checkouts::moved(state, id);
        crate::thread::reconnect_after_turn(state, id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(name: &str, root: &str) -> ProjectSummary {
        ProjectSummary {
            id: format!("id-{root}"),
            root_path: root.into(),
            name: name.into(),
            created_at: 0,
            updated_at: 0,
            last_opened_at: None,
            icon_path: None,
            list_position: None,
            thread_count: 0,
        }
    }

    fn temp_dir() -> PathBuf {
        let dir = crate::test_support::scratch_dir()
            .join(format!("ai-leash-attach-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn resolves_a_known_project_by_name_or_path() {
        let projects = [
            project("demo", "/proj/demo"),
            project("other", "/proj/other"),
        ];
        let home = Path::new("/home/me");
        assert_eq!(
            resolve(&projects, "Demo", home).unwrap(),
            Target::Known(projects[0].clone())
        );
        assert_eq!(
            resolve(&projects, "/proj/other/", home).unwrap(),
            Target::Known(projects[1].clone())
        );
    }

    #[test]
    fn a_shared_name_is_ambiguous_and_an_unknown_one_lists_the_projects() {
        let projects = [project("app", "/a/app"), project("app", "/b/app")];
        let home = Path::new("/home/me");
        assert_eq!(
            resolve(&projects, "app", home).unwrap(),
            Target::Ambiguous(projects.to_vec())
        );
        let why = resolve(&projects, "nope", home).unwrap_err();
        assert!(why.contains("No known project is named \"nope\""), "{why}");
        assert!(why.contains("- **app** (`/a/app`)"), "{why}");
    }

    #[test]
    fn a_new_folder_must_exist_be_absolute_and_not_be_home() {
        let home = temp_dir();
        let folder = home.join("code");
        std::fs::create_dir_all(&folder).unwrap();
        assert_eq!(
            resolve(&[], "~/code", &home).unwrap(),
            Target::New(folder.clone())
        );
        assert_eq!(
            resolve(&[], &folder.display().to_string(), &home).unwrap(),
            Target::New(folder)
        );
        assert!(resolve(&[], "~/missing", &home)
            .unwrap_err()
            .contains("isn't a folder"));
        assert!(resolve(&[], "./code", &home)
            .unwrap_err()
            .contains("isn't an absolute path"));
        assert!(resolve(&[], "~", &home)
            .unwrap_err()
            .contains("home folder can't be a project"));
    }

    #[test]
    fn only_a_projectless_thread_itself_can_be_attached() {
        let base = ThreadContext {
            kind: ThreadKind::Projectless,
            backend: BackendKind::Native,
            project_name: String::new(),
            project_root: String::new(),
            in_worktree: false,
            elsewhere: false,
            file_tools: false,
        };
        assert_eq!(refusal(&base), None);
        let sub = ThreadContext {
            kind: ThreadKind::SubAgent { owner: "p".into() },
            ..base.clone()
        };
        assert!(refusal(&sub).unwrap().contains("sub-agent"));
        let side = ThreadContext {
            kind: ThreadKind::Side {
                main: "m".into(),
                main_label: "a thread".into(),
            },
            ..base.clone()
        };
        assert!(refusal(&side).unwrap().contains("side thread"));
        let plain = ThreadContext {
            kind: ThreadKind::Plain,
            project_name: "demo".into(),
            project_root: "/proj/demo".into(),
            ..base
        };
        assert!(refusal(&plain)
            .unwrap()
            .contains("already belongs to the project **demo**"));
    }

    #[test]
    fn attaching_moves_the_thread_its_checkout_and_its_next_connection() {
        let state = crate::thread::tests::test_state();
        let home = temp_dir();
        let folder = home.join("code");
        std::fs::create_dir_all(&folder).unwrap();
        let message = crate::thread::ChatMessage {
            role: "user".into(),
            content: "hi".into(),
            tool_calls: None,
            attachments: Vec::new(),
        };
        db::save_message(&state.db, "loose", "", &message);
        db::ensure_side_thread(&state.db, "side", "loose").unwrap();

        // No project: the list.
        let listed = attach(&state, "loose", &json!({}), &home).unwrap();
        assert_eq!(listed, Outcome::Listed("AI Leash knows no projects yet.\n\nCall `attach_to_project` again with one of these names or paths, or the absolute path of a folder to add as a new project.".into()));
        // A side thread can't.
        assert!(
            attach(&state, "side", &json!({ "project": "~/code" }), &home)
                .unwrap_err()
                .contains("side thread")
        );

        let outcome = attach(&state, "loose", &json!({ "project": "~/code" }), &home).unwrap();
        let root = folder.display().to_string();
        let Outcome::Attached {
            root: attached,
            project_id,
        } = outcome
        else {
            panic!("{outcome:?}");
        };
        assert_eq!(attached, root);
        let row = db::get_thread(&state.db, "loose").unwrap();
        assert_eq!(row.project_root, root);
        assert_eq!(row.project_id.as_deref(), Some(project_id.as_str()));
        for id in ["loose", "side"] {
            let roots = state.thread_roots.lock().unwrap();
            assert_eq!(roots[id].cwd, folder, "{id}");
            assert_eq!(roots[id].project_root, folder, "{id}");
        }
        assert_eq!(
            ThreadContext::load(&state.db, "loose", &home, BackendKind::Acp).kind,
            ThreadKind::Plain
        );

        // Now it has a project, so the tool refuses — and the project is known.
        assert!(
            attach(&state, "loose", &json!({ "project": "code" }), &home)
                .unwrap_err()
                .contains("already belongs to the project **code**")
        );
        db::save_message(&state.db, "another", "", &message);
        let again = attach(&state, "another", &json!({ "project": "code" }), &home).unwrap();
        assert_eq!(again, Outcome::Attached { root, project_id });
    }
}
