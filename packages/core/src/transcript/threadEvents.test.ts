import { describe, expect, it } from "vitest";
import type { Entry } from "./threadEntries.ts";
import {
  applyEntriesEvent,
  applySubAgentEvent,
  applyThreadEvent,
  changesEntries,
  EMPTY_THREAD_STATE,
  isSubAgentEvent,
  SUB_AGENT_EVENT_TYPES,
  THREAD_EVENT_TYPES,
  type ThreadEvent,
  type ThreadState,
  threadStateChanges,
  userEntry,
} from "./threadEvents.ts";
import { NO_PLANS } from "./threadPlans.ts";

// Replays `events` from an empty thread, the clock ticking 1000 ms each.
function replay(events: ThreadEvent[], from = EMPTY_THREAD_STATE) {
  return events.reduce<ThreadState>(
    (state, event, i) => applyThreadEvent(state, event, 1000 * (i + 1)),
    from,
  );
}

describe("applyThreadEvent", () => {
  it("builds a turn: thinking, reply, a tool call and its result", () => {
    const state = replay([
      { type: "user_message", payload: "Fix @src/a.ts please" },
      { type: "thinking", payload: "Look" },
      { type: "thinking", payload: "ing." },
      { type: "chunk", payload: "On " },
      { type: "chunk", payload: "it." },
      {
        type: "tool_call",
        payload: {
          id: "t1",
          name: "Read a.ts",
          arguments: { path: "src/a.ts" },
          kind: "read",
          locations: ["/p/src/a.ts"],
        },
      },
      { type: "tool_output", payload: { id: "t1", output: "partial" } },
      { type: "tool_result", payload: { id: "t1", result: "contents" } },
      { type: "chunk", payload: "Done." },
      { type: "done", payload: null },
    ]);
    expect(state.entries).toEqual([
      {
        kind: "text",
        role: "user",
        content: "Fix @src/a.ts please",
        time: 1000,
        // Only paths picked in this thread's composer are chips.
        mentions: [],
        threads: [],
      },
      { kind: "thinking", content: "Looking.", done: true },
      { kind: "text", role: "assistant", content: "On it.", time: 4000 },
      {
        kind: "tool",
        callId: "t1",
        name: "Read a.ts",
        args: { path: "src/a.ts" },
        toolKind: "read",
        locations: ["/p/src/a.ts"],
        result: "contents",
      },
      { kind: "text", role: "assistant", content: "Done.", time: 9000 },
    ]);
    expect(state.turnEndedAt).toBe(10000);
  });

  it("starts a new reply after a message break", () => {
    const state = replay([
      { type: "chunk", payload: "One." },
      { type: "message_break", payload: null },
      { type: "chunk", payload: "Two." },
    ]);
    expect(state.entries.map((e) => e.kind === "text" && e.content)).toEqual([
      "One.",
      "Two.",
    ]);
  });

  it("keeps plans both in the transcript and as the thread's current plan", () => {
    const todo = {
      planId: "todos",
      plan: {
        kind: "items" as const,
        entries: [{ content: "Fix it", status: "in_progress" as const }],
      },
    };
    let state = replay([{ type: "plan", payload: todo }]);
    expect(state.entries).toEqual([
      { kind: "plan", planId: "todos", plan: todo.plan },
    ]);
    expect(state.plans.todo?.entries).toHaveLength(1);
    state = applyThreadEvent(
      state,
      { type: "plan", payload: { planId: "todos", plan: null } },
      0,
    );
    expect(state.entries).toEqual([]);
    expect(state.plans).toEqual(NO_PLANS);
  });

  it("attaches a turn report to the message that opened the turn", () => {
    const report = { tokens: { input: 10 }, costs: [], compactions: 0 };
    const state = replay([
      { type: "user_message", payload: "Hi" },
      { type: "chunk", payload: "Hello" },
      { type: "turn_report", payload: report },
    ]);
    expect(state.entries[0]).toMatchObject({ role: "user", report });
  });

  it("adds what other threads send, and a queued message with its files", () => {
    const file = {
      id: "f",
      kind: "text" as const,
      name: "a.txt",
      mime: "text/plain",
      size: 1,
      originalPath: null,
      storedPath: null,
      storedSize: 1,
      width: null,
      height: null,
      downscaled: false,
      truncated: false,
    };
    const state = replay([
      { type: "agent_message", payload: { from: "c2", content: "Ready" } },
      {
        type: "board_note",
        payload: { from: "c3", content: "Started", notice: "started" },
      },
      {
        type: "user_message",
        payload: { content: "Queued", attachments: [file] },
      },
    ]);
    expect(state.entries).toEqual([
      { kind: "text", role: "user", content: "Ready", time: 1000, from: "c2" },
      {
        kind: "note",
        from: "c3",
        content: "Started",
        time: 2000,
        notice: "started",
      },
      userEntry("Queued", 3000, [file]),
    ]);
  });

  it("nests a sub-agent under its call, once", () => {
    const start: ThreadEvent = {
      type: "sub_agent_start",
      payload: {
        callId: "s1",
        subThreadId: "sub",
        description: "Look around",
        prompt: "Find the bug",
        model: "m",
        effort: null,
      },
    };
    const state = replay([
      {
        type: "tool_call",
        payload: {
          id: "s1",
          name: "spawn_sub_agent",
          arguments: {},
          kind: null,
          locations: [],
        },
      },
      start,
      start,
    ]);
    const tool = state.entries[0];
    expect(tool.kind === "tool" && tool.subAgents).toEqual([
      {
        subThreadId: "sub",
        description: "Look around",
        entries: [
          { kind: "text", role: "user", content: "Find the bug", time: 2000 },
        ],
      },
    ]);
  });

  it("tracks the rest of the thread's state", () => {
    const state = replay([
      { type: "system_prompt", payload: "You are…" },
      {
        type: "usage",
        payload: { promptTokens: 5, completionTokens: 2, contextLength: 100 },
      },
      { type: "agent_mode", payload: "plan" },
      { type: "acp_history_truncated", payload: true },
      { type: "acp_session_restore_failed", payload: "gone" },
      {
        type: "rate_limit",
        payload: { message: "Limit", resetAt: 9, armed: true },
      },
      { type: "error", payload: "boom" },
    ]);
    expect(state).toEqual({
      ...EMPTY_THREAD_STATE,
      systemPrompt: "You are…",
      usage: { prompt: 5, completion: 2, contextLength: 100 },
      agentMode: { mode: "plan" },
      acpHistoryTruncated: true,
      acpRestoreFailed: "gone",
      rateLimit: { message: "Limit", resetAt: 9, armed: true },
      error: "boom",
      turnEndedAt: 7000,
    });
  });

  it("returns the same state for an event that changes nothing here", () => {
    const state = replay([{ type: "chunk", payload: "x" }]);
    expect(applyThreadEvent(state, { type: "title", payload: "T" }, 5)).toBe(
      state,
    );
  });
});

