import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

let worktrees: { path: string; branch: string; isPrimary: boolean }[] = [];
const setViewRoot = vi.fn((_cwd: string) => Promise.resolve());
vi.mock("../lib/tauriApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/tauriApi")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      setThreadRoot: () => Promise.resolve(),
      setViewRoot,
      getThreadsRoot: () => Promise.resolve("/home/me"),
      listThreads: () => Promise.resolve([]),
      listGitWorktrees: () => Promise.resolve(worktrees),
    },
  };
});

vi.mock("../data/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../data/projects")>()),
  openProject: () => Promise.resolve("project-id"),
}));

const { useAppStore } = await import("./index");
const { setThreads } = await import("../data/threads");
const { queryClient } = await import("../lib/queryClient");
const { qk } = await import("../data/keys");
queryClient.setQueryData(qk.preferences, {});

const WT = "/proj/a.worktrees/feature";

describe("a new thread's worktree", () => {
  beforeEach(async () => {
    storage.clear();
    setViewRoot.mockClear();
    worktrees = [
      { path: "/proj/a", branch: "main", isPrimary: true },
      { path: WT, branch: "feature", isPrimary: false },
    ];
    setThreads(() => []);
    useAppStore.setState({ draft: null, rememberedDraftWorktree: null });
    await useAppStore.getState().startNewThread("/proj/a");
    useAppStore.getState().setDraftWorktree(WT);
  });

  it("is kept for the next new thread in the same project", async () => {
    await useAppStore.getState().startNewThread("/proj/a");
    expect(useAppStore.getState().draft?.worktreePath).toBe(WT);
    expect(setViewRoot).toHaveBeenLastCalledWith(WT);
  });

  it("is dropped once another project is opened", async () => {
    await useAppStore.getState().startNewThread("/proj/b");
    await useAppStore.getState().startNewThread("/proj/a");
    expect(useAppStore.getState().draft?.worktreePath).toBeNull();
  });

  it("is dropped once the thread is sent", async () => {
    useAppStore.getState().promoteDraft();
    await useAppStore.getState().startNewThread("/proj/a");
    expect(useAppStore.getState().draft?.worktreePath).toBeNull();
  });

  it("is dropped if the worktree is gone", async () => {
    worktrees = worktrees.filter((w) => w.isPrimary);
    await useAppStore.getState().startNewThread("/proj/a");
    expect(useAppStore.getState().draft?.worktreePath).toBeNull();
  });
});
