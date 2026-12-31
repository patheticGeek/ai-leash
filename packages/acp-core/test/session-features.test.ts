import { describe, expect, it } from "vitest";
import type { Script } from "./fake-engine.js";
import { FakeEngine } from "./fake-engine.js";
import { connectV1, connectV2, until } from "./harness.js";

/**
 * The Wave 6 surface of acp-core, against a fake engine: engine config
 * options, `session/list`, `session/options`, the config preview,
 * elicitation, plans, compaction, notices' `_meta`, sub-agents as child
 * sessions and the experimental history methods.
 */

const CWD = "/workspace";
const idle = (seen: { updates: { update: Record<string, unknown> }[] }) =>
  seen.updates.some((u) => u.update.state === "idle");

const quiet: Script = async (host) => {
  host.emit({ type: "user_message", messageId: "u1" });
  return { stopReason: "end_turn" };
};

describe("engine config options", () => {
  it("lists them after the permission level and applies initial picks", async () => {
    const engine = new FakeEngine([quiet], ["m1", "m2"]);
    const c = connectV2(engine);
    await c.init();
    const res = await c.agent.request("session/new", {
      cwd: CWD,
      configOptions: [
        { configId: "permission-level", type: "id", value: "full-access" },
        { configId: "model", type: "id", value: "m2" },
      ] as never,
    });
    const opts = res.configOptions as Record<string, unknown>[];
    expect(opts.map((o) => [o.configId, o.currentValue])).toEqual([
      ["permission-level", "full-access"],
      ["model", "m2"],
    ]);
    expect(engine.setups[0]?.configPicks).toEqual({ model: "m2" });
    // per-choice meta rides under our namespace
    const choices = opts[1]?.options as Record<string, unknown>[];
    expect(choices[0]?._meta).toEqual({
      "sh.pgd.ai-leash": { efforts: ["low", "high"] },
    });
    c.close();
  });

  it("rejects a pick the engine can't apply as invalid params", async () => {
    const c = connectV2(new FakeEngine([quiet], ["m1"]));
    await c.init();
    await expect(
      c.agent.request("session/new", {
        cwd: CWD,
        configOptions: [
          { configId: "model", type: "id", value: "nope" },
        ] as never,
      }),
    ).rejects.toMatchObject({ code: -32603, data: undefined });
    c.close();
  });

  it("sets an engine option and returns the full snapshot", async () => {
    const engine = new FakeEngine([quiet], ["m1", "m2"]);
    const c = connectV2(engine);
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    const res = await c.agent.request("session/set_config_option", {
      sessionId,
      configId: "model",
      type: "id",
      value: "m2",
    } as never);
    expect(
      (res.configOptions as Record<string, unknown>[]).map(
        (o) => o.currentValue,
      ),
    ).toEqual(["ask-first", "m2"]);
    await expect(
      c.agent.request("session/set_config_option", {
        sessionId,
        configId: "model",
        type: "id",
        value: "bogus",
      } as never),
    ).rejects.toMatchObject({ code: -32602 });
    await expect(
      c.agent.request("session/set_config_option", {
        sessionId,
        configId: "nothing",
        type: "id",
        value: "x",
      } as never),
    ).rejects.toMatchObject({ code: -32602 });
    c.close();
  });

  it("sends a full config_option_update when the engine says so", async () => {
    const engine = new FakeEngine([quiet], ["m1", "m2"]);
    const c = connectV2(engine);
    await c.init();
    await c.agent.request("session/new", { cwd: CWD });
    engine.model = "m2";
    engine.changed[0]?.();
    await until(() =>
      c.seen.updates.some(
        (u) => u.update.sessionUpdate === "config_option_update",
      ),
    );
    const u = c.seen.updates.find(
      (x) => x.update.sessionUpdate === "config_option_update",
    );
    expect(
      ((u?.update.configOptions ?? []) as Record<string, unknown>[]).map(
        (o) => o.currentValue,
      ),
    ).toEqual(["ask-first", "m2"]);
    c.close();
  });
});

