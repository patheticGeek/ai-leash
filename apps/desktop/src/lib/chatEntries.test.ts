import { describe, expect, it } from "vitest";
import {
  appendChunk,
  appendStatus,
  appendToolCall,
  applyPlan,
  breakMessage,
  type Entry,
  messagesToEntries,
  updateToolCall,
} from "./chatEntries";
import type { PlanEvent } from "./generated/chatEvents";
import type { PersistedMessage } from "./tauriApi";

function event(notice: PersistedMessage["notice"]): PersistedMessage {
  return {
    id: 1,
    role: "event",
    content: "The user took over Task 70 (Fix it); …",
    toolCalls: null,
    createdAt: 10,
    durationSeconds: null,
    fromConversationId: "task-chat",
    attachments: [],
    notice,
  };
}

describe("messagesToEntries", () => {
  it("keeps a follow event's notice on its note", () => {
    expect(messagesToEntries([event("taken_over")])).toEqual([
      {
        kind: "note",
        from: "task-chat",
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
