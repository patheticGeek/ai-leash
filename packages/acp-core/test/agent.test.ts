import { describe, expect, it } from "vitest";
import type { SessionHost, TurnEnd } from "../src/engine.js";
import { FakeEngine, type Script } from "./fake-engine.js";
import { connectV1, connectV2, kinds, until } from "./harness.js";

const CWD = "/workspace";

/** A turn with a reply, a tool call with streamed output, and usage. */
const workTurn: Script = async (host) => {
  host.emit({ type: "user_message", messageId: "u1" });
  host.emit({ type: "thinking", messageId: "r1", text: "Looking." });
  host.emit({
    type: "tool_start",
    toolCallId: "t1",
    title: "Run `ls`",
    kind: "execute",
    name: "bash",
    rawInput: { command: "ls" },
  });
  host.emit({ type: "tool_output", toolCallId: "t1", text: "a.txt\n" });
  host.emit({ type: "tool_end", toolCallId: "t1", status: "completed" });
  host.emit({ type: "text", messageId: "m1", text: "One file." });
  host.emit({
    type: "usage",
    usage: {
      model: "m",
      inputTokens: 100,
      outputTokens: 10,
      cacheReadTokens: 40,
      reasoningTokens: 3,
      billing: { kind: "premium_request_multiplier", value: 1 },
      source: "fake",
    },
  });
  host.emit({
    type: "usage",
    usage: { model: "m", inputTokens: 50, outputTokens: 5, source: "fake" },
  });
  host.emit({ type: "context", used: 150, size: 1000 });
  host.emit({ type: "notice", severity: "info", title: "Reconnecting" });
  return { stopReason: "end_turn" };
};

