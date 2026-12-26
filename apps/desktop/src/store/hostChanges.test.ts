import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hostHas,
  projectRow,
  request,
  tellProjects,
  tellThreads,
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
const { queryClient } = await import("../lib/queryClient");
const { qk } = await import("../data/keys");
const { followHostChanges } = await import("./hostChanges");
const { shownCheckout } = await import("./projectSlice");
queryClient.setQueryData(qk.preferences, {});

const store = () => useAppStore.getState();
const shop = projectRow("shop");
const blog = projectRow("blog");
const open = (more: object = {}) =>
  threadRow("open", { projectId: shop.id, ...more });
const other = threadRow("other", { projectId: shop.id });
// What the window does about it can take a few round trips.
const settled = () => new Promise((r) => setTimeout(r, 0));

await Promise.all([bootProjects(), bootThreads()]);

describe("what's open here, changed by someone else", () => {
  let stop = () => {};
  beforeEach(async () => {
    storage.clear();
    request.mockReset();
    request.mockResolvedValue({});
    hostHas([shop, blog], { threads: [open(), other] });
    await store().openThread("open");
    stop = followHostChanges();
    request.mockClear();
  });
  afterEach(() => stop());

  it("shows a new thread when the open one is deleted", async () => {
    tellThreads({ type: "removed", threadId: "open" });
    await settled();
    expect(store()).toMatchObject({
      activeThreadId: null,
      draft: { projectRoot: shop.rootPath },
      projectId: shop.id,
    });
    // One that isn't open changes nothing.
    tellThreads({ type: "removed", threadId: "other" });
    await settled();
    expect(store().draft?.projectRoot).toBe(shop.rootPath);
  });

  it.each(["its threads first", "the list first"])(
    "shows no project when the open one is removed, %s",
    async (order) => {
      const goThreads = () =>
        tellThreads(
          { type: "removed", threadId: "open" },
          { type: "removed", threadId: "other" },
        );
      const goProject = () => tellProjects(blog);
      const steps = [goThreads, goProject];
      if (order === "the list first") steps.reverse();
      for (const step of steps) step();
      await settled();
      expect(store()).toMatchObject({
        activeThreadId: null,
        draft: null,
        projectRoot: null,
        projectId: null,
      });
    },
  );

  it("leaves another project's removal alone", async () => {
    tellProjects(shop);
    await settled();
    expect(store().activeThreadId).toBe("open");
  });

  it("follows the thread to its new project, without a new view", async () => {
    const { viewEpoch } = store();
    const thread = open({ projectId: blog.id });
    tellThreads({ type: "changed", thread });
    await settled();
    expect(store()).toMatchObject({
      activeThreadId: "open",
      projectRoot: blog.rootPath,
      projectId: blog.id,
      viewEpoch,
    });
    expect(shownCheckout(store())).toEqual({
      ref: { projectId: blog.id },
      path: blog.rootPath,
    });
  });

  it("reopens the thread when its worktree is gone", async () => {
    const thread = open({ worktreePath: "/code/shop.worktrees/a" });
    tellThreads({ type: "changed", thread });
    await settled();
    const { viewEpoch } = store();
    tellThreads({ type: "changed", thread: open() });
    await settled();
    expect(store().activeThreadId).toBe("open");
    expect(store().viewEpoch).toBe(viewEpoch + 1);
  });

  it("does nothing for what doesn't move it", async () => {
    tellThreads({ type: "changed", thread: open({ title: "Named" }) });
    await settled();
    expect(request).not.toHaveBeenCalled();
  });

  it("looks for the thread when the list came without it", async () => {
    // Done long ago: it's still there.
    request.mockResolvedValueOnce({ thread: open({ isDone: true }) });
    hostHas([shop, blog], { threads: [other], nextCursor: "1" });
    await settled();
    expect(store().activeThreadId).toBe("open");
    hostHas([shop, blog], { threads: [other], nextCursor: "1" });
    await settled();
    expect(store().activeThreadId).toBeNull();
  });
});
