//! Usage limits on a phone (`ai_leash_protocol::usage_limits`): the `usage.…`
//! methods. What a thread waits on is told where it's read (`rpc`,
//! `transcript`); here is how much of its limits each agent has used, and what
//! the buttons of the window's banner do.
//!
//! The window connects a thread's agent when it opens the thread, and a resume
//! waits for that (`rate_limit::try_fire`). A phone opens nothing here, so
//! resuming from one connects it first.

use super::compose::{self, failed, Outcome};
use super::rpc::{read, write, Access, Answer};
use super::thread_actions::thread_with;
use crate::acp::{quota, rate_limit};
use crate::app_context::AppContext;
use crate::db::{self, ThreadSummary};
use crate::state::blocking;
use crate::thread::usage::{QuotaMeterView, QuotaPoolView, QuotaSnapshot};
use ai_leash_protocol::compose::Agent;
use ai_leash_protocol::rpc::method;
use ai_leash_protocol::usage_limits::{
    AgentQuota, QuotaMeter, QuotaPool, UsageDone, UsageQuotaResult, UsageThreadParams,
};
use futures_util::future::BoxFuture;
use serde_json::Value;

/// What a method needs, and its work. None: there's no such method.
pub fn route(
    ctx: &AppContext,
    name: &str,
    params: Value,
) -> Option<(Access, BoxFuture<'static, Answer>)> {
    let ctx = ctx.clone();
    let resume = |how| Box::pin(on_limit(ctx.clone(), params.clone(), how));
    Some(match name {
        method::USAGE_QUOTA => (Access::Read, Box::pin(agents_quota(ctx))),
        method::USAGE_RESUME_AT_RESET => (
            Access::ReadWrite,
            resume(|ctx, row| go_on(ctx, row, rate_limit::arm_rate_limit_resume)),
        ),
        method::USAGE_RESUME_NOW => (
            Access::ReadWrite,
            resume(|ctx, row| go_on(ctx, row, rate_limit::resume_rate_limit_now)),
        ),
        method::USAGE_DISMISS_LIMIT => (
            Access::ReadWrite,
            resume(|ctx, row| {
                rate_limit::dismiss_rate_limit_resume(ctx, row.id);
                Ok(())
            }),
        ),
        method::USAGE_FORGET_LIMIT => (Access::ReadWrite, Box::pin(forget(ctx, params))),
        _ => return None,
    })
}

async fn agents_quota(ctx: AppContext) -> Answer {
    let agents = blocking(move || {
        let snapshots = quota::get_quota_snapshots(&ctx);
        let backends = ctx.state.backends.lock().unwrap();
        let named = snapshots.into_iter().map(|snapshot| {
            // As it's called now: the snapshot has what it was called then.
            let agent = backends.get(&snapshot.agent_id);
            let name = agent.map(|agent| agent.label.clone());
            agent_quota(snapshot, name)
        });
        Ok(named.collect())
    });
    let agents = agents.await.map_err(failed)?;
    write(UsageQuotaResult { agents })
}

fn agent_quota(snapshot: QuotaSnapshot, name: Option<String>) -> AgentQuota {
    AgentQuota {
        agent: Agent {
            id: snapshot.agent_id,
            name: name.unwrap_or(snapshot.agent_label),
        },
        as_of: snapshot.received_at / 1000,
        pools: snapshot.pools.into_iter().map(quota_pool).collect(),
    }
}

fn quota_pool(pool: QuotaPoolView) -> QuotaPool {
    QuotaPool {
        id: pool.pool_id,
        label: pool.label,
        description: pool.description,
        state: pool.state,
        meters: pool.meters.into_iter().map(quota_meter).collect(),
    }
}

fn quota_meter(meter: QuotaMeterView) -> QuotaMeter {
    let resets_at = meter.resets_at.as_deref();
    let resets_at = resets_at.and_then(|at| chrono::DateTime::parse_from_rfc3339(at).ok());
    QuotaMeter {
        id: meter.meter_id,
        label: meter.label,
        used_percent: meter.used_percent,
        used: meter.used,
        limit: meter.limit,
        unit: meter.unit,
        window: meter.window,
        resets_at: resets_at.map(|at| at.timestamp()),
        status: meter.status,
        primary: meter.primary,
    }
}

/// `work` with the thread the params are about, off the async runtime. Not a
/// sub-agent's: its thread deals with that.
async fn on_limit(
    ctx: AppContext,
    params: Value,
    work: fn(&AppContext, ThreadSummary) -> Outcome<()>,
) -> Answer {
    let UsageThreadParams { thread_id } = read(params)?;
    let fine = |role: Option<&str>| role != Some("sub-agent");
    let refused = "Only its thread can have a sub-agent go on.";
    let row = thread_with(&ctx, thread_id, fine, refused).await?;
    let done = blocking(move || Ok(work(&ctx, row)));
    done.await.map_err(failed)??;
    write(UsageDone {})
}

/// Has the turn go on, now or at the reset.
fn go_on(
    ctx: &AppContext,
    row: ThreadSummary,
    how: fn(&AppContext, String) -> Result<(), String>,
) -> Outcome<()> {
    let waits = || db::get_pending_rate_limit(ctx.db(), &row.id).is_some();
    if waits() {
        compose::connect(ctx, &row)?;
        // That's all it took if it was to go on by itself and is due.
        if !waits() {
            return Ok(());
        }
    }
    how(ctx, row.id).map_err(failed)
}

/// A sub-agent's: whoever started it is done with it.
async fn forget(ctx: AppContext, params: Value) -> Answer {
    let UsageThreadParams { thread_id } = read(params)?;
    let fine = |role: Option<&str>| role == Some("sub-agent");
    let row = thread_with(&ctx, thread_id, fine, "That isn't a sub-agent.").await?;
    let forgotten = blocking(move || {
        rate_limit::clear_rate_limit(&ctx, row.id);
        Ok(())
    });
    forgotten.await.map_err(failed)?;
    write(UsageDone {})
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_phone_reads_times_in_seconds_and_todays_names() {
        let snapshot: QuotaSnapshot = serde_json::from_value(json!({
            "agentId": "claude", "agentLabel": "Claude", "receivedAt": 1_700_000_000_500_i64,
            "pools": [{ "poolId": "plan", "state": "_vendor", "meters": [
                { "meterId": "a", "usedPercent": 41.5, "resetsAt": "2023-11-14T22:13:20Z", "primary": true },
                { "meterId": "b", "resetsAt": "soon" },
            ] }],
        }))
        .unwrap();
        let quota = agent_quota(snapshot.clone(), Some("Claude Code".into()));
        assert_eq!(
            serde_json::to_value(quota).unwrap(),
            json!({
                "agent": { "id": "claude", "name": "Claude Code" },
                "asOf": 1_700_000_000,
                "pools": [{ "id": "plan", "state": "_vendor", "meters": [
                    { "id": "a", "usedPercent": 41.5, "resetsAt": 1_700_000_000, "primary": true },
                    { "id": "b" },
                ] }],
            })
        );
        assert_eq!(agent_quota(snapshot, None).agent.name, "Claude");
    }
}
