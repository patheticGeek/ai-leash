import { beforeEach, describe, expect, it, vi } from "vitest";
import { hostHas, threadRow } from "../lib/fakeHost";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

const closeBrowserPage = vi.fn();
vi.mock("../lib/browserPages", () => ({
  closeBrowserPage,
  reopenFilePage: vi.fn(),
}));
vi.mock("../lib/host", () => import("../lib/fakeHost"));

const { useAppStore } = await import("./index");
const { bootThreads } = await import("../data/threads");
const { qk } = await import("../data/keys");
const { LS_KEYS } = await import("../lib/localStorageKeys");
const { queryClient } = await import("../lib/queryClient");
const { browserWindowTabs, flushTabStateWrites, PRIMARY_THREAD_TAB } =
  await import("./panelSlice");

const store = () => useAppStore.getState();
const browserIds = () =>
  store()
    .panelTabs.filter((t) => t.kind === "browser")
    .map((t) => t.id);

await bootThreads();
beforeEach(() => {
  closeBrowserPage.mockClear();
  storage.clear();
  hostHas([], { threads: [threadRow("main"), threadRow("other")] });
  queryClient.setQueryData(qk.preferences, {});
  useAppStore.setState({
    activeThreadId: "main",
    projectRoot: "/p",
    panelTabs: [],
    activePanelTabId: null,
    threadTabs: [PRIMARY_THREAD_TAB],
    activeThreadTabId: "primary",
    panelStateByThread: {},
    threadTabsByThread: {},
  });
});

describe("browser tabs", () => {
  it("opens a new one each time", () => {
    store().openPanelTab("browser");
    store().openPanelTab("browser");
    expect(new Set(browserIds()).size).toBe(2);
    expect(store().panelTabs[0].label).toBe("Browser");
  });

  it("opens at an address", () => {
    const url = "http://localhost:3000";
    store().openPanelTab("browser", { url, label: "localhost" });
    expect(store().panelTabs[0]).toMatchObject({ url, label: "localhost" });
  });

  it("ends its page when it's closed, not when it moves", () => {
    store().openPanelTab("browser");
    const [id] = browserIds();
    store().moveTab(id, "center", 1);
    expect(closeBrowserPage).not.toHaveBeenCalled();
    store().closeTab(id);
    expect(closeBrowserPage).toHaveBeenCalledExactlyOnceWith(id);
  });

  it("ends the pages of a deleted thread, on screen or not", () => {
    store().openPanelTab("browser");
    const [id] = browserIds();
    useAppStore.setState({
      panelStateByThread: {
        other: {
          panelTabs: [{ id: "browser:o", kind: "browser", label: "Browser" }],
          activePanelTabId: "browser:o",
        },
      },
    });
    store().forgetThreadPanelState("other");
    expect(closeBrowserPage.mock.calls).toEqual([["browser:o"]]);
    store().forgetThreadPanelState("main");
    expect(closeBrowserPage).toHaveBeenCalledWith(id);
  });

  it("ends the pages of an unsent new thread left behind", async () => {
    useAppStore.setState({ activeThreadId: null });
    store().openPanelTab("browser");
    const [id] = browserIds();
    await store().startNewThread(null);
    expect(closeBrowserPage).toHaveBeenCalledWith(id);
  });

  it("ends an unsent new thread's pages with its project", () => {
    useAppStore.setState({ activeThreadId: null });
    store().openPanelTab("browser");
    const [id] = browserIds();
    store().leaveProject();
    expect(closeBrowserPage).toHaveBeenCalledWith(id);
  });

  it("saves where the page is, for a restart", () => {
    store().openPanelTab("browser");
    const [id] = browserIds();
    const page = { url: "http://localhost:3000/", title: "My app" };
    store().setBrowserTab(id, page);
    expect(store().panelTabs[0]).toMatchObject(page);
    flushTabStateWrites();
    expect([...storage.values()].join()).toContain("http://localhost:3000/");
  });

  it("saves the size the user gave a page, until it's the tab's again", () => {
    store().openPanelTab("browser");
    const [id] = browserIds();
    const pageSize = {
      device: "Pixel 9",
      width: 412,
      height: 924,
      scale: 2.625,
      hasTouch: true,
      zoom: null,
    };
    store().setBrowserTab(id, { pageSize });
    store().setBrowserTab(id, { url: "http://a/", title: "A" });
    expect(store().panelTabs[0]).toMatchObject({ url: "http://a/", pageSize });
    flushTabStateWrites();
    expect([...storage.values()].join()).toContain("Pixel 9");
    store().setBrowserTab(id, { pageSize: undefined });
    expect(store().panelTabs[0].pageSize).toBeUndefined();
    expect(store().panelTabs[0].url).toBe("http://a/");
  });

  it("follows the page of a thread that isn't on screen", () => {
    useAppStore.setState({
      panelStateByThread: {
        other: {
          panelTabs: [{ id: "browser:o", kind: "browser", label: "Browser" }],
          activePanelTabId: "browser:o",
          sidePanelOpen: false,
        },
      },
    });
    store().setBrowserTab("browser:o", { url: "http://a/", title: "A" });
    const saved = store().panelStateByThread.other;
    expect(saved.panelTabs[0]).toMatchObject({ url: "http://a/", title: "A" });
    expect(saved.sidePanelOpen).toBe(false);
    expect(store().panelTabs).toEqual([]);
    flushTabStateWrites();
    expect([...storage.values()].join()).toContain("http://a/");
  });
});