describe("session/options and the config preview", () => {
  it("advertises session/options only when the engine has it", async () => {
    const without = connectV2(new FakeEngine([quiet]));
    const a = await without.init();
    expect(a.capabilities?.session?.options).toBeUndefined();
    without.close();

    const engine = new FakeEngine([quiet], ["m1"]);
    Object.assign(engine, {
      sessionOptions: async () => [],
      previewConfig: async () => ({
        options: [],
        availability: {},
        rejected: [],
      }),
    });
    const c = connectV2(engine);
    const b = await c.init();
    expect(b.capabilities?.session?.options).toEqual({});
    expect(
      (b.capabilities?._meta?.["sh.pgd.ai-leash"] as { methods?: string[] })
        ?.methods,
    ).toEqual(["_sh.pgd.ai-leash/config/preview"]);
    c.close();
  });

  it("answers session/options without creating a session", async () => {
    const engine = new FakeEngine([quiet], ["m1", "m2"]);
    Object.assign(engine, {
      sessionOptions: async (cwd: string) => {
        expect(cwd).toBe(CWD);
        return [
          {
            id: "model",
            name: "Model",
            category: "model",
            currentValue: "m1",
            options: [{ value: "m1", name: "M1" }],
          },
        ];
      },
    });
    const c = connectV2(engine);
    await c.init();
    const res = await c.agent.request("session/options", { cwd: CWD });
    expect(
      (res.configOptions as Record<string, unknown>[]).map((o) => o.configId),
    ).toEqual(["permission-level", "model"]);
    expect(engine.setups).toHaveLength(0);
    c.close();
  });

  it("previews picks, with unavailable and unknown kept apart", async () => {
    const engine = new FakeEngine([quiet]);
    const seenPicks: Record<string, string>[] = [];
    Object.assign(engine, {
      previewConfig: async (_cwd: string, picks: Record<string, string>) => {
        seenPicks.push(picks);
        return {
          options: [],
          availability: { model: "available", effort: "unknown" },
          rejected: [{ id: "effort", value: "max", reason: "unknown" }],
        };
      },
    });
    const c = connectV2(engine);
    await c.init();
    const res = (await c.agent.request(
      "_sh.pgd.ai-leash/config/preview" as never,
      {
        cwd: CWD,
        configOptions: [
          { configId: "permission-level", value: "auto-review" },
          { configId: "model", value: "auto" },
        ],
      } as never,
    )) as Record<string, unknown>;
    expect(seenPicks).toEqual([{ model: "auto" }]);
    expect(res.availability).toEqual({
      "permission-level": "available",
      model: "available",
      effort: "unknown",
    });
    expect(
      (res.configOptions as Record<string, unknown>[])[0]?.currentValue,
    ).toBe("auto-review");
    expect(engine.setups).toHaveLength(0);
    c.close();
  });
});

describe("session/list", () => {
  it("lists the engine's sessions, filtered by cwd, on v2 and v1", async () => {
    const engine = new FakeEngine([quiet]);
    engine.listed = [
      {
        sessionId: "a",
        cwd: CWD,
        title: "First",
        updatedAt: "2026-12-18T00:00:00Z",
      },
      { sessionId: "b", cwd: "/elsewhere" },
    ];
    const c = connectV2(engine);
    await c.init();
    const res = await c.agent.request("session/list", { cwd: CWD });
    expect(res.sessions).toEqual([
      {
        sessionId: "a",
        cwd: CWD,
        title: "First",
        updatedAt: "2026-12-18T00:00:00Z",
      },
    ]);
    c.close();

    const v1 = connectV1(engine);
    const init = await v1.init();
    expect(init.agentCapabilities?.sessionCapabilities?.list).toEqual({});
    expect(init.agentCapabilities?.sessionCapabilities?.resume).toEqual({});
    const all = await v1.agent.request("session/list", {});
    expect(all.sessions.map((s: { sessionId: string }) => s.sessionId)).toEqual(
      ["a", "b"],
    );
    v1.close();
  });
});

