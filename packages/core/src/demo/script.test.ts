import { describe, expect, it } from "vitest";
import type { PanelEntry } from "../transcript/panelEntry.ts";
import {
  EMPTY_THREAD_STATE,
  type ThreadState,
} from "../transcript/threadState.ts";
import type { PlanItem } from "../types/generated/host.ts";
import { play, playMessage, type ScriptEvent } from "./script.ts";

const START = 1_000_000;

// `events`, a second apart.
const played = (events: ScriptEvent[], from = EMPTY_THREAD_STATE) =>
  events.reduce((state, e, i) => play(state, e, START + i * 1000), from);
const kinds = (state: ThreadState) =>
  state.entries.map((e: PanelEntry) =>
    e.kind === "text" ? e.content : e.kind,
  );

const chunk = (payload: string): ScriptEvent => ({ type: "chunk", payload });
const message = (payload: string): ScriptEvent => ({
  type: "user_message",
  payload,
});

describe("a script's text", () => {
  it("goes on until something else, or another message, comes", () => {
    const state = played([
      chunk("First."),
      chunk(" Still first."),
      { type: "message_break", payload: null },
      chunk("Second."),
      { type: "status", payload: "Info" },
      chunk("Third."),
      { type: "thinking", payload: "Hm" },
      { type: "message_break", payload: null },
      { type: "thinking", payload: "Hm" },
    ]);
    expect(kinds(state)).toEqual([
      "First. Still first.",
      "Second.",
      "status",
      "Third.",
      "thinking",
      "thinking",
    ]);
  });
});

describe("a script's calls", () => {
  const call = {
    callId: "t1",
    name: "Preparing file…",
    arguments: {},
    kind: "edit",
  };

  it("change, run and end by their id", () => {
    const events: ScriptEvent[] = [
      { type: "tool_call", payload: call },
      { type: "tool_call_update", payload: { callId: "t1", name: "a.ts" } },
      { type: "tool_output", payload: { callId: "t1", output: "a" } },
      { type: "tool_result", payload: { callId: "t1", result: "ab" } },
    ];
    const tool = { kind: "tool", id: "2.1", args: {}, toolKind: "edit" };
    expect(played(events.slice(0, 3)).entries).toEqual([
      { ...tool, name: "a.ts", liveOutput: "a" },
    ]);
    expect(played(events).entries).toEqual([
      { ...tool, name: "a.ts", result: "ab" },
    ]);
  });
});

describe("a script's plans", () => {
  const todo = (status: PlanItem["status"]): ScriptEvent => ({
    type: "plan",
    payload: {
      planId: "todos",
      plan: { kind: "items", items: [{ text: "Write it", status }] },
    },
  });

  it("change in place within a turn, and go with it", () => {
    const state = played([
      chunk("On it."),
      todo("in_progress"),
      chunk("Writing."),
      todo("completed"),
      message("Next"),
      todo("pending"),
    ]);
    expect(kinds(state)).toEqual([
      "On it.",
      "plan",
      "Writing.",
      "Next",
      "plan",
    ]);
    expect(state.entries[1]).toMatchObject({
      plan: { items: [{ status: "completed" }] },
    });
    const gone = play(state, { type: "plan", payload: { planId: "todos" } }, 0);
    expect(kinds(gone)).toEqual(["On it.", "plan", "Writing.", "Next"]);
    expect(gone.plans.todo).toBeNull();
  });
});

describe("a script's agent switch", () => {
  const change = { from: { agent: "A" }, to: { agent: "B" } };
  const event = (more = {}): ScriptEvent => ({
    type: "agent_switch",
    payload: { ...change, ...more },
  });

  it("goes before the message just sent, then says how the handoff went", () => {
    const state = played([
      chunk("Before."),
      message("Go on"),
      event({ handoff: "generating" }),
      event({ handoff: "handed_off", note: "# Note" }),
    ]);
    expect(kinds(state)).toEqual(["Before.", "agent_switch", "Go on"]);
    expect(state.entries[1]).toMatchObject({
      change: { handoff: "handed_off", note: "# Note" },
    });
    const later = played([chunk("Ok"), message("Back"), event()], state);
    expect(kinds(later).filter((k) => k === "agent_switch")).toHaveLength(2);
  });
});

describe("a script's turns", () => {
  it("run from what starts them until they end, with what they came to", () => {
    const report = { compactions: 1 };
    const running = played([
      message("Go"),
      { type: "error", payload: "No connection" },
      { type: "agent_message", payload: { fromThreadId: "t2", text: "Hi" } },
      chunk("Hello"),
    ]);
    expect(running.info).toEqual({
      runningSince: 1002,
      lastTurn: { id: 1_001_000, outcome: "failed", endedAt: 1001 },
    });
    const done = played(
      [
        { type: "turn_report", payload: report },
        { type: "done", payload: null },
      ],
      running,
    );
    expect(done.entries[1]).toMatchObject({ from: "t2", turn: { report } });
    expect(done.info.runningSince).toBeUndefined();
  });

  it("say when a usage limit stops one, and when it's over", () => {
    const limit = { message: "Limit", resetsAt: 2000 };
    const limited = played([{ type: "rate_limit", payload: limit }]);
    expect(limited.info.rateLimit).toEqual(limit);
    const over = play(limited, { type: "rate_limit", payload: null }, 0);
    expect(over.info.rateLimit).toBeUndefined();
  });

  it("start with the user's message, and all that goes with it", () => {
    const sent = { text: "See @a.ts", files: ["a.ts"], threads: ["t2"] };
    const state = playMessage(EMPTY_THREAD_STATE, sent, START);
    expect(state.entries).toMatchObject([
      { content: "See @a.ts", mentions: ["a.ts"], threads: ["t2"] },
    ]);
    expect(state.info.runningSince).toBe(1000);
  });
});
