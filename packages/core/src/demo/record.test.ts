import { describe, expect, it } from "vitest";
import { isTurnRunning, openedThread } from "../transcript/index.ts";
import { EMPTY_THREAD_STATE } from "../transcript/threadState.ts";
import type { ThreadItem } from "../types/generated/host.ts";
import { sceneStateAt } from "./player.ts";
import {
  MAX_SLOT_MS,
  MIN_SLOT_MS,
  scenarioFromThread,
  streamPieces,
} from "./record.ts";
import { parseScenario, sceneDuration } from "./scenario.ts";

const report = {};
const id = (messageId: number, part = 0) => ({ messageId, part });

const THREAD: ThreadItem[] = [
  {
    type: "user",
    id: id(1),
    at: 100,
    text: "Fix the parser",
    report,
    turnSeconds: 61,
  },
  { type: "thinking", id: id(2), at: 103, text: "Looking at it." },
  { type: "reply", id: id(3), at: 103, text: "Let me read it." },
  {
    type: "tool",
    id: id(3, 1),
    at: 103,
    call: {
      callId: "t1",
      name: "read_file",
      arguments: { path: "src/p.ts" },
    },
    result: "file contents",
  },
  {
    type: "tool",
    id: id(3, 2),
    at: 103,
    call: { name: "grep", arguments: { q: "x" } },
    result: "3 matches",
  },
  {
    type: "plan",
    id: id(6),
    at: 105,
    planId: "p",
    plan: { kind: "items", items: [{ text: "Fix", status: "completed" }] },
  },
  { type: "reply", id: id(7), at: 160, text: "Fixed it. It reads more now." },
  { type: "reply", id: id(8), at: 160, text: "Fixed the tests, too." },
  { type: "status", id: id(9), at: 161, text: "Compacting" },
  { type: "user", id: id(10), at: 200, text: "Thanks" },
  { type: "reply", id: id(11), at: 201, text: "You're welcome." },
];

describe("scenarioFromThread", () => {
  const scenario = scenarioFromThread(THREAD, { id: "c1", title: "Parser" });
  const scene = scenario.scenes[0];

  it("is a valid scenario", () => {
    expect(parseScenario(JSON.parse(JSON.stringify(scenario)))).toEqual(
      scenario,
    );
    expect(scenario.title).toBe("Parser");
  });

  it("replays to the same transcript a reload shows", () => {
    const end = sceneStateAt(scene, sceneDuration(scene));
    const replayed = end.threads.c1.state.entries;
    const loaded = openedThread(EMPTY_THREAD_STATE, {
      items: THREAD,
      info: {},
    }).entries;
    const shape = (e: (typeof loaded)[number]) =>
      e.kind === "text"
        ? `${e.role}:${e.content}`
        : e.kind === "tool"
          ? `tool:${e.name}=${e.result}`
          : e.kind === "thinking"
            ? `thinking:${e.content}`
            : e.kind;
    expect(replayed.map(shape)).toEqual(loaded.map(shape));
    // The report goes on the message that opened its turn.
    expect(replayed[0]).toMatchObject({ role: "user", turn: { report } });
    expect(isTurnRunning(end.threads.c1.state)).toBe(false);
  });

  it("types the user's messages, then sends them", () => {
    const actions = scene.steps.filter((s) => s.kind === "user");
    expect(actions.map((s) => s.kind === "user" && s.action.type)).toEqual([
      "type",
      "send",
      "type",
      "send",
    ]);
  });

  it("keeps times in order, each message within its slot", () => {
    const ats = scene.steps.map((s) => s.at);
    expect(ats).toEqual([...ats].sort((a, b) => a - b));
    // The minute the reply took is cut to the longest slot.
    const fixed = scene.steps.find(
      (s) =>
        s.kind === "event" &&
        s.event.type === "chunk" &&
        s.event.payload.startsWith("Fixed"),
    );
    const read = scene.steps.findLast(
      (s) => s.kind === "event" && s.event.type === "plan",
    );
    expect(fixed && read && fixed.at - read.at).toBeLessThanOrEqual(
      MAX_SLOT_MS,
    );
    expect(fixed && read && fixed.at - read.at).toBeGreaterThan(0);
    for (let i = 1; i < ats.length; i++) {
      expect(ats[i] - ats[i - 1]).toBeLessThanOrEqual(MAX_SLOT_MS);
    }
    expect(MIN_SLOT_MS).toBeLessThan(MAX_SLOT_MS);
  });

  it("gives calls without an id one, so their results still match", () => {
    const calls = scene.steps.flatMap((s) =>
      s.kind === "event" && s.event.type === "tool_call"
        ? [s.event.payload.callId]
        : [],
    );
    expect(calls[0]).toBe("t1");
    expect(calls[1]).toBe("call-3-2");
  });
});

describe("streamPieces", () => {
  it("splits text into a few words each, keeping all of it", () => {
    const text = "one two  three four five\nsix seven";
    const pieces = streamPieces(text);
    expect(pieces.join("")).toBe(text);
    expect(pieces).toEqual(["one two  three ", "four five\nsix ", "seven"]);
    expect(streamPieces("")).toEqual([]);
  });

  it("makes at most 40 pieces of a long reply", () => {
    const long = Array.from({ length: 1000 }, (_, i) => `w${i}`).join(" ");
    expect(streamPieces(long).length).toBeLessThanOrEqual(40);
  });
});
