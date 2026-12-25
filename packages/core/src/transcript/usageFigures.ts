import type { Amount, TurnModel, TurnReport } from "../types/generated/host.ts";
import type {
  OwnerUsage,
  UsageTotals,
} from "../types/generated/threadEvents.ts";

// Words for what the usage ledger reported (`thread/usage.rs`): a turn's
// figures for its footer and a thread's spend for the nav panel's hover card.
// Every amount stays in its own unit: money in its currency, premium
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
export function formatAmount({ amount, unit }: Amount): string {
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
// The model that replied is apart (`modelName`): it has a hover.
export function turnFigures(report: TurnReport | undefined): string[] {
  if (!report) return [];
  const figures: string[] = [];
  figures.push(
    ...(report.costs ?? [])
      .filter((cost) => cost.amount !== 0)
      .map(formatAmount),
  );
  const denials = report.permissionDenials ?? 0;
  if (denials > 0)
    figures.push(`${denials} permission denial${denials === 1 ? "" : "s"}`);
  const compactions = report.compactions ?? 0;
  if (compactions === 1) figures.push("Compacted once");
  else if (compactions > 1) figures.push(`Compacted ${compactions} times`);
  return figures;
}

// Every unit the thread was charged in, each on its own.
export function spendFigures(totals: UsageTotals | null): string[] {
  return (totals?.costs ?? [])
    .filter((cost) => cost.amount !== 0)
    .map(formatAmount);
}

// A thread's spend for its nav panel hover card's Cost section
// (`db::owner_usage`): the thread's own, its sub-agents' and its side threads',
// three parts that don't overlap. "" for a line with nothing reported.
export function ownerSpendLines(usage: OwnerUsage | null): {
  thread: string;
  subAgents: string;
  sideThreads: string;
} {
  const line = (totals: UsageTotals | null | undefined) =>
    spendFigures(totals ?? null).join(" · ");
  return {
    thread: line(usage?.own),
    subAgents: line(usage?.subAgentTotal),
    sideThreads: line(usage?.sideThreads),
  };
}

// An effort left to the agent: none picked, or its own default or Auto.
function agentsEffort(picked: string | undefined): boolean {
  return !picked || ["default", "auto"].includes(picked.toLowerCase());
}

// The model that replied, by name, for the footer.
export function modelName(model: TurnModel | undefined): string | null {
  return model ? model.name || model.id : null;
}

// The model that replied in full, for the hover on its name: who served
// it, the model, the effort it ran at, each marked "(auto)" when the agent
// chose it. "GitHub Copilot · GPT-5.3-Codex (auto) · Medium (auto)".
export function modelFigure(model: TurnModel | undefined): string | null {
  if (!model) return null;
  const auto = (on: boolean) => (on ? " (auto)" : "");
  const parts = [
    model.provider || model.agent,
    `${model.name || model.id}${auto(model.isAuto ?? false)}`,
  ];
  if (model.effort)
    parts.push(
      `${capitalize(model.effort)}${auto(agentsEffort(model.pickedEffort))}`,
    );
  return parts.filter(Boolean).join(" · ");
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
