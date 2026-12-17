import { beforeEach, describe, expect, it, vi } from "vitest";

// The store's slices read and write tab state through localStorage.
const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

const deleteConversation = vi.fn(() => Promise.resolve());
const setProjectRoot = vi.fn(() => Promise.resolve("project"));
const setConversationRoot = vi.fn(() => Promise.resolve());
vi.mock("../lib/tauriApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/tauriApi")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      deleteConversation,
      setProjectRoot,
      setConversationRoot,
      setConversationBackend: vi.fn(() => Promise.resolve()),
      setPermissionMode: vi.fn(() => Promise.resolve()),
    },
  };
});
vi.mock("../data/conversationHistory", () => ({
  PRESS_REUSE_MS: 1000,
  needsHistoryPrefetch: () => true,
  forgetPrefetchedConversationHistory: vi.fn(),
  prefetchConversationHistory: vi.fn(() => Promise.resolve()),
}));

import type { ConversationSummary } from "../lib/tauriApi";

const { useAppStore } = await import("./index");
const { KEPT_CHATS } = await import("./conversationSlice");
const {
  PRIMARY_CHAT_TAB,
  PROJECT_CHAT_TAB,
  flushTabStateWrites,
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

  it("quotes into a new side chat when the chat has none open", () => {
    useAppStore.setState({ sideChatQuotes: {} });
    useAppStore.getState().quoteInSideChat("some text");
    const s = useAppStore.getState();
    expect(s.panelTabs).toHaveLength(1);
    const side = s.panelTabs[0].sideSessionId ?? "";
    expect(s.activePanelTabId).toBe(s.panelTabs[0].id);
    expect(s.sideChatQuotes[side]).toEqual({ text: "some text" });
  });

  it("quotes into the open side chat instead of opening another", () => {
    useAppStore.setState({ sideChatQuotes: {} });
    const { openPanelTab } = useAppStore.getState();
    openPanelTab("sidechat");
    openPanelTab("sidechat");
    openPanelTab("filetree");
    const [first, second] = useAppStore.getState().panelTabs;
    // Not showing: the newest one gets it.
    useAppStore.getState().quoteInSideChat("a");
    let s = useAppStore.getState();
    expect(s.panelTabs).toHaveLength(3);
    expect(s.activePanelTabId).toBe(second.id);
    expect(Object.keys(s.sideChatQuotes)).toEqual([second.sideSessionId]);
    // The one showing gets it.
    useAppStore.getState().activateTab(first.id);
    useAppStore.getState().quoteInSideChat("b");
    s = useAppStore.getState();
    expect(s.panelTabs).toHaveLength(3);
    expect(s.sideChatQuotes[first.sideSessionId ?? ""]).toEqual({ text: "b" });
    useAppStore.getState().clearSideChatQuote(first.sideSessionId ?? "");
    expect(
      useAppStore.getState().sideChatQuotes[first.sideSessionId ?? ""],
    ).toBeUndefined();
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
const { LS_KEYS, rightPanelWidthStorageKey } = await import(
  "../lib/localStorageKeys"
);
const { readPersistedResizableWidth } = await import("../lib/resizableStorage");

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

  describe("per-conversation panel state", () => {
    const conversation = (id: string) =>
      ({
        id,
        projectRoot: "/project",
        worktreePath: null,
        updatedAt: 1,
        lastReplyAt: null,
        role: null,
      }) as unknown as ConversationSummary;

    beforeEach(() => {
      storage.clear();
      setConversations(() => [
        conversation("chat"),
        conversation("other"),
        conversation("new"),
      ]);
      useAppStore.setState({
        activeSessionId: "chat",
        sidePanelOpen: true,
        defaultSidePanelOpen: true,
        rightPanelWidth: 360,
        defaultRightPanelWidth: 360,
        panelTabs: [],
        activePanelTabId: null,
        panelStateByConversation: {},
        chatTabs: [PRIMARY_CHAT_TAB],
        activeChatTabId: "primary",
        chatStateByConversation: {
          chat: {
            chatTabs: [PRIMARY_CHAT_TAB],
            activeChatTabId: "primary",
          },
          other: {
            chatTabs: [PRIMARY_CHAT_TAB],
            activeChatTabId: "primary",
          },
        },
      });
      setProjectRoot.mockClear();
      setConversationRoot.mockClear();
    });

    it("keeps the most recently opened conversations, boards too, newest first", async () => {
      setConversations(() => [
        conversation("chat"),
        conversation("other"),
        conversation("new"),
        { ...conversation("board"), role: "project" },
        ...Array.from({ length: KEPT_CHATS }, (_, i) => conversation(`c${i}`)),
      ]);
      useAppStore.setState({ keptChats: [] });
      const open = useAppStore.getState().openConversation;
      await open("other");
      await open("new");
      await open("other");
      await open("board");
      expect(useAppStore.getState().keptChats).toEqual([
        "board",
        "other",
        "new",
      ]);

      for (let i = 0; i < KEPT_CHATS; i++) await open(`c${i}`);
      const kept = useAppStore.getState().keptChats;
      expect(kept).toHaveLength(KEPT_CHATS);
      expect(kept[0]).toBe(`c${KEPT_CHATS - 1}`);
      expect(kept).not.toContain("other");
    });

    it("marks the chat being switched to at once, and clears it once shown", async () => {
      const switching = useAppStore.getState().openConversation("other");
      expect(useAppStore.getState()).toMatchObject({
        switchingTo: "other",
        activeSessionId: "chat",
      });
      await switching;
      expect(useAppStore.getState()).toMatchObject({
        switchingTo: null,
        activeSessionId: "other",
      });
    });

    it("lets a newer switch win over an older one still waiting", async () => {
      let release = () => {};
      setConversationRoot.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      );
      const first = useAppStore.getState().openConversation("other");
      await useAppStore.getState().openConversation("new");
      expect(useAppStore.getState()).toMatchObject({
        switchingTo: null,
        activeSessionId: "new",
      });
      release();
      await first;
      expect(useAppStore.getState()).toMatchObject({
        switchingTo: null,
        activeSessionId: "new",
      });
    });

    it("persists panel visibility and width with the conversation tabs", () => {
      const store = useAppStore.getState();
      store.setSidePanelOpen(false);
      useAppStore.getState().setRightPanelWidth(480);
      flushTabStateWrites();

      let saved = JSON.parse(storage.get(LS_KEYS.tabState) ?? "{}");
      expect(saved.chat).toMatchObject({
        sidePanelOpen: false,
        rightPanelWidth: 480,
      });
      expect(storage.get(LS_KEYS.rightPanelWidth)).toBe("480");
      expect(
        JSON.parse(
          storage.get(`astryx-resizable:${LS_KEYS.rightPanelWidth}`) ?? "null",
        ),
      ).toEqual({ size: 480, isCollapsed: false });

      useAppStore.getState().openPanelTab("filetree");
      flushTabStateWrites();
      saved = JSON.parse(storage.get(LS_KEYS.tabState) ?? "{}");
      expect(saved.chat.sidePanelOpen).toBe(true);
    });

    it("restores saved preferences and defaults unseen conversations", async () => {
      useAppStore.setState({
        panelStateByConversation: {
          other: {
            panelTabs: [],
            activePanelTabId: null,
            sidePanelOpen: false,
            rightPanelWidth: 480,
          },
        },
        sidePanelOpen: true,
        defaultSidePanelOpen: true,
        rightPanelWidth: 360,
        defaultRightPanelWidth: 360,
      });

      await useAppStore.getState().openConversation("other");
      expect(useAppStore.getState()).toMatchObject({
        activeSessionId: "other",
        sidePanelOpen: false,
        rightPanelWidth: 480,
      });

      await useAppStore.getState().openConversation("new");
      expect(useAppStore.getState()).toMatchObject({
        activeSessionId: "new",
        sidePanelOpen: true,
        rightPanelWidth: 360,
      });
    });

    it("removes a deleted conversation's saved width and panel state", () => {
      storage.set(
        LS_KEYS.tabState,
        JSON.stringify({
          chat: {
            panelTabs: [],
            activePanelTabId: null,
            sidePanelOpen: false,
            rightPanelWidth: 480,
            chatTabs: [PRIMARY_CHAT_TAB],
            activeChatTabId: "primary",
          },
        }),
      );
      storage.set(
        `astryx-resizable:${rightPanelWidthStorageKey("chat")}`,
        JSON.stringify({ size: 480, isCollapsed: false }),
      );

      useAppStore.getState().forgetConversationPanelState("chat");
      flushTabStateWrites();

      expect(
        JSON.parse(storage.get(LS_KEYS.tabState) ?? "{}"),
      ).not.toHaveProperty("chat");
      expect(
        storage.has(`astryx-resizable:${rightPanelWidthStorageKey("chat")}`),
      ).toBe(false);
    });

    it("uses the current global resizer width as the default", () => {
      storage.set(LS_KEYS.rightPanelWidth, "420");
      expect(
        readPersistedResizableWidth(LS_KEYS.rightPanelWidth, 360, 240, 720),
      ).toBe(420);

      storage.set(
        `astryx-resizable:${LS_KEYS.rightPanelWidth}`,
        JSON.stringify({ size: 540, isCollapsed: false }),
      );
      expect(
        readPersistedResizableWidth(LS_KEYS.rightPanelWidth, 360, 240, 720),
      ).toBe(540);
    });

    it("reopens the last active conversation at startup", async () => {
      storage.set(LS_KEYS.lastActiveConversation, "other");
      useAppStore.setState({
        panelStateByConversation: {
          other: {
            panelTabs: [],
            activePanelTabId: null,
            sidePanelOpen: false,
            rightPanelWidth: 480,
          },
        },
      });

      await useAppStore.getState().initializeStartupSession();

      expect(useAppStore.getState().activeSessionId).toBe("other");
      expect(useAppStore.getState().sidePanelOpen).toBe(false);
      expect(useAppStore.getState().rightPanelWidth).toBe(480);
      expect(storage.get(LS_KEYS.lastActiveConversation)).toBe("other");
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
