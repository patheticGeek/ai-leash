//! What each agent offers: the topic `agents`. What an agent program offers is
//! in the catalog (`acp::sync_catalog_with_registry`); the models of the app's
//! own agent are asked of the server it talks to, and kept here, so that
//! nothing that needs them waits for a server.

use super::presets;
use super::registry::{self, BackendConfig, BackendKind, Registry};
use crate::app_context::AppContext;
use crate::host::{Answer, Caller, Follow, Handle, Join};
use crate::provider::ModelSummary;
use crate::state::AppState;
use ai_leash_protocol::agents::*;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::registry::*;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Mutex;

const EFFORTS: [&str; 3] = ["low", "medium", "high"];

/// The models of the app's own agents, by the agent's id.
#[derive(Default)]
pub struct Offers(Mutex<HashMap<String, Offer>>);

#[derive(Clone, Default)]
struct Offer {
    /// Where they were asked for: elsewhere they're others.
    address: String,
    is_loading: bool,
    /// `None`: it was never told.
    models: Option<Vec<ModelSummary>>,
}

/// Of an agent whose server lists its models.
fn address(agent: &BackendConfig) -> Option<&str> {
    match &agent.kind {
        BackendKind::Ollama { host, .. } => Some(host),
        BackendKind::OpenAiCompatible { .. } | BackendKind::Acp { .. } => None,
    }
}

fn offer(state: &AppState, agent: &BackendConfig) -> Offer {
    let offers = state.offers.0.lock().unwrap();
    let offer = offers.get(&agent.id);
    let is_here = |offer: &&Offer| Some(offer.address.as_str()) == address(agent);
    offer.filter(is_here).cloned().unwrap_or_default()
}

/// The models of one of the app's own agents, as last told. `None`: not yet,
/// or it doesn't say.
pub(crate) fn models(state: &AppState, agent: &BackendConfig) -> Option<Vec<ModelSummary>> {
    offer(state, agent).models
}

/// Whether they're being asked for the first time. Asking again shows nothing.
pub(crate) fn is_loading(state: &AppState, agent: &BackendConfig) -> bool {
    let offer = offer(state, agent);
    offer.is_loading && offer.models.is_none()
}

/// Asks for the models of an agent that was never asked. A server that can't
/// be reached isn't asked again by this.
pub(crate) fn want(ctx: &AppContext, agent: &BackendConfig) {
    let offers = ctx.state.offers.0.lock().unwrap();
    let is_asked = |offer: &Offer| Some(offer.address.as_str()) == address(agent);
    if address(agent).is_none() || offers.get(&agent.id).is_some_and(is_asked) {
        return;
    }
    drop(offers);
    load(ctx, agent);
}

fn load(ctx: &AppContext, agent: &BackendConfig) {
    let Some(address) = address(agent).map(str::to_string) else {
        return;
    };
    let id = agent.id.clone();
    {
        let mut offers = ctx.state.offers.0.lock().unwrap();
        let offer = offers.entry(id.clone()).or_default();
        if offer.address != address {
            *offer = Offer::default();
        }
        if offer.is_loading {
            return;
        }
        offer.address.clone_from(&address);
        offer.is_loading = true;
    }
    let task_ctx = ctx.clone();
    ctx.spawn(async move {
        let listed = registry::list_models(&task_ctx.state, &id).await;
        let is_news = {
            let mut offers = task_ctx.state.offers.0.lock().unwrap();
            let Some(offer) = offers.get_mut(&id).filter(|o| o.address == address) else {
                return;
            };
            offer.is_loading = false;
            // Those it had stay when it can't be reached.
            let next = listed.ok().or_else(|| offer.models.clone());
            let is_news = offer.models.is_none() || offer.models != next;
            offer.models = Some(next.unwrap_or_default());
            is_news
        };
        if is_news {
            changed(&task_ctx);
        }
    });
}

/// What an agent offers is different now, or which agents there are.
pub(crate) fn changed(ctx: &AppContext) {
    let state = &ctx.state;
    if state.topics.is_followed::<AgentsTopic>("") {
        // Held while reading, so an older list can't follow a newer one.
        let _telling = state.agents_told.lock().unwrap();
        let list = list(ctx);
        let event = AgentsEvent::Changed { list };
        state.topics.tell::<AgentsTopic>("", event);
    }
    crate::thread::composer::all_changed(ctx);
}

fn usable(registry: &Registry) -> Vec<BackendConfig> {
    let on = registry.backends.iter().filter(|agent| agent.enabled);
    on.cloned().collect()
}

