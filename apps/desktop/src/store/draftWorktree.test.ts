import { beforeEach, describe, expect, it, vi } from "vitest";
import { askedFor, hostHas, projectRow, request } from "../lib/fakeHost";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

let worktrees: { path: string; branch: string; isPrimary: boolean }[] = [];
vi.mock("../lib/tauriApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/tauriApi")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      listGitWorktrees: () => Promise.resolve(worktrees),
    },
  };
});
vi.mock("../lib/host", () => import("../lib/fakeHost"));

const { useAppStore } = await import("./index");
const { bootProjects } = await import("../data/projects");
const { bootThreads, getThread } = await import("../data/threads");
const { queryClient } = await import("../lib/queryClient");
const { qk } = await import("../data/keys");
queryClient.setQueryData(qk.preferences, {});

const A = projectRow("a");
const B = projectRow("b");
const WT = "/code/a.worktrees/feature";
await Promise.all([bootProjects(), bootThreads()]);

describe("a new thread's worktree", () => {
  beforeEach(async () => {
    storage.clear();
    request.mockClear();
    worktrees = [
      { path: A.rootPath, branch: "main", isPrimary: true },
      { path: WT, branch: "feature", isPrimary: false },
    ];
    hostHas([A, B], {});
    useAppStore.setState({ draft: null, rememberedDraftWorktree: null });
    await useAppStore.getState().startNewThread(A.rootPath);
    await useAppStore.getState().setDraftWorktree(WT);
  });

  it("is what the window shows", () => {
    expect(askedFor("window.show_checkout").at(-1)).toEqual({
      projectId: A.id,
      worktreePath: WT,
    });
  });

  it("is kept for the next new thread in the same project", async () => {
    await useAppStore.getState().startNewThread(A.rootPath);
    expect(useAppStore.getState().draft?.worktreePath).toBe(WT);
    expect(askedFor("window.show_checkout").at(-1)).toEqual({
      projectId: A.id,
      worktreePath: WT,
    });
  });

  it("is dropped once another project is opened", async () => {
    await useAppStore.getState().startNewThread(B.rootPath);
    await useAppStore.getState().startNewThread(A.rootPath);
    expect(useAppStore.getState().draft?.worktreePath).toBeNull();
  });

  it("goes with the thread that's sent, and is dropped", async () => {
    const id = await useAppStore.getState().startDraft(null);
    expect(askedFor("threads.start")).toMatchObject([
      { threadId: id, projectId: A.id, worktreePath: WT },
    ]);
    await useAppStore.getState().startNewThread(A.rootPath);
    expect(useAppStore.getState().draft?.worktreePath).toBeNull();
  });

  it("is there again, with the tabs, if the thread can't be made", async () => {
    const { draft } = useAppStore.getState();
    let refuse = (_: Error) => {};
    request.mockReturnValueOnce(new Promise((_, no) => (refuse = no)));
    const started = useAppStore.getState().startDraft(null);
    const id = useAppStore.getState().activeThreadId ?? "";
    const tab = { id: "f", kind: "file" as const, label: "a.ts" };
    useAppStore.setState({ panelTabs: [tab] });
    useAppStore.getState().persistActiveThreadTabState();
    refuse(new Error("The disk is full"));
    await expect(started).rejects.toThrow("The disk is full");
    expect(getThread(id)).toBeUndefined();

    const state = useAppStore.getState();
    expect(state).toMatchObject({
      activeThreadId: null,
      draft,
      rememberedDraftWorktree: { projectRoot: A.rootPath, worktreePath: WT },
      panelTabs: [tab],
    });
    expect(state.panelStateByThread[id]).toBeUndefined();
    expect(state.threadTabsByThread[id]).toBeUndefined();
    expect([...storage.values()]).not.toContain(id);
    // It has another id when it's sent again.
    expect(await state.startDraft(null)).not.toBe(id);
  });

  it("is dropped if the worktree is gone", async () => {
    worktrees = worktrees.filter((w) => w.isPrimary);
    await useAppStore.getState().startNewThread(A.rootPath);
    expect(useAppStore.getState().draft?.worktreePath).toBeNull();
  });
});
