//! An agent's account quota, ACP-generic: ACP's unstable `quota/status`
//! (asked once the session is ready, when the agent advertises `quota`)
//! and its `quota/status_update` pushes. Each snapshot is kept per agent
//! with when it came in (`db::quota`), so Settings > Usage and the nav panel
//! show it after a restart, and told by the topic `usage`.
//!
//! Nothing here knows any one agent: pools and meters are kept as the agent
//! sent them. The only field outside the standard is our extension's
//! `primary` on a meter (`_meta["sh.pgd.ai-leash"].primary`), which marks
//! the meters the nav panel shows as bars. An empty snapshot means the agent
//! has no quota data right now (Claude Code before its first read, say), not
//! that its limits are gone, so it keeps the last one.

use super::extension::NAMESPACE;
use crate::app_context::AppContext;
use crate::backend::registry::BackendKind;
use crate::db;
use agent_client_protocol::v2::schema as v2;
use ai_leash_protocol::registry::UsageTopic;
use ai_leash_protocol::usage::{AgentQuota, QuotaAgent, QuotaMeter, QuotaPool, UsageEvent};
use chrono::DateTime;
use serde_json::Value;

/// Which agent a connection talks to: its registry id and name.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct AgentRef {
    pub id: String,
    pub label: String,
}

/// The registry's ACP agent that `launch_command` runs; one the registry
/// doesn't list (removed since) is named by its command and the agent's own
/// title.
pub(super) fn agent_for(
    ctx: &AppContext,
    launch_command: &str,
    info: &v2::Implementation,
) -> AgentRef {
    let state = &ctx.state;
    let registry = state.backends.lock().unwrap();
    registry
        .backends
        .iter()
        .find(|b| match &b.kind {
            BackendKind::Acp { launch_command: c } => c.trim() == launch_command.trim(),
            _ => false,
        })
        .map(|b| AgentRef {
            id: b.id.clone(),
            label: b.label.clone(),
        })
        .unwrap_or_else(|| AgentRef {
            id: launch_command.trim().to_string(),
            label: info.title.clone().unwrap_or_else(|| info.name.clone()),
        })
}

/// A string enum (`QuotaPoolState`, `QuotaMeterStatus`) as its wire value.
fn wire<T: serde::Serialize>(value: &Option<T>) -> Option<String> {
    value
        .as_ref()
        .and_then(|v| serde_json::to_value(v).ok())
        .and_then(|v| v.as_str().map(str::to_string))
}

fn is_primary(meta: Option<&v2::Meta>) -> bool {
    meta.and_then(|m| m.get(NAMESPACE))
        .and_then(|ours| ours.get("primary"))
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

/// ACP's pools in our shape.
fn pools_of(pools: &[v2::QuotaPool]) -> Vec<QuotaPool> {
    pools
        .iter()
        .map(|p| QuotaPool {
            id: p.pool_id.0.to_string(),
            label: p.label.clone(),
            description: p.description.clone(),
            url: p.url.clone(),
            state: wire(&p.state),
            meters: p
                .meters
                .iter()
                .map(|m| QuotaMeter {
                    id: m.meter_id.0.to_string(),
                    label: m.label.clone(),
                    used_percent: m.used_percent.filter(|n| n.is_finite()),
                    used: m.used.filter(|n| n.is_finite()),
                    limit: m.limit.filter(|n| n.is_finite()),
                    remaining: m.remaining.filter(|n| n.is_finite()),
                    unit: m.unit.clone(),
                    window: m.window.clone(),
                    resets_at: m.resets_at.as_deref().and_then(epoch_seconds),
                    status: wire(&m.status),
                    is_primary: is_primary(m.meta.as_ref()),
                })
                .collect(),
        })
        .collect()
}

/// Of an RFC 3339 time.
pub(crate) fn epoch_seconds(text: &str) -> Option<i64> {
    let at = DateTime::parse_from_rfc3339(text).ok()?;
    Some(at.timestamp())
}

/// A snapshot from `agent` (a `quota/status` answer or a push): kept and
/// told, unless it's empty.
pub(super) fn on_snapshot(ctx: &AppContext, agent: &AgentRef, pools: &[v2::QuotaPool]) {
    if pools.is_empty() {
        return;
    }
    let quota = AgentQuota {
        agent: QuotaAgent {
            id: agent.id.clone(),
            name: agent.label.clone(),
        },
        as_of: db::now(),
        pools: pools_of(pools),
    };
    let topics = &ctx.state.topics;
    let _telling = ctx.state.quotas_told.lock().unwrap();
    db::save_quota(&ctx.state.db, &quota);
    topics.tell::<UsageTopic>("", UsageEvent::Quota { quota });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_pools_as_sent_with_our_primary_mark() {
        let pools: Vec<v2::QuotaPool> = serde_json::from_value(json!([{
            "poolId": "plan",
            "label": "Plan usage",
            "state": "exhausted",
            "meters": [
                {
                    "meterId": "five_hour",
                    "usedPercent": 100,
                    "window": "PT5H",
                    "resetsAt": "2026-12-21T10:00:00Z",
                    "status": "exceeded",
                    "_meta": { "sh.pgd.ai-leash": { "primary": true } }
                },
                { "meterId": "seven_day", "status": "_vendor" }
            ]
        }]))
        .unwrap();
        let view = pools_of(&pools);
        assert_eq!(view[0].state.as_deref(), Some("exhausted"));
        let meters = &view[0].meters;
        assert!(meters[0].is_primary);
        assert_eq!(meters[0].resets_at, Some(1_797_847_200));
        assert_eq!(meters[0].status.as_deref(), Some("exceeded"));
        assert_eq!(meters[0].used_percent, Some(100.0));
        assert!(!meters[1].is_primary);
        assert_eq!(meters[1].status.as_deref(), Some("_vendor"));
        assert_eq!(meters[1].used_percent, None);
    }
}
