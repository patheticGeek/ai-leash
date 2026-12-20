import { describe, expect, it } from "vitest";
import type { Script } from "./fake-engine.js";
import { FakeEngine } from "./fake-engine.js";
import { connectV1, connectV2, kinds, until } from "./harness.js";

/**
 * The Wave 7 surface of acp-core, against a fake engine: session cost as
 * `usage_update.cost`, quota snapshots as `quota/status_update`, slash
 * commands, turn-scoped ledger records, an engine moving the permission
 * level, and the standard (unstable) `session/fork`.
 */

const CWD = "/workspace";
const idle = (seen: { updates: { update: Record<string, unknown> }[] }) =>
  seen.updates.some((u) => u.update.state === "idle");

const quiet: Script = async (host) => {
  host.emit({ type: "user_message", messageId: "u1" });
  return { stopReason: "end_turn" };
};

const pools = [
  {
    poolId: "limits",
    meters: [
      {
        meterId: "five_hour",
        usedPercent: 30,
        resetsAt: "2026-12-18T09:20:00.000Z",
        status: "ok" as const,
      },
    ],
  },
];

describe("cost", () => {
  it("goes out as v2 usage_update.cost with its estimate label", async () => {
    const engine = new FakeEngine([
      async (host) => {
        host.emit({ type: "user_message", messageId: "u1" });
        host.emit({
          type: "cost",
          amount: 0.0123,
          currency: "USD",
          meta: { estimated: true },
        });
        return { stopReason: "end_turn" };
      },
    ]);
    const c = connectV2(engine);
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "hi" }],
    });
    await until(() => idle(c.seen));
    const usage = c.seen.updates.find(
      (u) => u.update.sessionUpdate === "usage_update",
    )?.update;
    expect(usage).toEqual({
      sessionUpdate: "usage_update",
      cost: {
        amount: 0.0123,
        currency: "USD",
        _meta: { "sh.pgd.ai-leash": { estimated: true } },
      },
    });
    c.close();
  });

  it("is left out on v1, whose usage_update needs the context figures", async () => {
    const engine = new FakeEngine([
      async (host) => {
        host.emit({ type: "user_message", messageId: "u1" });
        host.emit({ type: "cost", amount: 1, currency: "USD" });
        return { stopReason: "end_turn" };
      },
    ]);
    const c = connectV1(engine);
    await c.init();
    const { sessionId } = await c.agent.request("session/new", {
      cwd: CWD,
      mcpServers: [],
    });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "hi" }],
    });
    expect(kinds(c.seen)).not.toContain("usage_update");
    c.close();
  });
});

describe("turn-scoped ledger records", () => {
  it("reach the ledger with their scope and count once in the turn totals", async () => {
    const engine = new FakeEngine([
      async (host) => {
        host.emit({ type: "user_message", messageId: "u1" });
        host.emit({
          type: "usage",
          usage: {
            model: "m",
            inputTokens: 10,
            outputTokens: 5,
            scope: "turn",
            source: "fake:result",
          },
        });
        return { stopReason: "end_turn" };
      },
    ]);
    const c = connectV2(engine, { ledger: true });
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "hi" }],
    });
    await until(() => idle(c.seen) && c.seen.ledger.length === 1);
    expect(c.seen.ledger[0]).toMatchObject({ scope: "turn", inputTokens: 10 });
    const end = c.seen.updates.find((u) => u.update.state === "idle")?.update;
    expect(end?.usage).toEqual({
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
    });
    c.close();
  });
});