describe("elicitation", () => {
  const ask: Script = async (host) => {
    host.emit({ type: "user_message", messageId: "u1" });
    const a = await host.elicit({
      message: "Pick one",
      requestedSchema: {
        type: "object",
        properties: { colour: { type: "string", enum: ["red", "blue"] } },
      },
      toolCallId: "t1",
    });
    host.emit({ type: "text", messageId: "m1", text: JSON.stringify(a) });
    return { stopReason: "end_turn" };
  };

  it("asks a form-capable client with elicitation/create", async () => {
    const engine = new FakeEngine([ask]);
    const c = connectV2(engine, {
      elicit: () => ({ action: "accept", content: { colour: "blue" } }),
    });
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "go" }],
    });
    await until(() => idle(c.seen));
    expect(c.seen.elicitations).toEqual([
      {
        sessionId,
        toolCallId: "t1",
        mode: "form",
        message: "Pick one",
        requestedSchema: {
          type: "object",
          properties: { colour: { type: "string", enum: ["red", "blue"] } },
        },
      },
    ]);
    expect(engine.answers).toEqual([
      { action: "accept", content: { colour: "blue" } },
    ]);
    c.close();
  });

  it("never asks a client without form support, and dismisses", async () => {
    const engine = new FakeEngine([ask]);
    const c = connectV2(engine);
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "go" }],
    });
    await until(() => idle(c.seen));
    expect(c.seen.elicitations).toEqual([]);
    expect(engine.answers).toEqual([{ action: "cancel" }]);
    c.close();
  });
});

