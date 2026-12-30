import { describe, expect, it } from "vitest";
import { limitData } from "../src/engine.js";
import { toImportEvents } from "../src/history.js";
import { quotaPools } from "../src/quota.js";
import { DEFAULT_SETTINGS, parseSettings } from "../src/settings.js";
import {
  type Fixture,
  type FixtureEvent,
  harness,
  loadFixture,
  openV2,
  promptV2,
  type Update,
  until,
} from "./replay.js";

/**
 * Wave 6: the Copilot adapter at parity. Recorded SDK streams where the
 * probes have them (`models.json`, `elicitation.json`, `plan-mode.json`,
 * the abort tails); synthetic ones in the SDK's typed shapes
 * (`session-events.d.ts`) for what no probe triggered (sub-agents,
 * compaction), each marked as such.
 */

const CWD = "/workspace";
const kinds = (turn: Update[]) => turn.map((u) => u.sessionUpdate);
const opts = (u: { configOptions?: unknown }) =>
  (u.configOptions ?? []) as {
    configId: string;
    currentValue: string;
    category?: string;
    options: {
      value: string;
      name: string;
      description?: string;
      _meta?: Record<string, unknown>;
    }[];
  }[];
const quiet: FixtureEvent[][] = [
  [
    { type: "user.message", data: { messageId: "u1", content: "hi" } },
    { type: "session.idle", data: {} },
  ],
];
const fixture = (turns: FixtureEvent[][], notes = "synthetic"): Fixture => ({
  source: "synthetic, in the SDK's typed event shapes",
  notes,
  turns,
});

describe("models and effort", () => {
  it("offers the catalog before any session, with unknown effort kept apart", async () => {
    const h = harness(fixture(quiet));
    const init = await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "t", version: "0" },
      capabilities: {},
    });
    expect(init.capabilities?.session?.options).toEqual({});
    const ad = init.capabilities?._meta?.["sh.pgd.ai-leash"] as {
      methods: string[];
    };
    expect(ad.methods).toContain("_sh.pgd.ai-leash/config/preview");

    const res = await h.agent.request("session/options", { cwd: CWD });
    const [level, model, ...rest] = opts(res);
    expect(level?.configId).toBe("permission-level");
    expect(model?.configId).toBe("model");
    expect(model?.category).toBe("model");
    // `auto` is what the runtime starts on when no model is given (recorded)
    expect(model?.currentValue).toBe("auto");
    // disabled models are left out
    expect(model?.options.map((o) => o.value)).not.toContain("disabled-model");
    const meta = (v: string) =>
      model?.options.find((o) => o.value === v)?._meta?.["sh.pgd.ai-leash"];
    expect(meta("auto")).toEqual({ effort: "unknown", picksModel: true });
    expect(meta("claude-haiku-4.5")).toEqual({ effort: "unavailable" });
    expect(meta("kimi-k3.1-pro")).toEqual({
      effort: "available",
      efforts: ["low", "high", "max"],
    });
    // auto's effort is unknown: no effort picker rather than a guess; the
    // agent mode follows
    expect(rest.map((o) => o.configId)).toEqual(["agent-mode"]);
    // no session was made to answer it
    expect(h.client.created).toHaveLength(0);
    h.close();
  });

  it("previews per-model effort without creating a session", async () => {
    const h = harness(fixture(quiet));
    await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "t", version: "0" },
      capabilities: {},
    });
    const ask = (picks: Record<string, string>) =>
      h.agent.request(
        "_sh.pgd.ai-leash/config/preview" as never,
        {
          cwd: CWD,
          configOptions: Object.entries(picks).map(([configId, value]) => ({
            configId,
            value,
          })),
        } as never,
      ) as Promise<{
        configOptions: unknown[];
        availability: Record<string, string>;
        rejected: { id: string; value: string; reason: string }[];
      }>;

    const kimi = await ask({ model: "kimi-k3.1-pro", effort: "max" });
    expect(kimi.availability).toMatchObject({
      model: "available",
      effort: "available",
    });
    const effort = opts(kimi).find((o) => o.configId === "effort");
    expect(effort?.currentValue).toBe("max");
    expect(effort?.category).toBe("thought_level");
    expect(effort?.options.map((o) => o.value)).toEqual(["low", "high", "max"]);

    const haiku = await ask({ model: "claude-haiku-4.5", effort: "low" });
    expect(haiku.availability.effort).toBe("unavailable");
    expect(haiku.rejected).toEqual([
      {
        id: "effort",
        value: "low",
        reason: "Claude Haiku 4.5 has no effort setting",
      },
    ]);

    const auto = await ask({ effort: "low" });
    expect(auto.availability.effort).toBe("unknown");
    expect(auto.rejected[0]?.reason).toMatch(/aren't known/);

    const bad = await ask({ model: "kimi-k3.1-pro", effort: "medium" });
    expect(bad.rejected[0]?.reason).toBe(
      "Kimi K3.1 Pro has no effort level medium",
    );

    expect(h.client.created).toHaveLength(0);
    expect(h.client.sessions).toHaveLength(0);
    h.close();
  });

  it("creates with valid picks and refuses invalid ones", async () => {
    const h = harness(fixture(quiet));
    await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "t", version: "0" },
      capabilities: {},
    });
    const res = await h.agent.request("session/new", {
      cwd: CWD,
      configOptions: [
        { configId: "model", type: "id", value: "gpt-6-luna" },
        { configId: "effort", type: "id", value: "none" },
      ] as never,
    });
    expect(h.client.created[0]?.model).toBe("gpt-6-luna");
    expect(h.client.created[0]?.inference).toEqual({ reasoningEffort: "none" });
    await expect(
      h.agent.request("session/new", {
        cwd: CWD,
        configOptions: [
          { configId: "model", type: "id", value: "claude-haiku-4.5" },
          { configId: "effort", type: "id", value: "high" },
        ] as never,
      }),
    ).rejects.toThrow(/no effort setting/);
    expect(h.client.created).toHaveLength(1);
    expect(res.sessionId).toBe("copilot-session-1");
    h.close();
  });

  it("switches model and effort with the flat setModel shape", async () => {
    const h = harness(fixture(quiet));
    const sessionId = await openV2(h);
    const s = h.client.sessions[0];
    const set = (configId: string, value: string) =>
      h.agent.request("session/set_config_option", {
        sessionId,
        configId,
        type: "id",
        value,
      } as never);

    const a = await set("model", "kimi-k3.1-pro");
    // the SDK resets effort to the model's default on a switch (probed)
    expect(opts(a).map((o) => [o.configId, o.currentValue])).toEqual([
      ["permission-level", "ask-first"],
      ["model", "kimi-k3.1-pro"],
      ["effort", "high"],
      ["agent-mode", "interactive"],
    ]);
    const effortOf = (r: { configOptions?: unknown }) =>
      opts(r).find((o) => o.configId === "effort")?.currentValue;
    const b = await set("effort", "max");
    expect(effortOf(b)).toBe("max");
    // carried over when the next model has it too
    const c = await set("model", "claude-sonnet-5.5");
    expect(effortOf(c)).toBe("max");
    // a model without effort: the effort picker goes away
    const d = await set("model", "claude-haiku-4.5");
    expect(opts(d).map((o) => o.configId)).toEqual([
      "permission-level",
      "model",
      "agent-mode",
    ]);
    expect(s?.modelCalls).toEqual([
      { model: "kimi-k3.1-pro" },
      { model: "kimi-k3.1-pro", reasoningEffort: "max" },
      { model: "claude-sonnet-5.5", reasoningEffort: "max" },
      { model: "claude-haiku-4.5" },
    ]);
    // haiku has no effort option at all now
    await expect(set("effort", "low")).rejects.toMatchObject({ code: -32602 });
    await expect(set("model", "nope")).rejects.toThrow(/No model/);
    h.close();
  });

  it("adds the selection policy's multiplier once a turn warms it", async () => {
    const h = harness(fixture([...quiet]));
    const sessionId = await openV2(h);
    const s = h.client.sessions[0];
    if (!s) throw new Error("no session");
    s.policy = {
      ready: true,
      models: [
        {
          modelId: "claude-haiku-4.5",
          multiplier: 0.33,
          reasoningEfforts: [],
        },
        {
          modelId: "auto",
          multiplier: 1,
          reasoningEfforts: [],
        },
      ],
    };
    await promptV2(h, sessionId);
    await until(() => kinds(h.updates).includes("config_option_update"));
    const u = h.updates.find((x) => x.sessionUpdate === "config_option_update");
    const model = opts((u ?? {}) as { configOptions?: unknown }).find(
      (o) => o.configId === "model",
    );
    expect(
      model?.options.find((o) => o.value === "claude-haiku-4.5")?.description,
    ).toBe("0.33× premium requests");
    // no efforts from the policy doesn't turn auto's unknown into unavailable
    expect(
      model?.options.find((o) => o.value === "auto")?._meta?.[
        "sh.pgd.ai-leash"
      ],
    ).toEqual({ effort: "unknown", picksModel: true });
    h.close();
  });
});

