import type { QuotaMeter, QuotaPool } from "@ai-leash/acp-core";

/**
 * Copilot's quota as ACP quota pools: one pool per quota type the runtime
 * reports (`premium_interactions`, `chat`, `completions`, …), each with one
 * meter for its allowance this period. The snapshots come from the
 * session's `quota.get()` (no network call; the runtime keeps it current
 * from its own requests), the account's `account.getQuota()` (a network
 * call, on `quota/status`), and the `quotaSnapshots` an `assistant.usage`
 * carries when the runtime sends them (older runtimes did; 2.0.15's types
 * moved them to `quota.get()` and `session.quota_observation`).
 *
 * Only what Copilot reports goes in: an unlimited allowance has no limit
 * or percentage, a status is sent only when a limit is reached (the
 * runtime reports no warning level of its own), and no window length is
 * sent since Copilot gives only the reset date. The premium-request meter is marked
 * `primary` (our extension): the one a client shows at a glance.
 *
 * Additional usage (paid usage past the allowance, "overage") is a second
 * meter in its quota type's pool: what was used past the allowance and,
 * when the account has one, the budget it may reach. A used-up allowance
 * is `warning` while additional usage is allowed (requests go on, billed,
 * and the pool says it is using additional usage), and `exceeded` only
 * when it isn't. The additional-usage meter is `exceeded` once its own
 * budget is spent. Recorded runs
 * also carry a `cfi_overage` quota type, the additional-usage budget on its
 * own; it is folded into the pool whose additional usage it is, or shown as
 * an "Additional usage" pool when no other pool reports any.
 */

/** A quota snapshot, as `quota.get()` and `account.getQuota()` give it. */
export interface QuotaSnapshot {
  isUnlimitedEntitlement: boolean;
  /** The allowance, in requests (-1 for unlimited). */
  entitlementRequests?: number;
  usedRequests?: number;
  remainingPercentage: number;
  /** Requests may go on, billed, once the allowance is used up. */
  usageAllowedWithExhaustedQuota?: boolean;
  hasQuota?: boolean;
  /** The allowance is in AI credits, not requests. */
  tokenBasedBilling?: boolean;
  /** `quota.get()`'s reset, ms since the epoch. */
  resetDateEpochMs?: number;
  /** `account.getQuota()`'s reset, ISO 8601. */
  resetDate?: string;
  /** Additional usage this period, past the allowance, in its units. */
  overage?: number;
  /** Additional usage may go on once the allowance is used up. */
  overageAllowedWithExhaustedQuota?: boolean;
  /** The additional-usage budget, when the account has one. */
  overageEntitlement?: number;
  /** The raw user-response passthrough's names for the two above. */
  overage_count?: number;
  overage_permitted?: boolean;
}

export type QuotaSnapshots = Record<string, QuotaSnapshot | undefined>;

const PREMIUM = "premium_interactions";
/** The additional-usage budget as its own quota type. */
const BUDGET = "cfi_overage";
const ADDITIONAL = "Additional usage";

/** Copilot's quota types as the CLI names them; others by their key. */
const LABELS: Record<string, string> = {
  [PREMIUM]: "Premium requests",
  chat: "Chat",
  completions: "Code completions",
  [BUDGET]: ADDITIONAL,
};