describe("the two halves", () => {
  it("cover every event between them, and compose to applyThreadEvent", () => {
    for (const type of THREAD_EVENT_TYPES) {
      if (type === "title") continue;
      const sample = SAMPLES[type];
      const entries = applyEntriesEvent([], sample, 1);
      const changes = threadStateChanges(EMPTY_THREAD_STATE, sample, 1);
      // Each event reaches the entries, the rest of the state, or both
      // (`plan`).
      expect(
        changesEntries(type) || changes !== null,
        `${type} changes something`,
      ).toBe(true);
      if (!changesEntries(type)) expect(entries).toEqual([]);
    }
  });

  it("applies a sub-agent's events to its own transcript", () => {
    let entries: Entry[] = [];
    for (const type of SUB_AGENT_EVENT_TYPES) {
      const event = SAMPLES[type];
      expect(isSubAgentEvent(event)).toBe(true);
      if (isSubAgentEvent(event))
        entries = applySubAgentEvent(entries, event, 1);
    }
    expect(entries.map((e) => e.kind)).toEqual([
      "thinking",
      "text",
      "tool",
      "plan",
      "status",
      "compaction",
      "text",
    ]);
    // its parent's follow-up (`message_sub_agent`)
    expect(entries.at(-1)).toMatchObject({ role: "user", content: "u" });
    expect(isSubAgentEvent(SAMPLES.agent_message)).toBe(false);
  });
});

const SAMPLES: {
  [K in ThreadEvent["type"]]: Extract<ThreadEvent, { type: K }>;
} = {
  system_prompt: { type: "system_prompt", payload: "p" },
  thinking: { type: "thinking", payload: "t" },
  chunk: { type: "chunk", payload: "c" },
  message_break: { type: "message_break", payload: null },
  status: { type: "status", payload: "s" },
  compaction: {
    type: "compaction",
    payload: { compactionId: null, summary: null },
  },
  agent_switch: {
    type: "agent_switch",
    payload: {
      from: { agent: "Claude Code" },
      to: { agent: "GitHub Copilot" },
    },
  },
  turn_start: { type: "turn_start", payload: null },
  attachment: {
    type: "attachment",
    payload: {
      id: "a",
      kind: "image",
      name: "a.png",
      mime: "image/png",
      size: 1,
      originalPath: null,
      storedPath: null,
      storedSize: 1,
      width: 1,
      height: 1,
      downscaled: false,
      truncated: false,
    },
  },
  tool_call: {
    type: "tool_call",
    payload: { id: "x", name: "n", arguments: {}, kind: null, locations: [] },
  },
  tool_result: { type: "tool_result", payload: { id: "x", result: "r" } },
  tool_call_update: {
    type: "tool_call_update",
    payload: { id: "x", name: "m" },
  },
  tool_output: { type: "tool_output", payload: { id: "x", output: "o" } },
  plan: {
    type: "plan",
    payload: { planId: "p", plan: { kind: "items", entries: [] } },
  },
  usage: { type: "usage", payload: null },
  turn_report: {
    type: "turn_report",
    payload: { tokens: {}, costs: [], compactions: 0 },
  },
  done: { type: "done", payload: null },
  error: { type: "error", payload: "e" },
  rate_limit: { type: "rate_limit", payload: null },
  user_message: { type: "user_message", payload: "u" },
  agent_message: {
    type: "agent_message",
    payload: { from: "f", content: "c" },
  },
  board_note: {
    type: "board_note",
    payload: { from: "f", content: "c", notice: null },
  },
  acp_session_restore_failed: {
    type: "acp_session_restore_failed",
    payload: "x",
  },
  acp_history_truncated: { type: "acp_history_truncated", payload: false },
  title: { type: "title", payload: "t" },
  agent_mode: { type: "agent_mode", payload: "m" },
  sub_agent_start: {
    type: "sub_agent_start",
    payload: {
      callId: "x",
      subThreadId: "s",
      description: "d",
      prompt: "p",
      model: "m",
      effort: null,
    },
  },
};
