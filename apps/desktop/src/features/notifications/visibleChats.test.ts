import { describe, expect, it } from "vitest";
import type { WorkspaceTab } from "../../store/panelSlice";
import { visibleChatsKey } from "./visibleChats";

const primary: WorkspaceTab = {
  id: "primary",
  kind: "primary",
  label: "Agent",
};
const projectChat: WorkspaceTab = {
  id: "projectchat",
  kind: "projectchat",
  label: "Project chat",
};
const sideChat: WorkspaceTab = {
  id: "sidechat:1",
  kind: "sidechat",
  label: "Side chat",
  sideSessionId: "side-1",
};
const terminal: WorkspaceTab = { id: "t", kind: "terminal", label: "Terminal" };

const base = {
  activeSessionId: "c1",
  chatTabs: [primary],
  activeChatTabId: "primary",
  panelTabs: [terminal, sideChat],
  activePanelTabId: "t",
  sidePanelOpen: true,
};

describe("visibleChatsKey", () => {
  it("is the open chat when its Agent tab is shown", () => {
    expect(visibleChatsKey(base, false)).toBe("c1");
  });

  it("adds a side chat shown in the open side panel", () => {
    const s = { ...base, activePanelTabId: "sidechat:1" };
    expect(visibleChatsKey(s, false)).toBe("c1\nside-1");
    expect(visibleChatsKey({ ...s, sidePanelOpen: false }, false)).toBe("c1");
  });

  it("leaves out a board's project chat unless its tab is shown", () => {
    const board = { ...base, panelTabs: [projectChat], activePanelTabId: null };
    expect(visibleChatsKey(board, true)).toBe("");
    expect(
      visibleChatsKey({ ...board, activePanelTabId: "projectchat" }, true),
    ).toBe("c1");
  });

  it("is empty when the centre shows a non-chat tab", () => {
    const s = {
      ...base,
      chatTabs: [primary, terminal],
      activeChatTabId: "t",
    };
    expect(visibleChatsKey(s, false)).toBe("");
  });
});
