//! Settings > Agents, as clients have it: the topic `agent_settings` and the
//! methods that change it (`ai_leash_protocol::agent_settings`). The agents
//! themselves are in `registry.rs`.

use super::builtin::{self, find_on_path};
use super::presets;
use super::registry::{self, BackendConfig, BackendKind, Registry};
use crate::app_context::AppContext;
use crate::host::{blocking, Answer, Caller, Follow, Handle, Join};
use crate::preferences;
use crate::provider::ProviderConfig;
use crate::state::AppState;
use ai_leash_protocol::agent_settings::*;
use ai_leash_protocol::agents::{AgentCheck, AgentParams, ConnectionCheck};
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::preferences::{ThreadPickPatch, UpdatePreferencesParams};
use ai_leash_protocol::registry::*;
use ai_leash_protocol::threads::ThreadPick;

/// How the agents are set up is different now.
pub(super) fn changed(ctx: &AppContext) {
    let state = &ctx.state;
    if !state.topics.is_followed::<AgentSettingsTopic>("") {
        return;
    }
    // Held while reading, so older settings can't follow newer ones.
    let _telling = state.agents_told.lock().unwrap();
    let settings = settings(ctx);
    let event = AgentSettingsEvent::Changed { settings };
    state.topics.tell::<AgentSettingsTopic>("", event);
}

fn settings(ctx: &AppContext) -> AgentSettings {
    let registry = ctx.state.backends.lock().unwrap().clone();
    let key_storage_error = ctx.state.key_storage_error.lock().unwrap().clone();
    AgentSettings {
        // Only worth showing while a key is in there.
        key_storage_error: key_storage_error.filter(|_| has_key_in_file(&registry)),
        can_import: !registry::registry_path(&ctx.paths).exists(),
        ..shown(&registry)
    }
}

fn has_key_in_file(registry: &Registry) -> bool {
    let mut kinds = registry.backends.iter().map(|agent| &agent.kind);
    kinds.any(
        |kind| matches!(kind, BackendKind::OpenAiCompatible { api_key, .. } if !api_key.is_empty()),
    )
}

fn shown(registry: &Registry) -> AgentSettings {
    let agents = registry.backends.iter().map(|agent| AgentConfig {
        unavailable: registry.unavailable.get(&agent.id).cloned(),
        ..config(agent)
    });
    AgentSettings {
        agents: agents.collect(),
        default_agent: some(&registry.default_selection().0),
        ..Default::default()
    }
}

fn some(text: &str) -> Option<String> {
    Some(text.to_string()).filter(|text| !text.is_empty())
}

fn config(agent: &BackendConfig) -> AgentConfig {
    let is_program = matches!(agent.kind, BackendKind::Acp { .. });
    AgentConfig {
        id: agent.id.clone(),
        name: agent.label.clone(),
        is_enabled: agent.enabled,
        builtin: presets::builtin(&agent.id).map(|builtin| BuiltinAgent {
            adapter_command: builtin.adapter_command.into(),
            adapter_name: builtin.adapter_name.into(),
            vendor_command: builtin.opt_out_command.into(),
            vendor_name: builtin.opt_out_name.into(),
        }),
        unavailable: None,
        native_settings: (!is_program).then(|| agent.native_settings.clone()),
        kind: match &agent.kind {
            BackendKind::Acp { launch_command } => AgentKind::Acp {
                launch_command: launch_command.clone(),
            },
            BackendKind::Ollama { host, model } => AgentKind::Ollama {
                host: host.clone(),
                model: some(model),
            },
            BackendKind::OpenAiCompatible {
                base_url,
                api_key: _,
                api_key_saved,
                model,
            } => AgentKind::OpenaiCompatible {
                base_url: base_url.clone(),
                has_api_key: *api_key_saved,
                model: some(model),
            },
        },
    }
}

/// To save. Without a key it keeps the one it has.
fn backend(p: SaveAgentParams) -> BackendConfig {
    let SaveAgentParams { agent, api_key } = p;
    BackendConfig {
        id: agent.id,
        label: agent.name,
        enabled: agent.is_enabled,
        native_settings: agent.native_settings.unwrap_or_default(),
        kind: match agent.kind {
            AgentKind::Acp { launch_command } => BackendKind::Acp { launch_command },
            AgentKind::Ollama { host, model } => BackendKind::Ollama {
                host,
                model: model.unwrap_or_default(),
            },
            AgentKind::OpenaiCompatible {
                base_url,
                has_api_key: _,
                model,
            } => BackendKind::OpenAiCompatible {
                base_url,
                api_key: api_key.unwrap_or_default(),
                api_key_saved: false,
                model: model.unwrap_or_default(),
            },
        },
    }
}