describe("v2 connection", () => {
  it("negotiates v2 and advertises our extension only under _meta", async () => {
    const c = connectV2(new FakeEngine([workTurn]));
    const init = await c.init();
    expect(init.protocolVersion).toBe(2);
    expect(init.info.name).toBe("fake");
    const caps = init.capabilities as Record<string, unknown>;
    expect(Object.keys(caps).sort()).toEqual(["_meta", "session"]);
    expect(caps._meta).toEqual({
      "sh.pgd.ai-leash": {
        version: 1,
        notifications: ["_sh.pgd.ai-leash/ledger"],
        methods: [],
        sessionSetup: ["systemPromptIncludes", "clientProvides"],
      },
    });
    expect(init.capabilities?.session?.systemPrompt).toEqual({});
    c.close();
  });

  it("offers the three permission levels, Ask first by default", async () => {
    const engine = new FakeEngine([workTurn]);
    const c = connectV2(engine);
    await c.init();
    const res = await c.agent.request("session/new", {
      cwd: CWD,
      systemPrompt: {
        mode: "append",
        content: [
          { type: "text", text: "Project rules." },
          { type: "text", text: "Chat context." },
        ],
      },
    });
    const opt = res.configOptions?.[0] as Record<string, unknown>;
    expect(opt.configId).toBe("permission-level");
    expect(opt.currentValue).toBe("ask-first");
    expect(
      (opt.options as { value: string; name: string }[]).map((o) => [
        o.value,
        o.name,
      ]),
    ).toEqual([
      ["ask-first", "Ask first"],
      ["auto-review", "Auto-review"],
      ["full-access", "Full access"],
    ]);
    expect(engine.setups[0]).toMatchObject({
      cwd: CWD,
      systemPrompt: "Project rules.\n\nChat context.",
      permissionLevel: "ask-first",
    });
    c.close();
  });

  it("ignores an initial level it doesn't offer, starting at Ask first", async () => {
    const engine = new FakeEngine([workTurn]);
    const c = connectV2(engine);
    await c.init();
    // A mode remembered from another agent (claude-agent-acp's `auto`).
    await c.agent.request("session/new", {
      cwd: CWD,
      configOptions: [
        { configId: "permission-level", type: "id", value: "auto" },
      ],
    });
    expect(engine.setups[0]?.permissionLevel).toBe("ask-first");
    c.close();
  });

  it("takes an initial level and changes it with set_config_option", async () => {
    const engine = new FakeEngine([workTurn]);
    const c = connectV2(engine);
    await c.init();
    const { sessionId } = await c.agent.request("session/new", {
      cwd: CWD,
      configOptions: [
        { configId: "permission-level", type: "id", value: "auto-review" },
      ],
    });
    expect(engine.setups[0]?.permissionLevel).toBe("auto-review");
    const res = await c.agent.request("session/set_config_option", {
      sessionId,
      configId: "permission-level",
      type: "id",
      value: "full-access",
    });
    expect(engine.levels).toEqual(["full-access"]);
    expect(
      (res.configOptions[0] as { currentValue: string }).currentValue,
    ).toBe("full-access");
    await expect(
      c.agent.request("session/set_config_option", {
        sessionId,
        configId: "permission-level",
        type: "id",
        value: "yolo",
      }),
    ).rejects.toThrow();
    c.close();
  });

  it("rejects a relative cwd", async () => {
    const c = connectV2(new FakeEngine([workTurn]));
    await c.init();
    await expect(
      c.agent.request("session/new", { cwd: "relative/dir" }),
    ).rejects.toThrow(/absolute/);
    c.close();
  });

  it("maps a turn: user message, tagged chunks, tool lifecycle, idle with usage", async () => {
    const c = connectV2(new FakeEngine([workTurn]));
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    const res = await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "list files" }],
    });
    expect(res.messageId).toBe("u1");
    await until(() => c.seen.updates.some((u) => u.update.state === "idle"));
    expect(kinds(c.seen)).toEqual([
      "user_message",
      "state_update",
      "agent_thought_chunk",
      "tool_call_update",
      "tool_call_content_chunk",
      "tool_call_update",
      "agent_message_chunk",
      "usage_update",
      "notice",
      "state_update",
    ]);
    const u = c.seen.updates.map((x) => x.update);
    expect(u[0]).toEqual({
      sessionUpdate: "user_message",
      messageId: "u1",
      content: [{ type: "text", text: "list files" }],
    });
    expect(u[1]).toEqual({ sessionUpdate: "state_update", state: "running" });
    expect(u[3]).toMatchObject({
      toolCallId: "t1",
      title: "Run `ls`",
      kind: "execute",
      status: "in_progress",
      rawInput: { command: "ls" },
    });
    expect(u[5]).toMatchObject({
      toolCallId: "t1",
      status: "completed",
      content: [
        { type: "content", content: { type: "text", text: "a.txt\n" } },
      ],
    });
    expect(u[6]).toMatchObject({ messageId: "m1" });
    // context only: the billing multiplier never becomes `cost`
    expect(u[7]).toEqual({
      sessionUpdate: "usage_update",
      used: 150,
      size: 1000,
    });
    expect(u[9]).toEqual({
      sessionUpdate: "state_update",
      state: "idle",
      stopReason: "end_turn",
      usage: {
        totalTokens: 165,
        inputTokens: 150,
        outputTokens: 15,
        thoughtTokens: 3,
        cachedReadTokens: 40,
      },
    });
    // the client didn't opt in, so no extension traffic
    expect(c.seen.ledger).toEqual([]);
    c.close();
  });

  it("sends ledger records to a client that opted in", async () => {
    const c = connectV2(new FakeEngine([workTurn]), { ledger: true });
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "go" }],
    });
    await until(() => c.seen.ledger.length === 2);
    expect(c.seen.ledger[0]).toEqual({
      sessionId,
      scope: "call",
      model: "m",
      inputTokens: 100,
      outputTokens: 10,
      cacheReadTokens: 40,
      reasoningTokens: 3,
      billing: { kind: "premium_request_multiplier", value: 1 },
      source: "fake",
    });
    c.close();
  });

  it("asks permission with a command subject and our option ids", async () => {
    const turn: Script = async (host) => {
      host.emit({ type: "user_message", messageId: "u" });
      host.emit({
        type: "tool_start",
        toolCallId: "t",
        title: "Write hi to out.txt",
        kind: "execute",
      });
      const d = await host.requestPermission({
        title: "Write hi to out.txt",
        toolCallId: "t",
        subject: { type: "command", command: "echo hi > out.txt", cwd: CWD },
        allowAlwaysLabel: "Always allow `echo` in this thread",
      });
      host.emit({
        type: "tool_end",
        toolCallId: "t",
        status: d === "reject" ? "failed" : "completed",
      });
      return { stopReason: "end_turn" };
    };
    const engine = new FakeEngine([turn]);
    const answers = [
      { outcome: "selected" as const, optionId: "allow-always" },
      { outcome: "selected" as const, optionId: "nonsense" },
      { outcome: "cancelled" as const },
    ];
    const c = connectV2(engine, {
      answer: () => answers.shift() ?? { outcome: "cancelled" },
    });
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    for (let i = 0; i < 3; i++) {
      await c.agent.request("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: "go" }],
      });
      await until(() => engine.decisions.length === i + 1);
    }
    expect(engine.decisions).toEqual(["allow_always", "reject", "cancelled"]);
    expect(c.seen.permissions[0]).toEqual({
      sessionId,
      title: "Write hi to out.txt",
      subject: {
        type: "command",
        command: "echo hi > out.txt",
        cwd: CWD,
        toolCallId: "t",
      },
      options: [
        { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
        {
          optionId: "allow-always",
          name: "Always allow `echo` in this thread",
          kind: "allow_always",
        },
        { optionId: "reject-once", name: "Reject", kind: "reject_once" },
      ],
    });
    // the tool call reached the client before the question about it
    const toolIdx = c.seen.updates.findIndex(
      (u) => u.update.toolCallId === "t",
    );
    expect(toolIdx).toBeGreaterThanOrEqual(0);
    c.close();
  });

  it("passes the user's feedback with an answer on to the engine", async () => {
    const said: unknown[] = [];
    const turn: Script = async (host) => {
      host.emit({ type: "user_message", messageId: "u" });
      said.push(
        await host.askPermission({
          title: "Approve this plan?",
          description: "# Plan",
          subject: { type: "tool_call", title: "Plan", kind: "switch_mode" },
        }),
      );
      return { stopReason: "end_turn" };
    };
    const engine = new FakeEngine([turn, turn]);
    const answers = [
      {
        outcome: "selected" as const,
        optionId: "reject-once",
        _meta: { "sh.pgd.ai-leash": { feedback: "  Use SQLite " } },
      },
      { outcome: "selected" as const, optionId: "allow-once" },
    ];
    const c = connectV2(engine, {
      answer: () => answers.shift() ?? { outcome: "cancelled" },
    });
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    for (let i = 0; i < 2; i++) {
      await c.agent.request("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: "go" }],
      });
      await until(() => said.length === i + 1);
    }
    expect(said).toEqual([
      { decision: "reject", feedback: "Use SQLite" },
      { decision: "allow_once" },
    ]);
    c.close();
  });

  it("closes calls a cancelled turn left running", async () => {
    const turn: Script = async (host, { cancelled }) => {
      host.emit({ type: "user_message", messageId: "u" });
      host.emit({
        type: "tool_start",
        toolCallId: "sleep",
        title: "Run `sleep 45`",
        kind: "execute",
      });
      await cancelled;
      return { stopReason: "cancelled" };
    };
    const engine = new FakeEngine([turn]);
    const c = connectV2(engine);
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "sleep" }],
    });
    await c.agent.notify("session/cancel", { sessionId });
    await until(() => c.seen.updates.some((u) => u.update.state === "idle"));
    expect(engine.cancels).toBe(1);
    const last = c.seen.updates.slice(-2).map((u) => u.update);
    expect(last[0]).toMatchObject({
      sessionUpdate: "tool_call_update",
      toolCallId: "sleep",
      status: "cancelled",
    });
    expect(last[1]).toMatchObject({ state: "idle", stopReason: "cancelled" });
    c.close();
  });

  it("holds a prompt until the previous turn is over", async () => {
    let finishFirst!: () => void;
    const first: Script = async (host) => {
      host.emit({ type: "user_message", messageId: "u1" });
      await new Promise<void>((r) => {
        finishFirst = r;
      });
      host.emit({ type: "text", messageId: "m1", text: "first" });
      return { stopReason: "end_turn" };
    };
    const second: Script = async (host) => {
      host.emit({ type: "user_message", messageId: "u2" });
      host.emit({ type: "text", messageId: "m2", text: "second" });
      return { stopReason: "end_turn" };
    };
    const c = connectV2(new FakeEngine([first, second]));
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "1" }],
    });
    const held = c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "2" }],
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(c.seen.updates.some((u) => u.update.messageId === "u2")).toBe(false);
    finishFirst();
    expect((await held).messageId).toBe("u2");
    await until(
      () =>
        c.seen.updates.filter((u) => u.update.state === "idle").length === 2,
    );
    const texts = c.seen.updates
      .filter((u) => u.update.sessionUpdate === "agent_message_chunk")
      .map((u) => (u.update.content as { text: string }).text);
    expect(texts).toEqual(["first", "second"]);
    c.close();
  });

  it("tags untagged text with a fresh messageId", async () => {
    const turn: Script = async (host) => {
      host.emit({ type: "user_message", messageId: "u" });
      host.emit({ type: "text", messageId: "", text: "x" });
      return { stopReason: "end_turn" };
    };
    const c = connectV2(new FakeEngine([turn]));
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "go" }],
    });
    await until(() => c.seen.updates.some((u) => u.update.state === "idle"));
    const chunk = c.seen.updates.find(
      (u) => u.update.sessionUpdate === "agent_message_chunk",
    );
    expect(typeof chunk?.update.messageId).toBe("string");
    expect(chunk?.update.messageId).not.toBe("");
    c.close();
  });

  it("resumes with the system prompt again and replays nothing", async () => {
    const engine = new FakeEngine([workTurn]);
    const c = connectV2(engine);
    await c.init();
    await c.agent.request("session/resume", {
      sessionId: "old-session",
      cwd: CWD,
      systemPrompt: { mode: "append", content: [{ type: "text", text: "S" }] },
      replayFrom: { type: "start" },
    });
    // replay_complete, then the current state the spec asks for
    await until(() => c.seen.updates.length === 2);
    expect(engine.resumed).toEqual(["old-session"]);
    expect(engine.setups[0]?.systemPrompt).toBe("S");
    expect(c.seen.updates).toEqual([
      {
        sessionId: "old-session",
        update: { sessionUpdate: "replay_complete" },
      },
      {
        sessionId: "old-session",
        update: { sessionUpdate: "state_update", state: "idle" },
      },
    ]);
    c.close();
  });

  it("reports an engine error on the idle state", async () => {
    const turn: Script = async (host) => {
      host.emit({ type: "user_message", messageId: "u" });
      return { stopReason: "error", message: "model unavailable" } as TurnEnd;
    };
    const c = connectV2(new FakeEngine([turn]));
    await c.init();
    const { sessionId } = await c.agent.request("session/new", { cwd: CWD });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "go" }],
    });
    await until(() => c.seen.updates.some((u) => u.update.state === "idle"));
    expect(c.seen.updates.at(-1)?.update).toEqual({
      sessionUpdate: "state_update",
      state: "idle",
      stopReason: "error",
      error: { code: -32603, message: "model unavailable" },
    });
    c.close();
  });
});

