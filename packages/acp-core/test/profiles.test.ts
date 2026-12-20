import { describe, expect, it } from "vitest";
import {
  type AgentProfile,
  parseProfiles,
  profileOption,
  profilePromptSection,
  selectionFor,
} from "../src/profiles.js";
import type { Script } from "./fake-engine.js";
import { FakeEngine } from "./fake-engine.js";
import { connectV2, until } from "./harness.js";

/**
 * Agent profiles: the client's profiles arrive in our `session/new`
 * `_meta`, and the agent offers them as the `agent` config option, with
 * Default and the built-in Planner.
 */

const CWD = "/workspace";
const NS = "sh.pgd.ai-leash";

const quiet: Script = async (host) => {
  host.emit({ type: "user_message", messageId: "u1" });
  return { stopReason: "end_turn" };
};

const TESTER: AgentProfile = {
  name: "tester",
  description: "Writes and runs tests",
  instructions: "You test things.",
  tools: ["Read", "Bash"],
  model: "m2",
};

const meta = (profiles: unknown[]) => ({ [NS]: { profiles } });

/** Our advertisement's setup fields, from an `initialize` response. */
const setupFields = (init: { capabilities?: { _meta?: unknown } }) =>
  (
    init.capabilities?._meta as
      | Record<string, { sessionSetup?: string[] }>
      | undefined
  )?.[NS]?.sessionSetup;

type Option = {
  configId: string;
  currentValue: string;
  options: { value: string }[];
};
const agentOption = (opts: unknown) =>
  (opts as Option[]).find((o) => o.configId === "agent");

describe("profile helpers", () => {
  it("parses the client's profiles, dropping what can't be one", () => {
    expect(
      parseProfiles([
        { ...TESTER, color: "red", disallowedTools: [] },
        { name: "tester", instructions: "Again" },
        { name: "default", instructions: "Reserved" },
        { name: " ", instructions: "x" },
        { name: "no-body" },
        "nope",
        { name: "bare", instructions: "", tools: ["A", 3] },
      ]),
    ).toEqual([TESTER, { name: "bare", instructions: "", tools: ["A"] }]);
    expect(parseProfiles(undefined)).toEqual([]);
  });

  it("offers Default, Planner, then the profiles", () => {
    const planner = { name: "planner", description: "Ours", instructions: "" };
    const o = profileOption([TESTER, planner], "tester");
    expect(o.id).toBe("agent");
    expect(o.currentValue).toBe("tester");
    expect(o.options.map((c) => [c.value, c.description])).toEqual([
      ["default", "No profile: the agent as it comes"],
      ["planner", "Ours"],
      ["tester", "Writes and runs tests"],
    ]);
  });

  it("keeps the profile Planner was picked from, unless Planner has its own", () => {
    expect(selectionFor("default", [TESTER])).toEqual({ planner: false });
    expect(selectionFor("tester", [TESTER])).toEqual({
      planner: false,
      profile: TESTER,
    });
    expect(selectionFor("planner", [TESTER], "tester")).toEqual({
      planner: true,
      profile: TESTER,
    });
    const planner = { name: "planner", instructions: "Plan well." };
    expect(selectionFor("planner", [TESTER, planner], "tester")).toEqual({
      planner: true,
      profile: planner,
    });
    expect(selectionFor("planner", [TESTER])).toEqual({ planner: true });
  });

  it("renders a profile as a prompt section", () => {
    expect(profilePromptSection(TESTER)).toBe(
      "# Agent profile: tester\n\nWrites and runs tests\n\nYou test things.",
    );
  });
});

