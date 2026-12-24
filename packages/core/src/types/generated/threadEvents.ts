// Generated from the Rust shapes in `crates/protocol` by its
// `generated_types_are_current` test.
// Don't edit: change the Rust and run
// `UPDATE_TS_TYPES=1 cargo test generated_types_are_current`.

/**
 * `thread://{id}/tool_call`: a tool call started. `name` is the title the
 * row shows: a native tool's name, or an ACP agent's own title for the
 * call ("Read src/a.rs").
 */
export type ToolCallEvent = { id: string | null, name: string, arguments: unknown, 
/**
 * ACP's tool kind (`read`, `edit`, `execute`, …); `null` for native
 * tools, whose `name` says what they are.
 */
kind: string | null, 
/**
 * The files the call is about (ACP `locations`), absolute.
 */
locations: Array<string>, };

/**
 * `thread://{id}/tool_call_update`: an ACP agent told us more about a call
 * it already started (a proper title, its input, where it works). Only
 * what changed is set.
 */
export type ToolCallUpdateEvent = { id: string, name?: string, arguments?: unknown, kind?: string, locations?: Array<string>, };

/**
 * `thread://{id}/tool_result`: a call finished. A result starting `Error:`
 * is a failure.
 */
export type ToolResultEvent = { id: string | null, result: string, };

/**
 * `thread://{id}/tool_output`: what a call still running has output so
 * far, whole each time (an ACP agent's streamed tool content). Not
 * stored: its `tool_result` replaces it.
 */
export type ToolOutputEvent = { id: string, output: string, };

/**
 * `thread://{id}/plan`: the agent's plan changed. `plan: null` removes it.
 * Also what a `plan` transcript row holds (as JSON), so a reload shows
 * the same.
 */
export type PlanEvent = { planId: string, plan: Plan | null, };

/**
 * `thread://{id}/compaction`: the thread's context was compacted (an
 * agent's own compaction, or the native `/compact`). `summary` is what
 * the agent kept in place of the earlier thread, when it says.
 * `compactionId` is the agent's id for it: a later event with the same id
 * replaces the entry (a summary that came after the compaction finished);
 * `null` for the native `/compact`. A `compaction` transcript row holds
 * the summary as its content (empty when there is none).
 */
export type CompactionEvent = { compactionId: string | null, summary: string | null, };

/**
 * `thread://{id}/agent_switch`: the thread's next turn runs on another
 * agent than its last one (`thread::agent_switch`). Also what an
 * `agent_switch` transcript row holds (as JSON), so a reload shows the
 * same divider; `handoff` changes on that row as the history is handed
 * over, and the event is sent again with it.
 */
export type AgentSwitchEvent = { from: AgentSide, to: AgentSide, 
/**
 * How the new agent got the earlier thread, once known.
 */
handoff?: Handoff, 
/**
 * The handoff note the previous agent wrote (`handedOff`), as the new
 * agent got it: the transcript shows it on request.
 */
note?: string, 
/**
 * Why no handoff note could be had (`failed`): the previous agent's
 * error, shown on hover.
 */
error?: string, };

/**
 * One side of an agent switch: the agent's name and its model's, as they
 * were then.
 */
export type AgentSide = { agent: string, model?: string, };

/**
 * How the earlier thread reached the new agent: `seeded`, imported into
 * its new session; `generating` while the previous agent writes a handoff
 * note for it, then `handedOff`; `failed` when neither worked, so the new
 * agent starts without it.
 */
export type Handoff = "seeded" | "generating" | "handedOff" | "failed";

/**
 * A plan, in one of its two kinds.
 */
export type Plan = { "kind": "items", entries: Array<PlanItem>, } | { "kind": "text", text: string, approval: PlanApproval | null, };

export type PlanItem = { content: string, status: PlanItemStatus, };

export type PlanItemStatus = "pending" | "in_progress" | "completed" | "cancelled";

export type PlanApproval = "pending" | "approved" | "rejected";

/**
 * `thread://{id}/usage` (and `get_context_usage`).
 */
