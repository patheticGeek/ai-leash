//! Keeps the frontend's copy of the shapes in step.

use crate::thread_events::*;
use crate::{prompts, usage};
use ts_rs::{Config, TS};

/// Where the generated types live, from this crate's root: the
/// `@ai-leash/core` package's `types/generated/`.
const GENERATED: &str = "../../packages/core/src/types/generated/threadEvents.ts";

/// Every type the frontend reads, in the order they're written.
fn declarations() -> Vec<String> {
    let cfg = Config::new().with_large_int("number");
    let decl = |d: String, docs: Option<String>| format!("{}export {d}", docs.unwrap_or_default());
    vec![
        decl(ToolCallEvent::decl(&cfg), ToolCallEvent::docs()),
        decl(ToolCallUpdateEvent::decl(&cfg), ToolCallUpdateEvent::docs()),
        decl(ToolResultEvent::decl(&cfg), ToolResultEvent::docs()),
        decl(ToolOutputEvent::decl(&cfg), ToolOutputEvent::docs()),
        decl(PlanEvent::decl(&cfg), PlanEvent::docs()),
        decl(CompactionEvent::decl(&cfg), CompactionEvent::docs()),
        decl(AgentSwitchEvent::decl(&cfg), AgentSwitchEvent::docs()),
        decl(AgentSide::decl(&cfg), AgentSide::docs()),
        decl(Handoff::decl(&cfg), Handoff::docs()),
        decl(Plan::decl(&cfg), Plan::docs()),
        decl(PlanItem::decl(&cfg), PlanItem::docs()),
        decl(PlanItemStatus::decl(&cfg), PlanItemStatus::docs()),
        decl(PlanApproval::decl(&cfg), PlanApproval::docs()),
        decl(usage::ContextUsage::decl(&cfg), usage::ContextUsage::docs()),
        decl(usage::UsageCost::decl(&cfg), usage::UsageCost::docs()),
        decl(usage::TokenCounts::decl(&cfg), usage::TokenCounts::docs()),
        decl(usage::UsageAmount::decl(&cfg), usage::UsageAmount::docs()),
        decl(usage::TurnReport::decl(&cfg), usage::TurnReport::docs()),
        decl(usage::TurnModel::decl(&cfg), usage::TurnModel::docs()),
        decl(usage::UsageTotals::decl(&cfg), usage::UsageTotals::docs()),
        decl(usage::OwnerUsage::decl(&cfg), usage::OwnerUsage::docs()),
        decl(usage::SpendRow::decl(&cfg), usage::SpendRow::docs()),
        decl(
            usage::QuotaSnapshot::decl(&cfg),
            usage::QuotaSnapshot::docs(),
        ),
        decl(
            usage::QuotaPoolView::decl(&cfg),
            usage::QuotaPoolView::docs(),
        ),
        decl(
            usage::QuotaMeterView::decl(&cfg),
            usage::QuotaMeterView::docs(),
        ),
        decl(
            usage::RateLimitResume::decl(&cfg),
            usage::RateLimitResume::docs(),
        ),
        decl(
            prompts::PermissionRequest::decl(&cfg),
            prompts::PermissionRequest::docs(),
        ),
        decl(
            prompts::PermissionKind::decl(&cfg),
            prompts::PermissionKind::docs(),
        ),
        decl(
            prompts::ElicitationRequest::decl(&cfg),
            prompts::ElicitationRequest::docs(),
        ),
    ]
}

fn generated() -> String {
    format!(
        "// Generated from the Rust shapes in `crates/protocol` by its\n\
         // `generated_types_are_current` test.\n\
         // Don't edit: change the Rust and run\n\
         // `UPDATE_TS_TYPES=1 cargo test generated_types_are_current`.\n\n{}\n",
        declarations().join("\n\n")
    )
}

/// The frontend's copy matches the Rust shapes.
#[test]
fn generated_types_are_current() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(GENERATED);
    let want = generated();
    if std::env::var_os("UPDATE_TS_TYPES").is_some() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, &want).unwrap();
        return;
    }
    let have = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        have == want,
        "{GENERATED} is out of date: run `UPDATE_TS_TYPES=1 cargo test generated_types_are_current`"
    );
}
