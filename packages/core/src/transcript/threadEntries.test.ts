import { describe, expect, it } from "vitest";
import {
  fileChip,
  mentionedIn,
  type ResolveMention,
  terminalChip,
} from "../text/mentionChips.ts";
import type { Attachment, ThreadItem } from "../types/generated/host.ts";
import type { AgentSwitch } from "./panelEntry.ts";
import { agentSwitchLabel, entryOf, pendingEntry } from "./threadEntries.ts";

type Entry = ThreadItem extends infer Item
  ? Item extends ThreadItem
    ? Omit<Item, "id" | "at">
    : never
  : never;

const item = (entry: Entry, part = 0) =>
  ({ id: { messageId: 7, part }, at: 10, ...entry }) as ThreadItem;
const shown = (entry: Entry) => entryOf(item(entry));

const image: Attachment = {
  id: "a1",
  kind: "image",
  name: "shot.png",
  mime: "image/png",
  size: 9,
};

describe("entryOf", () => {
  it("names an entry after its item, or as the sender does", () => {
    expect(entryOf(item({ type: "status", text: "Hm" }, 2))).toEqual({
      kind: "status",
      id: "7.2",
      content: "Hm",
    });
    expect(
      shown({ type: "user", text: "Hi", clientId: "mine" }),
    ).toHaveProperty("id", "mine");
  });

  it("shows a message with what it mentions, brings and added up to", () => {
    const report = { compactions: 1 };
    expect(
      shown({
        type: "user",
        text: "Look",
        files: ["a.ts"],
        threads: ["t2"],
        attachments: [image],
        fromThreadId: "t3",
        report,
        turnSeconds: 4,
      }),
    ).toEqual({
      kind: "text",
      role: "user",
      id: "7.0",
      content: "Look",
      time: 10_000,
      mentions: ["a.ts"],
      threads: ["t2"],
      attachments: [image],
      from: "t3",
      turn: { report, seconds: 4 },
    });
    expect(shown({ type: "turn_start" })).toEqual({
      kind: "turn_start",
      id: "7.0",
      time: 10_000,
    });
  });

  it("shows a call with what it has so far", () => {
    const call = {
      callId: "c1",
      name: "Edit a.ts",
      arguments: { path: "a.ts" },
      kind: "edit",
      locations: ["/p/a.ts"],
    };
    const entry = {
      kind: "tool",
      id: "7.0",
      name: "Edit a.ts",
      args: { path: "a.ts" },
      toolKind: "edit",
      locations: ["/p/a.ts"],
    };
    expect(shown({ type: "tool", call })).toEqual(entry);
    expect(shown({ type: "tool", call, output: "a" })).toEqual({
      ...entry,
      liveOutput: "a",
    });
    const subAgents = [{ threadId: "s1", description: "Check it" }];
    expect(shown({ type: "tool", call, result: "", subAgents })).toEqual({
      ...entry,
      result: "",
      subAgents,
    });
  });

  it("shows nothing for what's empty, gone or not known here", () => {
    const newer = { type: "poll", question: "?" } as unknown as Entry;
    for (const entry of [
      { type: "reply", text: "" },
      { type: "thinking", text: "" },
      { type: "plan", planId: "p" },
      { type: "plan", planId: "p", plan: { kind: "unknown" } },
      newer,
    ] satisfies Entry[]) {
      expect(shown(entry)).toBeNull();
    }
    expect(
      shown({ type: "reply", text: "", attachments: [image] }),
    ).toMatchObject({ content: "", attachments: [image] });
  });

  it("shows a note as what happened to a task only if it knows that", () => {
    const note = { type: "note", text: "Task 70", fromThreadId: "t2" } as const;
    const plain = {
      kind: "note",
      id: "7.0",
      content: "Task 70",
      time: 10_000,
      from: "t2",
    };
    expect(shown({ ...note, notice: "taken_over" })).toEqual({
      ...plain,
      notice: "taken_over",
    });
    expect(shown({ ...note, notice: "unknown" })).toEqual(plain);
  });
});

describe("agentSwitchLabel", () => {
  const change: AgentSwitch = {
    from: { agent: "Claude Code", model: "Opus" },
    to: { agent: "GitHub Copilot", model: "Auto" },
  };
  const plain = "Claude Code · Opus → GitHub Copilot · Auto";

  it("says how the new agent got the earlier thread", () => {
    expect(agentSwitchLabel(change)).toBe(plain);
    expect(agentSwitchLabel({ ...change, handoff: "seeded" })).toBe(plain);
    expect(agentSwitchLabel({ ...change, handoff: "unknown" })).toBe(plain);
    expect(agentSwitchLabel({ ...change, handoff: "generating" })).toBe(
      `${plain} · Generating handoff…`,
    );
    expect(
      agentSwitchLabel({ ...change, handoff: "handed_off", note: "# Note" }),
    ).toBe(`${plain} · Handoff note`);
    expect(agentSwitchLabel({ ...change, handoff: "failed" })).toBe(
      `${plain} · Started without the earlier thread`,
    );
  });
});

describe("pendingEntry", () => {
  const message = {
    clientId: "mine",
    text: "See @src/a.ts in @terminal:3f9a2c1b",
    attachments: [],
    time: 5,
  };
  const shown = {
    kind: "text",
    role: "user",
    id: "mine",
    content: message.text,
    time: 5,
  };

  // A draft written before a restart: nothing here saw its mentions picked.
  it("has the chips it was sent with, however the text got there", () => {
    const resolve: ResolveMention = (ref) =>
      ref.kind === "file"
        ? fileChip(ref, "file")
        : terminalChip("3f9a2c1b", "Terminal 2");
    const mentioned = mentionedIn(message.text, resolve);
    expect(pendingEntry({ ...message, mentioned })).toEqual({
      ...shown,
      mentions: ["src/a.ts"],
      terminals: [{ handle: "3f9a2c1b", title: "Terminal 2" }],
    });
    expect(pendingEntry(message)).toEqual(shown);
  });
});
