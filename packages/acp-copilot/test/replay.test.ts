import { describe, expect, it } from "vitest";
import {
  type Answer,
  type Fixture,
  harness,
  loadFixture,
  messages,
  openV2,
  promptV2,
  type Update,
  until,
} from "./replay.js";

/**
 * Recorded `@microsoft/copilot-sdk` 2.0.15 event streams (from the SDK
 * probes, scrubbed) replayed through the engine and the real acp-core
 * agent, checked against the ACP updates a client receives.
 *
 * The Task 126 problems (`docs/research/copilot-vs-claude-transcripts.md`)
 * each have a check here: every chunk has a `messageId`, tools have real
 * titles from the start, results arrive as `content` (not `rawOutput` only),
 * Copilot's `Info:` lines are notices (never reply text) and `task_complete`
 * never shows as a tool call.
 */

const kinds = (turn: Update[]) => turn.map((u) => u.sessionUpdate);
const tools = (turn: Update[]) =>
  turn.filter((u) => u.sessionUpdate === "tool_call_update");
const replyChunks = (turn: Update[]) =>
  turn.filter(
    (u) =>
      u.sessionUpdate === "agent_message_chunk" ||
      u.sessionUpdate === "agent_thought_chunk",
  );

/** The fixture's own data for `type` events, in order. */
function sdkEvents(f: Fixture, type: string) {
  return f.turns
    .flat()
    .filter((e) => e.type === type && "data" in e)
    .map((e) => (e as { data: Record<string, unknown> }).data);
}

/** No chunk without a messageId, and none of them carrying `Info:` text. */
function expectCleanReplies(turn: Update[]) {
  for (const u of replyChunks(turn)) {
    expect(typeof u.messageId).toBe("string");
    expect(u.messageId).not.toBe("");
    expect((u.content as { text: string }).text).not.toMatch(/^Info:/);
  }
}

describe("text streaming", () => {
  it("streams tagged chunks once, with the SDK's message ids", async () => {
    const f = loadFixture("text-streaming");
    const h = harness(f, { ledger: true });
    const sessionId = await openV2(h, { ledger: true });
    expect(sessionId).toBe("copilot-session-1");
    const { messageId, turn } = await promptV2(h, sessionId);

    const user = sdkEvents(f, "user.message")[0] as { messageId: string };
    expect(messageId).toBe(user.messageId);
    expect(turn[0]).toMatchObject({ sessionUpdate: "user_message", messageId });

    const full = sdkEvents(f, "assistant.message").at(-1) as {
      messageId: string;
      content: string;
    };
    const deltas = sdkEvents(f, "assistant.message_delta");
    const chunks = turn.filter(
      (u) => u.sessionUpdate === "agent_message_chunk",
    );
    // one chunk per delta; the full message repeats them and adds nothing
    expect(chunks).toHaveLength(deltas.length);
    expect(messages(turn)).toEqual(new Map([[full.messageId, full.content]]));
    expectCleanReplies(turn);
    h.close();
  });

  it("reports measured usage, and the multiplier only as billing", async () => {
    const f = loadFixture("text-streaming");
    const h = harness(f, { ledger: true });
    const sessionId = await openV2(h, { ledger: true });
    const { turn } = await promptV2(h, sessionId);
    const u = sdkEvents(f, "assistant.usage")[0] as Record<string, number>;
    await until(() => h.ledger.length === 1);
    expect(h.ledger[0]).toMatchObject({
      sessionId,
      inputTokens: u.inputTokens,
      outputTokens: u.outputTokens,
      billing: { kind: "premium_request_multiplier", value: u.cost },
      source: "copilot:assistant.usage",
    });
    // context gauge only: no USD `cost` from the multiplier
    for (const x of turn.filter((x) => x.sessionUpdate === "usage_update"))
      expect(x).not.toHaveProperty("cost");
    const idle = turn.at(-1);
    expect(idle).toMatchObject({
      sessionUpdate: "state_update",
      state: "idle",
      stopReason: "end_turn",
      usage: { inputTokens: u.inputTokens, outputTokens: u.outputTokens },
    });
    h.close();
  });

  it("drops the exploration-guidance `session.info` by its infoType", async () => {
    const f = loadFixture("text-streaming");
    const h = harness(f);
    const sessionId = await openV2(h);
    // the probe's info event arrived before user.message; replay it in-turn
    const info = sdkEvents(f, "session.info")[0] as { infoType: string };
    expect(info.infoType).toBe("search_subagent_exploration_guidance");
    const { turn } = await promptV2(h, sessionId);
    expect(kinds(turn)).not.toContain("notice");
    expectCleanReplies(turn);
    h.close();
  });
});

