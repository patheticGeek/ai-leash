import type { ThreadSummary } from "@ai-leash/core/types";
import type { SubAgentJob } from "@ai-leash/core/workspace";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The store's slices read and write tab state through localStorage.
const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

const deleteThread = vi.fn(() => Promise.resolve());
const setProjectRoot = vi.fn(() => Promise.resolve("project"));
const setThreadRoot = vi.fn(() => Promise.resolve());
vi.mock("../lib/tauriApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/tauriApi")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      deleteThread,
      setProjectRoot,
      setThreadRoot,
      setThreadBackend: vi.fn(() => Promise.resolve()),
      setPermissionMode: vi.fn(() => Promise.resolve()),
    },
  };
});
vi.mock("../data/threadHistory", () => ({
  PRESS_REUSE_MS: 1000,
  needsHistoryPrefetch: () => true,
  forgetPrefetchedThreadHistory: vi.fn(),
  prefetchThreadHistory: vi.fn(() => Promise.resolve()),
}));

const { useAppStore } = await import("./index");
const { getSubAgents, setSubAgents } = await import("../data/subAgents");
const { KEPT_THREADS } = await import("./threadSlice");
const {
  PRIMARY_THREAD_TAB,
  PROJECT_THREAD_TAB,
  flushTabStateWrites,
  isOpenSideThread,
  sideThreadIdsOf,
  withProjectThreadTab,
} = await import("./panelSlice");

