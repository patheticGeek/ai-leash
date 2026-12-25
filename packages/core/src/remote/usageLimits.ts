// Usage limits on the phone: what the `usage.…` methods (`rpc.ts`) take and
// give. `crates/protocol/src/usage_limits.rs` mirrors it, under the same rules
// as `messages.ts`.
//
// Seeing them takes Read, doing something about one Read & write. The limit a
// thread waits on is in `threads.status`, and what becomes of it in the
// thread's `rate_limit` events.

import type { QuotaMeterView, QuotaSnapshot } from "../types/index.ts";

/** Nothing, for now: it was done. */
type Done = Record<string, never>;

interface OnThread {
  threadId: string;
}

export interface UsageMethods {
  /** How much of its limits each agent's account has used, by name. Only those
   * that ever said. */
  "usage.quota": {
    params: Record<string, never>;
    result: { agents: AgentQuota[] };
  };
  /** The turn that stopped at a limit goes on by itself once that resets. */
  "usage.resume_at_reset": { params: OnThread; result: Done };
  /** The limit is over already, says the user: it goes on now, as do the
   * threads that were to go on by themselves and wait on the same agent. */
  "usage.resume_now": { params: OnThread; result: Done };
  /** It doesn't go on, and this limit isn't mentioned again. */
  "usage.dismiss_limit": { params: OnThread; result: Done };
  /** A sub-agent's, by its own id: whoever started it is done with it. */
  "usage.forget_limit": { params: OnThread; result: Done };
}

export interface AgentQuota {
  agent: { id: string; name: string };
  /** When the agent said so, in epoch seconds. */
  asOf: number;
  pools: QuotaPool[];
}

/** Limits that go together, such as a plan's. */
export interface QuotaPool {
  id: string;
  label?: string;
  description?: string;
  /** `available`, `exhausted`, `unavailable`, or a word of the agent's own. */
  state?: string;
  meters: QuotaMeter[];
}

/** One limit. Only what the agent said of it. */
export interface QuotaMeter {
  id: string;
  label?: string;
  /** Above 100 when it's over the limit. */
  usedPercent?: number;
  used?: number;
  limit?: number;
  /** Of the last two: a currency (`USD`), or a word (`requests`). */
  unit?: string;
  /** What it's counted over, as ISO 8601 has it (`PT5H`). */
  window?: string;
  /** Epoch seconds. */
  resetsAt?: number;
  /** `ok`, `warning`, `exceeded`, or a word of the agent's own. */
  status?: string;
  /** The agent's main ones, to show where there's little room. Left out for the
   * others, and by a computer that's too old to say. */
  primary?: boolean;
}

export function readAgentQuotas({
  agents = [],
}: UsageMethods["usage.quota"]["result"]): UsageMethods["usage.quota"]["result"] {
  return {
    agents: agents.map((agent) => ({
      ...agent,
      pools: (agent.pools ?? []).map((pool) => ({
        ...pool,
        meters: pool.meters ?? [],
      })),
    })),
  };
}

/** As the app has it. */
export function readQuota({ agent, asOf, pools }: AgentQuota): QuotaSnapshot {
  return {
    agentId: agent.id,
    agentLabel: agent.name,
    receivedAt: asOf * 1000,
    pools: pools.map(({ id, meters, ...pool }) => ({
      ...pool,
      poolId: id,
      meters: meters.map(readMeter),
    })),
  };
}

function readMeter({ id, resetsAt, ...meter }: QuotaMeter): QuotaMeterView {
  return {
    ...meter,
    meterId: id,
    ...(resetsAt === undefined
      ? {}
      : { resetsAt: new Date(resetsAt * 1000).toISOString() }),
    primary: meter.primary ?? false,
  };
}
