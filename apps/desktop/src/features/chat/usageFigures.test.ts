import { describe, expect, it } from "vitest";
import type { OwnerUsage } from "@/lib/generated/chatEvents";
import {
  formatAmount,
  ownerSpendLines,
  spendFigures,
  turnFigures,
} from "./usageFigures";

const money = (amount: number, currency: string) =>
  amount.toLocaleString(undefined, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: Math.abs(amount) < 1 ? 4 : 2,
  });

describe("formatAmount", () => {
  it("says each unit in its own words", () => {
    expect(formatAmount({ amount: 0.42, unit: "USD" })).toBe(
      money(0.42, "USD"),
    );
    expect(formatAmount({ amount: 0.0042, unit: "USD" })).toBe(
      money(0.0042, "USD"),
    );
    expect(formatAmount({ amount: 1, unit: "premium_requests" })).toBe(
      "1 premium request",
    );
    expect(formatAmount({ amount: 3.5, unit: "premium_requests" })).toBe(
      "3.5 premium requests",
    );
    expect(formatAmount({ amount: 2, unit: "ai_credits" })).toBe(
      "2 AI credits",
    );
    expect(formatAmount({ amount: 7, unit: "tokens" })).toBe("7 tokens");
  });
});

describe("turnFigures", () => {
  it("lists only what was reported and isn't zero", () => {
    expect(turnFigures(null)).toEqual([]);
    expect(
      turnFigures({
        tokens: {},
        costs: [],
        permissionDenials: 0,
        compactions: 0,
      }),
    ).toEqual([]);
    expect(
      turnFigures({
        tokens: { input: 10 },
        costs: [
          { amount: 2, unit: "premium_requests" },
          { amount: 0, unit: "ai_credits" },
        ],
        permissionDenials: 2,
        compactions: 1,
      }),
    ).toEqual(["2 premium requests", "2 permission denials", "Compacted once"]);
    expect(
      turnFigures({
        tokens: {},
        costs: [],
        permissionDenials: 1,
        compactions: 3,
      }),
    ).toEqual(["1 permission denial", "Compacted 3 times"]);
  });
});

describe("spendFigures", () => {
  const totals = {
    tokens: { input: 1200, output: 300, cacheRead: 800 },
    costs: [
      { amount: 3, unit: "premium_requests" },
      { amount: 4.25, unit: "ai_credits" },
    ],
    turns: 2,
  };

  it("never adds units together", () => {
    expect(spendFigures(totals)).toEqual([
      "3 premium requests",
      "4.25 AI credits",
    ]);
    expect(spendFigures({ tokens: {}, costs: [], turns: 1 })).toEqual([]);
    expect(spendFigures(null)).toEqual([]);
  });
});

describe("ownerSpendLines", () => {
  // A Copilot chat of the dev app's: its own turns ($ and 2 premium
  // requests), a side chat's turn (1 premium request, which `own` includes)
  // and a sub-agent's.
  const usage: OwnerUsage = {
    own: {
      tokens: {},
      costs: [
        { amount: 0.0065, unit: "USD" },
        { amount: 3, unit: "premium_requests" },
      ],
      turns: 6,
    },
    sideChats: {
      tokens: {},
      costs: [{ amount: 1, unit: "premium_requests" }],
      turns: 1,
    },
    subAgents: {
      sub: { tokens: {}, costs: [{ amount: 0.11, unit: "USD" }], turns: 1 },
    },
    subAgentTotal: {
      tokens: {},
      costs: [{ amount: 0.11, unit: "USD" }],
      turns: 1,
    },
  };

  it("shows the side chats' spend apart, as well as in Cost", () => {
    expect(ownerSpendLines(usage)).toEqual({
      cost: "$0.0065 · 3 premium requests",
      sideChats: "1 premium request",
      subAgents: "$0.11",
    });
  });

  it("leaves out a line nothing was reported for", () => {
    expect(ownerSpendLines({ ...usage, sideChats: undefined })).toMatchObject({
      sideChats: "",
    });
    expect(ownerSpendLines(null)).toEqual({
      cost: "",
      sideChats: "",
      subAgents: "",
    });
  });
});