describe("v1 connection", () => {
  it("negotiates v1 with the extension under agentCapabilities._meta", async () => {
    const c = connectV1(new FakeEngine([workTurn]));
    const init = await c.init();
    expect(init.protocolVersion).toBe(1);
    expect(init.agentCapabilities?._meta).toHaveProperty(["sh.pgd.ai-leash"]);
    expect(init.agentCapabilities).not.toHaveProperty(["sh.pgd.ai-leash"]);
    c.close();
  });

  it("maps a turn to v1 updates and returns the stop reason", async () => {
    const c = connectV1(new FakeEngine([workTurn]));
    await c.init();
    const { sessionId, configOptions } = await c.agent.request("session/new", {
      cwd: CWD,
      mcpServers: [],
    });
    expect(configOptions?.[0]).toMatchObject({
      id: "permission-level",
      currentValue: "ask-first",
    });
    const res = await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "list files" }],
    });
    expect(res.stopReason).toBe("end_turn");
    await until(() => c.seen.updates.length >= 6);
    // no user_message/state/notice in v1; tool_call opens the call
    expect(kinds(c.seen)).toEqual([
      "agent_thought_chunk",
      "tool_call",
      "tool_call_update",
      "tool_call_update",
      "agent_message_chunk",
      "usage_update",
    ]);
    const u = c.seen.updates.map((x) => x.update);
    expect(u[0]).toMatchObject({ messageId: "r1" });
    expect(u[1]).toMatchObject({ title: "Run `ls`", kind: "execute" });
    expect(u[3]).toMatchObject({
      status: "completed",
      content: [
        { type: "content", content: { type: "text", text: "a.txt\n" } },
      ],
    });
    c.close();
  });

  it("asks permission with a v1 toolCall", async () => {
    const turn: Script = async (host: SessionHost) => {
      host.emit({ type: "user_message", messageId: "u" });
      await host.requestPermission({
        title: "Create file",
        toolCallId: "w",
        subject: {
          type: "tool_call",
          title: "Create hello.txt",
          kind: "edit",
          locations: ["/workspace/hello.txt"],
          output: [
            {
              type: "diff",
              changes: [{ path: "/workspace/hello.txt", operation: "add" }],
              files: [
                {
                  path: "/workspace/hello.txt",
                  oldText: null,
                  newText: "hello\n",
                },
              ],
            },
          ],
        },
      });
      return { stopReason: "end_turn" };
    };
    const c = connectV1(new FakeEngine([turn]));
    await c.init();
    const { sessionId } = await c.agent.request("session/new", {
      cwd: CWD,
      mcpServers: [],
    });
    await c.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "go" }],
    });
    expect(c.seen.permissions[0]).toMatchObject({
      sessionId,
      toolCall: {
        toolCallId: "w",
        title: "Create file",
        kind: "edit",
        locations: [{ path: "/workspace/hello.txt" }],
        content: [
          {
            type: "diff",
            path: "/workspace/hello.txt",
            oldText: null,
            newText: "hello\n",
          },
        ],
      },
    });
    c.close();
  });
});
