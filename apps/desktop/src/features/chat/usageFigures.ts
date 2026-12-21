import { formatTokenCount } from "@/lib/format";
import type {
  TokenCounts,
  TurnReport,
  UsageAmount,
  UsageTotals,
} from "@/lib/generated/chatEvents";

// Words for what the usage ledger reported (`chat/usage.rs`): a turn's
// figures for its footer and a chat's totals for the composer's context
// meter. Every amount stays in its own unit: money in its currency, premium
// requests and AI credits counted as themselves, never converted or added
// to one another. Only what was reported (and isn't zero) gets a figure.

// The ledger's own units (`db/usage_ledger.rs`); anything else is an ISO
// 4217 currency code or a unit the agent named itself.
const PREMIUM_REQUESTS = "premium_requests";
const AI_CREDITS = "ai_credits";
const CURRENCY = /^[A-Z]{3}$/;

function number(n: number): string {
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

// "$0.42", "€1.10", "3.5 premium requests", "1 AI credit", "12 tokens-ish"
// (an agent's own unit, as it named it).
export function formatAmount({ amount, unit }: UsageAmount): string {
  if (unit === PREMIUM_REQUESTS)
    return `${number(amount)} premium request${amount === 1 ? "" : "s"}`;
  if (unit === AI_CREDITS)
    return `${number(amount)} AI credit${amount === 1 ? "" : "s"}`;
  if (CURRENCY.test(unit)) {
    try {
      return amount.toLocaleString(undefined, {
        style: "currency",
        currency: unit,
        minimumFractionDigits: 2,
        // A cheap turn's cents would round away to "$0.00".
        maximumFractionDigits: Math.abs(amount) < 1 ? 4 : 2,
      });
    } catch {
      // Not a currency Intl knows: say it as a plain unit.
    }
  }
  return `${number(amount)} ${unit}`;
}

// A turn's figures, in footer order: what it cost (each unit), how many
// permission requests were refused, how often the context was compacted.
export function turnFigures(report: TurnReport | null | undefined): string[] {
  if (!report) return [];
  const figures = report.costs
    .filter((cost) => cost.amount !== 0)
    .map(formatAmount);
  const denials = report.permissionDenials ?? 0;
  if (denials > 0)
    figures.push(`${denials} permission denial${denials === 1 ? "" : "s"}`);
  if (report.compactions === 1) figures.push("Compacted once");
  else if (report.compactions > 1)
    figures.push(`Compacted ${report.compactions} times`);
  return figures;
}

// What the chat has spent, shortest first: its first reported unit
// ("$1.24", "3 premium requests"), or null when nothing was charged.
export function shortSpend(totals: UsageTotals | null): string | null {
  const first = totals?.costs.find((cost) => cost.amount !== 0);
  return first ? formatAmount(first) : null;
}

// Every unit the chat was charged in, each on its own.
export function spendFigures(totals: UsageTotals | null): string[] {
  return (totals?.costs ?? [])
    .filter((cost) => cost.amount !== 0)
    .map(formatAmount);
}

const TOKEN_LABELS: [keyof TokenCounts, string][] = [
  ["input", "Input"],
  ["cacheRead", "Cache read"],
  ["cacheWrite", "Cache write"],
  ["output", "Output"],
  ["reasoning", "Reasoning"],
];

// The token dimensions that were reported, as [label, "1.2k"] rows. Input
// includes the cached tokens (ACP counts them in it); the cache rows say how
// much of it was.
export function tokenRows(tokens: TokenCounts | undefined): [string, string][] {
  if (!tokens) return [];
  return TOKEN_LABELS.flatMap(([key, label]) => {
    const value = tokens[key];
    return value == null ? [] : [[label, formatTokenCount(value)]];
  });
}
