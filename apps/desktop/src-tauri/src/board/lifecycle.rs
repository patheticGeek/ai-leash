//! Starting and finishing a board task.
//!
//! Starting gives the task its own chat: in a git project, on a fresh
//! `task/<number>-<slug>` branch in its own worktree; otherwise in the
//! project's one checkout (one task at a time there, unless the project
//! allows more — `db::parallel_main_checkout_tasks`). The chat is an
//! ordinary top-level conversation linked from `tasks.conversation_id`, and
//! its first message is the task itself.
//!
//! Finishing (moving it to Done) removes that worktree — the branch stays —
//! after checking nothing would be lost with it.

use super::{emit_board_changed, emit_board_changed_for};
use crate::backend::registry::{self, BackendConfig};
use crate::chat::history::emit_conversation_changed;
use crate::db::{self, AgentDefaults, Task};
use crate::git::{self, WorktreeChanges};
use crate::state::{AppState, ConversationRoot};
use crate::tools::{set_level, PermissionLevel};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;

/// How to start a task. Everything is optional; what's left out comes from
/// the task's settings, then Settings > Chat > Task chat, then the app's
/// default backend and its remembered model.
#[derive(Deserialize, Default, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StartOptions {
    pub backend_id: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub agent_mode: Option<String>,
    /// AI Leash's own tools' permission level (`tools::PermissionLevel`'s
    /// ids).
    pub permission_level: Option<String>,
    /// Started by the project chat, so the task reports back to it — see
    /// `Task::engaged_with_project`.
    #[serde(default)]
    pub engaged_with_project: bool,
    /// The project chat's own `start_task` started it, so it isn't told the
    /// user did (`FollowEvent::Started`). Never from the frontend.
    #[serde(skip)]
    pub by_project_chat: bool,
}

/// The task's start-time choices override its saved settings. A legacy task
/// backend_id remains ignored; model_backend_id is the saved picker choice.
fn resolve_agent(explicit: &AgentDefaults, task: &AgentDefaults) -> AgentDefaults {
    let permission_mode = explicit
        .permission_mode
        .clone()
        .or_else(|| task.permission_mode.clone());
    if explicit.backend_id.is_some() {
        return AgentDefaults {
            permission_mode,
            ..explicit.clone()
        };
    }
    AgentDefaults {
        backend_id: task.model_backend_id.clone(),
        model_backend_id: None,
        model: explicit.model.clone().or_else(|| task.model.clone()),
        thinking: explicit.thinking.clone().or_else(|| task.thinking.clone()),
        agent_mode: explicit
            .agent_mode
            .clone()
            .or_else(|| task.agent_mode.clone()),
        permission_mode,
    }
}

fn task_model(
    agent: &AgentDefaults,
    configured_applies: bool,
    configured_model: &str,
    backend: Option<&BackendConfig>,
) -> String {
    match &agent.model {
        Some(model) => model.clone(),
        None if agent.backend_id.is_none()
            && configured_applies
            && !configured_model.is_empty() =>
        {
            configured_model.to_string()
        }
        None => backend
            .map(|backend| backend.remembered_model().to_string())
            .unwrap_or_default(),
    }
}

/// A native provider's reasoning effort for a task of this size.
fn effort_for_size(size: Option<&str>) -> Option<String> {
    match size? {
        "xs" | "s" => Some("low".into()),
        "m" => Some("medium".into()),
        "l" | "xl" => Some("high".into()),
        _ => None,
    }
}

/// `task/<number>-<a few words of the title>`.
fn task_branch(task: &Task) -> String {
    let mut slug = String::new();
    for c in task.title.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            slug.push(c);
        } else if !slug.ends_with('-') && !slug.is_empty() {
            slug.push('-');
        }
        if slug.len() >= 40 {
            break;
        }
    }
    let slug = slug.trim_matches('-');
    if slug.is_empty() {
        format!("task/{}", task.number)
    } else {
        format!("task/{}-{slug}", task.number)
    }
}