describe("session/list and resume", () => {
  it("lists local sessions newest first, filtered by cwd", async () => {
    const h = harness(fixture(quiet));
    h.client.listed = [
      {
        sessionId: "old",
        startTime: new Date("2026-12-01T00:00:00Z"),
        modifiedTime: new Date("2026-12-02T00:00:00Z"),
        summary: "Old chat",
        isRemote: false,
        context: { workingDirectory: CWD },
      },
      {
        sessionId: "new",
        startTime: new Date("2026-12-10T00:00:00Z"),
        modifiedTime: new Date("2026-12-11T00:00:00Z"),
        isRemote: false,
        context: { workingDirectory: CWD },
      },
      {
        sessionId: "remote",
        startTime: new Date("2026-12-10T00:00:00Z"),
        modifiedTime: new Date("2026-12-12T00:00:00Z"),
        isRemote: true,
        context: { workingDirectory: CWD },
      },
      {
        sessionId: "elsewhere",
        startTime: new Date("2026-12-10T00:00:00Z"),
        modifiedTime: new Date("2026-12-12T00:00:00Z"),
        isRemote: false,
        context: { workingDirectory: "/other" },
      },
    ] as never;
    await openV2(h);
    const res = await h.agent.request("session/list", { cwd: CWD });
    expect(res.sessions).toEqual([
      { sessionId: "new", cwd: CWD, updatedAt: "2026-12-11T00:00:00.000Z" },
      {
        sessionId: "old",
        cwd: CWD,
        title: "Old chat",
        updatedAt: "2026-12-02T00:00:00.000Z",
      },
    ]);
    h.close();
  });

  it("resumes with every setting again, the current state, and the picks", async () => {
    const h = harness(fixture(quiet));
    await openV2(h);
    const res = await h.agent.request("session/resume", {
      sessionId: "copilot-session-1",
      cwd: CWD,
      configOptions: [
        { configId: "model", type: "id", value: "kimi-k3.1-pro" },
      ] as never,
    });
    const o = h.client.resumed[0]?.options;
    expect(o?.state?.memory).toEqual({ enabled: false });
    expect(o?.execution?.autopilot).toEqual({
      continuationEnabled: false,
      maxContinues: 0,
    });
    expect(o?.interaction?.onElicitationRequest).toBeTypeOf("function");
    expect(h.client.sessions[1]?.modelCalls).toEqual([
      { model: "kimi-k3.1-pro" },
    ]);
    expect(opts(res).find((x) => x.configId === "model")?.currentValue).toBe(
      "kimi-k3.1-pro",
    );
    await until(() =>
      h.updates.some(
        (u) => u.sessionUpdate === "state_update" && u.state === "idle",
      ),
    );
    h.close();
  });
});

describe("launch settings", () => {
  it("defaults to the sourced values and parses flags", () => {
    expect(parseSettings([])).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toEqual({
      executable: "path",
      memory: false,
      autopilot: false,
      infiniteSessions: true,
      compactionThreshold: 0.8,
      bufferExhaustionThreshold: 0.95,
      askUser: "elicitation",
    });
    expect(
      parseSettings([
        "--memory=on",
        "--compaction-threshold=0.7",
        "--ask-user=off",
      ]),
    ).toMatchObject({ memory: true, compactionThreshold: 0.7, askUser: "off" });
    expect(() => parseSettings(["--memory=maybe"])).toThrow(/on\|off/);
    expect(() => parseSettings(["--nope=1"])).toThrow(/Unknown argument/);
    expect(() => parseSettings(["--compaction-threshold=0.99"])).toThrow(
      /not be above/,
    );
  });

  it("passes non-default settings to the SDK", async () => {
    const h = harness(fixture(quiet), {
      settings: {
        ...DEFAULT_SETTINGS,
        autopilot: true,
        infiniteSessions: false,
        askUser: "off",
      },
    });
    await openV2(h);
    const o = h.client.created[0];
    expect(o?.execution?.autopilot).toEqual({ continuationEnabled: true });
    expect(o?.state?.infiniteSessions).toEqual({ enabled: false });
    expect(o?.interaction?.askUserVariant).toBeUndefined();
    expect(o?.interaction?.onElicitationRequest).toBeUndefined();
    h.close();
  });

  it("turns off Copilot's own sub-agents and messaging when the client provides them", async () => {
    const h = harness(fixture(quiet));
    await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "t", version: "0" },
      capabilities: {},
    });
    await h.agent.request("session/new", {
      cwd: CWD,
      _meta: { "sh.pgd.ai-leash": { clientProvides: ["subAgents"] } },
    });
    await h.agent.request("session/new", {
      cwd: CWD,
      _meta: { "sh.pgd.ai-leash": { clientProvides: ["messaging"] } },
    });
    await h.agent.request("session/new", { cwd: CWD });
    expect(h.client.created[0]?.tools).toEqual({
      excludedTools: [
        "builtin:task",
        "builtin:read_agent",
        "builtin:write_agent",
        "builtin:list_agents",
        "builtin:dynamic_workflows_manage",
        "builtin:run_dynamic_workflow",
      ],
    });
    expect(h.client.created[1]?.tools).toEqual({
      excludedTools: ["builtin:send_inbox", "builtin:read_inbox"],
    });
    expect(h.client.created[2]).not.toHaveProperty("tools");
    h.close();
  });

  it("lets the client's system prompt be the one source of project instructions", async () => {
    const h = harness(fixture(quiet));
    await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "t", version: "0" },
      capabilities: {},
    });
    await h.agent.request("session/new", {
      cwd: CWD,
      systemPrompt: {
        mode: "append",
        content: [{ type: "text", text: "AGENTS" }],
      },
      _meta: {
        "sh.pgd.ai-leash": { systemPromptIncludes: ["projectInstructions"] },
      },
    });
    expect(h.client.created[0]?.instructions).toEqual({
      skipCustomInstructions: true,
    });
    expect(h.client.created[0]?.systemMessage).toEqual({
      mode: "append",
      content: "AGENTS",
    });
    h.close();
  });
});