describe("plans, compaction, notices and sub-agents", () => {
  const busy: Script = async (host) => {
    host.emit({ type: "user_message", messageId: "u1" });
    host.emit({
      type: "notice",
      severity: "info",
      title: "Reconnecting",
      meta: { infoType: "transport_reconnect" },
    });
    host.emit({
      type: "plan",
      planId: "p1",
      markdown: "# Plan\n- a",
      approval: "pending",
    });
    host.emit({
      type: "plan",
      planId: "p2",
      entries: [
        { content: "a", status: "completed", priority: "medium" },
        { content: "b", status: "cancelled", priority: "low" },
      ],
    });
    host.emit({
      type: "compaction",
      compactionId: "c1",
      status: "completed",
      summary: "Short.",
    });
    host.emit({
      type: "subagent",
      subagentId: "x",
      title: "Explore",
      description: "Look around",
      state: "running",
    });
    host.emit({
      type: "subagent_event",
      subagentId: "x",
      event: {
        type: "tool_start",
        toolCallId: "ct1",
        title: "Read a.ts",
        kind: "read",
      },
    });
    host.emit({
      type: "subagent_event",
      subagentId: "x",
      event: { type: "text", messageId: "cm1", text: "Found it." },
    });
    host.emit({ type: "subagent", subagentId: "x", state: "idle" });
    return { stopReason: "end_turn" };
  };

  it("maps them on v2, with sub-agents as announced child sessions", async () => {
    const c = connectV2(new FakeEngine([busy]));
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "go" }],
    });
    await until(() =>
      c.seen.updates.some(
        (u) => u.sessionId === sessionId && u.update.state === "idle",
      ),
    );
    const parent = c.seen.updates
      .filter((u) => u.sessionId === sessionId)
      .map((u) => u.update);
    expect(parent).toContainEqual({
      sessionUpdate: "notice",
      severity: "info",
      title: "Reconnecting",
      _meta: { "sh.pgd.ai-leash": { infoType: "transport_reconnect" } },
    });
    expect(parent).toContainEqual({
      sessionUpdate: "plan_update",
      plan: {
        type: "markdown",
        planId: "p1",
        content: "# Plan\n- a",
        _meta: { "sh.pgd.ai-leash": { planApproval: "pending" } },
      },
    });
    expect(parent).toContainEqual({
      sessionUpdate: "compaction_update",
      compactionId: "c1",
      status: "completed",
      summary: [{ type: "text", text: "Short." }],
    });
    const child = `${sessionId}/subagent/x`;
    const subs = parent.filter((u) => u.sessionUpdate === "subagent_update");
    expect(subs).toEqual([
      {
        sessionUpdate: "subagent_update",
        sessionId: child,
        title: "Explore",
        description: "Look around",
      },
      {
        sessionUpdate: "subagent_update",
        sessionId: child,
        title: "Explore",
        description: "Look around",
        state: { state: "running" },
      },
      {
        sessionUpdate: "subagent_update",
        sessionId: child,
        state: { state: "idle", stopReason: "end_turn" },
      },
    ]);
    // the announcement comes before anything on the child's id
    const firstChild = c.seen.updates.findIndex((u) => u.sessionId === child);
    const announce = c.seen.updates.findIndex(
      (u) => u.update.sessionUpdate === "subagent_update",
    );
    expect(announce).toBeLessThan(firstChild);
    const onChild = c.seen.updates
      .filter((u) => u.sessionId === child)
      .map((u) => u.update.sessionUpdate);
    // the call it never finished is closed before it goes idle
    expect(onChild).toEqual([
      "state_update",
      "tool_call_update",
      "agent_message_chunk",
      "tool_call_update",
      "state_update",
    ]);
    c.close();
  });

  it("removes a plan: plan_removed on v2, an empty checklist on v1", async () => {
    const removing: Script = async (host) => {
      host.emit({ type: "user_message", messageId: "u1" });
      host.emit({ type: "plan_removed", planId: "todos" });
      return { stopReason: "end_turn" };
    };
    const v2c = connectV2(new FakeEngine([removing]));
    await v2c.init();
    const s2 = await v2c.agent.request("session/new", { cwd: CWD });
    await v2c.agent.request("session/prompt", {
      sessionId: s2.sessionId,
      prompt: [{ type: "text", text: "go" }],
    });
    await until(() =>
      v2c.seen.updates.some((u) => u.update.sessionUpdate === "plan_removed"),
    );
    expect(v2c.seen.updates.map((u) => u.update)).toContainEqual({
      sessionUpdate: "plan_removed",
      planId: "todos",
    });
    v2c.close();
    const v1c = connectV1(new FakeEngine([removing]));
    await v1c.init();
    const s1 = await v1c.agent.request("session/new", {
      cwd: CWD,
      mcpServers: [],
    });
    await v1c.agent.request("session/prompt", {
      sessionId: s1.sessionId,
      prompt: [{ type: "text", text: "go" }],
    });
    expect(v1c.seen.updates.map((u) => u.update)).toEqual([
      { sessionUpdate: "plan", entries: [] },
    ]);
    v1c.close();
  });

  it("keeps v1 to what it can show: checklists, no cancelled items", async () => {
    const c = connectV1(new FakeEngine([busy]));
    await c.init();
    const { sessionId } = await c.agent.request("session/new", {
      cwd: CWD,
      mcpServers: [],
    });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "go" }],
    });
    const kinds = c.seen.updates.map((u) => u.update.sessionUpdate);
    expect(kinds).toEqual(["plan"]);
    expect(c.seen.updates[0]?.update.entries).toEqual([
      { content: "a", status: "completed", priority: "medium" },
    ]);
    c.close();
  });

  it("sends v1 compactions to a client that advertised session.compaction", async () => {
    const c = connectV1(new FakeEngine([busy]), { compaction: true });
    await c.init();
    const { sessionId } = await c.agent.request("session/new", {
      cwd: CWD,
      mcpServers: [],
    });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "go" }],
    });
    expect(c.seen.updates.map((u) => u.update)).toContainEqual({
      sessionUpdate: "compaction_update",
      compactionId: "c1",
      status: "completed",
      summary: [{ type: "text", text: "Short." }],
    });
    c.close();
  });
});