describe("shell", () => {
  it("names the call by its description and asks with a command subject", async () => {
    const f = loadFixture("shell-approve");
    const h = harness(f);
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);

    const [start, end] = tools(turn);
    expect(start).toMatchObject({
      title: "Write hi to out.txt",
      kind: "execute",
      status: "in_progress",
      rawInput: { command: "echo hi > out.txt" },
    });
    expect(h.permissions).toHaveLength(1);
    const ask = h.permissions[0] as Record<string, unknown>;
    expect(ask.subject).toMatchObject({
      type: "command",
      command: "echo hi > out.txt",
      cwd: "/workspace",
    });
    expect(
      (ask.options as { optionId: string }[]).map((o) => o.optionId),
    ).toContain("allow-once");
    expect(h.client.sessions[0]?.decisions).toEqual([{ kind: "approve-once" }]);
    // a result the user can read, not "(no output)"
    expect(end).toMatchObject({ status: "completed" });
    expect(end?.content).toEqual([
      {
        type: "content",
        content: { type: "text", text: "Exited with code 0" },
      },
    ]);
    expectCleanReplies(turn);
    h.close();
  });

  it("streams shell output and ends with what the shell printed", async () => {
    const f = loadFixture("shell-output");
    const h = harness(f);
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    const printed = (sdkEvents(f, "tool.shell_output")[0] as { text: string })
      .text;
    const chunk = turn.find(
      (u) => u.sessionUpdate === "tool_call_content_chunk",
    );
    expect(chunk).toBeDefined();
    const end = tools(turn).at(-1);
    expect(end).toMatchObject({ status: "completed" });
    expect(end?.content).toEqual([
      { type: "content", content: { type: "text", text: printed } },
    ]);
    // `ls` can't be remembered (the SDK says so), so no "allow always"
    const ask = h.permissions[0] as { options: { optionId: string }[] };
    expect(ask.options.map((o) => o.optionId)).toEqual([
      "allow-once",
      "reject-once",
    ]);
    h.close();
  });

  it("rejects on reject; no allow-always for a redirection", async () => {
    const f = loadFixture("shell-reject");
    const h = harness(f, {
      answer: () => ({ outcome: "selected", optionId: "reject-once" }),
    });
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    const ask = h.permissions[0] as {
      options: { optionId: string; name: string }[];
    };
    // the SDK's promptRequest won't remember a command that writes a file
    expect(ask.options.map((o) => o.optionId)).not.toContain("allow-always");
    expect(h.client.sessions[0]?.decisions).toEqual([{ kind: "reject" }]);
    const end = tools(turn).at(-1);
    expect(end).toMatchObject({ status: "failed" });
    expect(JSON.stringify(end?.content)).toContain(
      "The user rejected this tool call",
    );
    h.close();
  });
});