describe("side thread tabs", () => {
  beforeEach(() => {
    deleteThread.mockClear();
    useAppStore.setState({
      activeThreadId: "main",
      panelTabs: [],
      activePanelTabId: null,
      threadTabs: [PRIMARY_THREAD_TAB],
      activeThreadTabId: "primary",
    });
  });

  it("opens a new side thread of the thread on screen each time", () => {
    const { openPanelTab } = useAppStore.getState();
    openPanelTab("sidethread");
    openPanelTab("sidethread");
    const tabs = useAppStore.getState().panelTabs;
    expect(tabs).toHaveLength(2);
    for (const tab of tabs) {
      expect(tab.kind).toBe("sidethread");
      expect(tab.threadId).toBe("main");
      expect(tab.id).toBe(`sidethread:${tab.sideThreadId}`);
      expect(tab.label).toBe("Side thread");
    }
    expect(tabs[0].sideThreadId).not.toBe(tabs[1].sideThreadId);
    expect(useAppStore.getState().activePanelTabId).toBe(tabs[1].id);
    expect(
      isOpenSideThread(useAppStore.getState(), tabs[0].sideThreadId ?? ""),
    ).toBe(true);
    expect(isOpenSideThread(useAppStore.getState(), "main")).toBe(false);
  });

  it("does nothing for a still-unsent new thread", () => {
    useAppStore.setState({ activeThreadId: null });
    useAppStore.getState().openPanelTab("sidethread");
    expect(useAppStore.getState().panelTabs).toEqual([]);
  });

  it("quotes into a new side thread when the thread has none open", () => {
    useAppStore.setState({ sideThreadQuotes: {} });
    useAppStore.getState().quoteInSideThread("some text");
    const s = useAppStore.getState();
    expect(s.panelTabs).toHaveLength(1);
    const side = s.panelTabs[0].sideThreadId ?? "";
    expect(s.activePanelTabId).toBe(s.panelTabs[0].id);
    expect(s.sideThreadQuotes[side]).toEqual({ text: "some text" });
  });

  it("quotes into the open side thread instead of opening another", () => {
    useAppStore.setState({ sideThreadQuotes: {} });
    const { openPanelTab } = useAppStore.getState();
    openPanelTab("sidethread");
    openPanelTab("sidethread");
    openPanelTab("filetree");
    const [first, second] = useAppStore.getState().panelTabs;
    // Not showing: the newest one gets it.
    useAppStore.getState().quoteInSideThread("a");
    let s = useAppStore.getState();
    expect(s.panelTabs).toHaveLength(3);
    expect(s.activePanelTabId).toBe(second.id);
    expect(Object.keys(s.sideThreadQuotes)).toEqual([second.sideThreadId]);
    // The one showing gets it.
    useAppStore.getState().activateTab(first.id);
    useAppStore.getState().quoteInSideThread("b");
    s = useAppStore.getState();
    expect(s.panelTabs).toHaveLength(3);
    expect(s.sideThreadQuotes[first.sideThreadId ?? ""]).toEqual({ text: "b" });
    useAppStore.getState().clearSideThreadQuote(first.sideThreadId ?? "");
    expect(
      useAppStore.getState().sideThreadQuotes[first.sideThreadId ?? ""],
    ).toBeUndefined();
  });

  it("throws the side thread away with its tab", () => {
    useAppStore.getState().openPanelTab("sidethread");
    const tab = useAppStore.getState().panelTabs[0];
    useAppStore.getState().closeTab(tab.id);
    expect(useAppStore.getState().panelTabs).toEqual([]);
    expect(deleteThread).toHaveBeenCalledWith(tab.sideThreadId);
  });

  it("closes the tab of one that was deleted on a phone", async () => {
    const s = useAppStore.getState();
    s.openPanelTab("filetree");
    s.openPanelTab("sidethread");
    const [side] = sideThreadIdsOf(useAppStore.getState());
    await s.forgetDeletedThread(side);
    expect(useAppStore.getState().panelTabs).toHaveLength(1);
    expect(deleteThread).not.toHaveBeenCalled();

    // In a thread that isn't on screen.
    const { panelTabs } = useAppStore.getState();
    const tab = {
      id: "s",
      kind: "sidethread",
      title: "",
      sideThreadId: "gone",
    };
    useAppStore.setState({
      panelStateByThread: {
        other: {
          panelTabs: [...panelTabs, tab as (typeof panelTabs)[0]],
          activePanelTabId: "s",
        },
      },
    });
    await s.forgetDeletedThread("gone");
    expect(useAppStore.getState().panelStateByThread.other).toMatchObject({
      panelTabs,
      activePanelTabId: panelTabs[0].id,
    });
  });

  describe("with sub-agents of its own", () => {
    const job = (subThreadId: string, ownerThreadId: string) =>
      ({ subThreadId, ownerThreadId }) as SubAgentJob;
    const openSubAgents = () =>
      useAppStore
        .getState()
        .threadTabs.filter((t) => t.kind === "subagent")
        .map((t) => t.subThreadId);
    let side: string;

    beforeEach(() => {
      const s = useAppStore.getState();
      s.openPanelTab("sidethread");
      [side] = sideThreadIdsOf(useAppStore.getState());
      setSubAgents("main", () => [job("of-main", "main")]);
      setSubAgents(side, () => [job("of-side", side)]);
      s.openThreadTab("of-main", "a");
      s.openThreadTab("of-side", "b");
    });

    it("closes their tabs with the side thread's", () => {
      useAppStore.getState().closeTab(`sidethread:${side}`);
      expect(openSubAgents()).toEqual(["of-main"]);
      expect(getSubAgents(side)).toEqual([]);
    });

    it("closes their tabs when the side thread is cleared", () => {
      useAppStore.getState().clearSubAgentJobsForOwner(side);
      expect(openSubAgents()).toEqual(["of-main"]);
    });

    it("keeps their tabs when the main thread is cleared", () => {
      useAppStore.getState().clearSubAgentJobsForOwner("main");
      expect(openSubAgents()).toEqual(["of-side"]);
    });
  });
});

