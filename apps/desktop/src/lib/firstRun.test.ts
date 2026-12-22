import type { BackendConfig } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const agent = (unavailable: string | null): BackendConfig => ({
  id: "a",
  label: "Claude Code",
  kind: "acp",
  enabled: true,
  launchCommand: "claude",
  unavailable,
});

const mocks = vi.hoisted(() => ({
  backends: [] as unknown[],
  refresh: vi.fn(),
}));
vi.mock("../data/backends", () => ({
  getRegistry: () => ({ backends: mocks.backends, defaultBackendId: "" }),
  refreshBuiltinAgents: mocks.refresh,
}));

import { firstRunAtLaunch } from "./firstRun";

describe("firstRunAtLaunch", () => {
  beforeEach(() => {
    mocks.refresh.mockReset().mockResolvedValue(undefined);
  });

  it("shows only the features when an agent can run", async () => {
    mocks.backends = [agent(null)];
    expect(await firstRunAtLaunch()).toBe("features");
  });

  it("goes by the finished check, not what was loaded at boot", async () => {
    mocks.backends = [agent(null)];
    mocks.refresh.mockImplementation(async () => {
      mocks.backends = [agent("Install Claude Code")];
    });
    expect(await firstRunAtLaunch()).toBe("setup");
  });

  it("falls back to the loaded registry when the check fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.backends = [agent(null)];
    mocks.refresh.mockRejectedValue(new Error("no"));
    expect(await firstRunAtLaunch()).toBe("features");
  });
});