describe("files", () => {
  it("titles reads and edits by path, with diffs in the ask and the result", async () => {
    const f = loadFixture("file-edit");
    const h = harness(f);
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);

    expect(turn.some((u) => u.sessionUpdate === "agent_thought_chunk")).toBe(
      true,
    );
    const starts = tools(turn).filter((u) => u.status === "in_progress");
    expect(starts.map((u) => [u.title, u.kind])).toEqual([
      ["Read notes.txt", "read"],
      ["Edit hello.txt, notes.txt", "edit"],
    ]);
    expect(starts[1]?.locations).toEqual([
      { path: "/workspace/hello.txt" },
      { path: "/workspace/notes.txt" },
    ]);

    // one read ask and two write asks, each about one file
    expect(h.permissions).toHaveLength(3);
    const titles = h.permissions.map((p) => p.title);
    expect(titles).toEqual([
      "Read file: /workspace/notes.txt",
      "Create file: hello.txt",
      "Update file: notes.txt",
    ]);
    const write = JSON.stringify(h.permissions[2]);
    expect(write).toContain("diff");
    expect(write).toContain("BETA");

    // the view's result is its text, the patch's result a diff
    const ends = tools(turn).filter((u) => u.status === "completed");
    expect(ends[0]?.content).toEqual([
      {
        type: "content",
        content: { type: "text", text: "alpha\nbeta\ngamma\n" },
      },
    ]);
    expect(JSON.stringify(ends[1]?.content)).toContain("diff");
    expectCleanReplies(turn);
    h.close();
  });

  it("asks about a read outside the folder by its full path", async () => {
    const f = loadFixture("read-outside");
    const h = harness(f);
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    expect(tools(turn)[0]).toMatchObject({
      title: "Read /etc/hostname",
      kind: "read",
    });
    expect(h.permissions.length).toBe(2);
    for (const p of h.permissions)
      expect(p.subject).toMatchObject({
        type: "tool_call",
        toolCall: { title: "Read /etc/hostname", kind: "read" },
      });
    expect(tools(turn).at(-1)?.content).toEqual([
      { type: "content", content: { type: "text", text: "example-host\n" } },
    ]);
    h.close();
  });
});

describe("permission levels", () => {
  it("maps each level to its Copilot mode, Ask first by default", async () => {
    const f = loadFixture("text-streaming");
    for (const [level, mode] of [
      [undefined, "manual"],
      ["ask-first", "manual"],
      ["auto-review", "assisted"],
      ["full-access", "allow-all"],
    ] as const) {
      const h = harness(f);
      await openV2(h, level ? { level } : {});
      expect(h.client.created[0]?.permissions?.mode).toBe(mode);
      h.close();
    }
  });

  it("changes the Copilot mode with session/set_config_option", async () => {
    const h = harness(loadFixture("text-streaming"));
    const sessionId = await openV2(h);
    await h.agent.request("session/set_config_option", {
      sessionId,
      configId: "permission-level",
      type: "id",
      value: "auto-review",
    });
    expect(h.client.sessions[0]?.modes).toEqual(["assisted"]);
    h.close();
  });

  it("Auto-review approves on the judge's approve without asking", async () => {
    const f = loadFixture("assisted");
    const h = harness(f);
    const sessionId = await openV2(h, { level: "auto-review" });
    await promptV2(h, sessionId, "ls");
    const { turn } = await promptV2(h, sessionId, "rm");
    expect(h.permissions).toEqual([]);
    expect(h.client.sessions[0]?.decisions).toEqual([{ kind: "approve-once" }]);
    expect(tools(turn).at(-1)).toMatchObject({ status: "completed" });
    h.close();
  });

  it("Auto-review asks when the judge doesn't say approve", async () => {
    const f = structuredClone(loadFixture("assisted"));
    for (const e of f.turns.flat())
      if (e.type === "permission.requested" && "data" in e) {
        const a = e.data.assistedApprovalAssessment as Record<string, unknown>;
        a.recommendation = "review";
        a.rationale = "Deletes files.";
      }
    const h = harness(f);
    const sessionId = await openV2(h, { level: "auto-review" });
    await promptV2(h, sessionId, "ls");
    await promptV2(h, sessionId, "rm");
    expect(h.permissions).toHaveLength(1);
    expect(h.permissions[0]?.description).toContain(
      "Safety check: Deletes files.",
    );
    h.close();
  });

  it("Ask first asks even when a judge assessment is present", async () => {
    const f = loadFixture("assisted");
    const h = harness(f);
    const sessionId = await openV2(h, { level: "ask-first" });
    await promptV2(h, sessionId, "ls");
    await promptV2(h, sessionId, "rm");
    expect(h.permissions).toHaveLength(1);
    const ask = h.permissions[0] as {
      options: { optionId: string; name: string }[];
    };
    expect(ask.options.find((o) => o.optionId === "allow-always")?.name).toBe(
      "Always allow `rm` in this thread",
    );
    h.close();
  });

  it("remembers an allow-always for the SDK's command identifiers", async () => {
    const f = loadFixture("assisted");
    const h = harness(f, {
      answer: () => ({ outcome: "selected", optionId: "allow-always" }),
    });
    const sessionId = await openV2(h);
    await promptV2(h, sessionId, "ls");
    await promptV2(h, sessionId, "rm");
    expect(h.client.sessions[0]?.decisions).toEqual([
      {
        kind: "approve-for-session",
        approval: { kind: "commands", commandIdentifiers: ["rm"] },
      },
    ]);
    h.close();
  });
});