describe("a project's thread tab", () => {
  it("is added to the side panel, selected, when missing", () => {
    const { panel, thread } = withProjectThreadTab(undefined, undefined);
    expect(panel).toEqual({
      panelTabs: [PROJECT_THREAD_TAB],
      activePanelTabId: PROJECT_THREAD_TAB.id,
    });
    expect(thread.threadTabs).toEqual([PRIMARY_THREAD_TAB]);
  });

  it("stays wherever it was dragged", () => {
    const thread = {
      threadTabs: [PRIMARY_THREAD_TAB, PROJECT_THREAD_TAB],
      activeThreadTabId: PROJECT_THREAD_TAB.id,
    };
    const panel = { panelTabs: [], activePanelTabId: null };
    expect(withProjectThreadTab(panel, thread)).toEqual({ panel, thread });
  });

  it("can't be closed, but can move to the centre", () => {
    useAppStore.setState({
      panelTabs: [PROJECT_THREAD_TAB],
      activePanelTabId: PROJECT_THREAD_TAB.id,
      threadTabs: [PRIMARY_THREAD_TAB],
      activeThreadTabId: "primary",
    });
    useAppStore.getState().closeTab(PROJECT_THREAD_TAB.id);
    expect(useAppStore.getState().panelTabs).toEqual([PROJECT_THREAD_TAB]);
    useAppStore.getState().moveTab(PROJECT_THREAD_TAB.id, "center", 1);
    const s = useAppStore.getState();
    expect(s.threadTabs).toEqual([PRIMARY_THREAD_TAB, PROJECT_THREAD_TAB]);
    expect(s.activeThreadTabId).toBe(PROJECT_THREAD_TAB.id);
    expect(s.panelTabs).toEqual([]);
  });
});

const { setThreads } = await import("../data/threads");
const { LS_KEYS, rightPanelWidthStorageKey } = await import(
  "../lib/localStorageKeys"
);
const { readPersistedResizableWidth } = await import("../lib/resizableStorage");

