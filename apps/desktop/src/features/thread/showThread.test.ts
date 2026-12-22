import { beforeEach, describe, expect, it, vi } from "vitest";

// The store's slices read and write tab state through localStorage.
const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

const getSubAgent = vi.fn();
vi.mock("../../lib/tauriApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/tauriApi")>();
  return { ...actual, api: { ...actual.api, getSubAgent } };
});

const { useAppStore } = await import("../../store");
const { queryClient } = await import("../../lib/queryClient");
const { qk } = await import("../../data/keys");
const { showThread } = await import("./showThread");

const SUB = "5ab5ab5a-6666-4000-8000-000000000000";

function row(id: string) {
  return {
    id,
    projectRoot: "/proj",
    title: id,
    updatedAt: 0,
    role: null,
    taskNumber: null,
  };
}

function subAgent(ownerThreadId: string) {
  return {
    id: SUB,
    ownerThreadId,
    description: "Check the tests",
    status: "done",
    startedAt: 1,
    finishedAt: 2,
    model: "m",
    effort: null,
    rateLimitResetAt: null,
  };
}

describe("showThread", () => {
  const openThread = vi.fn(async (id: string) => {
    useAppStore.setState({ activeThreadId: id, threadTabs: [] });
  });

  beforeEach(() => {
    queryClient.clear();
    queryClient.setQueryData(qk.threads, [row("parent"), row("other")]);
    getSubAgent.mockReset();
    openThread.mockClear();
    useAppStore.setState({
      activeThreadId: "other",
      threadTabs: [],
      panelTabs: [],
      openThread,
    });
  });

  it("switches to a listed thread", async () => {
    await showThread("parent");
    expect(openThread).toHaveBeenCalledWith("parent");
    expect(getSubAgent).not.toHaveBeenCalled();
  });

  it("opens a sub-agent's tab in its parent, switching there first", async () => {
    getSubAgent.mockResolvedValue(subAgent("parent"));
    await showThread(SUB);
    expect(openThread).toHaveBeenCalledWith("parent");
    const s = useAppStore.getState();
    expect(s.activeThreadId).toBe("parent");
    expect(s.threadTabs).toEqual([
      {
        id: `subagent:${SUB}`,
        kind: "subagent",
        subThreadId: SUB,
        label: "Check the tests",
      },
    ]);
    expect(s.activeThreadTabId).toBe(`subagent:${SUB}`);
  });

  it("opens it in place when its parent is on screen, or brings its tab forward", async () => {
    getSubAgent.mockResolvedValue(subAgent("other"));
    await showThread(SUB);
    expect(openThread).not.toHaveBeenCalled();
    expect(useAppStore.getState().activeThreadTabId).toBe(`subagent:${SUB}`);

    useAppStore.setState({ activeThreadTabId: "primary" });
    getSubAgent.mockClear();
    await showThread(SUB);
    expect(getSubAgent).not.toHaveBeenCalled();
    expect(useAppStore.getState().threadTabs).toHaveLength(1);
    expect(useAppStore.getState().activeThreadTabId).toBe(`subagent:${SUB}`);
  });

  it("does nothing for a thread that's gone", async () => {
    getSubAgent.mockResolvedValue(null);
    await showThread("gone");
    expect(openThread).not.toHaveBeenCalled();
    expect(useAppStore.getState().threadTabs).toEqual([]);
  });
});