describe("cancel", () => {
  it("aborts while a permission is pending and closes the call as cancelled", async () => {
    const f = loadFixture("abort-pending-permission");
    let answer!: (a: Answer) => void;
    const h = harness(f, {
      answer: () =>
        new Promise<Answer>((r) => {
          answer = r;
        }),
    });
    const sessionId = await openV2(h);
    const mark = h.updates.length;
    await h.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "sleep" }],
    });
    await until(() => h.permissions.length === 1);
    await h.agent.notify("session/cancel", { sessionId });
    answer({ outcome: "cancelled" });
    await until(() => h.updates.slice(mark).some((u) => u.state === "idle"));
    const turn = h.updates.slice(mark);
    const session = h.client.sessions[0];
    expect(session?.aborts).toBe(1);
    expect(session?.decisions).toHaveLength(1);
    expect(tools(turn).at(-1)).toMatchObject({ status: "cancelled" });
    expect(turn.at(-1)).toMatchObject({
      state: "idle",
      stopReason: "cancelled",
    });
    expectCleanReplies(turn);
    h.close();
  });

  it("aborts a running call, then the next turn runs normally", async () => {
    const f = loadFixture("abort-mid-tool");
    const h = harness(f);
    const sessionId = await openV2(h, { level: "full-access" });
    const mark = h.updates.length;
    await h.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "sleep" }],
    });
    await until(() =>
      h.updates.slice(mark).some((u) => u.sessionUpdate === "tool_call_update"),
    );
    await h.agent.notify("session/cancel", { sessionId });
    await until(() => h.updates.slice(mark).some((u) => u.state === "idle"));
    const first = h.updates.slice(mark);
    expect(tools(first).at(-1)).toMatchObject({ status: "cancelled" });
    expect(first.at(-1)).toMatchObject({ stopReason: "cancelled" });

    const { turn } = await promptV2(h, sessionId);
    expect(tools(turn)).toEqual([]);
    expect(turn.at(-1)).toMatchObject({ stopReason: "end_turn" });
    expect(messages(turn).size).toBe(1);
    h.close();
  });
});

