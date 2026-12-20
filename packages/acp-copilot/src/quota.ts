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
 * or percentage, a status is sent only when the allowance is used up (the
 * runtime reports no warning level), and no window length is sent since
 * Copilot gives only the reset date. The premium-request meter is marked
 * `primary` (our extension): the one a client shows at a glance.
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
}

export type QuotaSnapshots = Record<string, QuotaSnapshot | undefined>;

const PREMIUM = "premium_interactions";

/** Copilot's quota types as the CLI names them; others by their key. */
const LABELS: Record<string, string> = {
  [PREMIUM]: "Premium requests",
  chat: "Chat",
  completions: "Code completions",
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

function pool(key: string, s: QuotaSnapshot): QuotaPool {
  const unlimited =
    s.isUnlimitedEntitlement || (s.entitlementRequests ?? 0) < 0;
  const exceeded =
    !unlimited && (s.hasQuota === false || s.remainingPercentage <= 0);
  const reset = resetsAt(s);
  const meter: QuotaMeter = {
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
    // Requests unless the runtime says the allowance is in AI credits,
    // whose unit it doesn't name.
    ...(s.tokenBasedBilling !== true ? { unit: "requests" } : {}),
    ...(reset ? { resetsAt: reset } : {}),
    ...(exceeded ? { status: "exceeded" as const } : {}),
    ...(key === PREMIUM && !unlimited ? { meta: { primary: true } } : {}),
  };
  return {
    poolId: key,
    label: label(key),
    ...(unlimited ? { description: "Unlimited" } : {}),
    state:
      exceeded && s.usageAllowedWithExhaustedQuota !== true
        ? "exhausted"
        : "available",
    meters: [meter],
  };
}

/** The snapshots as pools: premium requests first, the rest as reported. */
export function quotaPools(snapshots: unknown): QuotaPool[] {
  if (!snapshots || typeof snapshots !== "object") return [];
  const entries = Object.entries(snapshots as Record<string, unknown>).filter(
    (e): e is [string, QuotaSnapshot] => isSnapshot(e[1]),
  );
  entries.sort(([a], [b]) => Number(b === PREMIUM) - Number(a === PREMIUM));
  return entries.map(([key, s]) => pool(key, s));
}
