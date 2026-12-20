import { formatDateTime } from "@/lib/format";
import type { QuotaMeterView, QuotaSnapshot } from "@/lib/generated/chatEvents";
import { formatAmount } from "../chat/usageFigures";

// Words and bars for the agents' account quota (`acp/quota.rs`). Rendered
// from what each agent sent, never from what we know about it: the sidebar's
// bars are the meters the agent marked primary, in its order.

/** How full a meter is, 0–100, or null when the agent gave no figure. */
export function meterPercent(m: QuotaMeterView): number | null {
  if (m.usedPercent != null) return m.usedPercent;
  if (m.used != null && m.limit != null && m.limit > 0)
    return (m.used / m.limit) * 100;
  return null;
}

export type MeterTone = "accent" | "warning" | "error";

/** Warning when the agent warns; error once the limit is reached. */
export function meterTone(m: QuotaMeterView): MeterTone {
  if (m.status === "exceeded") return "error";
  if (m.status === "warning") return "warning";
  return "accent";
}

/** The meters the agent marked primary, in its order (the sidebar's bars). */
export function primaryMeters(snapshot: QuotaSnapshot): QuotaMeterView[] {
  return snapshot.pools.flatMap((p) => p.meters.filter((m) => m.primary));
}

const DURATION =
  /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/;

/** "5 hours", "7 days", "1 month" — an ISO 8601 window; null if unreadable. */
export function formatWindow(window: string | undefined): string | null {
  const m = window ? DURATION.exec(window) : null;
  if (!m) return null;
  const parts: [string | undefined, string][] = [
    [m[1], "year"],
    [m[2], "month"],
    [m[3], "week"],
    [m[4], "day"],
    [m[5], "hour"],
    [m[6], "minute"],
  ];
  const words = parts.flatMap(([n, unit]) =>
    n && Number(n) > 0 ? [`${n} ${unit}${Number(n) === 1 ? "" : "s"}`] : [],
  );
  return words.length ? words.join(" ") : null;
}

/** "30 of 300 requests", "$12.40 of $50.00", "12 requests" — what was used. */
export function formatMeterAmount(m: QuotaMeterView): string | null {
  if (m.used == null) return null;
  const amount = (n: number) =>
    m.unit && /^[A-Z]{3}$/.test(m.unit)
      ? formatAmount({ amount: n, unit: m.unit })
      : n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  const unit = m.unit && !/^[A-Z]{3}$/.test(m.unit) ? ` ${m.unit}` : "";
  return m.limit != null
    ? `${amount(m.used)} of ${amount(m.limit)}${unit}`
    : `${amount(m.used)}${unit}`;
}

/** "Resets 21 Dec 2026, 14:00", or null without a reset time. */
export function formatReset(m: QuotaMeterView): string | null {
  const at = m.resetsAt ? Date.parse(m.resetsAt) : Number.NaN;
  return Number.isNaN(at) ? null : `Resets ${formatDateTime(at)}`;
}

/** "Warning", "Limit reached" — the agent's status, when it gave one. */
export function formatStatus(m: QuotaMeterView): string | null {
  switch (m.status) {
    case undefined:
    case "ok":
      return null;
    case "warning":
      return "Near the limit";
    case "exceeded":
      return "Limit reached";
    default:
      return m.status;
  }
}