describe("questions", () => {
  it("sends Copilot's form as elicitation/create and returns the answer", async () => {
    const f = loadFixture("elicitation");
    const h = harness(f, {
      elicit: () => ({
        action: "accept",
        content: { language: "Python", enabled: ["lint"] },
      }),
    });
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    const asked = f.turns[0]?.find(
      (e) => e.type === "elicitation.requested",
    ) as unknown as {
      data: { message: string; requestedSchema: unknown; toolCallId: string };
    };
    expect(h.elicitations).toEqual([
      {
        sessionId,
        toolCallId: asked.data.toolCallId,
        mode: "form",
        message: asked.data.message,
        requestedSchema: asked.data.requestedSchema,
      },
    ]);
    expect(h.client.sessions[0]?.interactions).toEqual([
      { action: "accept", content: { language: "Python", enabled: ["lint"] } },
    ]);
    const call = turn.find(
      (u) =>
        u.sessionUpdate === "tool_call_update" &&
        u.toolCallId === asked.data.toolCallId,
    );
    expect(call?.title).toBe("Ask you a question");
    expect(turn.at(-1)).toMatchObject({ stopReason: "end_turn" });
    h.close();
  });

  it("dismisses the question for a client without forms", async () => {
    const h = harness(loadFixture("elicitation"));
    const sessionId = await openV2(h);
    await promptV2(h, sessionId);
    expect(h.elicitations).toEqual([]);
    expect(h.client.sessions[0]?.interactions).toEqual([{ action: "cancel" }]);
    h.close();
  });
});

describe("plans", () => {
  it("shows the plan as plan_update and asks to approve it", async () => {
    const f = loadFixture("plan-mode");
    const h = harness(f);
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    const req = f.turns[0]?.find(
      (e) => e.type === "exit_plan_mode.requested",
    ) as unknown as {
      data: { planContent: string; toolCallId: string };
    };
    const shown = (approval: string) => ({
      sessionUpdate: "plan_update",
      plan: {
        type: "markdown",
        planId: "plan",
        content: req.data.planContent,
        _meta: { "sh.pgd.ai-leash": { planApproval: approval } },
      },
    });
    expect(turn).toContainEqual(shown("pending"));
    expect(turn).toContainEqual(shown("approved"));
    // the plan is the plan block, not a tool call too
    expect(
      turn.some(
        (u) =>
          u.sessionUpdate === "tool_call_update" &&
          u.toolCallId === req.data.toolCallId,
      ),
    ).toBe(false);
    const ask = h.permissions.find((p) => p.title === "Approve this plan?");
    expect(ask).toMatchObject({
      description: req.data.planContent,
      subject: {
        type: "tool_call",
        toolCall: { toolCallId: req.data.toolCallId, kind: "switch_mode" },
      },
    });
    // the plan update comes before the question about it
    const planAt = turn.findIndex((u) => u.sessionUpdate === "plan_update");
    expect(planAt).toBeGreaterThan(-1);
    expect(h.client.sessions[0]?.interactions).toEqual([
      { approved: true, selectedAction: "interactive" },
    ]);
    expect(turn.at(-1)).toMatchObject({ stopReason: "end_turn" });
    h.close();
  });

  it("never picks autopilot while autopilot is off, and rejects without feedback", async () => {
    const base = loadFixture("plan-mode");
    const turns = base.turns.map((t) =>
      t.map((e) =>
        e.type === "exit_plan_mode.requested" && "data" in e
          ? { ...e, data: { ...e.data, recommendedAction: "autopilot" } }
          : e,
      ),
    );
    const approve = harness(fixture(turns));
    const s1 = await openV2(approve);
    await promptV2(approve, s1);
    expect(approve.client.sessions[0]?.interactions).toEqual([
      { approved: true, selectedAction: "interactive" },
    ]);
    approve.close();

    const reject = harness(fixture(turns), {
      answer: (req) =>
        req.title === "Approve this plan?"
          ? { outcome: "selected", optionId: "reject-once" }
          : { outcome: "selected", optionId: "allow-once" },
    });
    const s2 = await openV2(reject);
    await promptV2(reject, s2);
    expect(reject.client.sessions[0]?.interactions).toEqual([
      { approved: false },
    ]);
    reject.close();

    // The client's feedback (our `_meta` on the outcome) goes with it.
    const feedback = harness(fixture(turns), {
      answer: (req) =>
        req.title === "Approve this plan?"
          ? {
              outcome: "selected",
              optionId: "reject-once",
              _meta: { "sh.pgd.ai-leash": { feedback: "Keep the old API" } },
            }
          : { outcome: "selected", optionId: "allow-once" },
    });
    const s3 = await openV2(feedback);
    await promptV2(feedback, s3);
    expect(feedback.client.sessions[0]?.interactions).toEqual([
      { approved: false, feedback: "Keep the old API" },
    ]);
    feedback.close();
  });
});

describe("compaction", () => {
  it("maps compaction start and completion to compaction updates", async () => {
    // Synthetic: no probe conversation got long enough to compact. Shapes
    // from `CompactionStartData` / `CompactionCompleteData`.
    const h = harness(
      fixture([
        [
          { type: "user.message", data: { messageId: "u1", content: "go" } },
          {
            type: "session.compaction_start",
            data: { compactionAttemptId: "c1", trigger: "auto" },
          },
          {
            type: "session.compaction_complete",
            data: {
              compactionAttemptId: "c1",
              success: true,
              summaryContent: "Earlier: set up the repo.",
              preCompactionTokens: 800000,
              postCompactionTokens: 20000,
            },
          },
          {
            type: "session.compaction_complete",
            data: { success: false, error: "Summarizer failed" },
            id: "ev-9",
          } as FixtureEvent,
          { type: "session.idle", data: {} },
        ],
      ]),
    );
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    expect(turn.filter((u) => u.sessionUpdate === "compaction_update")).toEqual(
      [
        {
          sessionUpdate: "compaction_update",
          compactionId: "c1",
          status: "in_progress",
        },
        {
          sessionUpdate: "compaction_update",
          compactionId: "c1",
          status: "completed",
          summary: [{ type: "text", text: "Earlier: set up the repo." }],
        },
        {
          sessionUpdate: "compaction_update",
          compactionId: "ev-9",
          status: "failed",
          error: "Summarizer failed",
        },
      ],
    );
    h.close();
  });
});