fn default_agent(state: &AppState) -> String {
    state.backends.lock().unwrap().default_backend_id.clone()
}

/// Makes a change that may leave another agent as the default. What Settings >
/// Threads has for whichever that is was picked from what the one before
/// offers.
fn change(
    ctx: &AppContext,
    change: impl FnOnce(&AppContext) -> Result<(), String>,
) -> Answer<Empty> {
    let before = default_agent(&ctx.state);
    change(ctx)?;
    if default_agent(&ctx.state) == before {
        return Ok(Empty {});
    }
    let set = ctx.state.preferences.lock().unwrap().clone();
    let cleared = |threads: &ThreadPick| {
        threads.agent.is_none().then(|| ThreadPickPatch {
            model: Some(None),
            effort: Some(None),
            mode: Some(None),
            ..Default::default()
        })
    };
    let patch = UpdatePreferencesParams {
        side_threads: cleared(&set.side_threads),
        project_threads: cleared(&set.project_threads),
        task_threads: cleared(&set.task_threads),
        ..Default::default()
    };
    preferences::change(ctx, patch)?;
    Ok(Empty {})
}

impl Follow for AgentSettingsTopic {
    async fn state(ctx: &AppContext, _: &Caller, _: &Empty) -> Answer<AgentSettings> {
        Ok(settings(ctx))
    }

    fn join(
        waiting: &mut AgentSettingsEvent,
        next: AgentSettingsEvent,
    ) -> Join<AgentSettingsEvent> {
        *waiting = next;
        Join::Joined
    }
}

impl Handle for AgentsSave {
    async fn handle(ctx: &AppContext, _: &Caller, p: SaveAgentParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || change(&ctx, |ctx| registry::save(ctx, backend(p)))).await
    }
}

impl Handle for AgentsDelete {
    async fn handle(ctx: &AppContext, _: &Caller, p: AgentParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || change(&ctx, |ctx| registry::delete(ctx, &p.agent))).await
    }
}

impl Handle for AgentsSetDefault {
    async fn handle(ctx: &AppContext, _: &Caller, p: AgentParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        let set = move |registry: &mut Registry| match registry.refusal(&p.agent) {
            Some(why) => Err(why),
            None => {
                registry.default_backend_id = p.agent;
                Ok(())
            }
        };
        blocking(move || change(&ctx, |ctx| registry::update(ctx, set))).await
    }
}

