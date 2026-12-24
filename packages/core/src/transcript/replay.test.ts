import { describe, expect, it } from "vitest";
import type { PanelEntry } from "./panelEntry.ts";
import { replayEvents } from "./replay.ts";
import type { ThreadEvent } from "./threadEvents.ts";

const user = (content: string): PanelEntry => ({
  kind: "text",
  role: "user",
  content,
  time: 1,
});
const reply = (content: string): PanelEntry => ({
  kind: "text",
  role: "assistant",
  content,
  time: 1,
});
const tool = (callId: string, result?: string): PanelEntry => ({
  kind: "tool",
  callId,
  name: "read",
  args: {},
  ...(result === undefined ? {} : { result }),
});
const chunk = (payload: string): ThreadEvent => ({ type: "chunk", payload });
const call = (id: string): ThreadEvent => ({
  type: "tool_call",
  payload: { id, name: "read", arguments: {}, kind: null, locations: [] },
});
const result = (id: string): ThreadEvent => ({
  type: "tool_result",
  payload: { id, result: "ok" },
});

/** What it comes to, in short. */
const played = (saved: PanelEntry[], ...events: ThreadEvent[]) =>
  replayEvents(
    saved,
    events.map((event) => ({ event, at: 2 })),
  ).map((e) => {
    if (e.kind === "text" || e.kind === "thinking") return e.content;
    return e.kind === "tool" ? `${e.callId}=${e.result}` : e.kind;
  });

describe("replayEvents", () => {
  it.each([
    ["all of it", "Hello world", ["lo wo", "rld"], "Hello world"],
    ["some of it", "Hello wo", ["lo wo", "rld"], "Hello world"],
    ["none of it", "Hello", [" wo", "rld"], "Hello world"],
  ])("adds what a saved reply lacks: it has %s", (_, saved, chunks, whole) => {
    expect(played([user("Hi"), reply(saved)], ...chunks.map(chunk))).toEqual([
      "Hi",
      whole,
    ]);
  });

  it("goes on after the last call that's saved", () => {
    const saved = [user("Hi"), reply("Let me look"), tool("a", "ok")];
    const events = [
      chunk("me look"),
      call("a"),
      result("a"),
      chunk("Found it"),
      call("b"),
    ];
    const whole = ["Hi", "Let me look", "a=ok", "Found it", "b=undefined"];
    expect(played(saved, ...events)).toEqual(whole);
    // Its result came after it was saved.
    const without = [user("Hi"), reply("Let me look"), tool("a")];
    expect(played(without, ...events)).toEqual(whole);
  });

  it("knows a message that's saved already", () => {
    const sent: ThreadEvent = {
      type: "user_message",
      payload: { content: "Go on", attachments: [] },
    };
    expect(played([user("Hi"), user("Go on")], sent, chunk("Yes"))).toEqual([
      "Hi",
      "Go on",
      "Yes",
    ]);
    expect(played([user("Hi")], sent, chunk("Yes"))).toEqual([
      "Hi",
      "Go on",
      "Yes",
    ]);
  });

  it("plays everything on an empty transcript", () => {
    expect(played([], chunk("a"), { type: "status", payload: "x" })).toEqual([
      "a",
      "status",
    ]);
  });
});