/// The task's first message: the work itself. Where to work (branch,
/// worktree) and how to finish (review, reporting to the project chat) are
/// the chat's context, given to every agent: the "This chat" section of the
/// native system prompt and of the MCP bridge's instructions, and the first
/// ACP prompt's context block (`guidance::first_prompt_block`).
fn task_prompt(task: &Task, epic: Option<&str>) -> String {
    let mut details = vec![format!("Priority: {}", task.priority)];
    if let Some(effort) = &task.effort {
        details.push(format!("Effort: {}", effort.to_uppercase()));
    }
    if let Some(epic) = epic {
        details.push(format!("Epic: {epic}"));
    }
    let mut prompt = format!(
        "Work on Task {} from this project's board: {}\n\n{}",
        task.number,
        task.title,
        details.join(" · ")
    );
    if !task.description.trim().is_empty() {
        prompt.push_str("\n\n");
        prompt.push_str(task.description.trim());
    }
    prompt
}

/// Starts `task_id`: its checkout, its chat, and its first turn (left
/// running in the background). Returns the chat's conversation id.
pub(crate) fn start(
    app: &AppHandle,
    task_id: &str,
    options: StartOptions,
) -> Result<String, String> {
    let state = app.state::<AppState>();
    let task = db::get_task(&state.db, task_id).ok_or("no such task")?;
    if task.status == "done" {
        return Err(format!(
            "Task {} is done. Move it back to Todo to start it again.",
            task.number
        ));
    }
    if task.conversation_id.is_some() {
        return Err(format!(
            "Task {} is already started — its chat is in the sidebar.",
            task.number
        ));
    }
    let project_root = db::project_root_for_id(&state.db, &task.project_id)
        .ok_or("this task's project is gone")?;
    let root = PathBuf::from(&project_root);

    let explicit = AgentDefaults {
        backend_id: options.backend_id.clone(),
        model_backend_id: None,
        model: options.model.clone(),
        thinking: options.effort.clone(),
        agent_mode: options.agent_mode.clone(),
        permission_mode: options.permission_level.clone(),
    };
    let agent = resolve_agent(&explicit, &task.agent);
    let (
        configured_backend,
        configured_model,
        configured_effort,
        configured_mode,
        configured_permission,
    ) = {
        let prefs = state.preferences.lock().unwrap();
        (
            prefs.default_backend("task").trim().to_string(),
            prefs.default_model("task").trim().to_string(),
            prefs.default_effort("task").trim().to_string(),
            prefs.default_agent_mode("task").trim().to_string(),
            prefs.default_permission("task").to_string(),
        )
    };
    let (backend_id, model, configured_applies) = {
        let backends = state.backends.lock().unwrap();
        let (default_id, _) = backends.default_selection();
        let configured_exists = !configured_backend.is_empty()
            && backends
                .get(&configured_backend)
                .is_some_and(|b| backends.usable(b));
        let backend_id = agent.backend_id.clone().unwrap_or_else(|| {
            if configured_exists {
                configured_backend.clone()
            } else {
                default_id
            }
        });
        // The configured model/effort/mode belong to the configured backend.
        let configured_applies = (configured_exists && configured_backend == backend_id)
            || (configured_backend.is_empty() && backends.default_selection().0 == backend_id);
        let model = task_model(
            &agent,
            configured_applies,
            &configured_model,
            backends.get(&backend_id),
        );
        (backend_id, model, configured_applies)
    };
    let native = state.backends.lock().unwrap().is_native(&backend_id);
    let effort = agent
        .thinking
        .clone()
        .or_else(|| {
            (configured_applies && !configured_effort.is_empty()).then_some(configured_effort)
        })
        .or_else(|| {
            native
                .then(|| effort_for_size(task.effort.as_deref()))
                .flatten()
        });
    let agent_mode = agent
        .agent_mode
        .clone()
        .or_else(|| (configured_applies && !configured_mode.is_empty()).then_some(configured_mode));
    let permission_level = agent
        .permission_mode
        .as_deref()
        .and_then(PermissionLevel::parse)
        .or_else(|| PermissionLevel::parse(&configured_permission))
        .unwrap_or_default();
    // Fails before anything is created if the backend is gone or off.
    let backend = registry::resolve(
        &state,
        &backend_id,
        &model,
        effort.as_deref(),
        agent_mode.as_deref(),
    )?;

    let (cwd, branch) = if git::is_git_repo(&root) {
        let branch = task_branch(&task);
        (git::create_task_worktree(&root, &branch)?, Some(branch))
    } else {
        let running = db::running_tasks(&state.db, &project_root, task_id);
        if !running.is_empty() && !db::parallel_main_checkout_tasks(&state.db, &project_root) {
            let numbers: Vec<String> = running.iter().map(|t| db::task_label(t.number)).collect();
            return Err(format!(
                "{} already in progress in this project's only checkout (it isn't a git \
                 repository, so tasks can't get worktrees of their own). Finish it first, or \
                 allow parallel tasks in the board's settings.",
                numbers.join(", ")
            ));
        }
        (root.clone(), None)
    };

    let conversation_id = Uuid::new_v4().to_string();
    let worktree = branch.as_ref().map(|_| cwd.display().to_string());
    db::set_conversation_worktree(
        &state.db,
        &conversation_id,
        &project_root,
        worktree.as_deref(),
    );
    db::set_conversation_title(&state.db, &conversation_id, Some(&task.title));
    db::set_conversation_backend(
        &state.db,
        &conversation_id,
        &project_root,
        &backend_id,
        (!model.is_empty()).then_some(model.as_str()),
        effort.as_deref(),
        agent_mode.as_deref(),
    );
    if permission_level != PermissionLevel::default() {
        set_level(&state, &conversation_id, permission_level);
        db::set_conversation_permission_mode(
            &state.db,
            &conversation_id,
            &project_root,
            permission_level.id(),
        );
    }
    state.conversation_roots.lock().unwrap().insert(
        conversation_id.clone(),
        ConversationRoot {
            project_root: root,
            cwd,
        },
    );
    db::set_task_conversation(
        &state.db,
        task_id,
        Some(&conversation_id),
        options.engaged_with_project,
    );
    let task = db::move_task(&state.db, task_id, "in_progress", None)?;
    emit_conversation_changed(app, &conversation_id, "created");
    emit_board_changed(app, &project_root, Some(task_id), "started");
    // The user started one the project chat follows: it's told, once.
    if options.engaged_with_project && !options.by_project_chat {
        super::messaging::announce(app, &task, super::messaging::FollowEvent::Started);
    }

    let epic = task
        .epic_id
        .as_deref()
        .and_then(|id| {
            db::list_epics(&state.db, &project_root)
                .into_iter()
                .find(|e| e.id == id)
        })
        .map(|e| e.title);
    let prompt = task_prompt(&task, epic.as_deref());
    let app = app.clone();
    let id = conversation_id.clone();
    tauri::async_runtime::spawn(async move {
        let _ = app.emit(&format!("chat://{id}/user_message"), &prompt);
        // A failure shows on the conversation's own error event.
        let _ = backend.send(&app, &id, prompt, Vec::new()).await;
    });
    Ok(conversation_id)
}

