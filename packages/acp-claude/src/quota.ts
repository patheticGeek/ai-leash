import type { QuotaPool } from "@ai-leash/acp-core";
import type { SDKRateLimitInfo } from "@anthropic-ai/claude-agent-sdk";

/**
 * Claude Code's usage limits as ACP quota pools, from its
 * `rate_limit_event`s. Each event names one window and its status (and,
 * for a warning, its utilization); the latest per window is kept, and the
 * whole snapshot goes out each time.
 *
 * The pools, labels and windows are the ones `claude-agent-acp` 0.118.1
 * reports (`quota-status.js`, `WINDOWS`), so a client sees the same quota
 * from either adapter. The usage read (`/usage`'s data) it adds on top is
 * an SDK-experimental call and isn't used here: between warnings a window
 * shows its status without a percentage.
 */
const PLAN = {
  poolId: "plan",
  label: "Plan usage",
  url: "https://claude.ai/settings/usage",
};
const EXTRA_USAGE = { poolId: "extra_usage", label: "Extra usage" };

interface Meter {
  pool: { poolId: string; label: string; url?: string };
  meterId: string;
  label: string;
  window?: string;
}

const weekly = (model: string): Meter => ({
  pool: {
    poolId: `seven_day_${model.toLowerCase()}`,
    label: `${model} weekly`,
  },
  meterId: "seven_day",
  label: "Weekly limit",
  window: "P7D",
});

/** The meter of each window an event names, in display order. */
export const WINDOWS: Record<
  NonNullable<SDKRateLimitInfo["rateLimitType"]>,
  Meter
> = {
  five_hour: {
    pool: PLAN,
    meterId: "five_hour",
    label: "5-hour limit",
    window: "PT5H",
  },
  seven_day: {
    pool: PLAN,
    meterId: "seven_day",
    label: "Weekly limit",
    window: "P7D",
  },
  seven_day_overage_included: {
    pool: PLAN,
    meterId: "seven_day_overage_included",
    label: "Weekly limit (overage included)",
    window: "P7D",
  },
  seven_day_opus: weekly("Opus"),
  seven_day_sonnet: weekly("Sonnet"),
  overage: {
    pool: EXTRA_USAGE,
    meterId: "monthly_cap",
    label: "Monthly spend limit",
  },
};

const STATUS = {
  allowed: "ok",
  allowed_warning: "warning",
  rejected: "exceeded",
} as const;

/** The latest event of each window. */
export type RateWindows = Map<string, SDKRateLimitInfo>;

/** The windows after one more event (a new map). */
export function rateWindows(
  prev: RateWindows,
  info: SDKRateLimitInfo,
  now: number = Date.now() / 1000,
): RateWindows {
  const next: RateWindows = new Map();
  // A window leaves the snapshot once it resets.
  for (const [k, v] of prev)
    if (v.resetsAt === undefined || v.resetsAt > now) next.set(k, v);
  if (info.rateLimitType) {
    const old = next.get(info.rateLimitType);
    next.set(info.rateLimitType, {
      ...info,
      // Only warnings carry usage: keep the last one until the window resets.
      utilization:
        info.utilization ??
        (old?.resetsAt === info.resetsAt ? old?.utilization : undefined),
    });
  }
  return next;
}

/** The pools for the windows seen so far. */
export function quotaPools(windows: RateWindows): QuotaPool[] {
  const pools = new Map<string, QuotaPool>();
  for (const [type, meter] of Object.entries(WINDOWS)) {
    const info = windows.get(type);
    if (!info) continue;
    const pool = pools.get(meter.pool.poolId) ?? {
      ...meter.pool,
      state: "available" as const,
      meters: [],
    };
    pools.set(meter.pool.poolId, pool);
    if (info.status === "rejected") pool.state = "exhausted";
    pool.meters.push({
      meterId: meter.meterId,
      label: meter.label,
      ...(info.utilization !== undefined
        ? { usedPercent: Math.round(info.utilization * 1000) / 10 }
        : {}),
      ...(meter.window ? { window: meter.window } : {}),
      ...(info.resetsAt !== undefined
        ? { resetsAt: new Date(info.resetsAt * 1000).toISOString() }
        : {}),
      status: STATUS[info.status],
    });
  }
  return [...pools.values()];
}