describe("turn reports", () => {
  it("count per-turn records instead of the calls they cover, never both", async () => {
    const engine = new FakeEngine([
      async (host) => {
        host.emit({ type: "user_message", messageId: "u1" });
        for (const scope of ["call", "turn"] as const)
          host.emit({
            type: "usage",
            usage: {
              model: "m",
              inputTokens: 10,
              outputTokens: 5,
              scope,
              source: "fake",
            },
          });
        return { stopReason: "end_turn" };
      },
    ]);
    const c = connectV2(engine);
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "hi" }],
    });
    await until(() => idle(c.seen));
    const end = c.seen.updates.find((u) => u.update.state === "idle")?.update;
    expect(end?.usage).toMatchObject({ totalTokens: 15 });
    c.close();
  });

  it("send charges as turn records and denials in the idle state's _meta", async () => {
    const engine = new FakeEngine([
      async (host) => {
        host.emit({ type: "user_message", messageId: "u1" });
        host.emit({
          type: "charge",
          premiumRequests: 1.5,
          aiCredits: 0.2,
          source: "fake:metrics",
        });
        return { stopReason: "end_turn", report: { permissionDenials: 2 } };
      },
    ]);
    const c = connectV2(engine, { ledger: true });
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "hi" }],
    });
    await until(() => idle(c.seen) && c.seen.ledger.length === 1);
    expect(c.seen.ledger[0]).toEqual({
      sessionId,
      scope: "turn",
      premiumRequests: 1.5,
      aiCredits: 0.2,
      source: "fake:metrics",
    });
    const end = c.seen.updates.find((u) => u.update.state === "idle")?.update;
    expect(end?._meta).toEqual({
      "sh.pgd.ai-leash": { permissionDenials: 2 },
    });
    c.close();
  });

  it("send a usage limit as ACP's quota-exceeded error with an RFC 3339 reset", async () => {
    const engine = new FakeEngine([
      async (host) => {
        host.emit({ type: "user_message", messageId: "u1" });
        return {
          stopReason: "error",
          message: "Limit reached",
          data: {
            errorKind: "rate_limit",
            rateLimit: { rateLimitType: "five_hour", resetsAt: 1_800_000_000 },
          },
        };
      },
    ]);
    const c = connectV2(engine);
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "hi" }],
    });
    await until(() => idle(c.seen));
    const end = c.seen.updates.find((u) => u.update.state === "idle")?.update;
    expect(end?.error).toEqual({
      code: -32003,
      message: "Limit reached",
      data: {
        resetsAt: "2027-01-15T08:00:00.000Z",
        errorKind: "rate_limit",
        rateLimit: { rateLimitType: "five_hour", resetsAt: 1_800_000_000 },
      },
    });
    c.close();
  });
});

describe("quota", () => {
  it("is advertised, pushed once per change and answered by quota/status", async () => {
    const engine = new FakeEngine([
      async (host) => {
        host.emit({ type: "user_message", messageId: "u1" });
        host.emit({ type: "quota", pools });
        host.emit({ type: "quota", pools });
        return { stopReason: "end_turn" };
      },
    ]);
    Object.assign(engine, { quota: true });
    const c = connectV2(engine);
    const init = await c.init();
    expect(init.capabilities?.quota).toEqual({});
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "hi" }],
    });
    await until(() => idle(c.seen) && c.seen.quota.length > 0);
    // the same snapshot twice goes out once
    expect(c.seen.quota).toEqual([{ pools }]);
    const status = await c.agent.request("quota/status", {} as never);
    expect(status).toEqual({ pools });
    c.close();
  });

  it("takes the engine's own pushes and fresh reads, with meta under our namespace", async () => {
    const engine = new FakeEngine([quiet]);
    let push: ((p: typeof pools) => void) | undefined;
    const fresh = [
      {
        poolId: "plan",
        meta: { tier: "max" },
        meters: [
          {
            meterId: "five_hour",
            usedPercent: 12.5,
            used: 3,
            limit: 24,
            unit: "requests",
            meta: { primary: true },
          },
        ],
      },
    ];
    Object.assign(engine, {
      quota: true,
      watchQuota: (l: (p: typeof pools) => void) => {
        push = l;
      },
      quotaStatus: async () => fresh,
    });
    const c = connectV2(engine);
    await c.init();
    await c.agent.request("session/new", { cwd: CWD });
    push?.(pools);
    await until(() => c.seen.quota.length > 0);
    expect(c.seen.quota).toEqual([{ pools }]);
    const status = await c.agent.request("quota/status", {} as never);
    expect(status).toEqual({
      pools: [
        {
          poolId: "plan",
          _meta: { "sh.pgd.ai-leash": { tier: "max" } },
          meters: [
            {
              meterId: "five_hour",
              usedPercent: 12.5,
              used: 3,
              limit: 24,
              unit: "requests",
              _meta: { "sh.pgd.ai-leash": { primary: true } },
            },
          ],
        },
      ],
    });
    // a failed read answers the last snapshot
    Object.assign(engine, {
      quotaStatus: async () => {
        throw new Error("offline");
      },
    });
    expect(await c.agent.request("quota/status", {} as never)).toEqual(status);
    c.close();
  });

  it("is not advertised by engines without it", async () => {
    const c = connectV2(new FakeEngine([quiet]));
    const init = await c.init();
    expect(init.capabilities?.quota).toBeUndefined();
    await expect(
      c.agent.request("quota/status", {} as never),
    ).rejects.toMatchObject({ code: -32601 });
    c.close();
  });
});

