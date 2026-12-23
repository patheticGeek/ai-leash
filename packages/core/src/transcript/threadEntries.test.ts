import { describe, expect, it } from "vitest";
import type { PlanEvent } from "../types/generated/threadEvents.ts";
import type { PersistedMessage } from "../types/threads.ts";
import {
  agentSwitchLabel,
  appendAgentSwitch,
  appendChunk,
  appendCompaction,
  appendStatus,
  appendToolCall,
  appendTurnStart,
  applyPlan,
  applyToolOutput,
  applyToolResult,
  attachTurnReport,
  breakMessage,
  type Entry,
  messagesToEntries,
  updateToolCall,
} from "./threadEntries.ts";

function event(notice: PersistedMessage["notice"]): PersistedMessage {
  return {
    id: 1,
    role: "event",
    content: "The user took over Task 70 (Fix it); …",
    toolCalls: null,
    createdAt: 10,
    durationSeconds: null,
    fromThreadId: "task-thread",
    attachments: [],
    notice,
    turnReport: null,
  };
}

describe("messagesToEntries", () => {
  it("keeps a follow event's notice on its note", () => {
    expect(messagesToEntries([event("taken_over")])).toEqual([
      {
        kind: "note",
        from: "task-thread",
        content: "The user took over Task 70 (Fix it); …",
        time: 10_000,
        notice: "taken_over",
      },
    ]);
  });

  it("leaves a plain note without one", () => {
    expect(messagesToEntries([event(null)])[0]).not.toHaveProperty("notice");
  });
});

describe("ACP status lines and message breaks", () => {
  it("rebuilds a status row as a status entry", () => {
    const status = { ...event(null), role: "status", content: "Info: a.ts" };
    expect(messagesToEntries([status])).toEqual([
      { kind: "status", content: "Info: a.ts" },
    ]);
  });

  it("rebuilds a turn_start row, and starts a new reply after a live one", () => {
    const row = { ...event(null), role: "turn_start", content: "" };
    expect(messagesToEntries([row])).toEqual([
      { kind: "turn_start", time: 10_000 },
    ]);
    let entries: Entry[] = appendChunk([], "started");
    entries = appendTurnStart(entries, 5);
    entries = appendChunk(entries, "it finished");
    expect(entries).toEqual([
      expect.objectContaining({ content: "started", isClosed: true }),
      { kind: "turn_start", time: 5 },
      expect.objectContaining({ content: "it finished" }),
    ]);
  });

  it("starts a new reply after a message break", () => {
    let entries: Entry[] = appendChunk([], "First.");
    entries = appendChunk(entries, " Still first.");
    entries = breakMessage(entries);
    entries = appendChunk(entries, "Second.");
    expect(
      entries.map((e) => (e.kind === "text" ? e.content : e.kind)),
    ).toEqual(["First. Still first.", "Second."]);
  });

  it("keeps a status line out of the reply text around it", () => {
    let entries: Entry[] = appendChunk([], "Creating it.");
    entries = appendStatus(entries, "Info: a.ts");
    entries = appendChunk(entries, "Done.");
    expect(entries.map((e) => e.kind)).toEqual(["text", "status", "text"]);
  });

  it("patches a tool call with what an update sets", () => {
    const entries = appendToolCall([], {
      id: "t1",
      name: "Preparing file…",
      arguments: {},
      kind: "edit",
      locations: [],
    });
    const updated = updateToolCall(entries, {
      id: "t1",
      name: "Write a.ts",
      locations: ["/p/a.ts"],
    });
    expect(updated[0]).toEqual({
      kind: "tool",
      callId: "t1",
      name: "Write a.ts",
      args: {},
      toolKind: "edit",
      locations: ["/p/a.ts"],
    });
  });
});

describe("live tool output", () => {
  const call = () =>
    appendToolCall([], {
      id: "t1",
      name: "`make`",
      arguments: {},
      kind: "execute",
      locations: [],
    });

  it("shows what a running call has output so far, replaced each time", () => {
    let entries = applyToolOutput(call(), { id: "t1", output: "a\n" });
    entries = applyToolOutput(entries, { id: "t1", output: "a\nb\n" });
    expect(entries[0]).toMatchObject({ liveOutput: "a\nb\n" });
    expect(entries[0]).not.toHaveProperty("result");
  });

  it("drops it for the result, and ignores output after the result", () => {
    let entries = applyToolOutput(call(), { id: "t1", output: "a\n" });
    entries = applyToolResult(entries, { id: "t1", result: "a\nb" });
    entries = applyToolOutput(entries, { id: "t1", output: "late" });
    expect(entries[0]).toMatchObject({ result: "a\nb" });
    expect(entries[0]).not.toHaveProperty("liveOutput");
  });
});

