import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  askedFor,
  hostHas,
  request,
  tellThreads,
  threadRow,
} from "../lib/fakeHost";

vi.mock("../lib/host", () => import("../lib/fakeHost"));

const {
  bootThreads,
  findThread,
  getThread,
  getThreads,
  listenToThreads,
  loadDoneThreads,
  startThread,
  threadMade,
} = await import("./threads");

const ids = () => getThreads().map((t) => t.id);
const done = (id: string, updatedAt: number, taskId?: string) =>
  threadRow(id, { isDone: true, updatedAt, taskId });

await bootThreads();
beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({});
  hostHas([], { threads: [threadRow("a")] });
});

describe("the host's threads", () => {
  it("are listed as the host tells of them", () => {
    tellThreads(
      { type: "changed", thread: threadRow("b") },
      { type: "changed", thread: threadRow("a", { title: "Now named" }) },
    );
    expect(ids()).toEqual(["a", "b"]);
    expect(getThread("a")?.title).toBe("Now named");
    tellThreads({ type: "removed", threadId: "a" });
    expect(ids()).toEqual(["b"]);
  });

  it("say what each was before it changed", () => {
    const changes: unknown[] = [];
    const stop = listenToThreads({
      onChanged: (now, before) => changes.push([before?.title, now.title]),
      onRemoved: (id) => changes.push(`${id} is gone`),
    });
    tellThreads(
      { type: "changed", thread: threadRow("a", { title: "One" }) },
      { type: "changed", thread: threadRow("a", { title: "Two" }) },
      { type: "removed", threadId: "a" },
    );
    stop();
    tellThreads({ type: "changed", thread: threadRow("a") });
    expect(changes).toEqual([[undefined, "One"], ["One", "Two"], "a is gone"]);
  });

  it("have a place for one that's looked up, but not in the list", async () => {
    hostHas([], { threads: [done("new", 9)], nextCursor: "9" });
    request.mockResolvedValue({ thread: done("old", 2) });
    expect((await findThread("old")).thread?.id).toBe("old");
    expect(getThread("old")).toBeDefined();
    expect(ids()).toEqual(["new"]);
  });
});

describe("an answer that was read before the host told of a change", () => {
  // Answers once `meanwhile` happened.
  const answers = (answer: unknown, meanwhile: () => void) =>
    request.mockImplementationOnce(async () => {
      meanwhile();
      return answer;
    });

  it("leaves a thread that was looked up as it is now", async () => {
    answers({ thread: threadRow("b", { title: "Old" }) }, () =>
      tellThreads({
        type: "changed",
        thread: threadRow("b", { title: "New" }),
      }),
    );
    expect((await findThread("b")).thread?.title).toBe("New");
    answers({ thread: threadRow("c") }, () =>
      tellThreads({ type: "removed", threadId: "c" }),
    );
    expect(await findThread("c")).toEqual({});
    expect(ids()).toEqual(["a", "b"]);
  });

  it("is asked for again when all of it was told anew", async () => {
    // It was deleted meanwhile, which that doesn't say.
    answers({ thread: done("old", 1) }, () =>
      hostHas([], { threads: [threadRow("a")] }),
    );
    expect((await findThread("old")).thread).toBeUndefined();
    expect(askedFor("threads.find")).toHaveLength(2);
    expect(getThread("old")).toBeUndefined();
  });

  it("is a page without what's gone", async () => {
    const list = { threads: [done("t9", 9)], nextCursor: "9" };
    hostHas([], list);
    const page = (...threads: unknown[]) => ({
      threads,
      done: { count: 2, taskCount: 0 },
    });
    answers(page(done("t8", 8), done("t7", 7)), () => hostHas([], list));
    answers(page(done("t7", 7), done("t6", 6)), () =>
      tellThreads({ type: "removed", threadId: "t6" }),
    );
    await loadDoneThreads(() => true);
    expect(askedFor("threads.list")).toHaveLength(2);
    expect(ids()).toEqual(["t9", "t7"]);
  });
});

describe("the threads that are done", () => {
  it("load by the page, on to one that can be shown", async () => {
    hostHas([], { threads: [done("t9", 9, "task")], nextCursor: "9" });
    const pages: Record<string, unknown> = {
      9: { threads: [done("t8", 8, "task")], nextCursor: "8" },
      8: { threads: [done("c7", 7)], nextCursor: "7" },
      7: { threads: [done("c6", 6)] },
    };
    request.mockImplementation(async (_, params) => {
      const { cursor } = params as { cursor: string };
      return { ...(pages[cursor] as object), done: { count: 4, taskCount: 2 } };
    });
    const isShown = (t: { taskId?: string }) => t.taskId === undefined;
    await loadDoneThreads(isShown);
    expect(ids()).toEqual(["t9", "t8", "c7"]);
    await loadDoneThreads(isShown);
    expect(ids()).toEqual(["t9", "t8", "c7", "c6"]);
    // That was the last page.
    await loadDoneThreads(isShown);
    expect(askedFor("threads.list")).toEqual([
      { cursor: "9" },
      { cursor: "8" },
      { cursor: "7" },
    ]);
  });
});

describe("a thread started here", () => {
  it("is listed at once, and stays while the host still makes it", async () => {
    let answer = (_: unknown) => {};
    request.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const params = { threadId: "mine", projectId: "p", pick: { agent: "x" } };
    const started = startThread({ ...params, clientId: "c", text: "Hi" });
    expect(getThread("mine")).toMatchObject({
      projectId: "p",
      pick: { agent: "x" },
      state: "idle",
    });
    hostHas([], { threads: [threadRow("a")] });
    expect(ids()).toEqual(["a", "mine"]);
    let isMade = false;
    const made = threadMade("mine").then(() => {
      isMade = true;
    });
    await Promise.resolve();
    expect(isMade).toBe(false);
    answer({});
    await Promise.all([made, started]);
    // From here on it's the host's to tell of.
    hostHas([], { threads: [threadRow("a")] });
    expect(ids()).toEqual(["a"]);
  });

  it("is gone again if it can't be, and says why to whoever needs it", async () => {
    let refuse = (_: Error) => {};
    request.mockReturnValue(new Promise((_, reject) => (refuse = reject)));
    const started = startThread({ threadId: "bad" });
    const needed = threadMade("bad");
    expect(ids()).toEqual(["a", "bad"]);
    refuse(new Error("No such project"));
    await expect(started).rejects.toThrow("No such project");
    await expect(needed).rejects.toThrow("No such project");
    expect(ids()).toEqual(["a"]);
  });
});
