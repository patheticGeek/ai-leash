//! Who answers a thread, and how: what's picked for it, and for the rest what
//! threads of its kind start with (Settings > Threads). Every turn runs on
//! this, and it's what the message box shows (`composer.rs`).

use super::list;
use crate::backend::registry::Registry;
use crate::db::{self, ThreadSummary};
use crate::state::AppState;
use crate::tools::PermissionLevel;
use ai_leash_protocol::threads::{Permission, ThreadPick};

#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Selection {
    /// Its id. Empty: there's none that can answer.
    pub agent: String,
    /// Empty: whichever the agent starts with.
    pub model: String,
    pub effort: Option<String>,
    /// The agent's own.
    pub mode: Option<String>,
    pub level: PermissionLevel,
}

impl Selection {
    /// Who answers as a pick, so that it doesn't change with the settings. The
    /// level does, unless one was picked (`permission`).
    pub fn pick(&self, permission: Option<Permission>) -> ThreadPick {
        let some = |text: &String| Some(text.clone()).filter(|text| !text.is_empty());
        ThreadPick {
            agent: some(&self.agent),
            model: some(&self.model),
            effort: self.effort.clone(),
            mode: self.mode.clone(),
            permission,
        }
    }
}

/// Settings > Threads, for one kind of thread.
struct Defaults {
    agent: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    mode: Option<String>,
    level: PermissionLevel,
}

fn set(text: &str) -> Option<String> {
    Some(text.trim().to_string()).filter(|text| !text.is_empty())
}

impl Defaults {
    /// `role`: "project", "side" or "task", which is also any other's.
    fn of(state: &AppState, role: &str) -> Self {
        let preferences = state.preferences.lock().unwrap();
        Self {
            agent: set(preferences.default_backend(role)),
            model: set(preferences.default_model(role)),
            effort: set(preferences.default_effort(role)),
            mode: set(preferences.default_agent_mode(role)),
            level: PermissionLevel::parse(preferences.default_permission(role)).unwrap_or_default(),
        }
    }

    /// The agent named here, else the default one.
    fn agent(&self, registry: &Registry) -> String {
        let named = self.agent.clone().filter(|id| is_usable(registry, id));
        named.unwrap_or_else(|| registry.default_selection().0)
    }

    /// `pick`, and these where it has nothing. They're the named agent's; with
    /// none named they go with whichever answers.
    fn fill(self, registry: &Registry, agent: String, pick: ThreadPick) -> Selection {
        let applies = self.agent.as_ref().is_none_or(|id| *id == agent);
        let default = |value: Option<String>| value.filter(|_| applies);
        let picked = |value: Option<String>| value.and_then(|value| set(&value));
        let last_used = || Some(registry.get(&agent)?.remembered_model().to_string());
        Selection {
            model: picked(pick.model)
                .or_else(|| default(self.model))
                .or_else(last_used)
                .unwrap_or_default(),
            effort: picked(pick.effort).or_else(|| default(self.effort)),
            mode: picked(pick.mode).or_else(|| default(self.mode)),
            level: pick.permission.and_then(list::level).unwrap_or(self.level),
            agent,
        }
    }
}

fn is_usable(registry: &Registry, id: &str) -> bool {
    registry.get(id).is_some_and(|agent| registry.usable(agent))
}

/// What a thread there is goes on with.
pub(crate) fn of_row(state: &AppState, row: &ThreadSummary) -> Selection {
    let role = match row.role.as_deref() {
        Some("project") => "project",
        Some("side") => "side",
        _ => "task",
    };
    let defaults = Defaults::of(state, role);
    let registry = state.backends.lock().unwrap();
    let pick = list::pick(row);
    let agent = pick.agent.clone();
    let agent = agent.unwrap_or_else(|| defaults.agent(&registry));
    defaults.fill(&registry, agent, pick)
}