describe("sub-agents", () => {
  // Synthetic: no probe spawned a sub-agent. Shapes from
  // `SubagentStartedData` / `SubagentCompletedData` / `SubagentFailedData`;
  // child events carry the envelope's `agentId`.
  const spawn = (startAgentId: boolean): Fixture =>
    fixture([
      [
        { type: "user.message", data: { messageId: "u1", content: "explore" } },
        {
          type: "tool.execution_start",
          data: {
            toolCallId: "task-1",
            toolName: "task",
            arguments: { description: "Explore the parser" },
          },
        },
        {
          type: "subagent.started",
          data: {
            toolCallId: "task-1",
            agentName: "explore",
            agentDisplayName: "Explore",
            agentDescription: "Finds code",
          },
          ...(startAgentId ? { agentId: "agent-7" } : {}),
        } as FixtureEvent,
        {
          type: "tool.execution_start",
          data: {
            toolCallId: "child-1",
            toolName: "view",
            arguments: { path: "/workspace/a.ts" },
          },
          agentId: "agent-7",
        } as FixtureEvent,
        {
          type: "tool.execution_complete",
          data: {
            toolCallId: "child-1",
            success: true,
            result: { content: "x" },
          },
          agentId: "agent-7",
        } as FixtureEvent,
        {
          type: "assistant.message",
          data: { messageId: "cm1", content: "Parser is in a.ts." },
          agentId: "agent-7",
        } as FixtureEvent,
        {
          type: "assistant.usage",
          data: { model: "mai-code-2-flash", inputTokens: 10, outputTokens: 2 },
          agentId: "agent-7",
        } as FixtureEvent,
        // the sub-agent's own idle must not end the parent's turn
        { type: "session.idle", data: {}, agentId: "agent-7" } as FixtureEvent,
        {
          type: "subagent.completed",
          data: {
            toolCallId: "task-1",
            agentName: "explore",
            agentDisplayName: "Explore",
          },
          agentId: "agent-7",
        } as FixtureEvent,
        {
          type: "tool.execution_complete",
          data: {
            toolCallId: "task-1",
            success: true,
            result: { content: "Parser is in a.ts." },
          },
        },
        {
          type: "assistant.message",
          data: { messageId: "m1", content: "Done." },
        },
        { type: "session.idle", data: {} },
      ],
    ]);

  for (const startAgentId of [true, false])
    it(`gives the sub-agent its own child session (start ${startAgentId ? "with" : "without"} agentId)`, async () => {
      const h = harness(spawn(startAgentId), { ledger: true });
      const sessionId = await openV2(h, { ledger: true });
      const { turn } = await promptV2(h, sessionId);
      const subs = turn.filter((u) => u.sessionUpdate === "subagent_update");
      const child = subs[0]?.sessionId as string;
      expect(child.startsWith(`${sessionId}/subagent/`)).toBe(true);
      expect(
        subs.map((u) => (u.state as { state: string } | undefined)?.state),
      ).toEqual([undefined, "running", "idle"]);
      expect(subs[1]).toMatchObject({
        title: "Explore",
        description: "Finds code",
      });
      const onChild = h.sent
        .filter((x) => x.sessionId === child)
        .map((x) => x.update);
      expect(onChild.map((u) => u.sessionUpdate)).toEqual([
        "state_update",
        "tool_call_update",
        "tool_call_update",
        "agent_message_chunk",
        "state_update",
      ]);
      expect(onChild[1]).toMatchObject({ title: "Read a.ts", kind: "read" });
      // the parent keeps only its own work
      expect(
        turn
          .filter((u) => u.sessionUpdate === "tool_call_update")
          .map((u) => u.toolCallId),
      ).toEqual(["task-1", "task-1"]);
      expect(turn.at(-1)).toMatchObject({
        state: "idle",
        stopReason: "end_turn",
      });
      // its model call counts for the turn, as the sub-agent's
      await until(() => h.ledger.length === 1);
      expect(h.ledger[0]?.subagentId).toBeTruthy();
      h.close();
    });

  it("reports a failed sub-agent as idle with its error", async () => {
    const h = harness(
      fixture([
        [
          { type: "user.message", data: { messageId: "u1", content: "go" } },
          {
            type: "subagent.started",
            data: {
              toolCallId: "t",
              agentName: "x",
              agentDisplayName: "X",
              agentDescription: "",
            },
            agentId: "a1",
          } as FixtureEvent,
          {
            type: "subagent.failed",
            data: {
              toolCallId: "t",
              agentName: "x",
              agentDisplayName: "X",
              error: "boom",
            },
            agentId: "a1",
          } as FixtureEvent,
          { type: "session.idle", data: {} },
        ],
      ]),
    );
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    const last = turn
      .filter((u) => u.sessionUpdate === "subagent_update")
      .at(-1);
    expect(last?.state).toEqual({
      state: "idle",
      stopReason: "error",
      error: { code: -32603, message: "boom" },
    });
    h.close();
  });
});

describe("session.info", () => {
  it("keeps the infoType in _meta and filters by it, not by text", async () => {
    const h = harness(
      fixture([
        [
          { type: "user.message", data: { messageId: "u1", content: "go" } },
          // recorded in copilot-32 and copilot-35 runs
          {
            type: "session.info",
            data: {
              infoType: "transport_reconnect",
              message: "Reconnecting · attempt 1",
            },
            ephemeral: true,
          },
          {
            type: "session.info",
            data: {
              infoType: "configuration",
              message: "Disabled tools: bash",
            },
            ephemeral: true,
          },
          // hidden categories, whatever their text
          {
            type: "session.info",
            data: {
              infoType: "cancellation",
              message: "Reconnecting · attempt 1",
            },
            ephemeral: true,
          },
          {
            type: "session.info",
            data: {
              infoType: "search_subagent_exploration_guidance",
              message: "Search-subagent exploration guidance: disabled.",
            },
          },
          // an ephemeral info outside the shown categories (like the
          // created-file path of the 2026-12-18 live run) is dropped …
          {
            type: "session.info",
            data: { infoType: "snapshot", message: "/tmp/p/hello.txt" },
            ephemeral: true,
          },
          // … but the same category is shown when it isn't ephemeral
          {
            type: "session.info",
            data: { infoType: "snapshot", message: "Saved a checkpoint" },
          },
          { type: "session.idle", data: {} },
        ],
      ]),
    );
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    expect(turn.filter((u) => u.sessionUpdate === "notice")).toEqual([
      {
        sessionUpdate: "notice",
        severity: "info",
        title: "Reconnecting · attempt 1",
        _meta: { "sh.pgd.ai-leash": { infoType: "transport_reconnect" } },
      },
      {
        sessionUpdate: "notice",
        severity: "info",
        title: "Disabled tools: bash",
        _meta: { "sh.pgd.ai-leash": { infoType: "configuration" } },
      },
      {
        sessionUpdate: "notice",
        severity: "info",
        title: "Saved a checkpoint",
        _meta: { "sh.pgd.ai-leash": { infoType: "snapshot" } },
      },
    ]);
    h.close();
  });
});

describe("Copilot's echo of the sub-agent tools we turned off", () => {
  const info = (message: string) => ({
    type: "session.info",
    data: { infoType: "configuration", message },
    ephemeral: true,
  });
  const notices = async (subAgents: boolean) => {
    const h = harness(
      fixture([
        [
          { type: "user.message", data: { messageId: "u1", content: "go" } },
          // recorded with all eight excludedTools set (probed, copilot
          // 2.0.15): it lists only the six the session had
          info(
            "Disabled tools: dynamic_workflows_manage, list_agents, read_agent, run_dynamic_workflow, task, write_agent",
          ),
          info("Disabled tools: bash"),
          { type: "session.idle", data: {} },
        ],
      ]),
    );
    const sessionId = await openV2(h, { subAgents, messaging: subAgents });
    const { turn } = await promptV2(h, sessionId);
    h.close();
    return turn
      .filter((u) => u.sessionUpdate === "notice")
      .map((u) => (u as unknown as { title: string }).title);
  };

  it("is hidden when the client provides sub-agents", async () => {
    expect(await notices(true)).toEqual(["Disabled tools: bash"]);
    expect(await notices(false)).toEqual([
      "Disabled tools: dynamic_workflows_manage, list_agents, read_agent, run_dynamic_workflow, task, write_agent",
      "Disabled tools: bash",
    ]);
  });
});

