import type { AgentConfig } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const agent = (unavailable?: string): AgentConfig => ({
  id: "a",
  name: "Claude Code",
  kind: "acp",
  isEnabled: true,
  launchCommand: "claude",
  unavailable,
});

const mocks = vi.hoisted(() => ({
  agents: [] as unknown[],
  check: vi.fn(),
}));
vi.mock("../data/agentSettings", () => ({
  getAgentSettings: () => ({ agents: mocks.agents }),
  checkInstalled: mocks.check,
}));

import { firstRunAtLaunch } from "./firstRun";

describe("firstRunAtLaunch", () => {
  beforeEach(() => {
    mocks.check.mockReset().mockResolvedValue(undefined);
  });

  it("shows only the features when an agent can run", async () => {
    mocks.agents = [agent()];
    expect(await firstRunAtLaunch()).toBe("features");
  });

  it("goes by the finished check, not what was loaded at boot", async () => {
    mocks.agents = [agent()];
    mocks.check.mockImplementation(async () => {
      mocks.agents = [agent("Install Claude Code")];
    });
    expect(await firstRunAtLaunch()).toBe("setup");
  });

  it("falls back to the loaded settings when the check fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.agents = [agent()];
    mocks.check.mockRejectedValue(new Error("no"));
    expect(await firstRunAtLaunch()).toBe("features");
  });
});
