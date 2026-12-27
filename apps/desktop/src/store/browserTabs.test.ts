import { beforeEach, describe, expect, it, vi } from "vitest";
import { hostHas, threadRow } from "../lib/fakeHost";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

const closeBrowserPage = vi.fn();
const handBackAgentPage = vi.fn();
vi.mock("../lib/browserPages", () => ({
  closeBrowserPage,
  handBackAgentPage,
}));
vi.mock("../lib/host", () => import("../lib/fakeHost"));

const { useAppStore } = await import("./index");
const { bootThreads } = await import("../data/threads");
const { qk } = await import("../data/keys");
const { queryClient } = await import("../lib/queryClient");
const { flushTabStateWrites, PRIMARY_THREAD_TAB } = await import(
  "./panelSlice"
);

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

describe("an agent's browser tab", () => {
  const tab = (owner: string, patch = {}) => ({
    id: `agent:${owner}`,
    kind: "agentbrowser",
    threadId: owner,
    label: "Agent's browser",
    ...patch,
  });

  it("opens by itself once in a thread, and stays closed", () => {
    useAppStore.setState({ sidePanelOpen: false });
    store().followAgentBrowser("main");
    expect(store().panelTabs).toEqual([tab("main")]);
    expect(store().activePanelTabId).toBe("agent:main");
    expect(store().sidePanelOpen).toBe(true);
    store().closeTab("agent:main");
    store().followAgentBrowser("main");
    expect(store().panelTabs).toEqual([]);
    store().openPanelTab("agentbrowser");
    expect(store().panelTabs).toEqual([tab("main")]);
  });

  it("goes into the tabs of a thread that isn't on screen", () => {
    store().followAgentBrowser("other");
    expect(store().panelTabs).toEqual([]);
    expect(store().panelStateByThread.other).toMatchObject({
      panelTabs: [tab("other")],
      activePanelTabId: "agent:other",
      sidePanelOpen: true,
    });
  });

  it("doesn't open by itself for a sub-agent, whose page the user can open", () => {
    store().followAgentBrowser("sub");
    expect(store().panelTabs).toEqual([]);
    store().openAgentBrowser("sub");
    expect(store().panelTabs).toEqual([
      tab("sub", { subThreadId: "sub", label: "Sub-agent's browser" }),
    ]);
    store().closeThreadTabs("sub");
    expect(store().panelTabs).toEqual([]);
  });

  it("hands the page back when it's closed", () => {
    store().openAgentBrowser("main");
    store().closeTab("agent:main");
    expect(handBackAgentPage).toHaveBeenCalledExactlyOnceWith(
      "agent:main",
      "main",
    );
  });
});