describe("cancel with a background shell running", () => {
  // In the order a probe of 2.0.15 recorded (scratch, 2026-12-19): after an
  // abort, `assistant.idle {aborted}` comes at once but `session.idle` only
  // once the background shell ends, after the model was told and answered.
  const msg = (messageId: string, content: string) => ({
    type: "assistant.message",
    data: { messageId, content, toolRequests: [] },
  });
  const f: Fixture = {
    source: "synthetic, in the recorded order",
    notes: "abort while a background shell runs",
    turns: [
      [
        { type: "user.message", data: { messageId: "u1", content: "sleep" } },
        {
          type: "tool.execution_start",
          data: {
            toolCallId: "bash1",
            toolName: "bash",
            arguments: { command: "sleep 20", mode: "async" },
          },
        },
        {
          type: "tool.execution_complete",
          data: {
            toolCallId: "bash1",
            success: true,
            result: {
              content: "<command started in background with shellId: 0>",
            },
          },
        },
        msg("m1", "Started in the background."),
        { type: "assistant.idle", data: {} },
        { type: "@abort" },
        { type: "abort", data: { reason: "user_initiated" } },
        {
          type: "session.info",
          data: {
            infoType: "cancellation",
            message: "Operation cancelled by user",
          },
          ephemeral: true,
        },
        { type: "assistant.idle", data: { aborted: true } },
      ],
      [
        // The cancelled turn's tail, still running when the next prompt goes.
        {
          type: "tool.execution_start",
          data: {
            toolCallId: "read1",
            toolName: "read_bash",
            arguments: { shellId: "0", delay: 0 },
          },
        },
        {
          type: "tool.execution_complete",
          data: {
            toolCallId: "read1",
            success: true,
            result: { content: "slept" },
          },
        },
        msg("m2", "Done! It slept."),
        { type: "session.idle", data: { aborted: true } },
        { type: "user.message", data: { messageId: "u2", content: "hi" } },
        msg("m3", "Hello."),
        { type: "session.idle", data: {} },
      ],
    ],
  };

  it("ends the turn at the abort and keeps its tail out of the next turn", async () => {
    const h = harness(f, {
      answer: () => ({ outcome: "selected", optionId: "allow-once" }),
    });
    const sessionId = await openV2(h, { level: "full-access" });
    const mark = h.updates.length;
    await h.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "sleep" }],
    });
    await until(() =>
      h.updates
        .slice(mark)
        .some((u) => u.sessionUpdate === "agent_message_chunk"),
    );
    await h.agent.notify("session/cancel", { sessionId });
    await until(() => h.updates.slice(mark).some((u) => u.state === "idle"));
    const first = h.updates.slice(mark);
    expect(first.at(-1)).toMatchObject({ stopReason: "cancelled" });

    const { turn } = await promptV2(h, sessionId, "hi");
    expect(JSON.stringify(turn)).not.toContain("read1");
    expect(JSON.stringify(turn)).not.toContain("slept");
    expect([...messages(turn).values()]).toEqual(["Hello."]);
    expect(turn.at(-1)).toMatchObject({ stopReason: "end_turn" });
    h.close();
  });
});

describe("errors", () => {
  it("ends the turn with the SDK's error on the idle state", async () => {
    const f = loadFixture("model-error");
    const h = harness(f);
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    const err = sdkEvents(f, "session.error")[0] as { message: string };
    expect(turn).toContainEqual({
      sessionUpdate: "notice",
      severity: "error",
      title: err.message,
    });
    expect(turn.at(-1)).toMatchObject({
      state: "idle",
      stopReason: "error",
      error: { message: err.message },
    });
    h.close();
  });
});

