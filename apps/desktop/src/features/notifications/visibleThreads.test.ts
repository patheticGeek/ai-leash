import { describe, expect, it } from "vitest";
import type { WorkspaceTab } from "../../store/panelSlice";
import { visibleThreadsKey } from "./visibleThreads";

const primary: WorkspaceTab = {
  id: "primary",
  kind: "primary",
  label: "Agent",
};
const projectThread: WorkspaceTab = {
  id: "projectthread",
  kind: "projectthread",
  label: "Project thread",
};
const sideThread: WorkspaceTab = {
  id: "sidethread:1",
  kind: "sidethread",
  label: "Side thread",
  sideThreadId: "side-1",
};
const terminal: WorkspaceTab = { id: "t", kind: "terminal", label: "Terminal" };

const base = {
  activeThreadId: "c1",
  threadTabs: [primary],
  activeThreadTabId: "primary",
  panelTabs: [terminal, sideThread],
  activePanelTabId: "t",
  sidePanelOpen: true,
};

describe("visibleThreadsKey", () => {
  it("is the open thread when its Agent tab is shown", () => {
    expect(visibleThreadsKey(base, false)).toBe("c1");
  });

  it("adds a side thread shown in the open side panel", () => {
    const s = { ...base, activePanelTabId: "sidethread:1" };
    expect(visibleThreadsKey(s, false)).toBe("c1\nside-1");
    expect(visibleThreadsKey({ ...s, sidePanelOpen: false }, false)).toBe("c1");
  });

  it("leaves out a board's project thread unless its tab is shown", () => {
    const board = {
      ...base,
      panelTabs: [projectThread],
      activePanelTabId: null,
    };
    expect(visibleThreadsKey(board, true)).toBe("");
    expect(
      visibleThreadsKey({ ...board, activePanelTabId: "projectthread" }, true),
    ).toBe("c1");
  });

  it("is empty when the centre shows a non-thread tab", () => {
    const s = {
      ...base,
      threadTabs: [primary, terminal],
      activeThreadTabId: "t",
    };
    expect(visibleThreadsKey(s, false)).toBe("");
  });
});
