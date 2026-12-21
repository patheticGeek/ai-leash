import { describe, expect, it } from "vitest";
import {
  formatAmount,
  shortSpend,
  spendFigures,
  tokenRows,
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

describe("totals", () => {
  const totals = {
    tokens: { input: 1200, output: 300, cacheRead: 800 },
    costs: [
      { amount: 3, unit: "premium_requests" },
      { amount: 4.25, unit: "ai_credits" },
    ],
    turns: 2,
  };

  it("never adds units together", () => {
    expect(shortSpend(totals)).toBe("3 premium requests");
    expect(spendFigures(totals)).toEqual([
      "3 premium requests",
      "4.25 AI credits",
    ]);
    expect(shortSpend({ tokens: {}, costs: [], turns: 1 })).toBeNull();
    expect(shortSpend(null)).toBeNull();
  });

  it("shows the token dimensions that were reported", () => {
    expect(tokenRows(totals.tokens)).toEqual([
      ["Input", "1.2k"],
      ["Cache read", "800"],
      ["Output", "300"],
    ]);
  });
});
