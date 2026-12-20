import { describe, expect, it } from "vitest";
import { customAgents } from "../src/profiles.js";
import { DEFAULT_SETTINGS } from "../src/settings.js";
import { type FixtureEvent, harness, openV2 } from "./replay.js";

/** Agent profiles on Copilot: custom agents and plan mode. */

const quiet: FixtureEvent[][] = [
  [
    { type: "user.message", data: { messageId: "u1", content: "hi" } },
    { type: "session.idle", data: {} },
  ],
];
const fixture = { source: "synthetic", notes: "", turns: quiet };

const TESTER = {
  name: "tester",
  description: "Writes and runs tests",
  instructions: "You test things.",
  tools: ["view", "bash"],
  disallowedTools: ["web_fetch"],
  model: "claude-haiku-4.5",
  effort: "high",
};
const NOTES = { name: "notes", instructions: "Take notes." };

describe("agent profiles", () => {
  it("maps profiles onto custom agents, without the deny list", () => {
    expect(customAgents([TESTER, NOTES])).toEqual([
      {
        name: "tester",
        prompt: "You test things.",
        description: "Writes and runs tests",
        tools: ["view", "bash"],
        model: "claude-haiku-4.5",
        reasoningEffort: "high",
      },
      { name: "notes", prompt: "Take notes." },
    ]);
  });

  it("sends them as custom agents, the picked one selected", async () => {
    const h = harness(fixture);
    await openV2(h, { profiles: [TESTER, NOTES], picks: { agent: "tester" } });
    const options = h.client.sessions[0]?.options;
    expect(options?.agents?.definitions?.map((a) => a.name)).toEqual([
      "tester",
      "notes",
    ]);
    expect(options?.agents?.selected).toBe("tester");
    // never discovered from disk
    expect(options?.agents?.directories).toBeUndefined();
    expect(options?.enableConfigDiscovery).toBeUndefined();
    h.close();
  });

  it("sends no agents without profiles", async () => {
    const h = harness(fixture);
    await openV2(h);
    expect(h.client.sessions[0]?.options.agents).toBeUndefined();
    h.close();
  });

  it("selects and deselects custom agents, Planner as plan mode", async () => {
    const h = harness(fixture);
    const sessionId = await openV2(h, { profiles: [TESTER] });
    const s = h.client.sessions[0];
    const set = (value: string) =>
      h.agent.request("session/set_config_option", {
        sessionId,
        configId: "agent",
        type: "id",
        value,
      } as never);
    await set("tester");
    await set("planner");
    await set("default");
    expect(s?.agentPicks).toEqual(["tester", null]);
    expect(s?.agentModes).toEqual(["plan", "interactive"]);
    h.close();
  });

  it("puts a session Copilot left in plan mode in the picked one", async () => {
    const h = harness(fixture);
    const created = h.client.createSession.bind(h.client);
    h.client.createSession = async (o) => {
      const session = await created(o);
      session.agentMode = "plan";
      return session;
    };
    await openV2(h, { profiles: [TESTER] });
    expect(h.client.sessions[0]?.agentModes).toEqual(["interactive"]);
    h.close();
  });

  it("offers Autopilot as its own option only with the setting on", async () => {
    const h = harness(fixture, {
      settings: { ...DEFAULT_SETTINGS, autopilot: true },
    });
    const sessionId = await openV2(h, { picks: { agent: "planner" } });
    const s = h.client.sessions[0];
    const res = await h.agent.request("session/set_config_option", {
      sessionId,
      configId: "agent-mode",
      type: "id",
      value: "autopilot",
    } as never);
    // while planning, Autopilot is where the session goes afterwards
    expect(s?.agentModes).toEqual(["plan"]);
    const mode = (
      res.configOptions as { configId: string; options: { value: string }[] }[]
    ).find((o) => o.configId === "agent-mode");
    expect(mode?.options.map((o) => o.value)).toEqual([
      "interactive",
      "autopilot",
    ]);
    h.close();
  });
});