describe("a browser tab an agent opens", () => {
  const tab = { id: "browser:a", kind: "browser", label: "Browser" };

  it("comes in front in its thread, in an open panel, until it's closed", () => {
    useAppStore.setState({ sidePanelOpen: false });
    store().openAgentsBrowserTab("main", tab.id);
    expect(store().panelTabs).toEqual([tab]);
    expect(store().activePanelTabId).toBe(tab.id);
    expect(store().sidePanelOpen).toBe(true);
    store().closeAgentsBrowserTab(tab.id);
    expect(store().panelTabs).toEqual([]);
    expect(closeBrowserPage).toHaveBeenCalledExactlyOnceWith(tab.id);
  });

  it("goes into the tabs of a thread that isn't on screen", () => {
    store().openAgentsBrowserTab("other", tab.id);
    expect(store().panelTabs).toEqual([]);
    expect(store().panelStateByThread.other).toMatchObject({
      panelTabs: [tab],
      activePanelTabId: tab.id,
      sidePanelOpen: true,
    });
    store().closeAgentsBrowserTab(tab.id);
    expect(store().panelStateByThread.other.panelTabs).toEqual([]);
  });
});

describe("the tabs agents are told of", () => {
  it("are every thread's, with the ones in front", () => {
    store().openPanelTab("browser", { url: "http://a/" });
    store().openPanelTab("browser");
    const [first, second] = browserIds();
    store().openAgentsBrowserTab("other", "browser:o");
    const page = { url: "", title: "" };
    const all = [
      { ...page, tabId: first, threadId: "main", url: "http://a/" },
      { ...page, tabId: second, threadId: "main" },
      { ...page, tabId: "browser:o", threadId: "other" },
    ];
    const inFront = () =>
      browserWindowTabs(store()).flatMap((t) => (t.isInFront ? t.tabId : []));
    expect(browserWindowTabs(store())).toMatchObject(all);
    expect(inFront()).toEqual([second, "browser:o"]);
    // Nothing is in front in a closed panel.
    store().setSidePanelOpen(false);
    expect(inFront()).toEqual(["browser:o"]);
    store().moveTab(first, "center", 1);
    expect(inFront()).toEqual([first, "browser:o"]);
  });

  it("aren't those of a thread that hasn't been sent", () => {
    useAppStore.setState({ activeThreadId: null });
    store().openPanelTab("browser");
    expect(browserWindowTabs(store())).toEqual([]);
  });
});

// What the host resolves a `@browser:` mention against after a restart.
describe("the tabs told when the app is opened again", () => {
  it("are every saved thread's, shown or not", async () => {
    const tab = {
      id: "browser:c71b44e2-0000",
      kind: "browser",
      label: "Browser",
      title: "Cart",
      url: "http://a/",
    };
    const saved = {
      panelTabs: [tab],
      activePanelTabId: tab.id,
      threadTabs: [PRIMARY_THREAD_TAB],
      activeThreadTabId: "primary",
    };
    storage.set(LS_KEYS.tabState, JSON.stringify({ other: saved }));
    // The store reads what was saved as it's first loaded.
    vi.resetModules();
    const fresh = await import("./index");
    const { browserWindowTabs: told } = await import("./panelSlice");
    expect(told(fresh.useAppStore.getState())).toMatchObject([
      { tabId: tab.id, threadId: "other", title: "Cart", url: "http://a/" },
    ]);
  });
});