describe("the primary tab", () => {
  const row = (id: string, role: string | null) =>
    ({ id, role }) as unknown as ThreadSummary;

  beforeEach(() => {
    setThreads(() => [row("thread", null), row("board", "project")]);
    useAppStore.setState({
      panelTabs: [],
      activePanelTabId: null,
      threadTabs: [PRIMARY_THREAD_TAB],
      activeThreadTabId: "primary",
    });
  });

  describe("per-thread panel state", () => {
    const thread = (id: string) =>
      ({
        id,
        projectRoot: "/project",
        worktreePath: null,
        updatedAt: 1,
        lastReplyAt: null,
        role: null,
      }) as unknown as ThreadSummary;

    beforeEach(() => {
      storage.clear();
      setThreads(() => [thread("thread"), thread("other"), thread("new")]);
      useAppStore.setState({
        activeThreadId: "thread",
        sidePanelOpen: true,
        defaultSidePanelOpen: true,
        rightPanelWidth: 360,
        defaultRightPanelWidth: 360,
        panelTabs: [],
        activePanelTabId: null,
        panelStateByThread: {},
        threadTabs: [PRIMARY_THREAD_TAB],
        activeThreadTabId: "primary",
        threadTabsByThread: {
          thread: {
            threadTabs: [PRIMARY_THREAD_TAB],
            activeThreadTabId: "primary",
          },
          other: {
            threadTabs: [PRIMARY_THREAD_TAB],
            activeThreadTabId: "primary",
          },
        },
      });
      setProjectRoot.mockClear();
      setThreadRoot.mockClear();
    });

    it("keeps the most recently opened threads, boards too, newest first", async () => {
      setThreads(() => [
        thread("thread"),
        thread("other"),
        thread("new"),
        { ...thread("board"), role: "project" },
        ...Array.from({ length: KEPT_THREADS }, (_, i) => thread(`c${i}`)),
      ]);
      useAppStore.setState({ keptThreads: [] });
      const open = useAppStore.getState().openThread;
      await open("other");
      await open("new");
      await open("other");
      await open("board");
      expect(useAppStore.getState().keptThreads).toEqual([
        "board",
        "other",
        "new",
      ]);

      for (let i = 0; i < KEPT_THREADS; i++) await open(`c${i}`);
      const kept = useAppStore.getState().keptThreads;
      expect(kept).toHaveLength(KEPT_THREADS);
      expect(kept[0]).toBe(`c${KEPT_THREADS - 1}`);
      expect(kept).not.toContain("other");
    });

    it("marks the thread being switched to at once, and clears it once shown", async () => {
      const switching = useAppStore.getState().openThread("other");
      expect(useAppStore.getState()).toMatchObject({
        switchingTo: "other",
        activeThreadId: "thread",
      });
      await switching;
      expect(useAppStore.getState()).toMatchObject({
        switchingTo: null,
        activeThreadId: "other",
      });
    });

    it("lets a newer switch win over an older one still waiting", async () => {
      let release = () => {};
      setThreadRoot.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      );
      const first = useAppStore.getState().openThread("other");
      await useAppStore.getState().openThread("new");
      expect(useAppStore.getState()).toMatchObject({
        switchingTo: null,
        activeThreadId: "new",
      });
      release();
      await first;
      expect(useAppStore.getState()).toMatchObject({
        switchingTo: null,
        activeThreadId: "new",
      });
    });

    it("persists panel visibility and width with the thread tabs", () => {
      const store = useAppStore.getState();
      store.setSidePanelOpen(false);
      useAppStore.getState().setRightPanelWidth(480);
      flushTabStateWrites();

      let saved = JSON.parse(storage.get(LS_KEYS.tabState) ?? "{}");
      expect(saved.thread).toMatchObject({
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
      expect(saved.thread.sidePanelOpen).toBe(true);
    });

    it("restores saved preferences and defaults unseen threads", async () => {
      useAppStore.setState({
        panelStateByThread: {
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

      await useAppStore.getState().openThread("other");
      expect(useAppStore.getState()).toMatchObject({
        activeThreadId: "other",
        sidePanelOpen: false,
        rightPanelWidth: 480,
      });

      await useAppStore.getState().openThread("new");
      expect(useAppStore.getState()).toMatchObject({
        activeThreadId: "new",
        sidePanelOpen: true,
        rightPanelWidth: 360,
      });
    });

    it("removes a deleted thread's saved width and panel state", () => {
      storage.set(
        LS_KEYS.tabState,
        JSON.stringify({
          thread: {
            panelTabs: [],
            activePanelTabId: null,
            sidePanelOpen: false,
            rightPanelWidth: 480,
            threadTabs: [PRIMARY_THREAD_TAB],
            activeThreadTabId: "primary",
          },
        }),
      );
      storage.set(
        `astryx-resizable:${rightPanelWidthStorageKey("thread")}`,
        JSON.stringify({ size: 480, isCollapsed: false }),
      );

      useAppStore.getState().forgetThreadPanelState("thread");
      flushTabStateWrites();

      expect(
        JSON.parse(storage.get(LS_KEYS.tabState) ?? "{}"),
      ).not.toHaveProperty("thread");
      expect(
        storage.has(`astryx-resizable:${rightPanelWidthStorageKey("thread")}`),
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

    it("reopens the last active thread at startup", async () => {
      storage.set(LS_KEYS.lastActiveThread, "other");
      useAppStore.setState({
        panelStateByThread: {
          other: {
            panelTabs: [],
            activePanelTabId: null,
            sidePanelOpen: false,
            rightPanelWidth: 480,
          },
        },
      });

      await useAppStore.getState().initializeStartupThread();

      expect(useAppStore.getState().activeThreadId).toBe("other");
      expect(useAppStore.getState().sidePanelOpen).toBe(false);
      expect(useAppStore.getState().rightPanelWidth).toBe(480);
      expect(storage.get(LS_KEYS.lastActiveThread)).toBe("other");
    });
  });

  it("stays in the centre in a thread", () => {
    useAppStore.setState({ activeThreadId: "thread" });
    useAppStore.getState().moveTab("primary", "side", 0);
    expect(useAppStore.getState().threadTabs).toEqual([PRIMARY_THREAD_TAB]);
  });

  it("can move to the side panel on a board, leaving the centre empty", () => {
    useAppStore.setState({ activeThreadId: "board" });
    useAppStore.getState().moveTab("primary", "side", 0);
    const s = useAppStore.getState();
    expect(s.threadTabs).toEqual([]);
    expect(s.panelTabs).toEqual([PRIMARY_THREAD_TAB]);
    expect(s.activePanelTabId).toBe("primary");
  });
});