describe("session setup", () => {
  it("sends the system message and memory-off on create and on resume", async () => {
    const f = loadFixture("text-streaming");
    const h = harness(f);
    await openV2(h, { systemPrompt: "Project rules." });
    await h.agent.request("session/resume", {
      sessionId: "copilot-session-1",
      cwd: "/workspace",
      systemPrompt: {
        mode: "append",
        content: [{ type: "text", text: "Project rules." }],
      },
    });
    const created = h.client.created[0];
    const resumed = h.client.resumed[0];
    expect(resumed?.id).toBe("copilot-session-1");
    for (const o of [created, resumed?.options]) {
      expect(o?.systemMessage).toEqual({
        mode: "append",
        content: "Project rules.",
      });
      // every default explicit (settings.ts has each value's source)
      expect(o?.state).toEqual({
        memory: { enabled: false },
        infiniteSessions: {
          enabled: true,
          backgroundCompactionThreshold: 0.8,
          bufferExhaustionThreshold: 0.95,
        },
      });
      expect(o?.execution).toEqual({
        autopilot: { continuationEnabled: false, maxContinues: 0 },
      });
      expect(o?.interaction?.askUserVariant).toBe("elicitation");
      expect(o?.instructions).toBeUndefined();
      expect(o?.workingDirectory).toBe("/workspace");
      expect(o?.events?.streaming).toBe(true);
    }
    h.close();
  });

  it("hides Copilot's task_complete turn-end marker", async () => {
    // Autopilot ends a turn with `task_complete`; `copilot --acp` sends it as
    // a "Task completion" call. Built from the probe's shapes.
    const f: Fixture = {
      source: "synthetic, in the shapes of text-streaming.json",
      notes: "task_complete start/complete around a final message",
      turns: [
        [
          { type: "user.message", data: { messageId: "u1", content: "hi" } },
          {
            type: "assistant.message",
            data: { messageId: "m1", content: "Did it.", toolRequests: [] },
          },
          {
            type: "tool.execution_start",
            data: {
              toolCallId: "tc",
              toolName: "task_complete",
              arguments: { summary: "Did it." },
            },
          },
          {
            type: "tool.execution_complete",
            data: { toolCallId: "tc", success: true, result: { content: "" } },
          },
          { type: "session.idle", data: {} },
        ],
      ],
    };
    const h = harness(f);
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    expect(tools(turn)).toEqual([]);
    expect(messages(turn)).toEqual(new Map([["m1", "Did it."]]));
    h.close();
  });

  it("sends task_complete's summary as the reply when the message is empty", async () => {
    // Newer Copilot: the closing `assistant.message` is empty and the reply
    // is only the call's `summary`, sometimes repeated as a message after.
    const f: Fixture = {
      source: "synthetic, in the shapes of a Copilot 1.0 autopilot turn",
      notes: "empty message, then task_complete with the summary",
      turns: [
        [
          { type: "user.message", data: { messageId: "u1", content: "hi" } },
          {
            type: "assistant.message",
            data: { messageId: "m1", content: "", toolRequests: [] },
          },
          {
            type: "tool.execution_start",
            data: {
              toolCallId: "tc",
              toolName: "task_complete",
              arguments: { summary: "Hello! What can I do?" },
            },
          },
          {
            type: "tool.execution_complete",
            data: { toolCallId: "tc", success: true, result: { content: "" } },
          },
          {
            type: "assistant.message",
            data: {
              messageId: "m2",
              content: "Hello! What can I do?",
              toolRequests: [],
            },
          },
          { type: "session.idle", data: {} },
        ],
      ],
    };
    const h = harness(f);
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    expect(tools(turn)).toEqual([]);
    expect(messages(turn)).toEqual(new Map([["tc", "Hello! What can I do?"]]));
    h.close();
  });
});

describe("v1 client", () => {
  it("gets tagged chunks, titled calls and content, and no notices as text", async () => {
    const f = loadFixture("shell-output");
    const h = harness(f, { proto: 1 });
    const v1 = h.v1 as NonNullable<typeof h.v1>;
    await v1.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: "test", version: "0" },
    });
    const { sessionId } = await v1.request("session/new", {
      cwd: "/workspace",
      mcpServers: [],
    });
    const res = await v1.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "ls" }],
    });
    expect(res.stopReason).toBe("end_turn");
    await until(() =>
      h.updates.some(
        (u) =>
          u.sessionUpdate === "tool_call_update" && u.status === "completed",
      ),
    );
    const call = h.updates.find((u) => u.sessionUpdate === "tool_call");
    expect(call).toMatchObject({
      title: "List current directory",
      kind: "execute",
    });
    expect(kinds(h.updates)).not.toContain("notice");
    expectCleanReplies(h.updates);
    const end = h.updates.find(
      (u) => u.sessionUpdate === "tool_call_update" && u.status === "completed",
    );
    expect(end?.content).toBeDefined();
    h.close();
  });
});