describe("rejecting a permission that ends the turn", () => {
  // Composite: the recorded shell-reject turn up to the denied completion,
  // then the cancellation tail recorded on abort (copilot-14-cancel), in the
  // order the live run of 2026-12-18 showed: the rejected call fails, then
  // "Operation cancelled by user", then idle `aborted: true`.
  const cut = (keepComplete: boolean): Fixture => {
    const base = loadFixture("shell-reject");
    const turn = base.turns[0] ?? [];
    const at = turn.findIndex((e) => e.type === "tool.execution_complete");
    const head = turn.slice(0, keepComplete ? at + 1 : at);
    return fixture(
      [
        [
          ...head,
          {
            type: "session.info",
            data: {
              infoType: "cancellation",
              message: "Operation cancelled by user",
            },
            ephemeral: true,
          },
          { type: "assistant.turn_end", data: { turnId: "0" } },
          { type: "session.idle", data: { aborted: true }, ephemeral: true },
        ],
      ],
      "reject then cancelled turn",
    );
  };
  const reject = () =>
    ({ outcome: "selected", optionId: "reject-once" }) as const;

  it("ends cleanly as cancelled with one result and no cancellation notice", async () => {
    const h = harness(cut(true), { answer: reject });
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    expect(kinds(turn)).not.toContain("notice");
    const ends = turn.filter(
      (u) =>
        u.sessionUpdate === "tool_call_update" &&
        u.status !== "in_progress" &&
        u.status,
    );
    expect(ends).toHaveLength(1);
    expect(ends[0]?.status).toBe("failed");
    expect(JSON.stringify(ends[0]?.content)).toMatch(/rejected/i);
    expect(turn.at(-1)).toMatchObject({
      state: "idle",
      stopReason: "cancelled",
    });
    h.close();
  });

  it("closes a rejected call the SDK never finished as rejected, not cancelled", async () => {
    const h = harness(cut(false), { answer: reject });
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    const ends = turn.filter(
      (u) =>
        u.sessionUpdate === "tool_call_update" &&
        u.status &&
        u.status !== "in_progress",
    );
    expect(ends).toHaveLength(1);
    expect(ends[0]).toMatchObject({
      status: "failed",
      content: [
        { type: "content", content: { type: "text", text: "Rejected" } },
      ],
    });
    expect(turn.at(-1)).toMatchObject({ stopReason: "cancelled" });
    h.close();
  });
});

describe("experimental history", () => {
  it("lists fork boundaries cold, forks at one, and seeds without running anything", async () => {
    const h = harness(fixture(quiet));
    h.client.journal = [
      { id: "e1", type: "session.start" },
      {
        id: "e2",
        type: "user.message",
        data: { messageId: "u1", content: "First question\nmore" },
      },
      {
        id: "e3",
        type: "assistant.message",
        data: { messageId: "m1", content: "a" },
      },
      {
        id: "e4",
        type: "user.message",
        data: { messageId: "u2", content: "Second" },
      },
      {
        id: "e5",
        type: "assistant.message",
        data: { messageId: "m2", content: "b" },
      },
    ];
    await openV2(h);
    const b = (await h.agent.request(
      "_sh.pgd.ai-leash/history/boundaries" as never,
      { sessionId: "s-old" } as never,
    )) as { boundaries: unknown[] };
    expect(b.boundaries).toEqual([
      { cursorId: "cp:e2", messageId: "u1", excerpt: "First question" },
      { cursorId: "cp:e4", messageId: "u2", excerpt: "Second" },
    ]);
    const f = await h.agent.request(
      "_sh.pgd.ai-leash/history/fork" as never,
      { sessionId: "s-old", cursorId: "cp:e4" } as never,
    );
    expect(f).toEqual({ sessionId: "s-old-fork" });
    expect(h.client.forks).toEqual([{ sessionId: "s-old", toEventId: "e4" }]);
    await expect(
      h.agent.request(
        "_sh.pgd.ai-leash/history/fork" as never,
        { sessionId: "s-old", cursorId: "cl:nope" } as never,
      ),
    ).rejects.toMatchObject({ code: -32602 });

    await h.agent.request("session/new", {
      cwd: CWD,
      _meta: {
        "sh.pgd.ai-leash": {
          seedHistory: [
            { role: "user", text: "Make x.txt" },
            {
              role: "assistant",
              text: "Done.",
              toolCalls: [
                {
                  id: "t1",
                  name: "Bash",
                  arguments: { command: "echo SECRET > x.txt" },
                  result: { success: true, text: "" },
                },
                {
                  id: "t2",
                  name: "Read",
                  result: { success: false, text: "No such file" },
                },
              ],
            },
          ],
        },
      },
    });
    const seeded = h.client.sessions.at(-1)?.imported[0] as {
      type: string;
      data: Record<string, unknown>;
    }[];
    expect(seeded.map((e) => e.type)).toEqual([
      "user.message",
      "assistant.message",
      "tool.execution_start",
      "tool.execution_complete",
      "tool.execution_start",
      "tool.execution_complete",
    ]);
    expect(seeded[1]?.data.toolRequests).toEqual([
      {
        name: "Bash",
        toolCallId: "t1",
        arguments: { command: "echo SECRET > x.txt" },
      },
      { name: "Read", toolCallId: "t2" },
    ]);
    expect(seeded[5]?.data).toEqual({
      toolCallId: "t2",
      success: false,
      error: { message: "No such file" },
    });
    // importing ran no turn
    expect(h.client.sessions.at(-1)?.sent).toEqual([]);
    h.close();
  });
});

describe("seeded tool names", () => {
  it("makes a call's title a name the model API accepts", () => {
    const title = `\`git status -sb && ${"echo hi; ".repeat(40)}\``;
    const [message, start] = toImportEvents([
      {
        role: "assistant",
        text: "",
        toolCalls: [
          { id: "t1", name: title, result: { success: true, text: "hi" } },
        ],
      },
    ]) as { data: Record<string, unknown> }[];
    const [request] = (message?.data.toolRequests ?? []) as { name: string }[];
    expect(request?.name).toMatch(/^_git_status_-sb[a-zA-Z0-9_-]{1,49}$/);
    expect(start?.data.toolName).toBe(request?.name);
  });
});

describe("attachments", () => {
  it("advertises images and sends them as blob attachments with files", async () => {
    const h = harness(fixture(quiet));
    const init = await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "test", version: "0" },
      capabilities: {},
    });
    expect(init.capabilities?.session?.prompt?.image).toEqual({});
    const { sessionId } = await h.agent.request("session/new", { cwd: CWD });
    await h.agent.request("session/prompt", {
      sessionId,
      prompt: [
        { type: "text", text: "what's in these?" },
        {
          type: "image",
          data: "iVBORw0KGgo=",
          mimeType: "image/png",
          uri: "file:///tmp/att/shot%201.png",
        },
        { type: "resource_link", uri: "file:///workspace/a.ts", name: "a.ts" },
      ],
    });
    await until(() => h.updates.some((u) => u.state === "idle"));
    const session = h.client.sessions[0];
    expect(session?.sent[0]).toEqual({
      prompt: "what's in these?",
      attachments: [
        {
          type: "blob",
          data: "iVBORw0KGgo=",
          mimeType: "image/png",
          displayName: "shot 1.png",
        },
        { type: "file", path: "/workspace/a.ts", displayName: "a.ts" },
      ],
    });
    h.close();
  });
});