describe("the agent option", () => {
  it("is advertised and offered only by an engine that applies profiles", async () => {
    const plain = connectV2(new FakeEngine([quiet], ["m1"]));
    const init = await plain.init();
    expect(setupFields(init)).not.toContain("profiles");
    const res = await plain.agent.request("session/new", {
      cwd: CWD,
      _meta: meta([TESTER]),
    });
    expect(agentOption(res.configOptions)).toBeUndefined();
    plain.close();

    const engine = new FakeEngine([quiet], ["m1"]);
    engine.profiles = true;
    const c = connectV2(engine);
    const init2 = await c.init();
    expect(setupFields(init2)).toContain("profiles");
    c.close();
  });

  it("starts on the initial pick, which the engine gets as its selection", async () => {
    const engine = new FakeEngine([quiet], ["m1", "m2"]);
    engine.profiles = true;
    const c = connectV2(engine);
    await c.init();
    const res = await c.agent.request("session/new", {
      cwd: CWD,
      configOptions: [{ configId: "agent", type: "id", value: "tester" }],
      _meta: meta([TESTER]),
    } as never);
    const opts = res.configOptions as Option[];
    expect(opts.map((o) => o.configId)).toEqual([
      "permission-level",
      "agent",
      "model",
    ]);
    const agent = agentOption(opts);
    expect(agent?.currentValue).toBe("tester");
    expect(agent?.options.map((o) => o.value)).toEqual([
      "default",
      "planner",
      "tester",
    ]);
    expect(engine.setups[0]?.profiles).toEqual([TESTER]);
    expect(engine.setups[0]?.profile).toEqual({
      planner: false,
      profile: TESTER,
    });
    // A pick that is gone starts on Default; picks never reach the engine.
    await c.agent.request("session/new", {
      cwd: CWD,
      configOptions: [{ configId: "agent", type: "id", value: "deleted" }],
      _meta: meta([TESTER]),
    } as never);
    expect(engine.setups[1]?.profile).toBeUndefined();
    expect(engine.setups[1]?.configPicks).toEqual({});
    c.close();
  });

  it("switches mid-session, Planner on top of the current profile", async () => {
    const engine = new FakeEngine([quiet]);
    engine.profiles = true;
    const c = connectV2(engine);
    await c.init();
    const { sessionId } = await c.agent.request("session/new", {
      cwd: CWD,
      _meta: meta([TESTER]),
    });
    const set = (value: string) =>
      c.agent.request("session/set_config_option", {
        sessionId,
        configId: "agent",
        type: "id",
        value,
      } as never);
    const res = await set("tester");
    expect(agentOption(res.configOptions)?.currentValue).toBe("tester");
    await set("planner");
    expect(engine.selections).toEqual([
      { planner: false, profile: TESTER },
      { planner: true, profile: TESTER },
    ]);
    await expect(set("nobody")).rejects.toMatchObject({ code: -32602 });
    c.close();
  });

  it("follows the vendor's own plan mode and goes back after it", async () => {
    const engine = new FakeEngine([quiet]);
    engine.profiles = true;
    const c = connectV2(engine);
    await c.init();
    await c.agent.request("session/new", {
      cwd: CWD,
      configOptions: [{ configId: "agent", type: "id", value: "tester" }],
      _meta: meta([TESTER]),
    } as never);
    const updates = () =>
      c.seen.updates
        .filter((u) => u.update.sessionUpdate === "config_option_update")
        .map((u) => agentOption(u.update.configOptions)?.currentValue);
    engine.planning[0]?.(true);
    await until(() => updates().length === 1);
    expect(updates()).toEqual(["planner"]);
    // Entering is the vendor's own doing: nothing to apply.
    expect(engine.selections).toEqual([]);
    engine.planning[0]?.(false);
    await until(() => updates().length === 2);
    expect(updates()).toEqual(["planner", "tester"]);
    expect(engine.selections).toEqual([{ planner: false, profile: TESTER }]);
    c.close();
  });

  it("lists the profiles in session/options", async () => {
    const engine = new FakeEngine([quiet]);
    engine.profiles = true;
    Object.assign(engine, { sessionOptions: async () => [] });
    const c = connectV2(engine);
    await c.init();
    const res = await c.agent.request("session/options", {
      cwd: CWD,
      _meta: meta([TESTER]),
    } as never);
    expect(agentOption(res.configOptions)?.options.map((o) => o.value)).toEqual(
      ["default", "planner", "tester"],
    );
    c.close();
  });
});