function label(key: string): string {
  const words = key.replace(/_/g, " ");
  return LABELS[key] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

function finite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/** Whether the value looks like a snapshot (the API is experimental). */
function isSnapshot(v: unknown): v is QuotaSnapshot {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return (
    typeof s.isUnlimitedEntitlement === "boolean" &&
    finite(s.remainingPercentage)
  );
}

function resetsAt(s: QuotaSnapshot): string | undefined {
  if (finite(s.resetDateEpochMs))
    return new Date(s.resetDateEpochMs).toISOString();
  if (typeof s.resetDate === "string" && !Number.isNaN(Date.parse(s.resetDate)))
    return new Date(s.resetDate).toISOString();
  return undefined;
}

function unit(s: QuotaSnapshot): Pick<QuotaMeter, "unit"> {
  // Requests unless the runtime says the allowance is in AI credits,
  // whose unit it doesn't name.
  return s.tokenBasedBilling !== true ? { unit: "requests" } : {};
}

function percent(used: number, limit: number): number {
  return Math.max(0, Math.round((used / limit) * 1000) / 10);
}

/** What was used past the allowance and the budget, when it has any. */
function overage(
  s: QuotaSnapshot,
  budget: QuotaSnapshot | undefined,
): { used: number; limit?: number; allowed: boolean } | undefined {
  const used = finite(s.overage)
    ? s.overage
    : finite(s.overage_count)
      ? s.overage_count
      : undefined;
  const allowed =
    s.overageAllowedWithExhaustedQuota ?? s.overage_permitted ?? false;
  if (!allowed && !used) return undefined;
  const cap = budget?.entitlementRequests;
  const limit = finite(s.overageEntitlement)
    ? s.overageEntitlement
    : finite(cap)
      ? cap
      : undefined;
  return {
    used: used ?? 0,
    ...(limit !== undefined && limit > 0 ? { limit } : {}),
    allowed,
  };
}

function pool(
  key: string,
  s: QuotaSnapshot,
  budget: QuotaSnapshot | undefined,
): QuotaPool {
  const unlimited =
    s.isUnlimitedEntitlement || (s.entitlementRequests ?? 0) < 0;
  const usedUp =
    !unlimited && (s.hasQuota === false || s.remainingPercentage <= 0);
  const extra = unlimited ? undefined : overage(s, budget);
  // Requests go on past the allowance, billed as additional usage.
  const overflowing =
    usedUp &&
    (extra?.allowed === true || s.usageAllowedWithExhaustedQuota === true);
  const reset = resetsAt(s);
  const meters: QuotaMeter[] = [
    {
      meterId: "allowance",
      label: label(key),
      ...(!unlimited
        ? {
            usedPercent: Math.max(
              0,
              Math.round((100 - s.remainingPercentage) * 10) / 10,
            ),
          }
        : {}),
      ...(finite(s.usedRequests) ? { used: s.usedRequests } : {}),
      ...(!unlimited && finite(s.entitlementRequests)
        ? { limit: s.entitlementRequests }
        : {}),
      ...unit(s),
      ...(reset ? { resetsAt: reset } : {}),
      ...(usedUp
        ? { status: overflowing ? ("warning" as const) : ("exceeded" as const) }
        : {}),
      ...(key === PREMIUM && !unlimited ? { meta: { primary: true } } : {}),
    },
  ];
  if (extra) {
    const capped = extra.limit !== undefined && extra.used >= extra.limit;
    meters.push({
      meterId: "additional_usage",
      label: ADDITIONAL,
      ...(extra.limit !== undefined
        ? { usedPercent: percent(extra.used, extra.limit) }
        : {}),
      used: extra.used,
      ...(extra.limit !== undefined ? { limit: extra.limit } : {}),
      ...unit(s),
      ...(reset ? { resetsAt: reset } : {}),
      ...(capped ? { status: "exceeded" as const } : {}),
      // At a glance while it's being used and has a budget to fill.
      ...(key === PREMIUM && extra.used > 0 && extra.limit !== undefined
        ? { meta: { primary: true } }
        : {}),
    });
  }
  return {
    poolId: key,
    label: label(key),
    ...(unlimited
      ? { description: "Unlimited" }
      : overflowing
        ? { description: "Using additional usage" }
        : {}),
    state: usedUp && !overflowing ? "exhausted" : "available",
    meters,
  };
}

/** The additional-usage budget on its own, when no pool reports it. */
function budgetPool(s: QuotaSnapshot): QuotaPool {
  const reset = resetsAt(s);
  const limit = finite(s.entitlementRequests) ? s.entitlementRequests : 0;
  const used = finite(s.usedRequests) ? s.usedRequests : undefined;
  return {
    poolId: BUDGET,
    label: ADDITIONAL,
    state: "available",
    meters: [
      {
        meterId: "additional_usage",
        label: ADDITIONAL,
        usedPercent: Math.max(
          0,
          Math.round((100 - s.remainingPercentage) * 10) / 10,
        ),
        ...(used !== undefined ? { used } : {}),
        ...(limit > 0 ? { limit } : {}),
        ...unit(s),
        ...(reset ? { resetsAt: reset } : {}),
        ...(s.remainingPercentage <= 0 ? { status: "exceeded" as const } : {}),
      },
    ],
  };
}

/** The snapshots as pools: premium requests first, the rest as reported. */
export function quotaPools(snapshots: unknown): QuotaPool[] {
  if (!snapshots || typeof snapshots !== "object") return [];
  const entries = Object.entries(snapshots as Record<string, unknown>).filter(
    (e): e is [string, QuotaSnapshot] => isSnapshot(e[1]),
  );
  entries.sort(([a], [b]) => Number(b === PREMIUM) - Number(a === PREMIUM));
  const budget = entries.find(([key]) => key === BUDGET)?.[1];
  const pools = entries
    .filter(([key]) => key !== BUDGET)
    .map(([key, s]) => pool(key, s, budget));
  const folded = pools.some((p) =>
    p.meters.some((m) => m.meterId === "additional_usage"),
  );
  if (budget && !folded) pools.push(budgetPool(budget));
  return pools;
}