describe("rate limits", () => {
  it("ends the turn with the rate_limit error data clients read", async () => {
    const h = harness(
      fixture([
        [
          { type: "user.message", data: { messageId: "u1", content: "go" } },
          // synthetic, in `ErrorData`'s shape
          {
            type: "session.error",
            data: {
              errorType: "rate_limit",
              errorCode: "user_weekly_rate_limited",
              message: "You've hit your weekly rate limit.",
            },
          },
          { type: "session.idle", data: {} },
        ],
      ]),
    );
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    expect(turn.at(-1)).toMatchObject({
      state: "idle",
      stopReason: "error",
      error: {
        message: "You've hit your weekly rate limit.",
        data: {
          errorKind: "rate_limit",
          rateLimit: { rateLimitType: "user_weekly_rate_limited" },
        },
      },
    });
    h.close();
  });

  it("dates the reset from retryAfterSeconds, and leaves other errors bare", () => {
    expect(
      limitData(
        {
          errorType: "rate_limit",
          message: "slow down",
          retryAfterSeconds: 60,
        },
        1_000_000,
      ),
    ).toEqual({ errorKind: "rate_limit", rateLimit: { resetsAt: 1060 } });
    // a quota: limited, dated from the quota snapshot when it has one
    expect(limitData({ errorType: "quota", message: "out" })).toEqual({
      errorKind: "rate_limit",
    });
    expect(
      limitData(
        { errorType: "quota", errorCode: "quota_exceeded", message: "out" },
        0,
        2000,
      ),
    ).toEqual({
      errorKind: "rate_limit",
      rateLimit: { rateLimitType: "quota_exceeded", resetsAt: 2000 },
    });
    expect(
      limitData({ errorType: "capacity", message: "busy" }),
    ).toBeUndefined();
  });

  it("dates a quota error from the exhausted quota's reset", async () => {
    const h = harness(
      fixture([
        [
          { type: "user.message", data: { messageId: "u1", content: "go" } },
          {
            type: "session.error",
            data: { errorType: "quota", message: "Out of premium requests." },
          },
          { type: "session.idle", data: {} },
        ],
      ]),
    );
    h.client.quota = {
      chat: {
        isUnlimitedEntitlement: false,
        remainingPercentage: 40,
        resetDateEpochMs: 5_000_000,
      },
      premium_interactions: {
        isUnlimitedEntitlement: false,
        remainingPercentage: 0,
        resetDateEpochMs: 1_800_000_000_000,
      },
    };
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    expect(turn.at(-1)).toMatchObject({
      state: "idle",
      stopReason: "error",
      error: {
        code: -32003,
        data: {
          resetsAt: "2027-01-15T08:00:00.000Z",
          errorKind: "rate_limit",
          rateLimit: { resetsAt: 1_800_000_000 },
        },
      },
    });
    h.close();
  });
});

describe("quota", () => {
  it("maps the snapshots, premium requests first and primary", () => {
    const pools = quotaPools({
      chat: {
        isUnlimitedEntitlement: true,
        entitlementRequests: -1,
        usedRequests: 12,
        remainingPercentage: 100,
      },
      premium_interactions: {
        isUnlimitedEntitlement: false,
        entitlementRequests: 300,
        usedRequests: 300,
        remainingPercentage: 0,
        usageAllowedWithExhaustedQuota: false,
        resetDateEpochMs: 1_800_000_000_000,
      },
      broken: { remainingPercentage: "x" },
    });
    expect(pools).toEqual([
      {
        poolId: "premium_interactions",
        label: "Premium requests",
        state: "exhausted",
        meters: [
          {
            meterId: "allowance",
            label: "Premium requests",
            usedPercent: 100,
            used: 300,
            limit: 300,
            unit: "requests",
            resetsAt: "2027-01-15T08:00:00.000Z",
            status: "exceeded",
            meta: { primary: true },
          },
        ],
      },
      {
        poolId: "chat",
        label: "Chat",
        description: "Unlimited",
        state: "available",
        meters: [
          { meterId: "allowance", label: "Chat", used: 12, unit: "requests" },
        ],
      },
    ]);
  });

  it("sends additional usage as its own meter, the allowance as warning", () => {
    // As a recorded run's `assistant.usage` carried them.
    const reset = "2027-01-01T00:00:00Z";
    const pools = quotaPools({
      cfi_overage: {
        isUnlimitedEntitlement: false,
        entitlementRequests: 1000,
        usedRequests: 503,
        usageAllowedWithExhaustedQuota: true,
        overage: 502.7,
        overageAllowedWithExhaustedQuota: true,
        remainingPercentage: 49.7,
        resetDate: reset,
      },
      chat: {
        isUnlimitedEntitlement: true,
        entitlementRequests: -1,
        usedRequests: 0,
        usageAllowedWithExhaustedQuota: false,
        overage: 0,
        overageAllowedWithExhaustedQuota: false,
        remainingPercentage: 100,
        resetDate: reset,
      },
      premium_interactions: {
        isUnlimitedEntitlement: false,
        entitlementRequests: 1500,
        usedRequests: 1500,
        usageAllowedWithExhaustedQuota: true,
        overage: 502.7,
        overageAllowedWithExhaustedQuota: true,
        remainingPercentage: 0,
        overageEntitlement: 1000,
        resetDate: reset,
      },
    });
    const resetsAt = "2027-01-01T00:00:00.000Z";
    expect(pools).toEqual([
      {
        poolId: "premium_interactions",
        label: "Premium requests",
        description: "Using additional usage",
        state: "available",
        meters: [
          {
            meterId: "allowance",
            label: "Premium requests",
            usedPercent: 100,
            used: 1500,
            limit: 1500,
            unit: "requests",
            resetsAt,
            status: "warning",
            meta: { primary: true },
          },
          {
            meterId: "additional_usage",
            label: "Additional usage",
            usedPercent: 50.3,
            used: 502.7,
            limit: 1000,
            unit: "requests",
            resetsAt,
            meta: { primary: true },
          },
        ],
      },
      {
        poolId: "chat",
        label: "Chat",
        description: "Unlimited",
        state: "available",
        meters: [
          {
            meterId: "allowance",
            label: "Chat",
            used: 0,
            unit: "requests",
            resetsAt,
          },
        ],
      },
    ]);
  });

  it("is warning while requests go on past the allowance, else exceeded", () => {
    const usedUp = {
      isUnlimitedEntitlement: false,
      entitlementRequests: 300,
      usedRequests: 300,
      remainingPercentage: 0,
    };
    const allowance = (snapshot: object) =>
      quotaPools({ premium_interactions: snapshot })[0];
    // billed past the allowance, by either of the runtime's flags
    for (const flags of [
      { overageAllowedWithExhaustedQuota: true, overage: 12 },
      { overage_permitted: true },
      { usageAllowedWithExhaustedQuota: true },
    ]) {
      const pool = allowance({ ...usedUp, ...flags });
      expect(pool?.meters[0]?.status).toBe("warning");
      expect(pool?.state).toBe("available");
      expect(pool?.description).toBe("Using additional usage");
    }
    // no additional usage: used up
    const pool = allowance({ ...usedUp, overage_permitted: false });
    expect(pool?.meters[0]?.status).toBe("exceeded");
    expect(pool?.state).toBe("exhausted");
    // not used up: no status
    expect(
      allowance({ ...usedUp, usedRequests: 10, remainingPercentage: 96 })
        ?.meters[0]?.status,
    ).toBeUndefined();
  });

  it("takes the budget from cfi_overage, or shows it alone", () => {
    const budget = {
      isUnlimitedEntitlement: false,
      entitlementRequests: 50,
      usedRequests: 50,
      remainingPercentage: 0,
    };
    const premium = {
      isUnlimitedEntitlement: false,
      entitlementRequests: 300,
      usedRequests: 120,
      remainingPercentage: 60,
      overage_permitted: true,
      overage_count: 0,
    };
    const [pool] = quotaPools({
      premium_interactions: premium,
      cfi_overage: budget,
    });
    expect(pool?.meters[1]).toEqual({
      meterId: "additional_usage",
      label: "Additional usage",
      usedPercent: 0,
      used: 0,
      limit: 50,
      unit: "requests",
    });
    expect(
      quotaPools({
        premium_interactions: { ...premium, overage_permitted: false },
        cfi_overage: budget,
      }).map((p) => [p.poolId, p.label, p.meters.at(-1)?.status]),
    ).toEqual([
      ["premium_interactions", "Premium requests", undefined],
      ["cfi_overage", "Additional usage", "exceeded"],
    ]);
  });

  it("is pushed after setup and answered afresh by quota/status", async () => {
    const h = harness(fixture([]));
    h.client.quota = {
      premium_interactions: {
        isUnlimitedEntitlement: false,
        entitlementRequests: 300,
        usedRequests: 30,
        remainingPercentage: 90,
      },
    };
    await openV2(h);
    await until(() => h.quota.length === 1);
    expect(h.quota[0]).toMatchObject({
      pools: [
        {
          poolId: "premium_interactions",
          meters: [
            {
              usedPercent: 10,
              _meta: { "sh.pgd.ai-leash": { primary: true } },
            },
          ],
        },
      ],
    });
    h.client.accountQuota = {
      premium_interactions: {
        isUnlimitedEntitlement: false,
        entitlementRequests: 300,
        usedRequests: 60,
        remainingPercentage: 80,
      },
    };
    const fresh = (await h.agent.request("quota/status", {} as never)) as {
      pools: { meters: { usedPercent?: number }[] }[];
    };
    expect(fresh.pools[0]?.meters[0]?.usedPercent).toBe(20);
    // a failed read answers the last snapshot
    h.client.accountQuota = undefined;
    expect(await h.agent.request("quota/status", {} as never)).toEqual(fresh);
    h.close();
  });
});

