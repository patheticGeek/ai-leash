// Generated from the Rust shapes in `crates/protocol` by its
// `generated_types_are_current` test.
// Don't edit: change the Rust and run
// `UPDATE_TS_TYPES=1 cargo test generated_types_are_current`.

/**
 * Token counts by dimension, as ACP counts them: `input` includes the
 * cached tokens and `output` the reasoning ones. A dimension nobody
 * reported is left out, never zero.
 */
export type TokenCounts = { input?: number, output?: number, reasoning?: number, cacheRead?: number, cacheWrite?: number, };

/**
 * An amount in one unit. Amounts in different units are never added up:
 * `unit` is an ISO 4217 currency code (an agent's `usage_update.cost`, or
 * a vendor's estimate in USD), another unit an agent's cost names, or one
 * of ours: `premium_requests`, `ai_credits`.
 */
export type UsageAmount = { amount: number, unit: string, };

/**
 * Turns added up (`get_owner_usage`), each dimension and unit on its own.
 */
export type UsageTotals = { tokens: TokenCounts, costs: Array<UsageAmount>, 
/**
 * How many turns reported anything.
 */
turns: number, };

/**
 * A thread's usage with its side threads' and sub-agents' (`get_owner_usage`):
 * its own totals, its side threads' added up, each sub-agent's, and theirs
 * added up, per unit; three parts that don't overlap.
 * Only rows that aren't detached, as for the thread's own figures.
 */
export type OwnerUsage = { 
/**
 * The thread's own rows alone.
 */
own?: UsageTotals, 
/**
 * Its side threads' rows and their sub-agents', added up.
 */
sideThreads?: UsageTotals, 
/**
 * By the sub-agent's thread id; only those that reported usage.
 */
subAgents: { [key in string]: UsageTotals }, subAgentTotal?: UsageTotals, };

/**
 * One turn's total for Settings > Usage (`usage_report`), with its links.
 * Every amount in its own unit; a unit nobody reported is absent.
 */
export type SpendRow = { 
/**
 * When the turn ended, Unix seconds.
 */
at: number, projectId?: string, 
/**
 * The project's name, when it still has a row.
 */
projectName?: string, taskId?: string, 
/**
 * The agent's registry id, when the connection knew it.
 */
backendId?: string, 
/**
 * The agent's own name (ACP `initialize`'s `info.name`).
 */
engine?: string, model?: string, costs: Array<UsageAmount>, };

/**
 * An agent's account quota as it last reported it (ACP's unstable
 * `quota/status` and `quota/status_update`, `acp::quota`), kept per agent
 * with when it came in (`db::quota`), so it shows after a restart before
 * any thread runs. `usage://quota` sends each new one; `get_quota_snapshots`
 * returns them all.
 */
export type QuotaSnapshot = { 
/**
 * The agent's registry id (`backend::registry`).
 */
agentId: string, 
/**
 * Its name in Settings > Agents when the snapshot came in.
 */
agentLabel: string, 
/**
 * When it came in, ms since the epoch.
 */
receivedAt: number, 
/**
 * The agent's pools, in its display order. Never empty: an empty
 * snapshot ("no quota data") keeps the last one.
 */
pools: Array<QuotaPoolView>, };

/**
 * One ACP `QuotaPool`: a limit the account shares.
 */
export type QuotaPoolView = { poolId: string, label?: string, description?: string, url?: string, 
/**
 * `available`, `exhausted`, `unavailable` or an agent's own value.
 */
state?: string, meters: Array<QuotaMeterView>, };

/**
 * One ACP `QuotaMeter`: a window or balance of a pool. Only what the agent
 * reported; nothing is filled in.
 */
export type QuotaMeterView = { meterId: string, label?: string, 
/**
 * 0–100, above 100 when over the limit.
 */
usedPercent?: number, used?: number, limit?: number, remaining?: number, 
/**
 * An ISO 4217 code, or a lowercase unit (`requests`, `credits`).
 */
unit?: string, 
/**
 * ISO 8601 duration (`PT5H`, `P7D`).
 */
window?: string, 
/**
 * RFC 3339.
 */
resetsAt?: string, 
/**
 * `ok`, `warning`, `exceeded` or an agent's own value.
 */
status?: string, 
/**
 * One of the meters that sum the account up at a glance (our
 * extension's `primary`, `acp::quota`): the nav panel's bars.
 */
primary: boolean, };