describe("plans", () => {
  const todo = (done: boolean): PlanEvent => ({
    planId: "todos",
    plan: {
      kind: "items",
      entries: [
        { content: "Write it", status: done ? "completed" : "in_progress" },
      ],
    },
  });

  it("updates a plan in place within a turn", () => {
    let entries: Entry[] = applyPlan(appendChunk([], "On it."), todo(false));
    entries = appendChunk(entries, " Writing.");
    entries = applyPlan(entries, todo(true));
    expect(entries.map((e) => e.kind)).toEqual(["text", "plan", "text"]);
    expect(entries[1]).toMatchObject({
      plan: { entries: [{ status: "completed" }] },
    });
  });

  it("starts a new plan row in a later turn, and removes this turn's", () => {
    let entries: Entry[] = applyPlan([], todo(false));
    entries = [
      ...entries,
      { kind: "text", role: "user", content: "Next", time: 0 },
    ];
    entries = applyPlan(entries, todo(true));
    expect(entries.map((e) => e.kind)).toEqual(["plan", "text", "plan"]);
    entries = applyPlan(entries, { planId: "todos", plan: null });
    expect(entries.map((e) => e.kind)).toEqual(["plan", "text"]);
  });

  it("rebuilds a plan row, kind and files from disk", () => {
    const base = event(null);
    const plan: PlanEvent = {
      planId: "plan",
      plan: { kind: "text", text: "Do it", approval: "approved" },
    };
    expect(
      messagesToEntries([
        { ...base, role: "plan", content: JSON.stringify(plan) },
        {
          ...base,
          role: "assistant",
          content: "",
          toolCalls: [
            {
              id: "c1",
              function: { name: "Read a.ts", arguments: {} },
              kind: "read",
              locations: ["/p/a.ts"],
            },
          ],
        },
      ]),
    ).toEqual([
      { kind: "plan", planId: "plan", plan: plan.plan },
      {
        kind: "tool",
        callId: "c1",
        name: "Read a.ts",
        args: {},
        toolKind: "read",
        locations: ["/p/a.ts"],
      },
    ]);
  });
});

describe("compactions", () => {
  it("are a divider entry, with the summary a row holds", () => {
    const row = (content: string): PersistedMessage => ({
      id: 1,
      role: "compaction",
      content,
      toolCalls: null,
      createdAt: 10,
      durationSeconds: null,
      fromThreadId: null,
      attachments: [],
      notice: null,
      turnReport: null,
    });
    expect(messagesToEntries([row("Set up the repo."), row("  ")])).toEqual([
      { kind: "compaction", summary: "Set up the repo.", time: 10_000 },
      { kind: "compaction", time: 10_000 },
    ]);
  });

  it("close the reply before them and take a later summary by id", () => {
    let entries: Entry[] = appendChunk([], "Working.");
    entries = appendCompaction(
      entries,
      { compactionId: "k1", summary: null },
      5,
    );
    entries = appendChunk(entries, "Done.");
    expect(entries.map((e) => e.kind)).toEqual(["text", "compaction", "text"]);
    entries = appendCompaction(
      entries,
      { compactionId: "k1", summary: "Set up the repo." },
      9,
    );
    expect(entries[1]).toEqual({
      kind: "compaction",
      compactionId: "k1",
      summary: "Set up the repo.",
      time: 5,
    });
    // The native "/compact" has no id: always a new entry.
    entries = appendCompaction(
      entries,
      { compactionId: null, summary: "x" },
      12,
    );
    expect(entries).toHaveLength(4);
  });
});

describe("agent switches", () => {
  const change = {
    from: { agent: "Claude Code", model: "Opus" },
    to: { agent: "GitHub Copilot", model: "Auto" },
  };
  const user: Entry = { kind: "text", role: "user", content: "go", time: 1 };

  it("goes before the message just sent, then takes the handoff's progress", () => {
    let entries = appendAgentSwitch([user], change, 2);
    expect(entries.map((e) => e.kind)).toEqual(["agent_switch", "text"]);
    entries = appendAgentSwitch(
      entries,
      { ...change, handoff: "generating" },
      3,
    );
    expect(entries).toHaveLength(2);
    expect(
      agentSwitchLabel((entries[0] as { change: typeof change }).change),
    ).toBe("Claude Code · Opus → GitHub Copilot · Auto · Generating handoff…");
    expect(
      agentSwitchLabel({ ...change, handoff: "handedOff", note: "# Note" }),
    ).toBe("Claude Code · Opus → GitHub Copilot · Auto · Handoff note");
  });

  it("a later switch gets its own divider", () => {
    let entries = appendAgentSwitch([user], change, 2);
    entries = [
      ...entries,
      { kind: "text", role: "assistant", content: "ok", time: 3 },
      { ...user, time: 4 },
    ];
    entries = appendAgentSwitch(
      entries,
      { from: change.to, to: change.from },
      5,
    );
    expect(entries.filter((e) => e.kind === "agent_switch")).toHaveLength(2);
  });

  it("reloads from its row", () => {
    const [entry] = messagesToEntries([
      {
        id: 1,
        role: "agent_switch",
        content: JSON.stringify({ ...change, handoff: "failed" }),
        toolCalls: null,
        createdAt: 1,
        durationSeconds: null,
        fromThreadId: null,
        attachments: [],
        notice: null,
        turnReport: null,
      } as unknown as PersistedMessage,
    ]);
    expect(entry?.kind).toBe("agent_switch");
    expect(agentSwitchLabel((entry as { change: typeof change }).change)).toBe(
      "Claude Code · Opus → GitHub Copilot · Auto · Started without the earlier thread",
    );
  });
});

