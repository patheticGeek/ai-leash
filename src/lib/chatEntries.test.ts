import { describe, expect, it } from "vitest";
import { messagesToEntries } from "./chatEntries";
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
