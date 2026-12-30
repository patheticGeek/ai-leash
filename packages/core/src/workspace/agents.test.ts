import { expect, it } from "vitest";
import type { AgentConfig } from "../types/index.ts";
import { isUsable } from "./agents.ts";

it("can't use an agent that's turned off or not installed", () => {
  const agent: AgentConfig = {
    id: "a",
    name: "Claude Code",
    isEnabled: true,
    kind: "acp",
    launchCommand: "agent",
  };
  expect(isUsable(agent)).toBe(true);
  expect(isUsable({ ...agent, isEnabled: false })).toBe(false);
  expect(isUsable({ ...agent, unavailable: "Install Claude Code" })).toBe(
    false,
  );
});
