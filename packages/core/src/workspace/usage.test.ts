import { describe, expect, it } from "vitest";
import type { QuotaSnapshot, SpendRow } from "../types/index.ts";
import {
  formatMeterFigure,
  formatResetShort,
  formatWindow,
  formatWindowShort,
  mainMeter,
  meterPercent,
  meterTone,
  navPanelAgentIds,
  primaryMeters,
  toggleNavPanelAgent,
  withQuotaSnapshot,
} from "./quota.ts";
import {
  filterSpend,
  NO_PROJECT,
  PREMIUM_REQUESTS,
  periodRange,
  spendFilterOptions,
  summarizeSpend,
} from "./spend.ts";

describe("periodRange", () => {
  const now = new Date(2026, 11, 21, 14, 30).getTime();

  it("is 24 hours up to the end of this hour", () => {
    const r = periodRange("day", now);
    expect(r.buckets).toHaveLength(24);
    expect(r.to).toBe(new Date(2026, 11, 21, 15).getTime() / 1000);
    expect(r.from).toBe(r.to - 24 * 3600);
  });

  it("is whole local days up to the end of today", () => {
    const w = periodRange("week", now);
    expect(w.buckets).toHaveLength(7);
    expect(w.from).toBe(new Date(2026, 11, 15).getTime() / 1000);
    expect(w.to).toBe(new Date(2026, 11, 22).getTime() / 1000);
    expect(periodRange("month", now).buckets).toHaveLength(30);
  });
});

describe("summarizeSpend", () => {
  const range = periodRange("week", new Date(2026, 11, 21, 14).getTime());
  const day = (d: number) => new Date(2026, 11, d, 12).getTime() / 1000;
  const row = (at: number, extra: Partial<SpendRow>): SpendRow => ({
    at,
    costs: [],
    ...extra,
  });

  it("keeps units apart and breaks spend down by project, agent and model", () => {
    const s = summarizeSpend(
      [
        row(day(20), {
          projectId: "p",
          projectName: "Leash",
          backendId: "copilot",
          model: "gpt",
          costs: [{ amount: 2, unit: PREMIUM_REQUESTS }],
        }),
        row(day(21), {
          projectId: "p",
          projectName: "Leash",
          backendId: "claude",
          model: "opus",
          costs: [{ amount: 0.5, unit: "USD" }],
        }),
        row(day(21), {
          projectId: "p",
          projectName: "Leash",
          backendId: "claude",
          model: "opus",
          costs: [{ amount: 0.25, unit: "USD" }],
        }),
        // outside the period
        row(day(1), { costs: [{ amount: 9, unit: "USD" }] }),
      ],
      range,
    );
    expect(s.turns).toBe(3);
    expect(s.units).toEqual(["USD", PREMIUM_REQUESTS]);
    expect(s.totals).toEqual({ USD: 0.75, [PREMIUM_REQUESTS]: 2 });
    expect(s.series.USD.slice(-2)).toEqual([0, 0.75]);
    expect(s.turnSeries.slice(-2)).toEqual([1, 2]);
    expect(s.breakdown.map((b) => [b.agentId, b.turns])).toEqual([
      ["claude", 2],
      ["copilot", 1],
    ]);
  });
});

describe("quota", () => {
  const snapshot: QuotaSnapshot = {
    agentId: "a",
    agentLabel: "Agent",
    receivedAt: 0,
    pools: [
      {
        poolId: "plan",
        meters: [
          { meterId: "five", usedPercent: 40, primary: true },
          { meterId: "x", usedPercent: 1, primary: false },
        ],
      },
      {
        poolId: "weekly",
        meters: [{ meterId: "week", status: "warning", primary: true }],
      },
    ],
  };

  it("takes the agent's primary meters, in its order", () => {
    expect(primaryMeters(snapshot).map((m) => m.meterId)).toEqual([
      "five",
      "week",
    ]);
  });

  it("reads figures and tones only from what the agent sent", () => {
    const [five, week] = primaryMeters(snapshot);
    expect(meterPercent(five)).toBe(40);
    expect(meterPercent(week)).toBeNull();
    expect(meterTone(week)).toBe("warning");
    // Copilot's used-up allowance while additional usage goes on: no status,
    // so a full accent bar, never an unstyled one.
    const allowance = {
      meterId: "allowance",
      label: "Premium requests",
      usedPercent: 100,
      used: 1500,
      limit: 1500,
      unit: "requests",
      resetsAt: "2027-01-01T00:00:00.000Z",
      primary: true,
    };
    expect(meterPercent(allowance)).toBe(100);
    expect(meterTone(allowance)).toBe("accent");
    expect(
      meterPercent({ meterId: "m", used: 30, limit: 300, primary: false }),
    ).toBe(10);
    expect(
      formatMeterFigure({
        meterId: "m",
        used: 502.7,
        limit: 1000,
        unit: "requests",
        primary: false,
      }),
    ).toBe("502.7 / 1,000");
    expect(formatMeterFigure(five)).toBe("40%");
    expect(
      formatMeterFigure({
        meterId: "m",
        used: 12,
        unit: "requests",
        primary: false,
      }),
    ).toBe("12 requests");
    const now = Date.parse("2026-12-21T00:00:00Z");
    const at = (resetsAt: string) =>
      formatResetShort({ meterId: "m", resetsAt, primary: false }, now);
    expect(at("2026-12-21T00:40:00Z")).toBe("resets in 40m");
    expect(at("2026-12-21T03:10:00Z")).toBe("resets in 3h");
    expect(at("2026-12-23T00:00:00Z")).toBe("resets in 2d");
    expect(at("2026-12-20T00:00:00Z")).toBeNull();
    expect(formatWindow("PT5H")).toBe("5 hours");
    expect(formatWindow("P7D")).toBe("7 days");
    expect(formatWindow("nonsense")).toBeNull();
    expect(["PT5H", "P7D", "P1M", "nonsense"].map(formatWindowShort)).toEqual([
      "5h",
      "7d",
      "1mo",
      null,
    ]);
  });

  it("picks one meter where there's room for one", () => {
    const meter = (meterId: string, more = {}) => ({
      meterId,
      usedPercent: 10,
      primary: true,
      ...more,
    });
    const main = (...meters: ReturnType<typeof meter>[]) =>
      mainMeter({ ...snapshot, pools: [{ poolId: "p", meters }] })?.meterId;
    expect(main(meter("five"), meter("week"))).toBe("five");
    const warns = meter("week", { status: "warning" });
    expect(main(meter("five"), warns)).toBe("week");
    expect(main(warns, meter("five", { status: "exceeded" }))).toBe("five");
    // One that isn't a main one doesn't count, unless none is.
    const other = meter("x", { status: "exceeded", primary: false });
    expect(main(other, meter("five"))).toBe("five");
    expect(main(other)).toBe("x");
    // Nothing to say.
    expect(main(meter("five", { usedPercent: undefined }))).toBeUndefined();
  });
});

