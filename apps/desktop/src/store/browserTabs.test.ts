import type { ThreadSummary } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

const closeBrowserPage = vi.fn();
vi.mock("../lib/browserPages", () => ({ closeBrowserPage }));
vi.mock("../lib/tauriApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/tauriApi")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      setViewRoot: vi.fn(() => Promise.resolve()),
      getThreadsRoot: vi.fn(() => Promise.resolve("/home")),
    },
  };
});

vi.mock("../data/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../data/projects")>()),
  removeProject: vi.fn(() => Promise.resolve()),
}));

const { useAppStore } = await import("./index");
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

beforeEach(() => {
  closeBrowserPage.mockClear();
  storage.clear();
  queryClient.setQueryData(qk.threads, [
    { id: "main" },
    { id: "other" },
  ] as ThreadSummary[]);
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

  it("ends an unsent new thread's pages with its project", async () => {
    useAppStore.setState({ activeThreadId: null });
    store().openPanelTab("browser");
    const [id] = browserIds();
    await store().removeProject("/p");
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