/// `finish`'s result: done, or what removing the worktree would lose.
#[derive(Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum FinishOutcome {
    Done {
        task: Box<Task>,
    },
    #[serde(rename_all = "camelCase")]
    NeedsConfirmation {
        changes: WorktreeChanges,
    },
}

/// Moves `task_id` to Done (before `before_task_id`, or at the end). If its
/// chat has a worktree, that's removed — unless it has uncommitted changes
/// or commits no other branch has, in which case nothing happens and those
/// come back for the caller to confirm (`force`). Its chat is stopped,
/// marked done, and moved to the primary checkout so it can still be read.
pub(crate) async fn finish(
    app: &AppHandle,
    task_id: &str,
    before_task_id: Option<&str>,
    force: bool,
    expected_conversation: Option<&str>,
) -> Result<FinishOutcome, String> {
    let state = app.state::<AppState>();
    let task = db::get_task(&state.db, task_id).ok_or("no such task")?;
    let project_root = db::project_root_for_id(&state.db, &task.project_id)
        .ok_or("this task's project is gone")?;
    let conversation = task.conversation_id.clone();
    if expected_conversation.is_some() && conversation.as_deref() != expected_conversation {
        return Err("the task's conversation has changed".into());
    }
    let worktree = conversation
        .as_deref()
        .and_then(|id| db::conversation_worktree(&state.db, id))
        .map(PathBuf::from)
        .filter(|p| p.is_dir());

    if let Some(worktree) = &worktree {
        let changes = git::worktree_changes(worktree)?;
        if !changes.is_empty() && !force {
            return Ok(FinishOutcome::NeedsConfirmation { changes });
        }
    }
    if let Some(id) = &conversation {
        crate::chat::cancel_and_await_idle(&state, id).await;
        // Its ACP subprocess, if any, runs inside the worktree.
        crate::backend::disconnect(&state, id);
    }
    if let Some(worktree) = &worktree {
        git::remove_worktree(&state, &PathBuf::from(&project_root), worktree, true)?;
    }
    if let Some(id) = &conversation {
        if worktree.is_some() {
            db::set_conversation_worktree(&state.db, id, &project_root, None);
            state.conversation_roots.lock().unwrap().remove(id);
        }
    }
    let task = db::finish_task_records(&state.db, task_id, before_task_id, expected_conversation)?;
    if let Some(id) = &conversation {
        emit_conversation_changed(app, id, "done");
    }
    emit_board_changed_for(app, &state, &task.project_id, Some(task_id), "finished");
    Ok(FinishOutcome::Done {
        task: Box::new(task),
    })
}

