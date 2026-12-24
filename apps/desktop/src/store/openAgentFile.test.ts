import { beforeEach, describe, expect, it, vi } from "vitest";

// The store's slices read and write tab state through localStorage.
const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

const { useAppStore } = await import("./index");

const PATH = "/proj/docs/spec.md";

describe("openAgentFile", () => {
  beforeEach(() => {
    useAppStore.setState({
      activeThreadId: "on-screen",
      panelTabs: [],
      activePanelTabId: null,
      panelStateByThread: {},
      threadTabsByThread: {},
      fileViewModes: {},
      defaultFileViewMode: "preview",
    });
  });

  it("adds the file to another thread's saved side tabs, in Preview", () => {
    useAppStore.getState().openAgentFile("other", PATH);
    const s = useAppStore.getState();
    expect(s.panelStateByThread.other).toEqual({
      panelTabs: [
        { id: `file:${PATH}`, kind: "file", path: PATH, label: "spec.md" },
      ],
      activePanelTabId: `file:${PATH}`,
    });
    expect(s.threadTabsByThread.other.activeThreadTabId).toBe("primary");
    expect(s.fileViewModes[PATH]).toBe("preview");
    // Not the thread on screen.
    expect(s.panelTabs).toEqual([]);
  });

  it("opens in Source when that's the switch the user last picked", () => {
    useAppStore.setState({ defaultFileViewMode: "source" });
    useAppStore.getState().openAgentFile("other", PATH);
    expect(useAppStore.getState().fileViewModes[PATH]).toBe("source");
  });

  it("doesn't add a second tab, and lands in Source for a line", () => {
    const { openAgentFile } = useAppStore.getState();
    openAgentFile("other", PATH);
    openAgentFile("other", PATH, 12);
    const s = useAppStore.getState();
    expect(s.panelStateByThread.other.panelTabs).toHaveLength(1);
    expect(s.fileViewModes[PATH]).toBe("source");
  });

  it("opens an HTML file as its preview, in the side panel", () => {
    const html = "/proj/mock.html";
    const { openAgentFile } = useAppStore.getState();
    openAgentFile("other", html);
    expect(useAppStore.getState().panelStateByThread.other).toEqual({
      panelTabs: [
        {
          id: `preview:file:${html}`,
          kind: "preview",
          path: html,
          threadId: "other",
          label: "mock.html",
        },
      ],
      activePanelTabId: `preview:file:${html}`,
    });

    openAgentFile("on-screen", html);
    let s = useAppStore.getState();
    expect(s.panelTabs.map((t) => t.kind)).toEqual(["preview"]);
    expect(s.activePanelTabId).toBe(`preview:file:${html}`);
    expect(s.panelTabs[0].reloads).toBeUndefined();

    // Opened again: the same tab, reading the file afresh.
    openAgentFile("on-screen", html);
    s = useAppStore.getState();
    expect(s.panelTabs).toHaveLength(1);
    expect(s.panelTabs[0].reloads).toBe(1);
  });

  it("opens an HTML file's source for a line", () => {
    useAppStore.getState().openAgentFile("other", "/proj/mock.html", 3);
    expect(
      useAppStore.getState().panelStateByThread.other.panelTabs[0].kind,
    ).toBe("file");
  });

  it("activates the file where it already is, in the centre", () => {
    const tab = {
      id: `file:${PATH}`,
      kind: "file" as const,
      path: PATH,
      label: "spec.md",
    };
    useAppStore.setState({
      threadTabsByThread: {
        other: {
          threadTabs: [{ id: "primary", kind: "primary", label: "Agent" }, tab],
          activeThreadTabId: "primary",
        },
      },
    });
    useAppStore.getState().openAgentFile("other", PATH);
    const s = useAppStore.getState();
    expect(s.threadTabsByThread.other.activeThreadTabId).toBe(tab.id);
    expect(s.panelStateByThread.other.panelTabs).toEqual([]);
  });
});
