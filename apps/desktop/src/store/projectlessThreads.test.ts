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
}));

const { useAppStore } = await import("./index");
const { bootProjects } = await import("../data/projects");
const { bootThreads } = await import("../data/threads");
const { threadCheckoutPath } = await import("./threadSlice");
const { queryClient } = await import("../lib/queryClient");
const { qk } = await import("../data/keys");
// `startNewThread` reads Settings > Threads's defaults: none set.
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
    expect(threadCheckoutPath(loose)).toBe("/home/me");
    expect(threadCheckoutPath({ projectId: old.id })).toBe(old.rootPath);
  });

  it("start as a new thread with no project, opening none", async () => {
    await useAppStore.getState().startNewProjectlessThread();
    expect(useAppStore.getState()).toMatchObject({
      draft: { projectRoot: null },
      projectRoot: null,
      projectId: null,
    });
    expect(askedFor("projects.open")).toEqual([]);
    expect(askedFor("window.show_checkout")).toEqual([{}]);
    const id = useAppStore.getState().promoteDraft();
    expect(askedFor("threads.create")).toEqual([{ threadId: id, pick: {} }]);
  });

  it("open without opening a project", async () => {
    await useAppStore.getState().openThread("loose");
    expect(useAppStore.getState()).toMatchObject({
      activeThreadId: "loose",
      projectRoot: null,
      projectId: null,
    });
    expect(askedFor("projects.open")).toEqual([]);
    expect(askedFor("window.show_checkout")).toEqual([{ threadId: "loose" }]);
  });
});
