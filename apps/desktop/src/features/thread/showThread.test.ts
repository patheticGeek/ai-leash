import type { SubAgent } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { askedFor, hostHas, request, threadRow } from "../../lib/fakeHost";

// The store's slices read and write tab state through localStorage.
const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});
vi.mock("../../lib/host", () => import("../../lib/fakeHost"));

const { useAppStore } = await import("../../store");
const { bootThreads } = await import("../../data/threads");
const { showThread } = await import("./showThread");

const SUB = "5ab5ab5a-6666-4000-8000-000000000000";
const SIDE = "51de51de-6666-4000-8000-000000000000";

const subAgent = (ownerThreadId: string): SubAgent => ({
  id: SUB,
  ownerThreadId,
  description: "Check the tests",
  state: "finished",
  startedAt: 1,
  finishedAt: 2,
  model: "m",
});
const subAgentTab = {
  id: `subagent:${SUB}`,
  kind: "subagent",
  subThreadId: SUB,
  label: "Check the tests",
};

await bootThreads();

describe("showThread", () => {
  const openThread = vi.fn(async (id: string) => {
    useAppStore.setState({
      activeThreadId: id,
      threadTabs: [],
      panelTabs: [],
    });
  });

  beforeEach(() => {
    hostHas([], {
      threads: [
        threadRow("parent"),
        threadRow("other"),
        threadRow(SIDE, { mainThreadId: "parent" }),
      ],
    });
    request.mockReset();
    request.mockResolvedValue({});
    openThread.mockClear();
    useAppStore.setState({
      activeThreadId: "other",
      threadTabs: [],
      panelTabs: [],
      openThread,
    });
  });

  it("switches to a thread it knows", async () => {
    await showThread("parent");
    expect(openThread).toHaveBeenCalledWith("parent");
    expect(request).not.toHaveBeenCalled();
  });

  it("looks for one it doesn't know, such as one done long ago", async () => {
    request.mockResolvedValue({ thread: threadRow("old", { isDone: true }) });
    await showThread("old");
    expect(askedFor("threads.find")).toEqual([{ handle: "old" }]);
    expect(openThread).toHaveBeenCalledWith("old");
  });

  it("opens a sub-agent's tab in its parent, switching there first", async () => {
    request.mockResolvedValue({ subAgent: subAgent("parent") });
    await showThread(SUB);
    expect(openThread).toHaveBeenCalledWith("parent");
    const s = useAppStore.getState();
    expect(s.activeThreadId).toBe("parent");
    expect(s.threadTabs).toEqual([subAgentTab]);
    expect(s.activeThreadTabId).toBe(`subagent:${SUB}`);
  });

  it("opens it in place when its parent is on screen, or brings its tab forward", async () => {
    request.mockResolvedValue({ subAgent: subAgent("other") });
    await showThread(SUB);
    expect(openThread).not.toHaveBeenCalled();
    expect(useAppStore.getState().activeThreadTabId).toBe(`subagent:${SUB}`);

    useAppStore.setState({ activeThreadTabId: "primary" });
    request.mockClear();
    await showThread(SUB);
    expect(request).not.toHaveBeenCalled();
    expect(useAppStore.getState().threadTabs).toHaveLength(1);
    expect(useAppStore.getState().activeThreadTabId).toBe(`subagent:${SUB}`);
  });

  it("opens a side thread in a tab of its main thread", async () => {
    await showThread(SIDE);
    expect(openThread).toHaveBeenCalledWith("parent");
    const s = useAppStore.getState();
    expect(s.panelTabs).toMatchObject([
      { kind: "sidethread", threadId: "parent", sideThreadId: SIDE },
    ]);
    expect(s.activePanelTabId).toBe(`sidethread:${SIDE}`);
  });

  it("opens a side thread's sub-agent in the main thread too", async () => {
    request.mockResolvedValue({ subAgent: subAgent(SIDE) });
    await showThread(SUB);
    expect(openThread).toHaveBeenCalledWith("parent");
    expect(useAppStore.getState().threadTabs).toEqual([subAgentTab]);
  });

  it("does nothing for a thread that's gone", async () => {
    await showThread("gone");
    expect(openThread).not.toHaveBeenCalled();
    expect(useAppStore.getState().threadTabs).toEqual([]);
  });
});
