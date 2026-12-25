import { readFileSync } from "node:fs";
import type { ModelInfo } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import { catalogFrom } from "../src/models.js";

const recorded = JSON.parse(
  readFileSync(new URL("./fixtures/models.json", import.meta.url), "utf8"),
) as { models: ModelInfo[] };

describe("catalogFrom", () => {
  const catalog = catalogFrom(recorded.models);

  it("calls the row that lets Claude Code pick the model Auto", () => {
    expect(catalog.find((m) => m.id === "default")?.name).toBe("Auto");
  });

  it("keeps Claude Code's names for the others", () => {
    const others = catalog.filter((m) => m.id !== "default");
    expect(others.length).toBeGreaterThan(0);
    for (const m of others) expect(m.name).not.toBe("Auto");
  });
});
