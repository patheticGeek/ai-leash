import { describe, expect, it } from "vitest";
import type { QuotaSnapshot, SpendRow } from "@/lib/generated/chatEvents";
import {
  formatMeterFigure,
  formatResetShort,
  formatWindow,
  meterPercent,
  meterTone,
  primaryMeters,
} from "./quota";
import { PREMIUM_REQUESTS, periodRange, summarizeSpend } from "./spend";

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
  });
});