/// What a new thread starts with: what the user picked for it so far, else what
/// the settings say. What's left open, where these name no agent, is as in the
/// project's last thread.
pub(crate) fn for_new(state: &AppState, project_id: Option<&str>, pick: ThreadPick) -> Selection {
    let defaults = Defaults::of(state, "task");
    let last = match &defaults.agent {
        Some(_) => None,
        None => last_pick(state, project_id),
    };
    let registry = state.backends.lock().unwrap();
    let last = last.filter(|last| is_usable(&registry, last.agent.as_deref().unwrap_or_default()));
    let last = last.unwrap_or_default();
    let agent = pick.agent.clone().or_else(|| last.agent.clone());
    let agent = agent.unwrap_or_else(|| defaults.agent(&registry));
    let last = Some(last).filter(|last| last.agent.as_ref() == Some(&agent));
    let last = last.unwrap_or_default();
    // Only what the settings leave open.
    let or_last = |picked: Option<String>, set: &Option<String>, last: Option<String>| {
        picked.or_else(|| last.filter(|_| set.is_none()))
    };
    let pick = ThreadPick {
        agent: None,
        model: or_last(pick.model, &defaults.model, last.model),
        effort: or_last(pick.effort, &defaults.effort, last.effort),
        mode: or_last(pick.mode, &defaults.mode, last.mode),
        permission: pick.permission,
    };
    defaults.fill(&registry, agent, pick)
}

fn last_pick(state: &AppState, project_id: Option<&str>) -> Option<ThreadPick> {
    db::last_picked_thread(&state.db, project_id).map(|row| list::pick(&row))
}

