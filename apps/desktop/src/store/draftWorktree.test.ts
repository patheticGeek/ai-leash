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
      setProjectRoot: () => Promise.resolve("project-id"),
      setConversationRoot: () => Promise.resolve(),
      setViewRoot,
      getChatsRoot: () => Promise.resolve("/home/me"),
      listConversations: () => Promise.resolve([]),
      listGitWorktrees: () => Promise.resolve(worktrees),
    },
  };
});

const { useAppStore } = await import("./index");
const { setConversations } = await import("../data/conversations");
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
    setConversations(() => []);
    useAppStore.setState({ draft: null, rememberedDraftWorktree: null });
    await useAppStore.getState().startNewConversation("/proj/a");
    useAppStore.getState().setDraftWorktree(WT);
  });

  it("is kept for the next new thread in the same project", async () => {
    await useAppStore.getState().startNewConversation("/proj/a");
    expect(useAppStore.getState().draft?.worktreePath).toBe(WT);
    expect(setViewRoot).toHaveBeenLastCalledWith(WT);
  });

  it("is dropped once another project is opened", async () => {
    await useAppStore.getState().startNewConversation("/proj/b");
    await useAppStore.getState().startNewConversation("/proj/a");
    expect(useAppStore.getState().draft?.worktreePath).toBeNull();
  });

  it("is dropped once the thread is sent", async () => {
    useAppStore.getState().promoteDraft();
    await useAppStore.getState().startNewConversation("/proj/a");
    expect(useAppStore.getState().draft?.worktreePath).toBeNull();
  });

  it("is dropped if the worktree is gone", async () => {
    worktrees = worktrees.filter((w) => w.isPrimary);
    await useAppStore.getState().startNewConversation("/proj/a");
    expect(useAppStore.getState().draft?.worktreePath).toBeNull();
  });
});
