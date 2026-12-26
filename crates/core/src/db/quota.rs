//! `quota_snapshots`: what each agent last said of its account's limits (one
//! row per agent, by registry id) with when it came in, so Settings > Usage and
//! the nav panel show it after a restart before any agent runs. `acp::quota`
//! writes it.

use super::Db;
use crate::acp::quota::epoch_seconds;
use ai_leash_protocol::usage::{AgentQuota, QuotaAgent, QuotaPool};
use rusqlite::{params, Connection};
use serde_json::Value;

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS quota_snapshots (
        agent_id TEXT PRIMARY KEY,
        agent_label TEXT NOT NULL,
        pools TEXT NOT NULL,
        received_at INTEGER NOT NULL
    );
";

/// Replaces what the agent said before. The column is in milliseconds.
pub fn save_quota(db: &Db, quota: &AgentQuota) {
    let Ok(pools) = serde_json::to_string(&quota.pools) else {
        return;
    };
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "INSERT INTO quota_snapshots (agent_id, agent_label, pools, received_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(agent_id) DO UPDATE SET
             agent_label = ?2, pools = ?3, received_at = ?4",
        params![quota.agent.id, quota.agent.name, pools, quota.as_of * 1000],
    );
}

/// The pools as they're saved. Up to 0.2 `resetsAt` was the text the agent
/// sent.
fn read_pools(saved: &str) -> Option<Vec<QuotaPool>> {
    let mut pools: Value = serde_json::from_str(saved).ok()?;
    let meters = pools.as_array_mut()?.iter_mut();
    let meters = meters.filter_map(|pool| pool.get_mut("meters")?.as_array_mut());
    for meter in meters.flatten() {
        let at = meter.get("resetsAt").and_then(Value::as_str);
        if let Some(at) = at.map(epoch_seconds) {
            meter["resetsAt"] = at.into();
        }
    }
    serde_json::from_value(pools).ok()
}

fn list(conn: &Connection) -> Vec<AgentQuota> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT agent_id, agent_label, pools, received_at FROM quota_snapshots
         ORDER BY agent_label, agent_id",
    ) else {
        return Vec::new();
    };
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, i64>(3)?,
        ))
    });
    rows.map(|rows| {
        rows.filter_map(Result::ok)
            .filter_map(|(id, name, pools, received_at)| {
                Some(AgentQuota {
                    agent: QuotaAgent { id, name },
                    as_of: received_at / 1000,
                    // A row a later build can't read is skipped, not an error.
                    pools: read_pools(&pools)?,
                })
            })
            .collect()
    })
    .unwrap_or_default()
}

/// What every agent last said, by the agent's name.
pub fn quotas(db: &Db) -> Vec<AgentQuota> {
    list(&db.reader())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::thread::tests::test_state;
    use serde_json::json;

    #[test]
    fn keeps_what_each_agent_said_last() {
        let db = &test_state().db;
        let quota = |used: f64, at: i64| -> AgentQuota {
            let meters = json!([{ "id": "five_hour", "usedPercent": used, "isPrimary": true }]);
            serde_json::from_value(json!({
                "agent": { "id": "claude", "name": "Claude Code" },
                "asOf": at,
                "pools": [{ "id": "plan", "state": "available", "meters": meters }],
            }))
            .unwrap()
        };
        save_quota(db, &quota(10.0, 1));
        save_quota(db, &quota(20.0, 2));
        assert_eq!(quotas(db), vec![quota(20.0, 2)]);
    }

    #[test]
    fn what_an_older_version_saved_is_still_read() {
        let old = json!([{
            "poolId": "plan",
            "meters": [
                { "meterId": "a", "resetsAt": "2026-12-21T10:00:00Z", "primary": true },
                { "meterId": "b", "resetsAt": "soon", "primary": false },
            ],
        }]);
        let pools = read_pools(&old.to_string()).unwrap();
        let meters = &pools[0].meters;
        assert_eq!((pools[0].id.as_str(), meters[0].id.as_str()), ("plan", "a"));
        assert_eq!(meters[0].resets_at, Some(1_797_847_200));
        assert!(meters[0].is_primary && !meters[1].is_primary);
        assert_eq!(meters[1].resets_at, None);
    }
}
