//! `quota_snapshots`: each agent's last account-quota snapshot (one row per
//! agent, by registry id) with when it came in, so Settings > Usage and the
//! nav panel show it after a restart before any agent runs. `acp::quota`
//! writes it; the pools are kept as the JSON of `QuotaPoolView`s.

use super::Db;
use crate::thread::usage::{QuotaPoolView, QuotaSnapshot};
use rusqlite::{params, Connection};

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS quota_snapshots (
        agent_id TEXT PRIMARY KEY,
        agent_label TEXT NOT NULL,
        pools TEXT NOT NULL,
        received_at INTEGER NOT NULL
    );
";

/// Replaces the agent's snapshot.
pub fn save_quota_snapshot(db: &Db, snapshot: &QuotaSnapshot) {
    let Ok(pools) = serde_json::to_string(&snapshot.pools) else {
        return;
    };
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "INSERT INTO quota_snapshots (agent_id, agent_label, pools, received_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(agent_id) DO UPDATE SET
             agent_label = ?2, pools = ?3, received_at = ?4",
        params![
            snapshot.agent_id,
            snapshot.agent_label,
            pools,
            snapshot.received_at
        ],
    );
}

fn list(conn: &Connection) -> Vec<QuotaSnapshot> {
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
            .filter_map(|(agent_id, agent_label, pools, received_at)| {
                // A row a later build can't read is skipped, not an error.
                let pools: Vec<QuotaPoolView> = serde_json::from_str(&pools).ok()?;
                Some(QuotaSnapshot {
                    agent_id,
                    agent_label,
                    received_at,
                    pools,
                })
            })
            .collect()
    })
    .unwrap_or_default()
}

/// Every agent's last snapshot, by agent name.
pub fn quota_snapshots(db: &Db) -> Vec<QuotaSnapshot> {
    list(&db.reader())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::thread::usage::QuotaMeterView;

    #[test]
    fn keeps_one_snapshot_per_agent() {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        let db = Db::open(path);
        let snapshot = |used: f64, at: i64| QuotaSnapshot {
            agent_id: "claude".into(),
            agent_label: "Claude Code".into(),
            received_at: at,
            pools: vec![QuotaPoolView {
                pool_id: "plan".into(),
                label: None,
                description: None,
                url: None,
                state: Some("available".into()),
                meters: vec![QuotaMeterView {
                    meter_id: "five_hour".into(),
                    label: None,
                    used_percent: Some(used),
                    used: None,
                    limit: None,
                    remaining: None,
                    unit: None,
                    window: Some("PT5H".into()),
                    resets_at: None,
                    status: None,
                    primary: true,
                }],
            }],
        };
        save_quota_snapshot(&db, &snapshot(10.0, 1));
        save_quota_snapshot(&db, &snapshot(20.0, 2));
        assert_eq!(quota_snapshots(&db), vec![snapshot(20.0, 2)]);
    }
}
