import { describe, expect, it } from "vitest";
import type { OwnerUsage } from "../types/generated/threadEvents.ts";
import {
  formatAmount,
  modelFigure,
  modelName,
  ownerSpendLines,
  spendFigures,
  turnFigures,
} from "./usageFigures.ts";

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
  it("leaves the model to modelName", () => {
    const report = {
      tokens: {},
      costs: [{ amount: 1, unit: "premium_requests" }],
      compactions: 0,
      model: { id: "gpt-5", name: "GPT-5", auto: false, pickedIds: [] },
    };
    expect(turnFigures(report)).toEqual(["1 premium request"]);
    expect(modelName(report.model)).toBe("GPT-5");
    expect(modelName({ ...report.model, name: undefined })).toBe("gpt-5");
  });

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
  // A Copilot thread of the dev app's: its own turns ($ and 2 premium
  // requests), a side thread's turn (1 premium request) and a sub-agent's.
  const usage: OwnerUsage = {
    own: {
      tokens: {},
      costs: [
        { amount: 0.0065, unit: "USD" },
        { amount: 2, unit: "premium_requests" },
      ],
      turns: 5,
    },
    sideThreads: {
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

  it("shows the thread's, its sub-agents' and its side threads' spend apart", () => {
    expect(ownerSpendLines(usage)).toEqual({
      thread: "$0.0065 · 2 premium requests",
      subAgents: "$0.11",
      sideThreads: "1 premium request",
    });
  });

  it("leaves out a line nothing was reported for", () => {
    expect(ownerSpendLines({ ...usage, sideThreads: undefined })).toMatchObject(
      {
        sideThreads: "",
      },
    );
    expect(ownerSpendLines(null)).toEqual({
      thread: "",
      subAgents: "",
      sideThreads: "",
    });
  });
});

describe("modelFigure", () => {
  it("says who served it, the model and its effort, marking the agent's picks", () => {
    expect(
      modelFigure({
        id: "gpt-5.3-codex",
        name: "GPT-5.3-Codex",
        auto: true,
        agent: "GitHub Copilot",
        provider: "GitHub Copilot",
        effort: "medium",
        pickedIds: ["auto"],
      }),
    ).toBe("GitHub Copilot · GPT-5.3-Codex (auto) · Medium (auto)");
    expect(
      modelFigure({
        id: "claude-opus-5-5",
        name: "Claude Opus 5.5",
        auto: false,
        agent: "Claude Code",
        provider: "Anthropic",
        effort: "high",
        pickedEffort: "high",
        pickedIds: [],
      }),
    ).toBe("Anthropic · Claude Opus 5.5 · High");
  });

  it("falls back to the agent and the id, and leaves out an unknown effort", () => {
    expect(
      modelFigure({
        id: "qwen3:8b",
        auto: false,
        agent: "Ollama",
        pickedIds: [],
      }),
    ).toBe("Ollama · qwen3:8b");
    expect(modelFigure(undefined)).toBe(null);
  });
});
