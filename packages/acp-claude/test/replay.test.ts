import { describe, expect, it, vi } from "vitest";
import {
  type Fixture,
  harness,
  loadFixture,
  messages,
  openV2,
  promptV2,
  sdkMessages,
  type Update,
  until,
} from "./replay.js";

/**
 * Recorded `@anthropic-ai/claude-agent-sdk` 0.3.352 message streams (from
 * the SDK probes, scrubbed) replayed through the engine and the real
 * acp-core agent, checked against the ACP updates a client receives.
 */

const kinds = (turn: Update[]) => turn.map((u) => u.sessionUpdate);
const tools = (turn: Update[]) =>
  turn.filter(
    (u) =>
      u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update",
  );
const replyChunks = (turn: Update[]) =>
  turn.filter(
    (u) =>
      u.sessionUpdate === "agent_message_chunk" ||
      u.sessionUpdate === "agent_thought_chunk",
  );

function expectCleanReplies(turn: Update[]) {
  for (const u of replyChunks(turn)) {
    expect(typeof u.messageId).toBe("string");
    expect(u.messageId).not.toBe("");
  }
}

/** The text of every assistant message of a fixture's root agent. */
function assistantText(f: Fixture): string {
  return sdkMessages(f)
    .filter((m) => m.type === "assistant" && m.parent_tool_use_id == null)
    .flatMap(
      (m) =>
        (m.message as { content: { type: string; text?: string }[] }).content,
    )
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
}

