import { beforeEach, describe, expect, it, vi } from "vitest";

// The store's slices read and write tab state through localStorage.
const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

vi.mock("../lib/host", () => import("../lib/fakeHost"));

const { useAppStore } = await import("./index");
const { bootPreferences } = await import("../data/preferences");
await bootPreferences();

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

describe("openPreviewTab", () => {
  const PRIMARY = { id: "primary", kind: "primary" as const, label: "Agent" };

  beforeEach(() => {
    useAppStore.setState({
      activeThreadId: "on-screen",
      threadTabs: [PRIMARY],
      activeThreadTabId: "primary",
      panelTabs: [],
      activePanelTabId: null,
      sidePanelOpen: false,
    });
  });

  it("opens a file or a block in the side panel, opening the panel", () => {
    const { openPreviewTab } = useAppStore.getState();
    openPreviewTab({ path: "/proj/mock.html" });
    let s = useAppStore.getState();
    expect(s.sidePanelOpen).toBe(true);
    expect(s.activePanelTabId).toBe("preview:file:/proj/mock.html");

    s.setSidePanelOpen(false);
    openPreviewTab({ html: "<h1>Hi</h1>" });
    s = useAppStore.getState();
    expect(s.sidePanelOpen).toBe(true);
    expect(s.panelTabs.map((t) => t.kind)).toEqual(["preview", "preview"]);
    expect(s.activePanelTabId).toBe(s.panelTabs[1].id);
    // The centre is left as it was.
    expect(s.threadTabs).toEqual([PRIMARY]);
    expect(s.activeThreadTabId).toBe("primary");
  });

  it("brings one dragged to the centre forward there, read again", () => {
    const { openPreviewTab, moveTab, activateTab } = useAppStore.getState();
    const source = { path: "/proj/mock.html" };
    const id = "preview:file:/proj/mock.html";
    openPreviewTab(source);
    moveTab(id, "center", 1);
    activateTab("primary");
    useAppStore.getState().setSidePanelOpen(false);

    openPreviewTab(source);
    const s = useAppStore.getState();
    expect(s.threadTabs.map((t) => t.id)).toEqual(["primary", id]);
    expect(s.activeThreadTabId).toBe(id);
    expect(s.threadTabs[1].reloads).toBe(1);
    expect(s.panelTabs).toEqual([]);
    expect(s.sidePanelOpen).toBe(false);
  });
});