describe("the nav panel's agents", () => {
  const snapshot = (agentId: string): QuotaSnapshot => ({
    agentId,
    agentLabel: agentId,
    pools: [],
    receivedAt: 0,
  });
  const snapshots = ["claude", "copilot", "gemini"].map(snapshot);

  it("are the first two with a snapshot until chosen", () => {
    expect(navPanelAgentIds(snapshots, null)).toEqual(["claude", "copilot"]);
    expect(navPanelAgentIds([snapshot("gemini")], null)).toEqual(["gemini"]);
  });

  it("are the chosen ones, in the order checked, ignoring agents without a snapshot", () => {
    expect(navPanelAgentIds(snapshots, ["gemini", "gone", "claude"])).toEqual([
      "gemini",
      "claude",
    ]);
    expect(navPanelAgentIds(snapshots, [])).toEqual([]);
  });

  it("keep their places when one reports again", () => {
    const next = { ...snapshot("claude"), receivedAt: 5 };
    const updated = withQuotaSnapshot(snapshots, next);
    expect(updated.map((s) => s.agentId)).toEqual([
      "claude",
      "copilot",
      "gemini",
    ]);
    expect(updated[0]).toBe(next);
    expect(
      withQuotaSnapshot(snapshots, snapshot("codex")).map((s) => s.agentId),
    ).toEqual(["claude", "codex", "copilot", "gemini"]);
  });

  it("are never more than two", () => {
    expect(toggleNavPanelAgent(["claude", "copilot"], "gemini", true)).toEqual([
      "claude",
      "copilot",
    ]);
    expect(toggleNavPanelAgent(["claude"], "gemini", true)).toEqual([
      "claude",
      "gemini",
    ]);
    expect(toggleNavPanelAgent(["claude", "copilot"], "claude", false)).toEqual(
      ["copilot"],
    );
    expect(toggleNavPanelAgent(["claude"], "claude", true)).toEqual(["claude"]);
  });
});

describe("spend filters", () => {
  const row = (
    projectId: string | undefined,
    backendId: string | undefined,
    amount: number,
  ): SpendRow => ({
    at: 100,
    projectId,
    projectName: projectId ? `Project ${projectId}` : undefined,
    backendId,
    costs: [{ amount, unit: "USD" }],
  });
  const rows = [
    row("a", "claude", 1),
    row("b", "claude", 2),
    row(undefined, "copilot", 4),
    { ...row("a", undefined, 8), engine: "gemini-cli" },
  ];
  const range = { from: 0, to: 200, buckets: [{ start: 0, label: "0" }] };
  const usd = (project: string | null, agent: string | null) =>
    summarizeSpend(filterSpend(rows, { project, agent }), range).totals.USD;

  it("offer each project and agent with spend, No project last", () => {
    expect(spendFilterOptions(rows)).toEqual({
      projects: [
        { value: "a", name: "Project a" },
        { value: "b", name: "Project b" },
        { value: NO_PROJECT, name: null },
      ],
      agents: ["claude", "copilot", "gemini-cli"],
    });
  });

  it("combine, on the ledger's project and agent links", () => {
    expect(usd(null, null)).toBe(15);
    expect(usd("a", null)).toBe(9);
    expect(usd(NO_PROJECT, null)).toBe(4);
    expect(usd(null, "claude")).toBe(3);
    expect(usd("a", "claude")).toBe(1);
    expect(usd(null, "gemini-cli")).toBe(8);
    expect(usd("b", "copilot")).toBeUndefined();
  });
});