/// What a side thread of `main` starts with: its agent and how that thinks,
/// with whatever Settings > Threads has for side threads. `None` when they have
/// an agent of their own there, which `of_row` finds.
pub(crate) fn for_side(state: &AppState, main: &ThreadSummary) -> Option<ThreadPick> {
    let defaults = Defaults::of(state, "side");
    if defaults.agent.is_some() {
        return None;
    }
    let mains = of_row(state, main);
    Some(ThreadPick {
        agent: Some(mains.agent).filter(|id| !id.is_empty()),
        model: defaults.model,
        effort: defaults.effort.or(mains.effort),
        mode: defaults.mode,
        permission: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::registry::{BackendConfig, BackendKind};
    use crate::thread::tests::test_state;
    use ai_leash_protocol::threads::PickParams;

    fn agents(state: &AppState) {
        let agent = |id: &str, kind| BackendConfig {
            id: id.into(),
            label: id.into(),
            enabled: true,
            native_settings: Default::default(),
            kind,
            builtin: false,
            unavailable: None,
        };
        let acp = |command: &str| BackendKind::Acp {
            launch_command: command.into(),
        };
        let mut registry = state.backends.lock().unwrap();
        registry.backends = vec![
            agent("claude", acp("claude-acp")),
            agent("copilot", acp("copilot-acp")),
            agent(
                "ollama",
                BackendKind::Ollama {
                    host: String::new(),
                    model: "qwen3".into(),
                },
            ),
        ];
        registry.default_backend_id = "claude".into();
    }

    fn thread(state: &AppState, id: &str, pick: ThreadPick) -> ThreadSummary {
        db::create_thread(&state.db, id, "/code/shop", None);
        let pick = PickParams {
            thread_id: id.into(),
            agent: pick.agent,
            model: Some(pick.model),
            effort: Some(pick.effort),
            mode: Some(pick.mode),
            permission: None,
        };
        db::pick_for_thread(&state.db, &pick, None);
        db::get_thread(&state.db, id).unwrap()
    }

    fn picked(agent: &str, model: &str) -> ThreadPick {
        ThreadPick {
            agent: Some(agent.into()),
            model: Some(model.into()).filter(|m: &String| !m.is_empty()),
            ..Default::default()
        }
    }

    #[test]
    fn whats_picked_goes_before_the_settings() {
        let state = test_state();
        agents(&state);
        let row = thread(&state, "t1", ThreadPick::default());
        assert_eq!(of_row(&state, &row).agent, "claude");

        {
            let mut preferences = state.preferences.lock().unwrap();
            preferences.task_thread_default_backend = "copilot".into();
            preferences.task_thread_default_model = "gpt".into();
            preferences.task_thread_default_effort = "high".into();
            preferences.task_thread_default_permission = "full-access".into();
        }
        let now = of_row(&state, &row);
        assert_eq!((now.agent.as_str(), now.model.as_str()), ("copilot", "gpt"));
        assert_eq!(now.effort.as_deref(), Some("high"));
        assert_eq!(now.level, PermissionLevel::FullAccess);

        // Another agent doesn't get what's set for that one.
        let row = thread(&state, "t2", picked("ollama", ""));
        let now = of_row(&state, &row);
        assert_eq!((now.model.as_str(), now.effort), ("qwen3", None));
        let row = thread(&state, "t3", picked("copilot", "o9"));
        assert_eq!(of_row(&state, &row).model, "o9");

        // Nor does one that's turned off come up by itself.
        state.backends.lock().unwrap().backends[1].enabled = false;
        let row = db::get_thread(&state.db, "t1").unwrap();
        assert_eq!(of_row(&state, &row).agent, "claude");
    }

    #[test]
    fn a_new_thread_goes_on_as_the_projects_last_one() {
        let state = test_state();
        agents(&state);
        let row = thread(&state, "t1", picked("copilot", "gpt"));
        let project = row.project_id.as_deref();
        let new = |pick| for_new(&state, project, pick);
        let now = new(ThreadPick::default());
        assert_eq!((now.agent.as_str(), now.model.as_str()), ("copilot", "gpt"));
        let now = new(picked("ollama", ""));
        assert_eq!(
            (now.agent.as_str(), now.model.as_str()),
            ("ollama", "qwen3")
        );
        let now = new(ThreadPick {
            model: Some("o9".into()),
            ..Default::default()
        });
        assert_eq!((now.agent.as_str(), now.model.as_str()), ("copilot", "o9"));
        // Also when it's done, or a later one has nothing picked.
        db::set_thread_done(&state.db, "t1", true).unwrap();
        thread(&state, "t0", ThreadPick::default());
        assert_eq!(new(ThreadPick::default()).agent, "copilot");
        // Not in another project.
        let elsewhere = for_new(&state, None, ThreadPick::default());
        assert_eq!(elsewhere.agent, "claude");

        // The settings go first, and the last thread has the rest.
        let set = |change: fn(&mut crate::preferences::Preferences)| {
            change(&mut state.preferences.lock().unwrap());
        };
        let last = ThreadPick {
            effort: Some("low".into()),
            ..picked("copilot", "gpt")
        };
        thread(&state, "t1", last);
        assert_eq!(new(ThreadPick::default()).effort.as_deref(), Some("low"));
        set(|p| p.task_thread_default_effort = "high".into());
        let now = new(ThreadPick::default());
        assert_eq!((now.agent.as_str(), now.model.as_str()), ("copilot", "gpt"));
        assert_eq!(now.effort.as_deref(), Some("high"));
        set(|p| p.task_thread_default_backend = "ollama".into());
        assert_eq!(new(ThreadPick::default()).agent, "ollama");
    }

    #[test]
    fn a_side_thread_starts_with_the_agent_of_its_main_one() {
        let state = test_state();
        agents(&state);
        let main = ThreadPick {
            effort: Some("high".into()),
            ..picked("copilot", "gpt")
        };
        let main = thread(&state, "t1", main);
        let side = for_side(&state, &main).unwrap();
        assert_eq!(side.agent.as_deref(), Some("copilot"));
        assert_eq!((side.model, side.effort.as_deref()), (None, Some("high")));
        state
            .preferences
            .lock()
            .unwrap()
            .side_thread_default_backend = "ollama".into();
        assert_eq!(for_side(&state, &main), None);
    }
}
