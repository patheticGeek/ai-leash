import { describe, expect, it } from "vitest";
import type { WorkspaceTab } from "../../store";
import { tabChatId } from "./tabChat";

const tab = (t: Partial<WorkspaceTab>): WorkspaceTab => ({
  id: "t",
  kind: "terminal",
  label: "Tab",
  ...t,
});

describe("tabChatId", () => {
  it("is the open chat for its Agent tab, but not a board's", () => {
    expect(tabChatId(tab({ kind: "primary" }), "main", false)).toBe("main");
    expect(tabChatId(tab({ kind: "primary" }), "main", true)).toBeNull();
    expect(tabChatId(tab({ kind: "projectchat" }), "main", true)).toBe("main");
  });

  it("is a side chat's or sub-agent's own session", () => {
    const side = tab({ kind: "sidechat", sideSessionId: "side" });
    const sub = tab({ kind: "subagent", subSessionId: "sub" });
    expect(tabChatId(side, "main", false)).toBe("side");
    expect(tabChatId(sub, "main", false)).toBe("sub");
  });

  it("is nothing for a tab that isn't a chat", () => {
    expect(tabChatId(tab({ kind: "terminal" }), "main", false)).toBeNull();
    expect(tabChatId(tab({ kind: "file", path: "a.ts" }), "main", false)).toBe(
      null,
    );
  });
});
