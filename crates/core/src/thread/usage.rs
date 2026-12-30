//! Each thread's latest context usage — how many tokens it has used of
//! its model's context window — kept in `AppState::context_usage` for the
//! app's lifetime (never on disk). Both backends report it here (native:
//! `agent_loop`, ACP: `acp/events.rs`'s `UsageUpdate`), so a thread that isn't
//! on screen (a background task thread, a queued send) still has a figure when
//! it's opened. It's part of the thread's info (`live.rs`).
//!
//! Also what the usage ledger (`db::usage_ledger`, filled by `acp::ledger`)
//! adds up, and how much the agents' accounts have left (`acp::quota`): the
//! methods `usage.of_thread` and `usage.report`, and the topic `usage`.

use crate::app_context::AppContext;
use crate::db;
use crate::host::paging::{page, read_cursor};
use crate::host::{blocking, Answer, Caller, Follow, Handle, Join};
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::transcript::ContextUsage;
use ai_leash_protocol::transcript::ThreadParams;
use ai_leash_protocol::usage::*;

/// Tells who adds up threads' usage (a thread's hover card, its sub-agents,
/// Settings > Usage) that `thread_id`'s may have changed.
pub fn spent(ctx: &AppContext, thread_id: &str) {
    let thread_id = thread_id.to_string();
    let topics = &ctx.state.topics;
    topics.tell::<UsageTopic>("", UsageEvent::Spent { thread_id });
}

impl Handle for UsageOfThread {
    async fn handle(ctx: &AppContext, _: &Caller, p: ThreadParams) -> Answer<OwnerUsage> {
        let ctx = ctx.clone();
        blocking(move || Ok(db::owner_usage(ctx.db(), &p.thread_id))).await
    }
}

impl Handle for UsageGetReport {
    async fn handle(
        ctx: &AppContext,
        caller: &Caller,
        p: UsageReportParams,
    ) -> Answer<UsageReport> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let before = read_cursor(p.cursor.as_deref())?;
            let turns = db::usage_report(ctx.db(), p.from, p.to);
            let (turns, has_more) = page(&caller, turns.into_iter().skip(before));
            let next_cursor = has_more.then(|| (before + turns.len()).to_string());
            Ok(UsageReport { turns, next_cursor })
        })
        .await
    }
}

impl Follow for UsageTopic {
    async fn state(ctx: &AppContext, _: &Caller, _: &Empty) -> Answer<UsageState> {
        let ctx = ctx.clone();
        blocking(move || {
            let _telling = ctx.state.quotas_told.lock().unwrap();
            Ok(UsageState {
                quotas: db::quotas(ctx.db()),
            })
        })
        .await
    }

    /// A thread that spent again says no more than it did, and an agent's
    /// newer quota is all of it.
    fn join(waiting: &mut UsageEvent, next: UsageEvent) -> Join<UsageEvent> {
        match (&*waiting, &next) {
            (UsageEvent::Spent { thread_id: before }, UsageEvent::Spent { thread_id })
                if before == thread_id => {}
            (UsageEvent::Quota { quota: before }, UsageEvent::Quota { quota })
                if before.agent.id == quota.agent.id => {}
            _ => return Join::Unrelated(next),
        }
        *waiting = next;
        Join::Joined
    }
}

/// Stores `usage` as `thread_id`'s latest figure and tells its thread.
pub fn record(ctx: &AppContext, thread_id: &str, usage: ContextUsage) {
    let state = &ctx.state;
    let mut all = state.context_usage.lock().unwrap();
    all.insert(thread_id.to_string(), usage);
    drop(all);
    super::live::info_changed(state, thread_id);
}

/// Drops `thread_id`'s figure (cleared or deleted) and tells its thread,
/// which hides the indicator until the next turn reports one.
pub fn forget(ctx: &AppContext, thread_id: &str) {
    let state = &ctx.state;
    let had = state.context_usage.lock().unwrap().remove(thread_id);
    if had.is_some() {
        super::live::info_changed(state, thread_id);
    }
    // Its ledger rows no longer count as the thread's
    // (`db::clear_thread`).
    spent(ctx, thread_id);
}

/// After a model switch the used-token count still holds, but the window it
/// was measured against may not: keep the count, drop the stale size (the
/// composer falls back to the model's own) until the agent reports again.
pub fn forget_context_length(ctx: &AppContext, thread_id: &str) {
    let state = &ctx.state;
    let had = {
        let mut all = state.context_usage.lock().unwrap();
        all.get_mut(thread_id).and_then(|u| u.context_length.take())
    };
    if had.is_some() {
        super::live::info_changed(state, thread_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::test_support::{ask, follow, phone};
    use ai_leash_protocol::host::Access;
    use serde_json::{json, Value};

    #[tokio::test]
    async fn who_follows_hears_each_agents_newest_quota_and_who_spent() {
        let t = test_context();
        let quota = |agent: &str, as_of: i64| -> AgentQuota {
            let quota = json!({
                "agent": { "id": agent, "name": agent }, "asOf": as_of,
                "pools": [{ "id": "plan", "meters": [{ "id": "week", "usedPercent": 40.0 }] }],
            });
            serde_json::from_value(quota).unwrap()
        };
        db::save_quota(t.ctx.db(), &quota("claude", 5));
        let mut heard = follow(&t.ctx, phone(Access::Read), "usage", json!({}));
        let (state, _) = heard.next().await;
        assert_eq!(state["quotas"], json!([quota("claude", 5)]));

        spent(&t.ctx, "t1");
        let told = heard.until(|_| true).await;
        assert_eq!(told, json!({ "type": "spent", "threadId": "t1" }));

        let joined = |a: UsageEvent, b: UsageEvent| {
            let mut waiting = a;
            let is_joined = matches!(UsageTopic::join(&mut waiting, b), Join::Joined);
            (is_joined, waiting)
        };
        let of = |agent, at| UsageEvent::Quota {
            quota: quota(agent, at),
        };
        assert_eq!(joined(of("a", 1), of("a", 2)), (true, of("a", 2)));
        assert_eq!(joined(of("a", 1), of("b", 2)), (false, of("a", 1)));
    }

    #[tokio::test]
    async fn a_report_is_asked_for_in_parts() {
        let t = test_context();
        let ask = |params: Value| async {
            let looks = phone(Access::Read);
            ask(&t.ctx, &looks, "usage.report", params).await
        };
        let all = json!({ "from": 0, "to": 100 });
        assert_eq!(ask(all).await, Ok(json!({ "turns": [] })));
        let odd = json!({ "from": 0, "to": 100, "cursor": "next" });
        assert!(ask(odd).await.is_err());
    }
}
