import type { PanelEntry } from "@ai-leash/core/transcript";
import { describe, expect, it } from "vitest";
import { turnTimeIndex } from "./useTurnDurations";

const user: PanelEntry = { kind: "text", role: "user", content: "hi", time: 0 };
const reply: PanelEntry = {
  kind: "text",
  role: "assistant",
  content: "done",
  time: 0,
};
const tool: PanelEntry = { kind: "tool", callId: "t", name: "edit", args: {} };

describe("turnTimeIndex", () => {
  it("times a turn on its reply", () => {
    expect(turnTimeIndex([user, tool, reply, tool])).toBe(2);
  });

  it("times a turn with no reply on the message that opened it", () => {
    expect(turnTimeIndex([reply, user, tool])).toBe(1);
    expect(turnTimeIndex([reply, { kind: "turn_start", time: 0 }, tool])).toBe(
      1,
    );
  });

  it("has nowhere for a turn that hasn't produced anything", () => {
    expect(turnTimeIndex([reply, user])).toBeNull();
    expect(turnTimeIndex([])).toBeNull();
  });
});
