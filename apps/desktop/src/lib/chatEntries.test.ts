import { describe, expect, it } from "vitest";
import {
  appendChunk,
  appendStatus,
  appendToolCall,
  breakMessage,
  type Entry,
  messagesToEntries,
  updateToolTitle,
} from "./chatEntries";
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

  it("renames a tool call when its title arrives", () => {
    const entries = appendToolCall([], {
      id: "t1",
      name: "Preparing file…",
      arguments: {},
    });
    expect(
      updateToolTitle(entries, { id: "t1", name: "Write a.ts" })[0],
    ).toMatchObject({ kind: "tool", name: "Write a.ts" });
  });
});