export type ContextUsage = { promptTokens: number, completionTokens: number, 
/**
 * The context window it's measured against, when the backend reports
 * one (ACP does; the native loop leaves it to the model list).
 */
contextLength?: number, 
/**
 * The session's cumulative cost so far, when an ACP agent reports one
 * (`usage_update.cost`). An estimate from the agent, in its currency.
 */
cost?: UsageCost, };

/**
 * ACP `usage_update.cost`: a cumulative amount in an ISO 4217 currency.
 */
export type UsageCost = { amount: number, currency: string, };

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
 * `thread://{id}/turn_report`: what one ACP turn added up to, from what the
 * agent reported. Only what was reported: `costs` lists the units that
 * came in, `permissionDenials` is absent when nothing counted them.
 */
export type TurnReport = { tokens: TokenCounts, costs: Array<UsageAmount>, permissionDenials?: number, compactions: number, 
/**
 * The model that replied, with what the turn picked
 * (`db::thread_turns`): the transcript names it when it isn't the
 * thread's current selection.
 */
model?: TurnModel, };

/**
 * The model that replied to a turn, as its agent reported it, and what
 * the turn had picked.
 */
export type TurnModel = { 
/**
 * Its id ("claude-sonnet-5.5").
 */
id: string, 
/**
 * Its name, when the agent gives or lists one ("Claude Sonnet 5.5").
 */
name?: string, 
/**
 * Who served it ("GitHub Copilot", "Anthropic", …).
 */
provider?: string, 
/**
 * The effort it ran at, after any choice of the agent's own.
 */
effort?: string, 
/**
 * The agent's own Auto picked it.
 */
auto: boolean, 
/**
 * The agent the turn ran on, by its name then.
 */
agent?: string, 
/**
 * The model the turn picked, by name when known ("Auto", "Opus").
 */
picked?: string, 
/**
 * The pick's ids: its value and the concrete model it stands for.
 */
pickedIds: Array<string>, 
/**
 * The effort the turn picked, if any (none: the agent's default).
 */
pickedEffort?: string, };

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

/**
 * `thread://{id}/rate_limit` (and `get_rate_limit_resume`): the agent's
 * usage limit, whichever agent it is. `message` is the agent's own words
 * for it (they name the limit), `reset_at` epoch millis.
 */
export type RateLimitResume = { message: string, resetAt: number, armed: boolean, };

/**
 * `permission://request`: a tool call waiting on the user.
 */
export type PermissionRequest = { id: string, 
/**
 * Which project (or sub-agent — see `permissionForThread` in
 * `store.ts`) this came from, so the frontend can route the popover to
 * the right `ThreadView` and glow the matching nav panel row instead of
 * showing one global modal for every project at once.
 */
threadId: string, 
/**
 * The top-level thread `thread_id` was spawned by, when it's a
 * sub-agent — a sub-agent has no textarea of its own, so its request is
 * shown above (and glows the nav panel row of) this thread instead.
 * Resolved here, backend-side, because the frontend can't reliably: it
 * only hears a thread's `sub_agent_start` while that thread
 * is the one mounted.
 */
ownerThreadId: string | null, kind: PermissionKind, title: string, detail: string, 
/**
 * Why the agent wants this, when it said (an ACP tool call's own text
 * next to its command); shown as a muted line under the detail.
 */
reason?: string, };

/**
 * What a permission prompt is about, which decides how its `detail`
 * shows: a shell command, a file change (a unified diff), or anything else
 * an ACP agent asks about (plain text).
 */
export type PermissionKind = "shell" | "edit" | "acp" | "plan";

/**
 * `elicitation://request`: a form an agent wants filled in. `schema` is
 * the request's `requestedSchema` passed through as-is (it already
 * serializes to the JSON Schema subset the wire format defines), so the
 * frontend types it once (`ElicitationSchema` in `@ai-leash/core/types`)
 * instead of us mirroring every property kind in a second Rust struct.
 */
export type ElicitationRequest = { id: string, threadId: string, 
/**
 * As `PermissionRequest`'s: the thread a sub-agent works for, which is
 * where the user is asked. Left out for any other thread.
 */
ownerThreadId?: string, 
/**
 * Who asks, as the user named the agent in Settings > Agents. Left out
 * when it isn't known.
 */
agentLabel?: string, message: string, schema: unknown, };