describe("experimental history", () => {
  it("is advertised and served only when the engine has it", async () => {
    const engine = new FakeEngine([quiet]);
    const forks: (string | undefined)[] = [];
    Object.assign(engine, {
      history: {
        boundaries: async (id: string) => [
          { cursorId: `cp:${id}:1`, messageId: "u1", excerpt: "hi" },
        ],
        fork: async (_id: string, cursor?: string) => {
          forks.push(cursor);
          return { sessionId: "forked" };
        },
      },
    });
    const c = connectV2(engine);
    const init = await c.init();
    const ad = init.capabilities?._meta?.["sh.pgd.ai-leash"] as {
      methods: string[];
      sessionSetup: string[];
    };
    expect(ad.methods).toEqual([
      "_sh.pgd.ai-leash/history/boundaries",
      "_sh.pgd.ai-leash/history/fork",
    ]);
    expect(ad.sessionSetup).toEqual([
      "systemPromptIncludes",
      "clientProvides",
      "seedHistory",
    ]);
    const b = (await c.agent.request(
      "_sh.pgd.ai-leash/history/boundaries" as never,
      { sessionId: "s" } as never,
    )) as { boundaries: unknown[] };
    expect(b.boundaries).toHaveLength(1);
    const f = await c.agent.request(
      "_sh.pgd.ai-leash/history/fork" as never,
      { sessionId: "s", cursorId: "cp:s:1" } as never,
    );
    expect(f).toEqual({ sessionId: "forked" });
    expect(forks).toEqual(["cp:s:1"]);

    await c.agent.request("session/new", {
      cwd: CWD,
      _meta: {
        "sh.pgd.ai-leash": {
          systemPromptIncludes: ["projectInstructions"],
          clientProvides: ["subAgents", "messaging"],
          seedHistory: [
            { role: "user", text: "hi" },
            {
              role: "assistant",
              text: "done",
              toolCalls: [
                {
                  id: "t1",
                  name: "Bash",
                  arguments: { command: "ls" },
                  result: { success: true, text: "a" },
                },
              ],
            },
          ],
        },
      },
    });
    expect(engine.setups[0]).toMatchObject({
      projectInstructionsInPrompt: true,
      clientSubAgents: true,
      clientMessaging: true,
      seedHistory: [
        { role: "user", text: "hi" },
        { role: "assistant", text: "done" },
      ],
    });
    c.close();
  });

  it("takes the client's file edits only for an engine that can turn its own off", async () => {
    const setup = {
      cwd: CWD,
      _meta: { "sh.pgd.ai-leash": { clientProvides: ["fileEdits"] } },
    };
    for (const fileEdits of [true, false]) {
      const engine = Object.assign(new FakeEngine([quiet]), { fileEdits });
      const c = connectV2(engine);
      const init = await c.init();
      const ad = init.capabilities?._meta?.["sh.pgd.ai-leash"];
      if (fileEdits) expect(ad).toMatchObject({ replaces: ["fileEdits"] });
      else expect(ad).not.toHaveProperty("replaces");
      await c.agent.request("session/new", setup);
      expect(engine.setups[0]?.clientFileEdits).toBe(fileEdits || undefined);
      c.close();
    }
  });

  it("refuses to seed an engine that can't", async () => {
    const c = connectV2(new FakeEngine([quiet]));
    await c.init();
    await expect(
      c.agent.request("session/new", {
        cwd: CWD,
        _meta: {
          "sh.pgd.ai-leash": { seedHistory: [{ role: "user", text: "x" }] },
        },
      }),
    ).rejects.toMatchObject({ code: -32602 });
    await expect(
      c.agent.request(
        "_sh.pgd.ai-leash/history/boundaries" as never,
        { sessionId: "s" } as never,
      ),
    ).rejects.toMatchObject({ code: -32601 });
    c.close();
  });
});
