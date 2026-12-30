import type { GitWorktree } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { askedFor, hostHas, projectRow, request } from "../lib/fakeHost";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

vi.mock("../lib/host", () => import("../lib/fakeHost"));

const { useAppStore } = await import("./index");
const { shownCheckout } = await import("./projectSlice");
const { bootProjects } = await import("../data/projects");
const { bootThreads, getThread } = await import("../data/threads");
const { drafts } = await import("../data/drafts");
const { queryClient } = await import("../lib/queryClient");
const { qk } = await import("../data/keys");
queryClient.setQueryData(qk.preferences, {});

const A = projectRow("a");
const B = projectRow("b");
const WT = "/code/a.worktrees/feature";
await Promise.all([bootProjects(), bootThreads()]);

const shown = () => shownCheckout(useAppStore.getState());

let worktrees: GitWorktree[] = [];
request.mockImplementation(async (method) =>
  method === "git.worktrees" ? { worktrees } : {},
);

describe("a new thread's worktree", () => {
  beforeEach(async () => {
    storage.clear();
    request.mockClear();
    worktrees = [
      { path: A.rootPath, branch: "main", isPrimary: true },
      { path: WT, branch: "feature" },
    ];
    hostHas([A, B], {});
    useAppStore.setState({ draft: null, rememberedDraftWorktree: null });
    await useAppStore.getState().startNewThread(A.rootPath);
    useAppStore.getState().setDraftWorktree(WT);
  });

  it("is what the window shows", () => {
    const ref = { projectId: A.id, worktreePath: WT };
    expect(shown()).toEqual({ ref, path: WT });
    useAppStore.getState().setDraftWorktree(null);
    expect(shown()).toEqual({ ref: { projectId: A.id }, path: A.rootPath });
  });

  it("is kept for the next new thread in the same project", async () => {
    await useAppStore.getState().startNewThread(A.rootPath);
    expect(useAppStore.getState().draft?.worktreePath).toBe(WT);
    expect(shown()?.path).toBe(WT);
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

describe("a new worktree for a new thread", () => {
  const newWorktree = { branch: "brave-otter", base: "main" };
  const kept = () => drafts.read({ projectId: A.id }).newWorktree;
  const methods = () => request.mock.calls.map(([method]) => method);

  beforeEach(async () => {
    storage.clear();
    drafts.forget({ projectId: A.id });
    hostHas([A, B], {});
    useAppStore.setState({ draft: null, rememberedDraftWorktree: null });
    await useAppStore.getState().startNewThread(A.rootPath);
    useAppStore.getState().setDraftWorktree(WT);
    request.mockClear();
    useAppStore.getState().setDraftNewWorktree(newWorktree);
  });

  it("isn't made before the thread starts, and stays with the draft", async () => {
    expect(kept()).toEqual(newWorktree);
    // The one there was makes way.
    expect(shown()?.path).toBe(A.rootPath);
    await useAppStore.getState().startNewThread(B.rootPath);
    await useAppStore.getState().startNewThread(A.rootPath);
    expect(kept()).toEqual(newWorktree);
    expect(methods()).not.toContain("git.create_worktree");
    expect(methods()).not.toContain("threads.start");
  });

  it("is made by the host as the thread starts", async () => {
    await useAppStore.getState().startDraft(null);
    expect(askedFor("threads.start")).toMatchObject([
      { projectId: A.id, newWorktree, worktreePath: undefined },
    ]);
    expect(methods()).not.toContain("git.create_worktree");
    expect(kept()).toBeUndefined();
  });

  it("is the draft's again if the thread can't be made", async () => {
    request.mockRejectedValueOnce(new Error("That branch is taken"));
    await expect(useAppStore.getState().startDraft(null)).rejects.toThrow(
      "That branch is taken",
    );
    expect(kept()).toEqual(newWorktree);
    expect(useAppStore.getState().draft).not.toBeNull();
  });

  it("makes way for one that's there", () => {
    useAppStore.getState().setDraftWorktree(WT);
    expect(kept()).toBeUndefined();
    expect(shown()?.path).toBe(WT);
  });
});
