import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hostHas,
  projectRow,
  request,
  tellProjects,
  tellThreads,
  threadRow,
} from "../lib/fakeHost";

type FileAt = { path: string; checkout: { worktreePath?: string } };

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});
vi.mock("../lib/host", () => import("../lib/fakeHost"));
vi.mock("../data/threadStreams", () => ({
  threadStreams: { load: () => Promise.resolve() },
}));

const { useAppStore } = await import("./index");
const { drafts } = await import("../data/drafts");
const { bootProjects } = await import("../data/projects");
const { bootThreads, startThread } = await import("../data/threads");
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

  it("forgets what was written in a message box that's gone", () => {
    const boxes = [{ threadId: "other" }, { projectId: blog.id }];
    const write = (text: string) => {
      for (const of of boxes) drafts.change(of, (d) => ({ ...d, text }));
    };
    const texts = () => boxes.map((of) => drafts.read(of).text);
    write("Not sent yet");
    tellThreads({ type: "changed", thread: { ...other, title: "Named" } });
    tellProjects(blog, shop);
    expect(texts()).toEqual(["Not sent yet", "Not sent yet"]);
    tellThreads({ type: "removed", threadId: "other" });
    tellProjects(shop);
    expect(texts()).toEqual(["", ""]);
  });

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

  it("takes open files along to another worktree, and keeps what's unsaved", async () => {
    const from = shop.rootPath;
    const to = "/code/shop.worktrees/a";
    const { openInEditor, updateContent } = store();
    request.mockImplementation(async (method, params) => {
      if (method === "files.write") return { type: "written", version: "2" };
      if (method !== "files.text") return {};
      const { path, checkout } = params as FileAt;
      const root = checkout.worktreePath ?? from;
      if (path === `${to}/gone.ts`) throw "gone";
      if (!path.startsWith(`${root}/`)) throw "outside";
      return { text: path, page: 0, pageCount: 1, version: "1", path };
    });
    for (const name of ["a.ts", "gone.ts", "mine.ts"]) {
      await openInEditor(`${from}/${name}`, name);
    }
    updateContent(`${from}/mine.ts`, "typed");

    const thread = open({ worktreePath: to });
    tellThreads({ type: "changed", thread });
    await vi.waitFor(() =>
      expect(
        store()
          .openFiles.map((f) => f.path)
          .sort(),
      ).toEqual([`${to}/a.ts`, `${from}/mine.ts`]),
    );
    const tabs = store().panelTabs.filter((t) => t.kind === "file");
    expect(tabs.map((t) => t.path)).toEqual([`${to}/a.ts`, `${from}/mine.ts`]);
    const mine = store().openFiles.find((f) => f.name === "mine.ts");
    expect(mine).toMatchObject({ content: "typed", dirty: true });

    await store().saveFile(`${from}/mine.ts`);
    expect(request).toHaveBeenLastCalledWith(
      "files.write",
      expect.objectContaining({
        checkout: { projectId: shop.id, worktreePath: undefined },
        path: `${from}/mine.ts`,
        text: "typed",
      }),
    );
    for (const { id } of tabs) store().closeTab(id);
  });

  it("keeps the view as the new worktree it was started with arrives", async () => {
    const newWorktree = { branch: "brave-otter", base: "main" };
    await startThread({ threadId: "made", projectId: shop.id, newWorktree });
    useAppStore.setState({ activeThreadId: "made" });
    const { viewEpoch } = store();
    const worktreePath = "/code/shop.worktrees/brave-otter";
    const thread = threadRow("made", { projectId: shop.id, worktreePath });
    tellThreads({ type: "changed", thread });
    await settled();
    expect(store().viewEpoch).toBe(viewEpoch);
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
