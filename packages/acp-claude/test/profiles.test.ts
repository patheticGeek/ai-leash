import { describe, expect, it } from "vitest";
import { subAgents } from "../src/profiles.js";
import { type Fixture, harness, openV2, until } from "./replay.js";

/** Agent profiles on Claude Code: the `agent` option and what it applies. */

const quiet: Fixture = { source: "synthetic", notes: "", turns: [] };

const TESTER = {
  name: "tester",
  description: "Writes and runs tests",
  instructions: "You test things.",
  tools: ["Read", "Bash"],
  disallowedTools: ["WebFetch"],
  model: "haiku",
};
const NOTES = { name: "notes", instructions: "Take notes." };

describe("agent profiles", () => {
  it("starts with the picked profile's prompt, tools and model", async () => {
    const h = harness(quiet);
    await openV2(h, {
      profiles: [TESTER, NOTES],
      picks: { agent: "tester" },
      systemPrompt: "Harness guidance.",
    });
    const options = h.sdk.sessions[0]?.options;
    const append =
      (options?.systemPrompt as { append?: string } | undefined)?.append ?? "";
    expect(append).toContain("Harness guidance.");
    expect(append).toContain(
      "# Agent profile: tester\n\nWrites and runs tests\n\nYou test things.",
    );
    expect(append.indexOf("Harness")).toBeLessThan(append.indexOf("tester"));
    expect(options?.tools).toEqual(["Read", "Bash"]);
    expect(options?.disallowedTools).toContain("WebFetch");
    expect(options?.model).toBe("haiku");
    // Sub-agents: the profiles with a description.
    expect(Object.keys(options?.agents ?? {})).toEqual(["tester"]);
    expect(options?.agents?.tester).toMatchObject({
      prompt: "You test things.",
      model: "haiku",
    });
    h.close();
  });

  it("offers no sub-agents when the client's replace Claude's Agent tool", async () => {
    const h = harness(quiet);
    await openV2(h, { profiles: [TESTER], subAgents: true });
    const options = h.sdk.sessions[0]?.options;
    expect(options?.agents).toBeUndefined();
    expect(options?.disallowedTools).toContain("Agent");
    // Default: no profile applied.
    expect(options?.tools).toBeUndefined();
    expect(
      (options?.systemPrompt as { append?: string } | undefined)?.append ?? "",
    ).not.toContain("Agent profile");
    h.close();
  });

  it("restarts on the same session for a new profile, switches Planner live", async () => {
    const h = harness(quiet);
    const sessionId = await openV2(h, { profiles: [TESTER] });
    const set = (value: string) =>
      h.agent.request("session/set_config_option", {
        sessionId,
        configId: "agent",
        type: "id",
        value,
      } as never);
    // Planner on Default: plan mode, live, no new query.
    await set("planner");
    expect(h.sdk.sessions).toHaveLength(1);
    expect(h.sdk.sessions[0]?.modes).toEqual(["plan"]);
    await set("default");
    // A profile: a new query on the same session, in the profile's shape.
    const res = await set("tester");
    expect(h.sdk.sessions).toHaveLength(2);
    expect(h.sdk.sessions[0]?.closed).toBe(true);
    const next = h.sdk.sessions[1]?.options;
    expect(next?.sessionId).toBe(sessionId);
    expect(next?.tools).toEqual(["Read", "Bash"]);
    expect(next?.model).toBe("haiku");
    const opts = res.configOptions as {
      configId: string;
      currentValue: string;
    }[];
    expect(opts.find((o) => o.configId === "agent")?.currentValue).toBe(
      "tester",
    );
    expect(opts.find((o) => o.configId === "model")?.currentValue).toBe(
      "haiku",
    );
    // Planner from the profile keeps it: plan mode, no restart.
    await set("planner");
    expect(h.sdk.sessions).toHaveLength(2);
    expect(h.sdk.sessions[1]?.modes).toEqual(["plan"]);
    h.close();
  });

  it("keeps the model when the profile's isn't in Claude Code's list", async () => {
    const h = harness(quiet);
    await openV2(h, {
      profiles: [{ ...TESTER, model: "gpt-9" }],
      picks: { agent: "tester" },
    });
    expect(h.sdk.sessions[0]?.options.model).toBeUndefined();
    await until(() =>
      h.updates.some((u) =>
        JSON.stringify(u).includes("gpt-9 isn't available"),
      ),
    );
    h.close();
  });

  it("maps only named effort levels onto sub-agents", () => {
    expect(
      subAgents([
        { ...TESTER, effort: "high" },
        { name: "x", description: "d", instructions: "i", effort: "turbo" },
      ]),
    ).toEqual({
      tester: {
        description: "Writes and runs tests",
        prompt: "You test things.",
        tools: ["Read", "Bash"],
        disallowedTools: ["WebFetch"],
        model: "haiku",
        effort: "high",
      },
      x: { description: "d", prompt: "i" },
    });
    expect(subAgents([NOTES])).toBeUndefined();
  });
});