describe("turn reports", () => {
  const report = { tokens: { input: 5 }, costs: [], compactions: 1 };

  it("goes on the entry that opened the turn", () => {
    const entries: Entry[] = [
      { kind: "text", role: "user", content: "hi", time: 0 },
      { kind: "text", role: "assistant", content: "hello", time: 1 },
      { kind: "turn_start", time: 2 },
      { kind: "text", role: "assistant", content: "more", time: 3 },
    ];
    const next = attachTurnReport(entries, report);
    expect(next[2]).toEqual({ kind: "turn_start", time: 2, report });
    expect(next[0]).toBe(entries[0]);
    expect(attachTurnReport([], report)).toEqual([]);
  });

  it("comes back with the saved transcript", () => {
    const [entry] = messagesToEntries([
      { ...event(null), role: "user", content: "hi", turnReport: report },
    ]);
    expect(entry).toMatchObject({ kind: "text", role: "user", report });
  });
});

describe("a turn's saved time", () => {
  const row = (
    role: string,
    content: string,
    durationSeconds: number | null,
    toolCalls: PersistedMessage["toolCalls"] = null,
  ): PersistedMessage => ({
    ...event(null),
    fromThreadId: null,
    role,
    content,
    durationSeconds,
    toolCalls,
  });
  const call = [
    {
      id: "c1",
      function: { name: "edit", arguments: "{}" },
    },
  ] as PersistedMessage["toolCalls"];

  it("goes on the opener of a turn that ended on a tool call", () => {
    const entries = messagesToEntries([
      row("user", "hi", null),
      row("assistant", "", 42, call),
    ]);
    expect(entries[0]).toMatchObject({ role: "user", durationSeconds: 42 });
  });

  it("opens a background result's turn in a thread saved without its turn_start", () => {
    const result = (name: string) =>
      [
        { id: "r", function: { name, arguments: "{}" } },
      ] as PersistedMessage["toolCalls"];
    const entries = messagesToEntries([
      row("user", "hi", null),
      row("assistant", "started", 3),
      row("assistant", "", null, result("terminal_exited")),
      row("tool", "exited with code 0", null),
      row("assistant", "it built", 5),
    ]);
    expect(entries.map((e) => e.kind)).toEqual([
      "text",
      "text",
      "turn_start",
      "tool",
      "text",
    ]);
    expect(entries[1]).toMatchObject({ durationSeconds: 3 });
  });

  it("doesn't add a second turn_start where one was saved", () => {
    const entries = messagesToEntries([
      row("user", "hi", null),
      row("assistant", "started", null),
      row("turn_start", "", null),
      row("assistant", "", null, [
        { id: "r", function: { name: "sub_agent_result", arguments: "{}" } },
      ] as PersistedMessage["toolCalls"]),
    ]);
    expect(entries.map((e) => e.kind)).toEqual([
      "text",
      "text",
      "turn_start",
      "tool",
    ]);
  });

  it("keeps results that came in together in one turn", () => {
    const result = (name: string) =>
      [
        { id: name, function: { name, arguments: "{}" } },
      ] as PersistedMessage["toolCalls"];
    const entries = messagesToEntries([
      row("user", "hi", null),
      row("assistant", "started", null),
      row("turn_start", "", null),
      row("assistant", "", null, result("sub_agent_result")),
      row("tool", "reviewed", null),
      row("assistant", "", null, result("terminal_exited")),
      row("tool", "exited with code 1", null),
      row("assistant", "both are in", null),
    ]);
    expect(entries.map((e) => e.kind)).toEqual([
      "text",
      "text",
      "turn_start",
      "tool",
      "tool",
      "text",
    ]);
    expect(entries[4]).toMatchObject({ result: "exited with code 1" });
  });

  it("goes on the turn's last reply text when it has one", () => {
    const entries = messagesToEntries([
      row("user", "hi", null),
      row("assistant", "on it", null),
      row("assistant", "", 7, call),
    ]);
    expect(entries[0]).not.toHaveProperty("durationSeconds");
    expect(entries[1]).toMatchObject({ role: "assistant", durationSeconds: 7 });
  });
});
