import { describe, expect, it } from "vitest";
import type { Agent } from "../types/index.ts";
import {
  pickThreadModel,
  threadDefaultModelName,
  threadDefaultNote,
  threadDefaultOffers,
} from "./threadDefaults.ts";

const choice = (value: string) => ({ value, name: value });
const agents: Agent[] = [
  {
    id: "claude",
    name: "Claude Code",
    isExternal: true,
    models: [{ value: "opus", name: "Opus" }],
    effort: { options: [choice("high")] },
    mode: { options: [choice("plan")] },
  },
  {
    id: "ollama",
    name: "Ollama",
    models: [],
    effort: { options: [choice("low")] },
  },
];

describe("threadDefaultOffers", () => {
  it("goes by the default agent until one is picked", () => {
    expect(threadDefaultOffers({}, agents, "claude")).toEqual({
      effort: [choice("high")],
      modes: [choice("plan")],
    });
  });

  it("offers the app's own agent no effort", () => {
    const offers = threadDefaultOffers({ agent: "ollama" }, agents, "claude");
    expect(offers).toEqual({ effort: undefined, modes: undefined });
  });
});

describe("threadDefaultModelName", () => {
  const name = (pick: { agent?: string; model?: string }) =>
    threadDefaultModelName(pick, agents, "Claude Code");

  it("names the model, or whose default it is", () => {
    expect(name({})).toBe("Claude Code's default");
    expect(name({ agent: "claude", model: "opus" })).toBe("Opus");
    expect(name({ agent: "claude" })).toBe("Claude Code's default");
    expect(name({ agent: "ollama" })).toBe("Ollama");
  });
});

describe("pickThreadModel", () => {
  it("keeps the effort and mode with the same agent", () => {
    const pick = { agent: "claude", model: "opus", effort: "high" };
    expect(pickThreadModel(pick, "claude", "sonnet")).toEqual({
      agent: "claude",
      model: "sonnet",
    });
    expect(pickThreadModel(pick, "ollama", null)).toEqual({
      agent: "ollama",
      model: null,
      effort: null,
      mode: null,
    });
    expect(pickThreadModel(pick, null, null)).toEqual({
      agent: null,
      model: null,
      effort: null,
      mode: null,
    });
  });
});

describe("threadDefaultNote", () => {
  it("says where what isn't picked comes from", () => {
    expect(threadDefaultNote("sideThreads", {})).toMatch(/default agent/);
    expect(threadDefaultNote("sideThreads", { agent: "claude" })).toMatch(
      /own default model/,
    );
    const whole = { agent: "claude", model: "opus" };
    expect(threadDefaultNote("sideThreads", whole)).toBeUndefined();
  });
});
