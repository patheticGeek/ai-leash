import { describe, expect, it, vi } from "vitest";

// panelSlice reads saved tab state from localStorage when it loads.
vi.stubGlobal("localStorage", {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
});
// Load the store first: panelSlice and the store import each other.
await import("./index");
const { fromPreThreadNames } = await import("./panelSlice");

describe("fromPreThreadNames", () => {
  it("reads tab state saved before the rename to threads", () => {
    const saved = {
      chatTabs: [
        { id: "primary", kind: "primary", label: "Agent" },
        { id: "projectchat", kind: "projectchat", label: "Project chat" },
      ],
      activeChatTabId: "projectchat",
      panelTabs: [
        {
          id: "sidechat:abc",
          kind: "sidechat",
          label: "Side chat",
          sideSessionId: "abc",
        },
        { id: "subagents", kind: "subagents", label: "Sub agents" },
      ],
      activePanelTabId: "sidechat:abc",
    };
    expect(fromPreThreadNames(saved)).toMatchObject({
      threadTabs: [
        { id: "primary", kind: "primary", label: "Agent" },
        { id: "projectthread", kind: "projectthread", label: "Project thread" },
      ],
      activeThreadTabId: "projectthread",
      panelTabs: [
        {
          id: "sidethread:abc",
          kind: "sidethread",
          label: "Side thread",
          sideThreadId: "abc",
        },
        { id: "subagents", kind: "subagents", label: "Sub-agents" },
      ],
      activePanelTabId: "sidethread:abc",
    });
  });

  it("leaves a label the user's tab got from its content alone", () => {
    const saved = {
      panelTabs: [{ id: "file:/a.ts", kind: "file", label: "a.ts" }],
    };
    expect(fromPreThreadNames(saved).panelTabs?.[0]?.label).toBe("a.ts");
  });
});