fn list(ctx: &AppContext) -> AgentList {
    let state = &ctx.state;
    let (agents, set_up, unavailable, default_agent) = {
        let registry = state.backends.lock().unwrap();
        (
            usable(&registry),
            set_up(&registry),
            registry.unavailable.clone(),
            registry.default_selection().0,
        )
    };
    let agents = agents.into_iter().map(|agent| {
        want(ctx, &agent);
        Agent {
            unavailable: unavailable.get(&agent.id).cloned(),
            ..described(state, agent)
        }
    });
    AgentList {
        agents: agents.collect(),
        default_agent: Some(default_agent).filter(|id| !id.is_empty()),
        set_up,
    }
}

/// Every agent as Settings > Agents lists it.
fn set_up(registry: &Registry) -> Vec<ListedAgent> {
    let listed = registry.backends.iter().map(|agent| ListedAgent {
        id: agent.id.clone(),
        name: agent.label.clone(),
        kind: match agent.kind {
            BackendKind::Acp { .. } => ListedKind::Acp,
            BackendKind::Ollama { .. } => ListedKind::Ollama,
            BackendKind::OpenAiCompatible { .. } => ListedKind::OpenaiCompatible,
        },
        is_builtin: presets::builtin(&agent.id).is_some(),
        is_turned_off: !agent.enabled,
        unavailable: registry.unavailable.get(&agent.id).cloned(),
    });
    listed.collect()
}

fn choice(name: &str) -> Choice {
    Choice {
        value: name.to_string(),
        name: name.to_string(),
        description: None,
    }
}

/// The levels the app's own agent takes. It starts with none.
pub(crate) fn own_efforts() -> Choices {
    Choices {
        value: None,
        options: EFFORTS.map(choice).into(),
    }
}

fn described(state: &AppState, agent: BackendConfig) -> Agent {
    let last_used = Some(agent.remembered_model().to_string()).filter(|m| !m.is_empty());
    if matches!(agent.kind, BackendKind::Acp { .. }) {
        let catalog = state.acp_agent_catalog.lock().unwrap();
        let known = catalog.iter().find(|entry| entry.id == agent.id);
        let option = |of: fn(&crate::state::AcpAgentCatalogEntry) -> &Option<Value>| {
            known.and_then(|entry| of(entry).as_ref()).map(choices)
        };
        let model = option(|entry| &entry.model_options).unwrap_or_default();
        return Agent {
            is_external: true,
            is_loading: known.is_some_and(|entry| entry.discovering),
            models: model.options,
            default_model: model.value,
            effort: option(|entry| &entry.effort_options),
            mode: option(|entry| &entry.mode_options),
            id: agent.id,
            name: agent.label,
            ..Default::default()
        };
    }
    let offer = offer(state, &agent);
    let models = offer.models.unwrap_or_default();
    Agent {
        is_loading: is_loading(state, &agent),
        models: models.iter().map(|model| choice(&model.name)).collect(),
        default_model: last_used,
        takes_any_model: matches!(agent.kind, BackendKind::OpenAiCompatible { .. }),
        effort: Some(own_efforts()),
        id: agent.id,
        name: agent.label,
        ..Default::default()
    }
}

/// An agent's option, as `acp::discovery::model_options_payload` writes it.
pub(crate) fn choices(option: &Value) -> Choices {
    let text = |value: &Value| value.as_str().map(str::to_string);
    let options = option["options"].as_array().into_iter().flatten();
    let options = options.filter_map(|choice| {
        let value = text(&choice["value"])?;
        Some(Choice {
            name: text(&choice["name"]).unwrap_or_else(|| value.clone()),
            description: text(&choice["description"]).filter(|d| !d.is_empty()),
            value,
        })
    });
    Choices {
        options: options.collect(),
        value: text(&option["currentValue"]).filter(|value| !value.is_empty()),
    }
}

impl Follow for AgentsTopic {
    async fn state(ctx: &AppContext, _: &Caller, _: &Empty) -> Answer<AgentList> {
        Ok(list(ctx))
    }

    fn join(waiting: &mut AgentsEvent, next: AgentsEvent) -> Join<AgentsEvent> {
        *waiting = next;
        Join::Joined
    }
}

impl Handle for AgentsRefreshModels {
    async fn handle(ctx: &AppContext, _: &Caller, _: Empty) -> Answer<Empty> {
        let agents = usable(&ctx.state.backends.lock().unwrap());
        for agent in agents {
            load(ctx, &agent);
        }
        Ok(Empty {})
    }
}

impl Handle for AgentsSeesImages {
    async fn handle(ctx: &AppContext, _: &Caller, p: ModelParams) -> Answer<SeesImages> {
        let sees_images = registry::sees_images(&ctx.state, &p.agent, &p.model).await;
        Ok(SeesImages { sees_images })
    }
}