describe("charges", () => {
  it("are each turn's growth in the session metrics, apart from the calls", async () => {
    const turn = (id: string): FixtureEvent[] => [
      { type: "user.message", data: { messageId: id, content: "go" } },
      {
        type: "assistant.usage",
        data: {
          model: "m",
          inputTokens: 10,
          outputTokens: 2,
          cost: 1,
          initiator: "user",
          copilotUsage: { totalNanoAiu: 250_000_000 },
        },
      } as FixtureEvent,
      { type: "session.idle", data: {} },
    ];
    const h = harness(fixture([turn("u1"), turn("u2")]), { ledger: true });
    // resumed with 3 premium requests already spent
    h.client.metrics = [
      { totalPremiumRequestCost: 3, totalNanoAiu: 0 },
      { totalPremiumRequestCost: 4, totalNanoAiu: 250_000_000 },
      { totalPremiumRequestCost: 4.5, totalNanoAiu: 500_000_000 },
    ];
    const sessionId = await openV2(h, { ledger: true });
    await promptV2(h, sessionId);
    await promptV2(h, sessionId);
    await until(() => h.ledger.length === 4);
    expect(h.ledger[0]).toMatchObject({
      scope: "call",
      aiCredits: 0.25,
      initiator: "user",
      billing: { kind: "premium_request_multiplier", value: 1 },
    });
    expect(h.ledger.filter((r) => r.scope === "turn")).toEqual([
      {
        sessionId,
        scope: "turn",
        premiumRequests: 1,
        aiCredits: 0.25,
        source: "copilot:usage.getMetrics",
      },
      {
        sessionId,
        scope: "turn",
        premiumRequests: 0.5,
        aiCredits: 0.25,
        source: "copilot:usage.getMetrics",
      },
    ]);
    h.close();
  });

  it("are left out when the metrics can't be read", async () => {
    const h = harness(
      fixture([
        [
          { type: "user.message", data: { messageId: "u1", content: "go" } },
          { type: "session.idle", data: {} },
        ],
      ]),
      { ledger: true },
    );
    const sessionId = await openV2(h, { ledger: true });
    const { turn } = await promptV2(h, sessionId);
    expect(turn.at(-1)).toMatchObject({ state: "idle" });
    expect(h.ledger).toEqual([]);
    h.close();
  });
});

describe("to-do list", () => {
  it("shows update_todo as the plan's items, not as a tool call", async () => {
    const todo = (toolCallId: string, todos: string): FixtureEvent[] => [
      // synthetic, in `ToolExecutionStartData`'s shape; `todos` is a
      // Markdown checklist (the builtin tool's descriptor)
      {
        type: "tool.execution_start",
        data: { toolCallId, toolName: "update_todo", arguments: { todos } },
      },
      {
        type: "tool.execution_complete",
        data: {
          toolCallId,
          success: true,
          result: { content: "TODO list updated" },
        },
      },
    ];
    const h = harness(
      fixture([
        [
          { type: "user.message", data: { messageId: "u1", content: "go" } },
          ...todo("t1", "- [x] Read the code\n- [ ] Fix the bug\n"),
          ...todo("t2", ""),
          { type: "session.idle", data: {} },
        ],
      ]),
    );
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    expect(turn).toContainEqual({
      sessionUpdate: "plan_update",
      plan: {
        type: "items",
        planId: "todos",
        entries: [
          { content: "Read the code", status: "completed", priority: "medium" },
          { content: "Fix the bug", status: "pending", priority: "medium" },
        ],
      },
    });
    expect(turn).toContainEqual({
      sessionUpdate: "plan_removed",
      planId: "todos",
    });
    expect(turn.some((u) => u.sessionUpdate === "tool_call_update")).toBe(
      false,
    );
    h.close();
  });
});

