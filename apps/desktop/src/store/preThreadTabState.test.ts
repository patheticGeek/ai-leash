import { describe, expect, it, vi } from "vitest";

// panelSlice reads saved tab state from localStorage when it loads.
vi.stubGlobal("localStorage", {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
});
// Load the store first: panelSlice and the store import each other.
await import("./index");
const { fromPreThreadNames, withPageTabs } = await import("./panelSlice");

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

describe("withPageTabs", () => {
  it("makes an HTML file's preview a Browser tab, where it was", () => {
    const primary = { id: "primary", kind: "primary" as const, label: "Agent" };
    const block = {
      id: "preview:1a",
      kind: "preview" as const,
      html: "<p>",
      label: "Preview",
    };
    const trail = { pages: [{ url: "/b", path: "/b.html" }], at: 0 };
    const page = { path: "/p/a.html", label: "a.html", trail, title: "b.html" };
    const old = { ...page, id: "preview:file:/p/a.html", reloads: 2 };
    const saved = {
      threadTabs: [primary],
      activeThreadTabId: "primary",
      panelTabs: [block, { ...old, kind: "preview" as const }],
      activePanelTabId: old.id,
    };
    const id = "browser:t:/p/a.html";
    expect(withPageTabs("t", saved)).toEqual({
      ...saved,
      panelTabs: [block, { ...page, id, kind: "browser" }],
      activePanelTabId: id,
    });
  });
});
