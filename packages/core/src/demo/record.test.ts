import { describe, expect, it } from "vitest";
import { messagesToEntries } from "../transcript/threadEntries.ts";
import type { PersistedMessage } from "../types/threads.ts";
import { sceneStateAt } from "./player.ts";
import {
  MAX_SLOT_MS,
  MIN_SLOT_MS,
  scenarioFromMessages,
  streamPieces,
} from "./record.ts";
import { parseScenario, sceneDuration } from "./scenario.ts";

let nextId = 1;
function message(
  role: string,
  content: string,
  createdAt: number,
  extra: Partial<PersistedMessage> = {},
): PersistedMessage {
  return {
    id: nextId++,
    role,
    content,
    toolCalls: null,
    createdAt,
    durationSeconds: null,
    fromThreadId: null,
    attachments: [],
    notice: null,
    turnReport: null,
    ...extra,
  };
}

const report = { tokens: { input: 12 }, costs: [], compactions: 0 };

const THREAD: PersistedMessage[] = [
  message("user", "Fix the parser", 100, { turnReport: report }),
  message("thinking", "Looking at it.", 103),
  message("assistant", "Let me read it.", 103, {
    toolCalls: [
      {
        id: "t1",
        function: { name: "read_file", arguments: { path: "src/p.ts" } },
      },
      { id: null, function: { name: "grep", arguments: { q: "x" } } },
    ],
  }),
  message("tool", "file contents", 104),
  message("tool", "3 matches", 104),
  message(
    "plan",
    JSON.stringify({
      planId: "p",
      plan: {
        kind: "items",
        entries: [{ content: "Fix", status: "completed" }],
      },
    }),
    105,
  ),
  message("assistant", "Fixed it. The parser now handles empty input.", 160, {
    durationSeconds: 60,
  }),
  message("status", "Compacting", 161),
  message("user", "Thanks", 200),
  message("assistant", "You're welcome.", 201),
];

describe("scenarioFromMessages", () => {
  const scenario = scenarioFromMessages(THREAD, { id: "c1", title: "Parser" });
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
    const loaded = messagesToEntries(THREAD);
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
    expect(replayed[0]).toMatchObject({ role: "user", report });
    expect(end.threads.c1.running).toBe(false);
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
        ? [s.event.payload.id]
        : [],
    );
    expect(calls[0]).toBe("t1");
    expect(calls[1]).toMatch(/^call-\d+-1$/);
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