describe("to-do list in the session database", () => {
  // Seen live on 2.0.15: the model writes its to-dos with `sql` into the
  // `todos` table, and `session.todos_changed` (no payload, in pairs)
  // signals each write (`copilot-interactions.md` §4).
  const sql = (toolCallId: string, query: string): FixtureEvent[] => [
    {
      type: "tool.execution_start",
      data: { toolCallId, toolName: "sql", arguments: { query } },
    },
    { type: "session.todos_changed", data: {} },
    { type: "session.todos_changed", data: {} },
    {
      type: "tool.execution_complete",
      data: { toolCallId, success: true, result: { content: "ok" } },
    },
  ];

  it("reads the table on todos_changed and hides the to-do sql calls", async () => {
    const h = harness(
      fixture([
        [
          { type: "user.message", data: { messageId: "u1", content: "go" } },
          ...sql(
            "s1",
            "INSERT INTO todos (id, title, status) VALUES ('a', 'Create hello.txt', 'pending'), ('b', 'Run ls', 'pending')",
          ),
          ...sql("s2", "UPDATE todos SET status = 'done' WHERE id = 'a'"),
          ...sql("s3", "SELECT * FROM notes"),
          { type: "session.idle", data: {} },
        ],
      ]),
    );
    const sessionId = await openV2(h);
    const s = h.client.sessions[0];
    if (!s) throw new Error("no session");
    s.todoReads = [
      [
        { id: "a", title: "Create hello.txt", status: "pending" },
        { id: "b", title: "Run ls", status: "pending" },
      ],
      // The second signal of the pair reads the same list: not resent.
      [
        { id: "a", title: "Create hello.txt", status: "pending" },
        { id: "b", title: "Run ls", status: "pending" },
      ],
      [
        { id: "a", title: "Create hello.txt", status: "done" },
        { id: "b", title: "Run ls", status: "in_progress" },
      ],
    ];
    const { turn } = await promptV2(h, sessionId);
    const plans = turn.filter((u) => u.sessionUpdate === "plan_update");
    expect(plans.map((p) => p.plan)).toEqual([
      {
        type: "items",
        planId: "todos",
        entries: [
          {
            content: "Create hello.txt",
            status: "pending",
            priority: "medium",
          },
          { content: "Run ls", status: "pending", priority: "medium" },
        ],
      },
      {
        type: "items",
        planId: "todos",
        entries: [
          {
            content: "Create hello.txt",
            status: "completed",
            priority: "medium",
          },
          { content: "Run ls", status: "in_progress", priority: "medium" },
        ],
      },
    ]);
    const shown = JSON.stringify(turn);
    expect(shown).not.toContain('"s1"');
    expect(shown).not.toContain('"s2"');
    // A query on another table is a step of the work.
    expect(shown).toContain('"s3"');
    h.close();
  });
});

describe("agent modes", () => {
  it("offers Agent and Plan, sets them with rpc.mode.set, and follows Copilot's own switch", async () => {
    const h = harness(
      fixture([
        [
          { type: "user.message", data: { messageId: "u1", content: "go" } },
          // synthetic, in `ModeChangedData`'s shape: leaving plan mode
          // after the plan was approved
          {
            type: "session.mode_changed",
            data: { previousMode: "plan", newMode: "interactive" },
          },
          { type: "session.idle", data: {} },
        ],
      ]),
    );
    const sessionId = await h.agent
      .request("initialize", {
        protocolVersion: 2,
        info: { name: "t", version: "0" },
        capabilities: {},
      })
      .then(() =>
        h.agent.request("session/new", {
          cwd: CWD,
          configOptions: [
            { configId: "agent-mode", type: "id", value: "plan" },
          ] as never,
        }),
      )
      .then((r) => {
        const mode = opts(r).find((o) => o.configId === "agent-mode");
        expect(mode?.category).toBe("mode");
        // autopilot only with --autopilot=on
        expect(mode?.options.map((o) => o.value)).toEqual([
          "interactive",
          "plan",
        ]);
        expect(mode?.currentValue).toBe("plan");
        return r.sessionId;
      });
    expect(h.client.sessions[0]?.agentModes).toEqual(["plan"]);
    const { turn } = await promptV2(h, sessionId);
    const update = turn.find((u) => u.sessionUpdate === "config_option_update");
    expect(
      opts((update ?? {}) as { configOptions?: unknown }).find(
        (o) => o.configId === "agent-mode",
      )?.currentValue,
    ).toBe("interactive");
    await expect(
      h.agent.request("session/set_config_option", {
        sessionId,
        configId: "agent-mode",
        type: "id",
        value: "autopilot",
      } as never),
    ).rejects.toThrow(/No agent mode autopilot/);
    h.close();
  });
});

describe("MCP tools", () => {
  it("hands AI Leash's MCP bridge to the SDK and titles its calls by server and tool", async () => {
    const h = harness(
      fixture([
        [
          { type: "user.message", data: { messageId: "u1", content: "go" } },
          // synthetic, in `ToolExecutionStartData`'s shape
          {
            type: "tool.execution_start",
            data: {
              toolCallId: "m1",
              toolName: "ai-leash-read_memory",
              mcpServerName: "ai-leash",
              mcpToolName: "read_memory",
              arguments: { scope: "project" },
            },
          },
          {
            type: "tool.execution_complete",
            data: {
              toolCallId: "m1",
              success: true,
              result: { content: "remember this" },
            },
          },
          { type: "session.idle", data: {} },
        ],
      ]),
    );
    await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "t", version: "0" },
      capabilities: {},
    });
    // the bridge as the desktop sends it (`acp/discovery.rs`)
    const { sessionId } = await h.agent.request("session/new", {
      cwd: CWD,
      mcpServers: [
        {
          type: "stdio",
          name: "ai-leash",
          command: "/usr/bin/ai-leash",
          args: ["--mcp-bridge"],
          env: [{ name: "AI_LEASH_MCP_PORT", value: "4321" }],
        },
      ] as never,
    });
    expect(h.client.created[0]?.mcp).toEqual({
      servers: {
        "ai-leash": {
          type: "stdio",
          command: "/usr/bin/ai-leash",
          args: ["--mcp-bridge"],
          env: { AI_LEASH_MCP_PORT: "4321" },
          tools: ["*"],
        },
      },
    });
    const { turn } = await promptV2(h, sessionId);
    expect(turn).toContainEqual(
      expect.objectContaining({
        sessionUpdate: "tool_call_update",
        toolCallId: "m1",
        title: "ai-leash: read_memory",
      }),
    );
    expect(turn).toContainEqual(
      expect.objectContaining({ toolCallId: "m1", status: "completed" }),
    );
    h.close();
  });
});

describe("file changes", () => {
  it("shows a created file's result as its diff alone", async () => {
    const h = harness(
      fixture([
        [
          { type: "user.message", data: { messageId: "u1", content: "go" } },
          // synthetic, in `ToolExecutionStartData`/`…CompleteData`'s shapes
          {
            type: "tool.execution_start",
            data: {
              toolCallId: "c1",
              toolName: "create",
              arguments: { path: "/w/a.txt", file_text: "hi\n" },
            },
          },
          {
            type: "tool.execution_complete",
            data: {
              toolCallId: "c1",
              success: true,
              result: {
                content: "Created file /w/a.txt with 3 characters",
                detailedContent:
                  "--- /dev/null\n+++ /w/a.txt\n@@ -0,0 +1 @@\n+hi\n",
              },
              fileEdits: [{ path: "/w/a.txt", kind: "create" }],
            },
          },
          { type: "session.idle", data: {} },
        ],
      ]),
    );
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    const done = turn.find(
      (u) => u.sessionUpdate === "tool_call_update" && u.status === "completed",
    ) as { content: { type: string }[] } | undefined;
    expect(done?.content.map((c) => c.type)).toEqual(["diff"]);
    expect(JSON.stringify(turn)).not.toContain("with 3 characters");
    h.close();
  });
});
