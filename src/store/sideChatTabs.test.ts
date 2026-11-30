import { beforeEach, describe, expect, it, vi } from "vitest";

// The store's slices read and write tab state through localStorage.
const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

const deleteConversation = vi.fn(() => Promise.resolve());
vi.mock("../lib/tauriApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/tauriApi")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      deleteConversation,
      setConversationBackend: vi.fn(() => Promise.resolve()),
      setPermissionMode: vi.fn(() => Promise.resolve()),
    },
  };
});

import type { ConversationSummary } from "../lib/tauriApi";

const { useAppStore } = await import("./index");
const {
  PRIMARY_CHAT_TAB,
  PROJECT_CHAT_TAB,
  isOpenSideChat,
  withProjectChatTab,
} = await import("./panelSlice");

describe("side chat tabs", () => {
  beforeEach(() => {
    deleteConversation.mockClear();
    useAppStore.setState({
      activeSessionId: "main",
      panelTabs: [],
      activePanelTabId: null,
      chatTabs: [PRIMARY_CHAT_TAB],
      activeChatTabId: "primary",
    });
  });

  it("opens a new side chat of the chat on screen each time", () => {
    const { openPanelTab } = useAppStore.getState();
    openPanelTab("sidechat");
    openPanelTab("sidechat");
    const tabs = useAppStore.getState().panelTabs;
    expect(tabs).toHaveLength(2);
    for (const tab of tabs) {
      expect(tab.kind).toBe("sidechat");
      expect(tab.sessionId).toBe("main");
      expect(tab.id).toBe(`sidechat:${tab.sideSessionId}`);
      expect(tab.label).toBe("Side chat");
    }
    expect(tabs[0].sideSessionId).not.toBe(tabs[1].sideSessionId);
    expect(useAppStore.getState().activePanelTabId).toBe(tabs[1].id);
    expect(
      isOpenSideChat(useAppStore.getState(), tabs[0].sideSessionId ?? ""),
    ).toBe(true);
    expect(isOpenSideChat(useAppStore.getState(), "main")).toBe(false);
  });

  it("does nothing for a still-unsent new thread", () => {
    useAppStore.setState({ activeSessionId: null });
    useAppStore.getState().openPanelTab("sidechat");
    expect(useAppStore.getState().panelTabs).toEqual([]);
  });

  it("throws the side chat away with its tab", () => {
    useAppStore.getState().openPanelTab("sidechat");
    const tab = useAppStore.getState().panelTabs[0];
    useAppStore.getState().closeTab(tab.id);
    expect(useAppStore.getState().panelTabs).toEqual([]);
    expect(deleteConversation).toHaveBeenCalledWith(tab.sideSessionId);
  });
});

describe("a project's chat tab", () => {
  it("is added to the side panel, selected, when missing", () => {
    const { panel, chat } = withProjectChatTab(undefined, undefined);
    expect(panel).toEqual({
      panelTabs: [PROJECT_CHAT_TAB],
      activePanelTabId: PROJECT_CHAT_TAB.id,
    });
    expect(chat.chatTabs).toEqual([PRIMARY_CHAT_TAB]);
  });

  it("stays wherever it was dragged", () => {
    const chat = {
      chatTabs: [PRIMARY_CHAT_TAB, PROJECT_CHAT_TAB],
      activeChatTabId: PROJECT_CHAT_TAB.id,
    };
    const panel = { panelTabs: [], activePanelTabId: null };
    expect(withProjectChatTab(panel, chat)).toEqual({ panel, chat });
  });

  it("can't be closed, but can move to the centre", () => {
    useAppStore.setState({
      panelTabs: [PROJECT_CHAT_TAB],
      activePanelTabId: PROJECT_CHAT_TAB.id,
      chatTabs: [PRIMARY_CHAT_TAB],
      activeChatTabId: "primary",
    });
    useAppStore.getState().closeTab(PROJECT_CHAT_TAB.id);
    expect(useAppStore.getState().panelTabs).toEqual([PROJECT_CHAT_TAB]);
    useAppStore.getState().moveTab(PROJECT_CHAT_TAB.id, "center", 1);
    const s = useAppStore.getState();
    expect(s.chatTabs).toEqual([PRIMARY_CHAT_TAB, PROJECT_CHAT_TAB]);
    expect(s.activeChatTabId).toBe(PROJECT_CHAT_TAB.id);
    expect(s.panelTabs).toEqual([]);
  });
});

const { setConversations } = await import("../data/conversations");

describe("the primary tab", () => {
  const row = (id: string, role: string | null) =>
    ({ id, role }) as unknown as ConversationSummary;

  beforeEach(() => {
    setConversations(() => [row("chat", null), row("board", "project")]);
    useAppStore.setState({
      panelTabs: [],
      activePanelTabId: null,
      chatTabs: [PRIMARY_CHAT_TAB],
      activeChatTabId: "primary",
    });
  });

  it("stays in the centre in a chat", () => {
    useAppStore.setState({ activeSessionId: "chat" });
    useAppStore.getState().moveTab("primary", "side", 0);
    expect(useAppStore.getState().chatTabs).toEqual([PRIMARY_CHAT_TAB]);
  });

  it("can move to the side panel on a board, leaving the centre empty", () => {
    useAppStore.setState({ activeSessionId: "board" });
    useAppStore.getState().moveTab("primary", "side", 0);
    const s = useAppStore.getState();
    expect(s.chatTabs).toEqual([]);
    expect(s.panelTabs).toEqual([PRIMARY_CHAT_TAB]);
    expect(s.activePanelTabId).toBe("primary");
  });
});
