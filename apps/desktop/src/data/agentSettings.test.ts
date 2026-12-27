import type { AgentConfig } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/host", () => import("../lib/fakeHost"));

import { askedFor, request, tell, tellAnew } from "../lib/fakeHost";
import { queryClient } from "../lib/queryClient";
import {
  bootAgentSettings,
  getAgentSettings,
  saveAgent,
} from "./agentSettings";
import { qk } from "./keys";

const claude: AgentConfig = {
  id: "claude",
  name: "Claude Code",
  isEnabled: true,
  kind: "acp",
  launchCommand: "claude",
};

const stored = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => stored.get(key) ?? null,
  removeItem: (key: string) => stored.delete(key),
});
const OLD_PROVIDER = "ai-leash:providerConfig";

beforeEach(() => {
  stored.clear();
  request.mockClear();
  queryClient.clear();
});

describe("the agents' settings", () => {
  it("are as the host last told, also after this window changed them", async () => {
    tellAnew("agent_settings", { agents: [claude], defaultAgent: "claude" });
    await bootAgentSettings();
    expect(getAgentSettings().agents).toEqual([claude]);

    const off = { ...claude, isEnabled: false };
    await saveAgent(off, "sk-1");
    expect(askedFor("agents.save")).toEqual([{ agent: off, apiKey: "sk-1" }]);
    expect(getAgentSettings().agents).toEqual([claude]);
    tell("agent_settings", { type: "changed", settings: { agents: [off] } });
    expect(getAgentSettings()).toEqual({ agents: [off] });
  });

  it("read the preferences again, as another default clears some", async () => {
    queryClient.setQueryData(qk.preferences, {});
    await saveAgent(claude);
    expect(queryClient.getQueryState(qk.preferences)?.isInvalidated).toBe(true);
  });
});

describe("what the window used to keep", () => {
  const old = {
    ollama: [{ id: "o", label: "Box", host: "box:1", enabled: false }],
    openAiCompatible: [
      { id: "api", label: "API", baseUrl: "https://a.b", apiKey: "sk-1" },
    ],
    activeId: "api",
  };

  it("goes to a host that has nothing yet, once", async () => {
    stored.set(OLD_PROVIDER, JSON.stringify(old));
    tellAnew("agent_settings", { agents: [], canImport: true });
    await bootAgentSettings();
    expect(askedFor("agents.import")).toEqual([
      {
        agents: [
          {
            agent: {
              kind: "ollama",
              id: "o",
              name: "Box",
              isEnabled: false,
              host: "box:1",
            },
          },
          {
            agent: expect.objectContaining({
              kind: "acp",
              id: "acp-preset-gemini",
            }),
          },
          {
            agent: {
              kind: "openai_compatible",
              id: "api",
              name: "API",
              isEnabled: true,
              baseUrl: "https://a.b",
            },
            apiKey: "sk-1",
          },
        ],
        defaultAgent: "api",
      },
    ]);
    expect(stored.has(OLD_PROVIDER)).toBe(false);
  });

  it("stays where it is when the host has agents", async () => {
    stored.set(OLD_PROVIDER, JSON.stringify(old));
    tellAnew("agent_settings", { agents: [claude] });
    await bootAgentSettings();
    expect(askedFor("agents.import")).toEqual([]);
  });
});
