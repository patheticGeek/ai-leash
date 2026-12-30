import { beforeEach, describe, expect, it, vi } from "vitest";
import { hostHas, threadRow } from "../../lib/fakeHost";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

vi.mock("../../lib/browserPages", () => ({
  closeBrowserPage: vi.fn(),
  reopenFilePage: vi.fn(),
}));
vi.mock("../../lib/host", () => import("../../lib/fakeHost"));
vi.mock("../../data/threadStreams", () => ({
  threadStreams: { load: () => Promise.resolve() },
}));

const { useAppStore } = await import("../../store");
const { bootThreads } = await import("../../data/threads");
const { qk } = await import("../../data/keys");
const { queryClient } = await import("../../lib/queryClient");
const { PRIMARY_THREAD_TAB } = await import("../../store/panelSlice");
const { openMention, openTabMention } = await import("./openMention");

const store = () => useAppStore.getState();
const SHELL = "terminal:3f9a2c1b-0000-4000-8000-000000000000";
const PAGE = "browser:c71b44e2-0000-4000-8000-000000000000";
const shell = { terminalId: SHELL, number: 2, status: "running" } as const;
const nothing = { tabs: [], shells: [], background: [], actions: [] };

await bootThreads();
beforeEach(() => {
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

describe("a clicked mention", () => {
  it("opens a tab for a shell that has none, and one only", async () => {
    const data = { ...nothing, shells: [shell] };
    await openTabMention("terminal", "3f9a2c1b", data);
    await openTabMention("terminal", "3f9a2c1b", data);
    expect(store().panelTabs).toMatchObject([
      { id: SHELL, kind: "terminal", label: "Terminal 2" },
    ]);
    expect(store().activePanelTabId).toBe(SHELL);
  });

  it("opens an Action's output and a background terminal's", async () => {
    const data = {
      ...nothing,
      actions: [{ id: "dev", name: "Dev", command: "pnpm dev" }],
      background: [
        {
          id: "cafe0123",
          threadId: "main",
          command: "sleep 9",
          cwd: "/p",
          status: "running" as const,
          startedAt: 1,
        },
      ],
    };
    await openTabMention("terminal", "dev", data);
    await openTabMention("terminal", "cafe0123", data);
    expect(store().panelTabs.map((t) => t.id)).toEqual([
      "action:dev",
      "bgterminal:cafe0123",
    ]);
    expect(store().activePanelTabId).toBe("bgterminal:cafe0123");
  });

  it("goes to the thread a Browser tab is beside", async () => {
    const tab = { id: PAGE, kind: "browser" as const, label: "Browser" };
    useAppStore.setState({
      panelStateByThread: {
        other: {
          panelTabs: [tab],
          activePanelTabId: null,
          sidePanelOpen: false,
          rightPanelWidth: 400,
        },
      },
    });
    await openTabMention("browser", "c71b44e2", {
      ...nothing,
      tabs: [{ id: PAGE, kind: "browser", title: "Cart" }],
    });
    expect(store().activeThreadId).toBe("other");
    expect(store().activePanelTabId).toBe(PAGE);
    expect(store().sidePanelOpen).toBe(true);
  });

  it("opens a file of the message box's checkout", () => {
    const openPath = vi.fn();
    openMention(
      { kind: "file", path: "src/a.ts", startLine: 3, endLine: 5 },
      { kind: "file", label: "a.ts:3-5", detail: "File · src/a.ts" },
      nothing,
      "/p",
      openPath,
    );
    expect(openPath).toHaveBeenCalledWith("/p/src/a.ts", 3, 5);
  });
});