impl Handle for AgentsImport {
    async fn handle(ctx: &AppContext, _: &Caller, p: ImportAgentsParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            let registry = Registry {
                backends: p.agents.into_iter().map(backend).collect(),
                default_backend_id: p.default_agent.unwrap_or_default(),
                ..Default::default()
            };
            registry::import(&ctx, registry)?;
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for AgentsCheckInstalled {
    async fn handle(ctx: &AppContext, _: &Caller, _: Empty) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            registry::refresh_builtins(&ctx);
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for AgentsCheckConnection {
    async fn handle(ctx: &AppContext, _: &Caller, p: AgentParams) -> Answer<ConnectionCheck> {
        let is_reachable = registry::is_reachable(&ctx.state, &p.agent).await;
        Ok(ConnectionCheck { is_reachable })
    }
}

impl Handle for AgentsCheck {
    async fn handle(ctx: &AppContext, _: &Caller, p: AgentParams) -> Answer<AgentCheck> {
        let agent = ctx.state.backends.lock().unwrap().get(&p.agent).cloned();
        let Some(agent) = agent else {
            return Err(HostError::not_found("This agent was deleted."));
        };
        // What was installed since is to show in the list too.
        if presets::builtin(&agent.id).is_some() {
            let ctx = ctx.clone();
            blocking(move || {
                registry::refresh_builtins(&ctx);
                Ok(())
            })
            .await?;
        }
        check(agent).await
    }
}

impl Handle for AgentsCheckSetup {
    async fn handle(ctx: &AppContext, _: &Caller, p: SaveAgentParams) -> Answer<AgentCheck> {
        let mut agent = backend(p);
        // As saving would: without a key, the one saved for it.
        let saved = ctx.state.backends.lock().unwrap().get(&agent.id).cloned();
        if let (
            BackendKind::OpenAiCompatible {
                api_key,
                api_key_saved,
                ..
            },
            Some(BackendKind::OpenAiCompatible {
                api_key: old_key,
                api_key_saved: old_saved,
                ..
            }),
        ) = (&mut agent.kind, saved.map(|saved| saved.kind))
        {
            if api_key.is_empty() {
                (*api_key, *api_key_saved) = (old_key, old_saved);
            }
        }
        check(agent).await
    }
}

/// Asks the server of `agent`, or looks for its program.
async fn check(agent: BackendConfig) -> Answer<AgentCheck> {
    if let BackendKind::Acp { launch_command } = &agent.kind {
        let (id, launch_command) = (agent.id.clone(), launch_command.clone());
        let why_not = blocking(move || Ok(builtin::why_not_found(&id, &launch_command))).await?;
        return Ok(AgentCheck {
            is_ok: why_not.is_none(),
            message: why_not.unwrap_or_else(|| "The command was found.".to_string()),
        });
    }
    let is_ok = registry::answers(&agent).await == Some(true);
    let message = match (&agent.kind, is_ok) {
        (BackendKind::Ollama { .. }, true) => "Ollama answers.",
        (BackendKind::Ollama { .. }, false) => "Could not reach Ollama. Is `ollama serve` running?",
        (_, true) => "The server answers.",
        // Any response counts, so the key isn't what's wrong.
        (_, false) => "Could not reach the server. Check the base URL.",
    };
    Ok(AgentCheck {
        is_ok,
        message: message.to_string(),
    })
}

impl Handle for AgentsFindPrograms {
    async fn handle(_: &AppContext, _: &Caller, _: Empty) -> Answer<AgentPrograms> {
        let programs = find_programs().await?;
        // Ollama at its default address (`ProviderConfig::Ollama`'s empty host).
        let ollama = ProviderConfig::Ollama {
            host: String::new(),
        };
        let servers = if ollama.client().check_connection().await {
            vec![AgentServer {
                id: presets::OLLAMA_ID.into(),
                name: presets::OLLAMA_NAME.into(),
                host: presets::OLLAMA_HOST.into(),
            }]
        } else {
            Vec::new()
        };
        Ok(AgentPrograms { programs, servers })
    }
}

async fn find_programs() -> Answer<Vec<AgentProgram>> {
    blocking(|| {
        let path = std::env::var_os("PATH").unwrap_or_default();
        let known = presets::CLI_PRESETS.into_iter();
        let installed = known.filter(|(.., program)| find_on_path(program, &path).is_some());
        let programs = installed.map(|(id, name, launch_command, _)| AgentProgram {
            id: id.into(),
            name: name.into(),
            launch_command: launch_command.into(),
        });
        Ok(programs.collect())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::{test_context, TestContext};
    use crate::host::{answer, Connection};
    use crate::preferences::tests::set;
    use ai_leash_protocol::envelope::{ErrorCode, FromHost, Request, Subscribe};
    use ai_leash_protocol::host::Access;
    use serde_json::{json, Value};
    use tokio::sync::mpsc::unbounded_channel;

    async fn ask_as(t: &TestContext, caller: Caller, method: &str, params: Value) -> Answer<Value> {
        let request = Request {
            id: "1".into(),
            method: method.into(),
            params,
        };
        answer(&t.ctx, &caller, request).await
    }

    async fn ask(t: &TestContext, method: &str, params: Value) -> Answer<Value> {
        ask_as(t, Caller::Window, method, params).await
    }

    /// Two of the app's own, on servers that aren't there, the second with its
    /// key in the file. The built-in ones are off, so that none is started.
    fn agents(t: &TestContext) {
        let agent = |id: &str, kind| BackendConfig {
            id: id.into(),
            label: id.to_uppercase(),
            enabled: true,
            native_settings: NativeSettings::default(),
            kind,
        };
        let mut registry = t.ctx.state.backends.lock().unwrap();
        registry.backends = Vec::from(presets::BUILTINS.map(|builtin| BackendConfig {
            enabled: false,
            ..agent(
                builtin.id,
                BackendKind::Acp {
                    launch_command: builtin.adapter_command.into(),
                },
            )
        }));
        let host = "127.0.0.1:1".to_string();
        registry.backends.extend([
            agent(
                "local",
                BackendKind::Ollama {
                    host: host.clone(),
                    model: "qwen3".into(),
                },
            ),
            agent(
                "api",
                BackendKind::OpenAiCompatible {
                    base_url: format!("http://{host}/v1"),
                    api_key: "sk-secret".into(),
                    api_key_saved: true,
                    model: String::new(),
                },
            ),
        ]);
        registry.default_backend_id = "local".into();
    }

    fn shown(t: &TestContext, id: &str) -> AgentConfig {
        let mut agents = settings(&t.ctx).agents.into_iter();
        agents.find(|agent| agent.id == id).unwrap()
    }

    #[test]
    fn a_key_never_gets_out() {
        let t = test_context();
        agents(&t);
        *t.ctx.state.key_storage_error.lock().unwrap() = Some("locked".into());
        let all = settings(&t.ctx);
        assert!(!serde_json::to_string(&all).unwrap().contains("sk-secret"));
        let AgentKind::OpenaiCompatible { has_api_key, .. } = shown(&t, "api").kind else {
            panic!("it's another kind");
        };
        assert!(has_api_key);
        assert_eq!(all.key_storage_error.as_deref(), Some("locked"));

        // Without a key in the file there's nothing to say.
        let mut registry = t.ctx.state.backends.lock().unwrap();
        registry.backends.retain(|agent| agent.id != "api");
        drop(registry);
        assert_eq!(settings(&t.ctx).key_storage_error, None);
    }

    #[test]
    fn what_comes_with_the_app_says_how_it_can_run() {
        let t = test_context();
        agents(&t);
        let id = presets::CLAUDE.id;
        let missing = "Install Claude Code".to_string();
        let mut registry = t.ctx.state.backends.lock().unwrap();
        registry.unavailable.insert(id.into(), missing.clone());
        drop(registry);
        let claude = shown(&t, id);
        assert_eq!(claude.unavailable, Some(missing));
        let builtin = claude.builtin.unwrap();
        assert_eq!(builtin.adapter_command, "ai-leash:acp-claude");
        assert_eq!(claude.native_settings, None);
        assert_eq!(shown(&t, "local").builtin, None);
    }

    #[tokio::test]
    async fn only_the_window_hears_how_agents_are_set_up() {
        let t = test_context();
        agents(&t);
        let phone = |access| Caller::Phone {
            id: "p1".into(),
            access,
        };
        let agent = json!({ "agent": shown(&t, "local") });
        for method in [
            "agents.save",
            "agents.delete",
            "agents.find_programs",
            "agents.check_setup",
        ] {
            let refused = ask_as(&t, phone(Access::ReadWrite), method, agent.clone()).await;
            assert_eq!(refused.unwrap_err().code, ErrorCode::UnknownMethod);
        }
        let to_api = json!({ "agent": "api" });
        let looks = ask_as(
            &t,
            phone(Access::Read),
            "agents.set_default",
            to_api.clone(),
        )
        .await;
        assert_eq!(looks.unwrap_err().code, ErrorCode::NotAllowed);
        let writes = phone(Access::ReadWrite);
        ask_as(&t, writes, "agents.set_default", to_api)
            .await
            .unwrap();
        assert_eq!(settings(&t.ctx).default_agent.as_deref(), Some("api"));
    }

    #[tokio::test]
    async fn saving_changes_one_or_adds_it_and_keeps_its_key() {
        let t = test_context();
        agents(&t);
        let (send, mut heard) = unbounded_channel();
        let connection = Connection::new(&t.ctx, Caller::Window, move |message| {
            let _ = send.send(message);
        });
        connection.subscribe(Subscribe {
            id: "s1".into(),
            topic: "agent_settings".into(),
            params: json!({}),
        });
        type Heard = FromHost<AgentSettings, AgentSettingsEvent>;
        let state: Heard = serde_json::from_str(&heard.recv().await.unwrap()).unwrap();
        assert!(matches!(state, FromHost::Event { state: Some(s), .. } if s.can_import));

        let mut api = shown(&t, "api");
        api.name = "OpenRouter".into();
        api.is_enabled = false;
        ask(&t, "agents.save", json!({ "agent": api }))
            .await
            .unwrap();
        assert_eq!(shown(&t, "api"), api);
        {
            let registry = t.ctx.state.backends.lock().unwrap();
            let BackendKind::OpenAiCompatible { api_key, .. } = &registry.get("api").unwrap().kind
            else {
                panic!("it's another kind");
            };
            assert_eq!(api_key, "sk-secret");
        }
        let told: Heard = serde_json::from_str(&heard.recv().await.unwrap()).unwrap();
        let FromHost::Event {
            events: Some(events),
            ..
        } = told
        else {
            panic!("nothing was told");
        };
        let AgentSettingsEvent::Changed { settings } = events.last().unwrap();
        assert!(settings.agents.contains(&api) && !settings.can_import);

        let new = AgentConfig {
            id: "second".into(),
            ..shown(&t, "local")
        };
        ask(&t, "agents.save", json!({ "agent": new }))
            .await
            .unwrap();
        assert_eq!(super::settings(&t.ctx).agents.last(), Some(&new));

        // There are agents now, so an old window's don't replace them.
        let import = ask(&t, "agents.import", json!({ "agents": [] })).await;
        assert!(import.is_err());
    }

    #[tokio::test]
    async fn another_default_clears_what_was_picked_for_the_one_before() {
        let t = test_context();
        agents(&t);
        let patch = json!({
            "taskThreads": { "effort": "high" },
            "sideThreads": { "agent": "local", "effort": "low" },
        });
        set(&t.ctx, patch);
        let efforts = || {
            let now = t.ctx.state.preferences.lock().unwrap().clone();
            [now.task_threads, now.side_threads].map(|threads| threads.effort)
        };
        let local = json!({ "agent": "local" });
        ask(&t, "agents.set_default", local).await.unwrap();
        let low = Some("low".to_string());
        assert_eq!(efforts(), [Some("high".into()), low.clone()]);
        // Turned off, it can't be the default any more.
        let off = AgentConfig {
            is_enabled: false,
            ..shown(&t, "local")
        };
        ask(&t, "agents.save", json!({ "agent": off }))
            .await
            .unwrap();
        assert_eq!(settings(&t.ctx).default_agent.as_deref(), Some("api"));
        assert_eq!(efforts(), [None, low]);
        let refused = ask(&t, "agents.set_default", json!({ "agent": "local" })).await;
        assert!(refused.unwrap_err().message.contains("turned off"));
    }

    #[tokio::test]
    async fn a_check_says_what_was_found_and_nothing_of_how_it_is_set_up() {
        let t = test_context();
        agents(&t);
        let phone = Caller::Phone {
            id: "p1".into(),
            access: Access::Read,
        };
        let local = json!({ "agent": "local" });
        let looks = ask_as(&t, phone, "agents.check", local.clone()).await;
        let down = json!({ "message": "Could not reach Ollama. Is `ollama serve` running?" });
        assert_eq!(looks.unwrap(), down);
        let gone = ask(&t, "agents.check", json!({ "agent": "nobody" })).await;
        assert_eq!(gone.unwrap_err().code, ErrorCode::NotFound);

        // The window's, as it's typed and not saved.
        let typed = AgentConfig {
            kind: AgentKind::Acp {
                launch_command: "not-a-program-anywhere".into(),
            },
            ..shown(&t, "local")
        };
        let checked = ask(&t, "agents.check_setup", json!({ "agent": typed })).await;
        let missing = json!({ "message": "The command wasn't found on this computer." });
        assert_eq!(checked.unwrap(), missing);
        assert!(matches!(shown(&t, "local").kind, AgentKind::Ollama { .. }));
    }

    #[tokio::test]
    async fn a_phone_hears_of_every_agent_but_not_how_it_is_set_up() {
        let t = test_context();
        agents(&t);
        t.ctx.state.backends.lock().unwrap().backends[0].enabled = false;
        let list = AgentsTopic::state(&t.ctx, &Caller::Window, &Empty {}).await;
        let list = list.unwrap();
        let listed: Vec<_> = list.set_up.iter().map(|agent| &agent.id).collect();
        let all = settings(&t.ctx).agents;
        assert_eq!(
            listed,
            all.iter().map(|agent| &agent.id).collect::<Vec<_>>()
        );
        // What's off can't answer, and is only listed.
        assert!(list.set_up[0].is_turned_off);
        let on = list.set_up.iter().filter(|agent| !agent.is_turned_off);
        assert_eq!(list.agents.len(), on.count());
        let told = serde_json::to_string(&list).unwrap();
        assert!(!told.contains("launchCommand") && !told.contains("sk-secret"));
    }

    #[tokio::test]
    async fn only_a_server_is_asked_whether_it_answers() {
        let t = test_context();
        agents(&t);
        let check = |id: &str| ask(&t, "agents.check_connection", json!({ "agent": id }));
        assert_eq!(
            check("local").await.unwrap(),
            json!({ "isReachable": false })
        );
        assert_eq!(check(presets::CLAUDE.id).await.unwrap(), json!({}));
    }
}