/// Runs off the main thread: starting a task runs `git worktree add`.
#[tauri::command]
pub async fn start_task(
    app: AppHandle,
    task_id: String,
    options: StartOptions,
) -> Result<String, String> {
    crate::state::off_main(&app, move |app, _| start(app, &task_id, options)).await
}

#[tauri::command]
pub async fn finish_task(
    app: AppHandle,
    task_id: String,
    before_task_id: Option<String>,
    force: bool,
) -> Result<FinishOutcome, String> {
    finish(&app, &task_id, before_task_id.as_deref(), force, None).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(number: i64, title: &str) -> Task {
        Task {
            id: "t".into(),
            project_id: "p".into(),
            epic_id: None,
            number,
            title: title.into(),
            description: String::new(),
            status: "todo".into(),
            priority: "high".into(),
            effort: Some("m".into()),
            position: 1.0,
            conversation_id: None,
            engaged_with_project: false,
            created_at: 0,
            updated_at: 0,
            started_at: None,
            completed_at: None,
            agent: AgentDefaults::default(),
        }
    }

    #[test]
    fn branch_names_are_short_safe_slugs() {
        assert_eq!(
            task_branch(&task(12, "Fix the diff colours!")),
            "task/12-fix-the-diff-colours"
        );
        assert_eq!(task_branch(&task(3, "???")), "task/3");
        let long = task_branch(&task(1, &"word ".repeat(30)));
        assert!(long.len() <= "task/1-".len() + 40, "{long}");
        assert!(!long.ends_with('-'));
    }

    fn agent(
        backend: Option<&str>,
        model: Option<&str>,
        permission: Option<&str>,
    ) -> AgentDefaults {
        AgentDefaults {
            backend_id: backend.map(str::to_string),
            model: model.map(str::to_string),
            permission_mode: permission.map(str::to_string),
            ..Default::default()
        }
    }

    #[test]
    fn start_choices_override_task_settings_and_ignore_legacy_backend() {
        let task = agent(
            Some("legacy-backend"),
            Some("saved-model"),
            Some("full-access"),
        );
        let explicit = agent(None, Some("start-model"), Some("ask-first"));

        let got = resolve_agent(&explicit, &task);
        assert_eq!(got.backend_id, None);
        assert_eq!(got.model.as_deref(), Some("start-model"));
        assert_eq!(got.permission_mode.as_deref(), Some("ask-first"));

        let got = resolve_agent(&AgentDefaults::default(), &task);
        assert_eq!(got.backend_id, None, "legacy task backend is ignored");
        assert_eq!(got.model.as_deref(), Some("saved-model"));
        assert_eq!(got.permission_mode.as_deref(), Some("full-access"));
    }

    #[test]
    fn saved_model_provider_is_used_unless_start_selects_another() {
        let task = AgentDefaults {
            model_backend_id: Some("saved-provider".into()),
            model: Some("saved-model".into()),
            thinking: Some("high".into()),
            ..Default::default()
        };
        let got = resolve_agent(&AgentDefaults::default(), &task);
        assert_eq!(got.backend_id.as_deref(), Some("saved-provider"));
        assert_eq!(got.model.as_deref(), Some("saved-model"));
        let got = resolve_agent(&agent(Some("other"), None, None), &task);
        assert_eq!(got.backend_id.as_deref(), Some("other"));
        assert_eq!(got.model, None);
        assert_eq!(got.thinking, None);
    }

    #[test]
    fn provider_default_uses_its_remembered_model_not_settings_model() {
        let backend = BackendConfig {
            id: "provider".into(),
            label: "Provider".into(),
            enabled: true,
            native_settings: registry::NativeSettings::default(),
            kind: registry::BackendKind::Ollama {
                host: String::new(),
                model: "remembered".into(),
            },
            builtin: false,
            unavailable: None,
        };
        let inherited = AgentDefaults::default();
        assert_eq!(
            task_model(&inherited, true, "settings-model", Some(&backend)),
            "settings-model"
        );
        let selected = agent(Some("provider"), None, None);
        assert_eq!(
            task_model(&selected, true, "settings-model", Some(&backend)),
            "remembered"
        );
        assert_eq!(
            task_model(
                &agent(Some("provider"), Some("picked"), None),
                false,
                "settings-model",
                Some(&backend)
            ),
            "picked"
        );
    }

    #[test]
    fn an_explicit_backend_does_not_inherit_the_task_model() {
        let explicit = AgentDefaults {
            backend_id: Some("selected-agent".into()),
            ..Default::default()
        };
        let task = agent(None, Some("saved-model"), None);

        let got = resolve_agent(&explicit, &task);
        assert_eq!(got.backend_id.as_deref(), Some("selected-agent"));
        assert_eq!(got.model, None);
    }

    #[test]
    fn effort_follows_size() {
        assert_eq!(effort_for_size(Some("xs")).as_deref(), Some("low"));
        assert_eq!(effort_for_size(Some("m")).as_deref(), Some("medium"));
        assert_eq!(effort_for_size(Some("xl")).as_deref(), Some("high"));
        assert_eq!(effort_for_size(None), None);
    }

    #[test]
    fn the_prompt_is_the_work_itself() {
        let mut t = task(7, "Add dark mode");
        t.description = "Use the existing tokens.".into();
        let prompt = task_prompt(&t, Some("Theming"));
        assert_eq!(
            prompt,
            "Work on Task 7 from this project's board: Add dark mode\n\n\
             Priority: high · Effort: M · Epic: Theming\n\n\
             Use the existing tokens."
        );
        // Branch, worktree and review rules are the chat context's job.
        assert!(!prompt.contains("worktree"));
        assert!(!prompt.contains("update_task"));
        t.description.clear();
        assert!(task_prompt(&t, None).ends_with("Priority: high · Effort: M"));
    }
}