describe("text streaming", () => {
  it("streams partial text once, tagged with the API message id", async () => {
    const f = loadFixture("text-streaming");
    const h = harness(f);
    const sessionId = await openV2(h);
    const { messageId, turn } = await promptV2(h, sessionId);
    // our own uuid on the user message is its id
    expect(h.sdk.sessions[0]?.sent[0]?.uuid).toBe(messageId);
    expect(turn[0]).toMatchObject({ sessionUpdate: "user_message", messageId });
    const msg = sdkMessages(f).find((m) => m.type === "assistant") as {
      message: { id: string };
    };
    expect(messages(turn)).toEqual(
      new Map([[msg.message.id, assistantText(f)]]),
    );
    const deltas = sdkMessages(f).filter(
      (m) =>
        m.type === "stream_event" &&
        (m.event as { type: string }).type === "content_block_delta",
    );
    expect(
      turn.filter((u) => u.sessionUpdate === "agent_message_chunk"),
    ).toHaveLength(deltas.length);
    expectCleanReplies(turn);
    expect(turn.at(-1)).toMatchObject({
      sessionUpdate: "state_update",
      state: "idle",
      stopReason: "end_turn",
    });
    h.close();
  });

  it("reports the estimated cost, per-model usage and the context", async () => {
    const f = loadFixture("text-streaming");
    const h = harness(f);
    const sessionId = await openV2(h, { ledger: true });
    const { turn } = await promptV2(h, sessionId);
    const result = sdkMessages(f).find((m) => m.type === "result") as {
      total_cost_usd: number;
      modelUsage: Record<
        string,
        {
          inputTokens: number;
          outputTokens: number;
          cacheReadInputTokens?: number;
          cacheCreationInputTokens?: number;
          costUSD: number;
          contextWindow: number;
        }
      >;
    };
    const [model, u] = Object.entries(result.modelUsage)[0] ?? [];
    const cost = turn.find(
      (x) => x.sessionUpdate === "usage_update" && "cost" in x,
    );
    expect(cost).toMatchObject({
      cost: { amount: result.total_cost_usd, currency: "USD" },
    });
    expect(JSON.stringify(cost)).toContain('"estimated":true');
    const ctx = turn.find(
      (x) => x.sessionUpdate === "usage_update" && "size" in x,
    );
    expect(ctx).toMatchObject({ size: u?.contextWindow });
    // the API calls as they streamed, then the result's per-model totals
    await until(() => h.ledger.some((r) => r.scope === "turn"));
    const turnRecord = h.ledger.find((r) => r.scope === "turn");
    const cached =
      (u?.cacheReadInputTokens ?? 0) + (u?.cacheCreationInputTokens ?? 0);
    expect(turnRecord).toMatchObject({
      model,
      inputTokens: (u?.inputTokens ?? 0) + cached,
      outputTokens: u?.outputTokens,
      billing: { kind: "estimated_usd", value: u?.costUSD, basis: "list" },
    });
    const calls = h.ledger.filter((r) => r.scope === "call");
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[0]).toMatchObject({ source: "claude:stream_event" });
    expect(calls[0]).not.toHaveProperty("billing");
    // the idle state counts the turn's totals, not the calls on top
    expect(turn.at(-1)).toMatchObject({
      state: "idle",
      usage: { outputTokens: u?.outputTokens },
      _meta: { "sh.pgd.ai-leash": { permissionDenials: 0 } },
    });
    h.close();
  });

  it("sends the rate-limit snapshot as quota/status_update", async () => {
    // Before the recorded windows reset (a window that reset is dropped).
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-12-18T06:00:00Z"),
    });
    try {
      const f = loadFixture("text-streaming");
      const h = harness(f);
      const sessionId = await openV2(h);
      await promptV2(h, sessionId);
      await until(() => h.quota.length === 1);
      expect(h.quota[0]).toMatchObject({
        pools: [
          {
            poolId: "plan",
            meters: [
              // the named window, its usage from `unifiedWindows`
              {
                meterId: "five_hour",
                window: "PT5H",
                status: "ok",
                usedPercent: 63,
                _meta: { "sh.pgd.ai-leash": { primary: true } },
              },
              // only in `unifiedWindows`: no status of its own
              { meterId: "seven_day", usedPercent: 14 },
            ],
          },
          // `overageDisabledReason`
          { poolId: "extra_usage", state: "unavailable", meters: [] },
        ],
      });
      h.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("permissions", () => {
  it("asks for a command with a command subject and session-scoped allow-always", async () => {
    const f = loadFixture("permission-bash");
    const h = harness(f, {
      answer: () => ({ outcome: "selected", optionId: "allow-always" }),
    });
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    const start = tools(turn)[0];
    expect(start).toMatchObject({
      title: 'Write "hi" into out.txt',
      kind: "execute",
    });
    expect(h.permissions).toHaveLength(1);
    const ask = h.permissions[0] as Record<string, unknown>;
    expect(ask.subject).toMatchObject({
      type: "command",
      command: "echo hi > out.txt",
      cwd: "/workspace",
    });
    const options = ask.options as { optionId: string; name: string }[];
    expect(options.map((o) => o.optionId)).toContain("allow-always");
    expect(options.find((o) => o.optionId === "allow-always")?.name).toContain(
      "`echo hi *`",
    );
    const d = h.sdk.sessions[0]?.decisions[0] as {
      behavior: string;
      updatedPermissions: { destination: string }[];
    };
    expect(d.behavior).toBe("allow");
    // never written to .claude/settings.local.json
    expect(d.updatedPermissions.every((u) => u.destination === "session")).toBe(
      true,
    );
    const end = tools(turn).at(-1);
    expect(end).toMatchObject({ status: "completed" });
    h.close();
  });

  it("shows the Write as a diff before and after it runs", async () => {
    const f = loadFixture("permission-write");
    const h = harness(f);
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    const ask = h.permissions[0] as { subject: Record<string, unknown> };
    expect(ask.subject).toMatchObject({
      type: "tool_call",
      toolCall: { kind: "edit" },
    });
    expect(JSON.stringify(ask.subject)).toContain("hello.txt");
    const end = tools(turn).at(-1) as Update;
    expect(end).toMatchObject({ status: "completed" });
    expect(JSON.stringify(end.content)).toContain("diff");
    h.close();
  });

  it("shows the Edit's diff from the SDK's structured patch", async () => {
    const f = loadFixture("permission-edit");
    const h = harness(f);
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    const end = tools(turn).at(-1) as Update;
    expect(end).toMatchObject({ status: "completed" });
    expect(JSON.stringify(end.content)).toContain("diff");
    h.close();
  });

  it("asks before reading outside the folder, with a real title", async () => {
    const f = loadFixture("permission-read-outside");
    const h = harness(f);
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    expect(String(tools(turn)[0]?.title).startsWith("Read ")).toBe(true);
    expect(h.permissions).toHaveLength(1);
    h.close();
  });

  it("sends a reject back as a deny Claude can read, and the turn goes on", async () => {
    const f = loadFixture("permission-deny-message");
    const h = harness(f, {
      answer: () => ({ outcome: "selected", optionId: "reject-once" }),
    });
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    expect(h.sdk.sessions[0]?.decisions[0]).toEqual({
      behavior: "deny",
      message: "The user rejected this action.",
    });
    // the result's denial is the turn's, for the client to show
    expect(turn.at(-1)).toMatchObject({
      state: "idle",
      stopReason: "end_turn",
      _meta: { "sh.pgd.ai-leash": { permissionDenials: 1 } },
    });
    h.close();
  });

  it("ends the turn as cancelled when the request is cancelled", async () => {
    const f = loadFixture("permission-deny-interrupt");
    const h = harness(f, { answer: () => ({ outcome: "cancelled" }) });
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    expect(h.sdk.sessions[0]?.decisions[0]).toMatchObject({
      behavior: "deny",
      interrupt: true,
    });
    // AI Leash's "Deny" is a cancelled request: the turn ends cancelled,
    // not with Claude Code's error result
    expect(turn.at(-1)).toMatchObject({
      state: "idle",
      stopReason: "cancelled",
    });
    h.close();
  });
});

describe("sub-agents", () => {
  it("gives the Agent call its own child session with its tools", async () => {
    const f = loadFixture("permission-webfetch");
    const h = harness(f);
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    const agentCall = tools(turn).find((u) =>
      String(u.title).startsWith("Delegate"),
    );
    expect(agentCall).toBeDefined();
    const children = h.sent.filter((s) => s.sessionId !== sessionId);
    expect(children.length).toBeGreaterThan(0);
    expect(
      children.some((c) => String(c.update.title ?? "").startsWith("Fetch")),
    ).toBe(true);
    expect(kinds(turn)).toContain("subagent_update");
    h.close();
  });
});

describe("questions", () => {
  const answerFirst = (req: Record<string, unknown>) => {
    const schema = req.requestedSchema as {
      properties: Record<
        string,
        { oneOf?: { const: string }[]; items?: { anyOf: { const: string }[] } }
      >;
    };
    const content: Record<string, unknown> = {};
    for (const [k, p] of Object.entries(schema.properties)) {
      if (p.oneOf) content[k] = p.oneOf[1]?.const;
      if (p.items) content[k] = p.items.anyOf.slice(0, 2).map((o) => o.const);
    }
    return { action: "accept", content };
  };

  it("asks AskUserQuestion as a form and answers by question text", async () => {
    const f = loadFixture("askuser-single-answer");
    const h = harness(f, { elicit: answerFirst });
    const sessionId = await openV2(h);
    await promptV2(h, sessionId);
    expect(h.elicitations).toHaveLength(1);
    const d = h.sdk.sessions[0]?.decisions[0] as {
      behavior: string;
      updatedInput: { answers: Record<string, string> };
    };
    expect(d.behavior).toBe("allow");
    expect(d.updatedInput.answers).toEqual({
      "Which database should the project use?": "SQLite",
    });
    h.close();
  });

  it("joins multi-select answers with a comma", async () => {
    const f = loadFixture("askuser-two-questions-multiselect");
    const h = harness(f, { elicit: answerFirst });
    const sessionId = await openV2(h);
    await promptV2(h, sessionId);
    const d = h.sdk.sessions[0]?.decisions[0] as unknown as {
      updatedInput: { answers: Record<string, string> };
    };
    expect(
      Object.values(d.updatedInput.answers).some((a) => a.includes(", ")),
    ).toBe(true);
    h.close();
  });

  it("denies when the user declines", async () => {
    const f = loadFixture("askuser-deny");
    const h = harness(f, { elicit: () => ({ action: "decline" }) });
    const sessionId = await openV2(h);
    await promptV2(h, sessionId);
    expect(h.sdk.sessions[0]?.decisions[0]).toMatchObject({
      behavior: "deny",
      message: "The user declined to answer.",
    });
    h.close();
  });

  it("ends the turn as cancelled when the user dismisses the question", async () => {
    const f = loadFixture("askuser-deny");
    const h = harness(f, { elicit: () => ({ action: "cancel" }) });
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    expect(h.sdk.sessions[0]?.decisions[0]).toMatchObject({
      behavior: "deny",
      interrupt: true,
    });
    expect(turn.at(-1)).toMatchObject({
      state: "idle",
      stopReason: "cancelled",
    });
    h.close();
  });
});

describe("plan mode", () => {
  it("shows the plan, asks to approve it and re-asserts the level", async () => {
    const f = loadFixture("plan-approve");
    const h = harness(f);
    const sessionId = await openV2(h, { picks: { "agent-mode": "plan" } });
    expect(h.sdk.sessions[0]?.options.permissionMode).toBe("plan");
    const { turn } = await promptV2(h, sessionId);
    const approvals = turn
      .filter((u) => u.sessionUpdate === "plan_update")
      .map(
        (u) =>
          (u.plan as { _meta?: Record<string, { planApproval?: string }> })
            ._meta?.["sh.pgd.ai-leash"]?.planApproval,
      );
    expect(approvals).toEqual(["pending", "approved"]);
    // the plan is the plan block, not a tool call too
    expect(JSON.stringify(tools(turn))).not.toContain("Present the plan");
    const ask = h.permissions[0] as { title?: string; toolCall?: unknown };
    expect(JSON.stringify(ask)).toContain("Approve this plan?");
    await until(() => (h.sdk.sessions[0]?.modes ?? []).includes("default"));
    h.close();
  });

  it("sends a rejected plan back so Claude can revise it", async () => {
    const f = loadFixture("plan-reject");
    const h = harness(f, {
      answer: () => ({ outcome: "selected", optionId: "reject-once" }),
    });
    const sessionId = await openV2(h, { picks: { "agent-mode": "plan" } });
    const { turn } = await promptV2(h, sessionId);
    expect(h.sdk.sessions[0]?.decisions[0]).toMatchObject({ behavior: "deny" });
    expect(h.sdk.sessions[0]?.decisions[0]).not.toHaveProperty("interrupt");
    expect(JSON.stringify(turn)).toContain('"planApproval":"rejected"');
    h.close();
  });

  it("sends the user's feedback on a rejected plan with the deny", async () => {
    const f = loadFixture("plan-reject");
    const h = harness(f, {
      answer: () => ({
        outcome: "selected",
        optionId: "reject-once",
        _meta: { "sh.pgd.ai-leash": { feedback: "Split it in two" } },
      }),
    });
    const sessionId = await openV2(h, { picks: { "agent-mode": "plan" } });
    await promptV2(h, sessionId);
    expect(h.sdk.sessions[0]?.decisions[0]).toMatchObject({
      behavior: "deny",
      message:
        "The user didn't approve this plan. Their feedback: Split it in two",
    });
    h.close();
  });

  it("ends the turn as cancelled when the user dismisses the plan", async () => {
    const f = loadFixture("plan-reject");
    const h = harness(f, { answer: () => ({ outcome: "cancelled" }) });
    const sessionId = await openV2(h, { picks: { "agent-mode": "plan" } });
    const { turn } = await promptV2(h, sessionId);
    expect(h.sdk.sessions[0]?.decisions[0]).toMatchObject({
      behavior: "deny",
      message: "The user dismissed the plan.",
      interrupt: true,
    });
    expect(turn.at(-1)).toMatchObject({
      state: "idle",
      stopReason: "cancelled",
    });
    h.close();
  });
});

describe("cancel", () => {
  it("interrupts a running tool and ends cancelled, even when the iterator throws", async () => {
    const f = loadFixture("interrupt-tool");
    const h = harness(f);
    const sessionId = await openV2(h);
    const mark = h.updates.length;
    const done = h.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "go" }],
    });
    await done;
    await until(() => h.updates.slice(mark).some((u) => tools([u]).length > 0));
    await h.agent.notify("session/cancel", { sessionId });
    await until(() => h.updates.slice(mark).some((u) => u.state === "idle"));
    expect(h.sdk.sessions[0]?.interrupts).toBe(1);
    expect(h.updates.slice(mark).find((u) => u.state === "idle")).toMatchObject(
      {
        stopReason: "cancelled",
      },
    );
    h.close();
  });
});

