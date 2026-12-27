import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  askedFor,
  hostHas,
  projectRow,
  request,
  threadRow,
} from "../lib/fakeHost";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

vi.mock("../lib/host", () => import("../lib/fakeHost"));
vi.mock("../data/threadStreams", () => ({
  loadThreadStream: () => Promise.resolve(),
  startNewThreadStream: () => {},
}));

const { useAppStore } = await import("./index");
const { bootProjects } = await import("../data/projects");
const { bootThreads } = await import("../data/threads");
const { checkoutOfDraft, checkoutOfThread } = await import("../data/checkouts");
const { shownCheckout } = await import("./projectSlice");
const { queryClient } = await import("../lib/queryClient");
const { qk } = await import("../data/keys");
queryClient.setQueryData(qk.preferences, {});

const old = projectRow("old");
const loose = threadRow("loose");
await Promise.all([bootProjects(), bootThreads()]);

describe("threads with no project", () => {
  beforeEach(() => {
    storage.clear();
    request.mockClear();
    hostHas([old], { threads: [loose], homePath: "/home/me" });
    useAppStore.setState({
      activeThreadId: null,
      draft: null,
      projectRoot: old.rootPath,
      projectId: old.id,
    });
  });

  it("run in the home folder", () => {
    expect(checkoutOfThread(loose)).toEqual({ ref: {}, path: "/home/me" });
    expect(checkoutOfThread({ projectId: old.id })).toEqual({
      ref: { projectId: old.id },
      path: old.rootPath,
    });
  });

  it("aren't those whose project isn't known yet", () => {
    expect(checkoutOfThread({ projectId: "new" })).toBeNull();
    for (const worktreePath of [null, "/code/new.worktrees/a"]) {
      const draft = { projectRoot: "/code/new", worktreePath };
      expect(checkoutOfDraft(draft)).toBeNull();
    }
  });

  it("start as a new thread with no project, opening none", async () => {
    await useAppStore.getState().startNewProjectlessThread();
    expect(useAppStore.getState()).toMatchObject({
      draft: { projectRoot: null },
      projectRoot: null,
      projectId: null,
    });
    expect(askedFor("projects.open")).toEqual([]);
    expect(shownCheckout(useAppStore.getState())?.path).toBe("/home/me");
    const id = await useAppStore.getState().startDraft(null);
    expect(askedFor("threads.start")).toEqual([{ threadId: id, pick: {} }]);
  });

  it("open without opening a project", async () => {
    await useAppStore.getState().openThread("loose");
    expect(useAppStore.getState()).toMatchObject({
      activeThreadId: "loose",
      projectRoot: null,
      projectId: null,
    });
    expect(askedFor("projects.open")).toEqual([]);
    expect(shownCheckout(useAppStore.getState())?.path).toBe("/home/me");
  });
});