describe("slash commands", () => {
  it("come with the setup response and as available_commands_update", async () => {
    const engine = new FakeEngine([
      async (host) => {
        host.emit({ type: "user_message", messageId: "u1" });
        host.emit({
          type: "commands",
          commands: [{ name: "review", description: "Review", hint: "PR" }],
        });
        return { stopReason: "end_turn" };
      },
    ]);
    const original = engine.createSession.bind(engine);
    engine.createSession = async (setup, host) => {
      const s = await original(setup, host);
      return Object.assign(s, {
        availableCommands: () => [{ name: "compact", description: "Compact" }],
      });
    };
    const c = connectV2(engine);
    await c.init();
    const res = await c.agent.request("session/new", { cwd: CWD });
    expect(res.availableCommands).toEqual([
      { type: "command", name: "compact", description: "Compact" },
    ]);
    await c.agent.request("session/prompt", {
      sessionId: res.sessionId,
      prompt: [{ type: "text", text: "hi" }],
    });
    await until(() => idle(c.seen));
    const update = c.seen.updates.find(
      (u) => u.update.sessionUpdate === "available_commands_update",
    )?.update;
    expect(update?.availableCommands).toEqual([
      {
        type: "command",
        name: "review",
        description: "Review",
        input: { type: "text", hint: "PR" },
      },
    ]);
    c.close();
  });

  it("go to v1 clients in the v1 shape", async () => {
    const engine = new FakeEngine([
      async (host) => {
        host.emit({ type: "user_message", messageId: "u1" });
        host.emit({
          type: "commands",
          commands: [{ name: "review", description: "Review", hint: "PR" }],
        });
        return { stopReason: "end_turn" };
      },
    ]);
    const c = connectV1(engine);
    await c.init();
    const { sessionId } = await c.agent.request("session/new", {
      cwd: CWD,
      mcpServers: [],
    });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "hi" }],
    });
    const update = c.seen.updates.find(
      (u) => u.update.sessionUpdate === "available_commands_update",
    )?.update;
    expect(update?.availableCommands).toEqual([
      { name: "review", description: "Review", input: { hint: "PR" } },
    ]);
    c.close();
  });
});

describe("an engine moving the permission level", () => {
  it("updates the option and sends a full snapshot", async () => {
    const engine = new FakeEngine([
      async (host) => {
        host.emit({ type: "user_message", messageId: "u1" });
        host.permissionLevelChanged("ask-first");
        return { stopReason: "end_turn" };
      },
    ]);
    const c = connectV2(engine);
    await c.init();
    const { sessionId } = await c.agent.request("session/new", {
      cwd: CWD,
      configOptions: [
        { configId: "permission-level", type: "id", value: "auto-review" },
      ] as never,
    });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "hi" }],
    });
    await until(() => idle(c.seen));
    const update = c.seen.updates.find(
      (u) => u.update.sessionUpdate === "config_option_update",
    )?.update;
    const opts = update?.configOptions as Record<string, unknown>[];
    expect(opts[0]).toMatchObject({
      configId: "permission-level",
      currentValue: "ask-first",
    });
    const now = await c.agent.request("session/options", {
      cwd: CWD,
      sessionId,
    } as never);
    expect(
      (now.configOptions as Record<string, unknown>[])[0]?.currentValue,
    ).toBe("ask-first");
    c.close();
  });
});

describe("session/fork", () => {
  it("forks through the engine's history and attaches the new session", async () => {
    const engine = new FakeEngine([quiet]);
    const forks: [string, string | undefined][] = [];
    Object.assign(engine, {
      history: {
        seeds: false,
        boundaries: async () => [],
        fork: async (id: string, cursor?: string) => {
          forks.push([id, cursor]);
          return { sessionId: `${id}-fork` };
        },
      },
    });
    const c = connectV2(engine);
    const init = await c.init();
    expect(init.capabilities?.session?.fork).toEqual({});
    // `seeds: false`: seeding isn't advertised, and is refused
    const ad = init.capabilities?._meta?.["sh.pgd.ai-leash"] as {
      sessionSetup: string[];
    };
    expect(ad.sessionSetup).toEqual(["systemPromptIncludes", "clientProvides"]);
    const res = await c.agent.request("session/fork", {
      sessionId: "src",
      cursorId: "cl:abc",
      cwd: CWD,
      systemPrompt: {
        mode: "append",
        content: [{ type: "text", text: "ctx" }],
      },
    } as never);
    expect(res.sessionId).toBe("src-fork");
    expect(forks).toEqual([["src", "cl:abc"]]);
    expect(engine.resumed).toEqual(["src-fork"]);
    expect(engine.setups[0]?.systemPrompt).toBe("ctx");
    await expect(
      c.agent.request("session/new", {
        cwd: CWD,
        _meta: {
          "sh.pgd.ai-leash": { seedHistory: [{ role: "user", text: "x" }] },
        },
      }),
    ).rejects.toMatchObject({ code: -32602 });
    c.close();
  });

  it("is not offered without engine history", async () => {
    const c = connectV2(new FakeEngine([quiet]));
    const init = await c.init();
    expect(init.capabilities?.session?.fork).toBeUndefined();
    c.close();
  });
});