/**
 * The order Claude Code 2.1.354 sends when a message arrives as it starts on
 * its own (probed with a background command): the message waits behind that
 * run, whose result names no message and has `origin` `task-notification`;
 * the message's own result then names it (`user_message_uuids`).
 */
describe("a prompt sent as Claude Code starts working on its own", () => {
  const state = (s: string) => ({
    type: "system",
    subtype: "session_state_changed",
    state: s,
  });
  const reply = (id: string, text: string) => ({
    type: "assistant",
    parent_tool_use_id: null,
    uuid: id,
    message: { id, model: "claude", content: [{ type: "text", text }] },
  });
  const result = (answers: object) => ({
    type: "result",
    subtype: "success",
    is_error: false,
    result: "",
    stop_reason: "end_turn",
    total_cost_usd: 0,
    modelUsage: {},
    permission_denials: [],
    ...answers,
  });
  const own = () => result({ origin: { kind: "task-notification" } });
  const prompts = () =>
    result({ user_message_uuids: ["@sent"], origin: { kind: "human" } });

  /** A first turn, after which Claude Code picks up work of its own, then
   * `second`, which is replayed once the second prompt is in. */
  async function race(second: object[]) {
    const h = harness({
      source: "synthetic",
      notes: "",
      turns: [
        [
          state("running"),
          reply("m1", "started"),
          prompts(),
          state("idle"),
          state("running"),
        ],
        second,
      ] as Fixture["turns"],
    });
    const sessionId = await openV2(h);
    await promptV2(h, sessionId);
    await until(() => h.updates.at(-1)?.state === "running");
    const mark = h.updates.length;
    await h.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "and me?" }],
    });
    const since = () => h.updates.slice(mark);
    const idles = () => since().filter((u) => u.state === "idle");
    await until(() => idles().length > 0);
    // Whatever would still follow.
    await new Promise((r) => setTimeout(r, 30));
    return { h, sessionId, since, idles };
  }

  it.each([
    ["at once", []],
    ["after an idle", [state("idle"), state("running")]],
  ])("is over once its own turn is, run %s", async (_, between) => {
    const { h, since, idles } = await race([
      reply("m2", "finished"),
      own(),
      ...between,
      reply("m3", "here"),
      prompts(),
      state("idle"),
    ]);
    expect(idles()).toHaveLength(1);
    // The one idle comes after its answer.
    expect(since().at(-1)).toMatchObject({
      state: "idle",
      stopReason: "end_turn",
    });
    expect([...messages(since(), "agent_message").keys()]).toEqual([]);
    expect(JSON.stringify(since())).toContain("here");
    h.close();
  });

  it("is over with the run it was taken into", async () => {
    const { h, since } = await race([
      reply("m2", "both"),
      // Folded into Claude Code's own run: that result names it.
      result({
        user_message_uuids: ["@sent"],
        origin: { kind: "task-notification" },
      }),
      state("idle"),
    ]);
    expect(since().at(-1)).toMatchObject({ state: "idle" });
    h.close();
  });

  it("is taken out of the queue by Stop", async () => {
    const h = harness({
      source: "synthetic",
      notes: "",
      turns: [
        [state("running"), prompts(), state("idle"), state("running")],
        // Only Claude Code's own run is left to end.
        [{ "@interrupt": true }, own(), state("idle")],
      ] as Fixture["turns"],
    });
    const sessionId = await openV2(h);
    await promptV2(h, sessionId);
    await until(() => h.updates.at(-1)?.state === "running");
    h.sdk.queued = true;
    const mark = h.updates.length;
    const { messageId } = await h.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "and me?" }],
    });
    await h.agent.notify("session/cancel", { sessionId });
    const since = () => h.updates.slice(mark);
    await until(() => since().some((u) => u.state === "idle"));
    expect(h.sdk.sessions[0]?.withdrawals).toEqual([messageId]);
    expect(h.sdk.sessions[0]?.interrupts).toBe(1);
    expect(since().filter((u) => u.state === "idle")).toMatchObject([
      { stopReason: "cancelled" },
    ]);
    h.close();
  });
});
