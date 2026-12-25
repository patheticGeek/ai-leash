import type { ThreadSummary } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

let backendRows: ThreadSummary[] = [];
const setProjectRoot = vi.fn((_path: string) => Promise.resolve("project-id"));
const setThreadRoot = vi.fn((_id: string, _root: string | null, _cwd: string) =>
  Promise.resolve(),
);
const setViewRoot = vi.fn((_cwd: string) => Promise.resolve());
const addProjects = vi.fn((_roots: string[]) => Promise.resolve());
vi.mock("../lib/tauriApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/tauriApi")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      setProjectRoot,
      setThreadRoot,
      setViewRoot,
      getThreadsRoot: () => Promise.resolve("/home/me"),
      listThreads: () => Promise.resolve(backendRows),
      setThreadBackend: vi.fn(() => Promise.resolve()),
      setPermissionMode: vi.fn(() => Promise.resolve()),
      addProjects,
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
const { getThreads, setThreads } = await import("../data/threads");
const { threadCheckoutPath } = await import("./threadSlice");
const { loadThreadsRoot } = await import("../lib/threadsRoot");
const { queryClient } = await import("../lib/queryClient");
const { qk } = await import("../data/keys");
// `startNewThread` reads Settings > Threads's defaults: none set.
queryClient.setQueryData(qk.preferences, {});

const row = (id: string, projectRoot: string | null) =>
  ({
    id,
    projectRoot,
    projectId: projectRoot ? "project-id" : null,
    worktreePath: null,
    updatedAt: 1,
    lastReplyAt: null,
    role: null,
    done: false,
  }) as unknown as ThreadSummary;

describe("threads with no project", () => {
  beforeEach(async () => {
    storage.clear();
    setProjectRoot.mockClear();
    setThreadRoot.mockClear();
    setViewRoot.mockClear();
    await loadThreadsRoot();
    backendRows = [row("loose", null)];
    setThreads(() => backendRows);
    useAppStore.setState({
      activeThreadId: null,
      draft: null,
      projectRoot: "/proj/old",
      projectId: "old-id",
      recentProjects: [{ path: "/proj/old", name: "old" }],
    });
  });

  it("runs in the threads folder", () => {
    expect(threadCheckoutPath(row("loose", null))).toBe("/home/me");
    expect(threadCheckoutPath(row("in", "/proj/demo"))).toBe("/proj/demo");
  });

  it("starts as a new thread with no project, opening none", async () => {
    await useAppStore.getState().startNewProjectlessThread();
    const s = useAppStore.getState();
    expect(s.draft?.projectRoot).toBeNull();
    expect(s.projectRoot).toBeNull();
    expect(s.projectId).toBeNull();
    expect(setProjectRoot).not.toHaveBeenCalled();
    expect(setViewRoot).toHaveBeenCalledWith("/home/me");
  });

  it("opens without opening a project", async () => {
    await useAppStore.getState().openThread("loose");
    expect(useAppStore.getState()).toMatchObject({
      activeThreadId: "loose",
      projectRoot: null,
      projectId: null,
    });
    expect(setProjectRoot).not.toHaveBeenCalled();
    expect(setThreadRoot).toHaveBeenCalledWith("loose", null, "/home/me");
  });

  it("leaves one that was deleted on a phone", async () => {
    await useAppStore.getState().openThread("loose");
    await useAppStore.getState().forgetDeletedThread("loose");
    const s = useAppStore.getState();
    expect(getThreads()).toEqual([]);
    expect(s.activeThreadId).toBeNull();
    expect(s.draft?.projectRoot).toBeNull();
  });

  it("moves under its project when an agent attaches it", async () => {
    await useAppStore.getState().openThread("loose");
    backendRows = [row("loose", "/proj/new")];
    await useAppStore.getState().handleThreadAttached({
      threadId: "loose",
      projectRoot: "/proj/new",
      projectId: "project-id",
    });
    const s = useAppStore.getState();
    expect(getThreads()[0].projectRoot).toBe("/proj/new");
    expect(addProjects).toHaveBeenCalledWith(["/proj/new"]);
    expect(s.recentProjects.map((p) => p.path)).toEqual([
      "/proj/old",
      "/proj/new",
    ]);
    expect(s.projectRoot).toBe("/proj/new");
    expect(s.projectId).toBe("project-id");
    expect(s.checkoutPathByThread.loose).toBe("/proj/new");
    expect(setThreadRoot).toHaveBeenLastCalledWith(
      "loose",
      "/proj/new",
      "/proj/new",
    );
  });

  it("leaves the open project alone when another thread is attached", async () => {
    useAppStore.setState({ activeThreadId: "elsewhere" });
    backendRows = [row("loose", "/proj/old")];
    await useAppStore.getState().handleThreadAttached({
      threadId: "loose",
      projectRoot: "/proj/old",
      projectId: "old-id",
    });
    const s = useAppStore.getState();
    expect(s.projectRoot).toBe("/proj/old");
    expect(s.recentProjects).toHaveLength(1);
    expect(setProjectRoot).not.toHaveBeenCalled();
  });
});
