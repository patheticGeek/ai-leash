import { formatDateTime } from "../text/index.ts";
import { formatAmount } from "../transcript/index.ts";
import type { QuotaMeterView, QuotaSnapshot } from "../types/index.ts";

// Words and bars for the agents' account quota (`acp/quota.rs`). Rendered
// from what each agent sent, never from what we know about it: the nav panel's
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

/** The meters the agent marked primary, in its order (the nav panel's bars). */
export function primaryMeters(snapshot: QuotaSnapshot): QuotaMeterView[] {
  return snapshot.pools.flatMap((p) => p.meters.filter((m) => m.primary));
}

const byTone: MeterTone[] = ["error", "warning", "accent"];

/**
 * The one meter to show of an agent where there's room for one, on the phone's
 * Home: the first that the agent marked primary, unless another of those is
 * nearer its limit, as the agent says. An older computer doesn't pass the mark
 * on: of any meter then. Null when none has a figure.
 */
export function mainMeter(snapshot: QuotaSnapshot): QuotaMeterView | null {
  const primary = primaryMeters(snapshot);
  const meters = primary.length
    ? primary
    : snapshot.pools.flatMap((p) => p.meters);
  const known = meters.filter((m) => formatMeterFigure(m) !== null);
  for (const tone of byTone) {
    const meter = known.find((m) => meterTone(m) === tone);
    if (meter) return meter;
  }
  return null;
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

/** "5h", "7d", "1mo": the same where there's little room. */
export function formatWindowShort(window: string | undefined): string | null {
  const m = window ? DURATION.exec(window) : null;
  if (!m) return null;
  const units = ["y", "mo", "w", "d", "h", "m"];
  const parts = units.flatMap((unit, i) =>
    Number(m[i + 1] ?? 0) > 0 ? [`${m[i + 1]}${unit}`] : [],
  );
  return parts.length ? parts.join(" ") : null;
}

/** A meter's name: its label, else its window ("5 hours"), else its id. */
export function meterName(m: QuotaMeterView): string {
  return m.label ?? formatWindow(m.window) ?? m.meterId;
}

const isCurrency = (unit: string | undefined) =>
  !!unit && /^[A-Z]{3}$/.test(unit);

/**
 * A meter's figure on its row: "1,500 / 1,500", "$12.40 / $50.00", "75%",
 * or the bare amount used ("12 requests") when there's no limit.
 */
export function formatMeterFigure(m: QuotaMeterView): string | null {
  const amount = (n: number) =>
    isCurrency(m.unit)
      ? formatAmount({ amount: n, unit: m.unit as string })
      : n.toLocaleString(undefined, { maximumFractionDigits: 1 });
  if (m.used != null && m.limit != null)
    return `${amount(m.used)} / ${amount(m.limit)}`;
  if (m.usedPercent != null) return `${Math.round(m.usedPercent)}%`;
  if (m.used == null) return null;
  return m.unit && !isCurrency(m.unit)
    ? `${amount(m.used)} ${m.unit}`
    : amount(m.used);
}

/**
 * When a meter resets, short: "resets in 40m", "in 3h", "in 2d", then a
 * date ("resets 1 Jan"). Null without a reset time or once it has passed.
 */
export function formatResetShort(
  m: QuotaMeterView,
  now: number,
): string | null {
  const at = m.resetsAt ? Date.parse(m.resetsAt) : Number.NaN;
  if (Number.isNaN(at) || at <= now) return null;
  const minutes = Math.ceil((at - now) / 60_000);
  if (minutes < 60) return `resets in ${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `resets in ${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 7) return `resets in ${days}d`;
  return `resets ${new Date(at).toLocaleDateString([], { day: "numeric", month: "short" })}`;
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

/** The nav panel fits two quota cards side by side (Rust's cap too). */
export const MAX_NAV_PANEL_AGENTS = 2;

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The snapshots with `next` in place of its agent's last one, by agent name
 * as the backend lists them (`db/quota.rs`), so an update never moves an
 * agent.
 */
export function withQuotaSnapshot(
  snapshots: readonly QuotaSnapshot[],
  next: QuotaSnapshot,
): QuotaSnapshot[] {
  return [...snapshots.filter((s) => s.agentId !== next.agentId), next].sort(
    (a, b) =>
      compareText(a.agentLabel, b.agentLabel) ||
      compareText(a.agentId, b.agentId),
  );
}

/**
 * The agents whose card the nav panel shows: the chosen ones that still have
 * a snapshot, in the order they were checked, or the first two in Limits'
 * order while nothing has been chosen (`sidebarUsageAgents` null).
 */
export function navPanelAgentIds(
  snapshots: QuotaSnapshot[],
  chosen: string[] | null,
): string[] {
  const ids = snapshots.map((s) => s.agentId);
  return (chosen ? chosen.filter((id) => ids.includes(id)) : ids).slice(
    0,
    MAX_NAV_PANEL_AGENTS,
  );
}

/**
 * The choice after checking or unchecking `agentId`, from the agents shown
 * now: never more than two (checking a third does nothing).
 */
export function toggleNavPanelAgent(
  shown: string[],
  agentId: string,
  isChecked: boolean,
): string[] {
  if (!isChecked) return shown.filter((id) => id !== agentId);
  if (shown.includes(agentId) || shown.length >= MAX_NAV_PANEL_AGENTS)
    return shown;
  return [...shown, agentId];
}
