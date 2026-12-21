import type { SpendRow, UsageAmount } from "@/lib/generated/threadEvents";

// Settings > Usage's spend: the ledger's turn totals in a period
// (`db::usage_report`), added up per unit. Units are never added to one
// another: money in each currency, premium requests and AI credits each get
// their own total, series and column, and turns are counted apart.

export type Period = "day" | "week" | "month";

export const PERIOD_LABELS: Record<Period, string> = {
  day: "Last 24 hours",
  week: "Last 7 days",
  month: "Last 30 days",
};

export interface Bucket {
  /** Unix seconds. */
  start: number;
  /** Short axis label: the hour, the weekday or the day of the month. */
  label: string;
}

export interface PeriodRange {
  /** Unix seconds, `[from, to)`. */
  from: number;
  to: number;
  buckets: Bucket[];
}

const HOUR = 3600;

// The period ending now: 24 hourly bars up to the current hour's end, or 7
// or 30 daily bars up to the end of today, in local time. Boundaries are
// whole hours or local midnights, so the range (and the query keyed on it)
// holds still while the page is open.
export function periodRange(period: Period, nowMs: number): PeriodRange {
  if (period === "day") {
    const end = new Date(nowMs);
    end.setMinutes(0, 0, 0);
    end.setHours(end.getHours() + 1);
    const to = Math.floor(end.getTime() / 1000);
    const buckets = Array.from({ length: 24 }, (_, i) => {
      const start = to - (24 - i) * HOUR;
      return {
        start,
        label: new Date(start * 1000).toLocaleTimeString([], {
          hour: "numeric",
        }),
      };
    });
    return { from: buckets[0].start, to, buckets };
  }
  const days = period === "week" ? 7 : 30;
  const midnight = (d: Date) => {
    const m = new Date(d);
    m.setHours(0, 0, 0, 0);
    return m;
  };
  const today = midnight(new Date(nowMs));
  const buckets: Bucket[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    buckets.push({
      start: Math.floor(d.getTime() / 1000),
      label:
        period === "week"
          ? d.toLocaleDateString([], { weekday: "short" })
          : String(d.getDate()),
    });
  }
  const end = new Date(today);
  end.setDate(end.getDate() + 1);
  return {
    from: buckets[0].start,
    to: Math.floor(end.getTime() / 1000),
    buckets,
  };
}

// The ledger's own units (`db/usage_ledger.rs`).
export const PREMIUM_REQUESTS = "premium_requests";
export const AI_CREDITS = "ai_credits";

/** Money (each currency, in the order seen), then premium requests, then AI credits. */
function unitOrder(a: string, b: string): number {
  const rank = (u: string) =>
    u === PREMIUM_REQUESTS ? 1 : u === AI_CREDITS ? 2 : 0;
  return rank(a) - rank(b);
}

// A type, not an interface: Astryx `Table` rows must be index-signature
// compatible.
export type BreakdownRow = {
  key: string;
  projectId: string | null;
  /** Null when the project has no row any more. */
  projectName: string | null;
  /** The registry id, else the agent's own name, else null. */
  agentId: string | null;
  model: string | null;
  turns: number;
  amounts: Record<string, number>;
};

export interface SpendSummary {
  turns: number;
  /** Every unit reported in the period, in display order. */
  units: string[];
  totals: Record<string, number>;
  /** Per unit, one value per bucket; `turns` too. */
  series: Record<string, number[]>;
  turnSeries: number[];
  /** By project, then agent, then model; the most turns first. */
  breakdown: BreakdownRow[];
}

// The Spend region's filters: a project id, `NO_PROJECT` for rows without
// one, or null for all; an agent key (`spendAgentKey`) or null for all.
export const NO_PROJECT = "~no-project";

export interface SpendFilter {
  project: string | null;
  agent: string | null;
}

/** The ledger's agent link: its registry id, else the agent's own name. */
export function spendAgentKey(row: SpendRow): string | null {
  return row.backendId ?? row.engine ?? null;
}

/** The rows the filters keep, on the ledger's own project and agent links. */
export function filterSpend(rows: SpendRow[], filter: SpendFilter): SpendRow[] {
  return rows.filter(
    (row) =>
      (filter.project === null ||
        (row.projectId ?? NO_PROJECT) === filter.project) &&
      (filter.agent === null || spendAgentKey(row) === filter.agent),
  );
}

export interface SpendOption {
  value: string;
  /** For a project: its name, null when the project is gone or "No project". */
  name: string | null;
}

/**
 * What the filters offer: each project and each agent with a turn in
 * `rows`, projects by name with "No project" last, agents by key. Rows
 * without an agent link have no agent option (they show under All agents).
 */
export function spendFilterOptions(rows: SpendRow[]): {
  projects: SpendOption[];
  agents: string[];
} {
  const projects = new Map<string, string | null>();
  const agents = new Set<string>();
  for (const row of rows) {
    projects.set(row.projectId ?? NO_PROJECT, row.projectName ?? null);
    const agent = spendAgentKey(row);
    if (agent) agents.add(agent);
  }
  const rank = (value: string) => (value === NO_PROJECT ? 1 : 0);
  return {
    projects: [...projects]
      .map(([value, name]) => ({ value, name }))
      .sort(
        (a, b) =>
          rank(a.value) - rank(b.value) ||
          (a.name ?? "").localeCompare(b.name ?? ""),
      ),
    agents: [...agents].sort(),
  };
}

function add(into: Record<string, number>, cost: UsageAmount) {
  into[cost.unit] = (into[cost.unit] ?? 0) + cost.amount;
}

export function summarizeSpend(
  rows: SpendRow[],
  range: PeriodRange,
): SpendSummary {
  const totals: Record<string, number> = {};
  const series: Record<string, number[]> = {};
  const turnSeries = range.buckets.map(() => 0);
  const groups = new Map<string, BreakdownRow>();
  for (const row of rows) {
    if (row.at < range.from || row.at >= range.to) continue;
    let bucket = range.buckets.length - 1;
    while (bucket > 0 && range.buckets[bucket].start > row.at) bucket--;
    turnSeries[bucket] += 1;
    const agentId = spendAgentKey(row);
    const key = [row.projectId ?? "", agentId ?? "", row.model ?? ""].join(
      "\u0000",
    );
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        projectId: row.projectId ?? null,
        projectName: row.projectName ?? null,
        agentId,
        model: row.model ?? null,
        turns: 0,
        amounts: {},
      };
      groups.set(key, group);
    }
    group.turns += 1;
    for (const cost of row.costs) {
      add(totals, cost);
      add(group.amounts, cost);
      series[cost.unit] ??= range.buckets.map(() => 0);
      series[cost.unit][bucket] += cost.amount;
    }
  }
  const units = Object.keys(totals).sort(unitOrder);
  const breakdown = [...groups.values()].sort(
    (a, b) =>
      (a.projectName ?? "").localeCompare(b.projectName ?? "") ||
      b.turns - a.turns,
  );
  return {
    turns: turnSeries.reduce((a, b) => a + b, 0),
    units,
    totals,
    series,
    turnSeries,
    breakdown,
  };
}
