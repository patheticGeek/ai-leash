import { describe, expect, it } from "vitest";
import type { Thread, ThreadList } from "../types/index.ts";
import {
  isToldAnew,
  knownThreads,
  listedThreads,
  withAnswer,
  withThread,
  withThreadPage,
  withThreadsEvents,
} from "./threadList.ts";

const thread = (
  id: string,
  updatedAt: number,
  more: Partial<Thread> = {},
): Thread => ({ id, updatedAt, state: "idle", ...more });
const done = (id: string, updatedAt: number) =>
  thread(id, updatedAt, { isDone: true });

const first: ThreadList = {
  threads: [
    thread("open", 9),
    thread("side", 8, { mainThreadId: "open" }),
    done("d1", 7),
    done("d2", 5),
  ],
  nextCursor: "after-d2",
  done: { count: 4, taskCount: 1 },
  homePath: "/home/sam",
};
const second: ThreadList = {
  ...first,
  threads: [done("d3", 5), done("d4", 1)],
  nextCursor: undefined,
};

const ids = (known: ReturnType<typeof knownThreads>) =>
  listedThreads(known).map((t) => t.id);

describe("the threads a client knows", () => {
  const known = knownThreads(first);

  it("lists all but side threads, which it still knows", () => {
    expect(ids(known)).toEqual(["open", "d1", "d2"]);
    expect(known.byId.get("side")?.mainThreadId).toBe("open");
    expect(known.done.count).toBe(4);
  });

  it("takes in the next page, and only the one it asked for", () => {
    const all = withThreadPage(known, known, second);
    expect(ids(all)).toEqual(["open", "d1", "d2", "d3", "d4"]);
    expect(all.nextCursor).toBeNull();
    expect(withThreadPage(all, known, second)).toBe(all);
  });

  it("keeps what's told while an answer is on its way", () => {
    const now = withThreadsEvents(known, [
      { type: "changed", thread: thread("d3", 12) },
      { type: "removed", threadId: "d4" },
      { type: "done", done: { count: 2, taskCount: 1 } },
    ]);
    // Read before that: they're both done in it.
    const paged = withThreadPage(now, known, second);
    expect(ids(paged)).toEqual(["open", "d1", "d2", "d3"]);
    expect(paged.byId.get("d3")).toEqual(thread("d3", 12));
    expect(paged.done.count).toBe(2);
    expect(paged.nextCursor).toBeNull();
    expect(withAnswer(now, known, second.threads).byId).toEqual(now.byId);
    // Asked for after.
    const found = withAnswer(now, now, [thread("d3", 13)]);
    expect(found.byId.get("d3")?.updatedAt).toBe(13);
    expect(withThreadPage(now, now, second).done).toBe(second.done);
  });

  it("takes no answer from before it was told everything anew", () => {
    // The same page comes next, but `d4` was deleted, which nobody says.
    const anew = knownThreads(first, known);
    expect(isToldAnew(anew, known)).toBe(true);
    expect(withThreadPage(anew, known, second)).toBe(anew);
    expect(withAnswer(anew, known, second.threads)).toBe(anew);
    expect(isToldAnew(anew, anew)).toBe(false);
  });

  it("doesn't list a done thread from further on until its page is there", () => {
    // It was looked up by its id, or changed.
    const found = withThread(known, done("d4", 1));
    expect(found.byId.has("d4")).toBe(true);
    expect(ids(found)).toEqual(["open", "d1", "d2"]);
    // As old as the last one loaded, but after it.
    expect(ids(withThread(known, done("d3", 5)))).not.toContain("d3");
    expect(ids(withThread(known, done("d0", 5)))).toContain("d0");
  });

  it("follows what happens", () => {
    const next = withThreadsEvents(known, [
      { type: "changed", thread: thread("new", 10) },
      { type: "changed", thread: thread("d1", 7) },
      { type: "removed", threadId: "open" },
      { type: "done", done: { count: 3, taskCount: 0 } },
      { type: "unknown" },
    ]);
    expect(ids(next)).toEqual(["d1", "d2", "new"]);
    expect(next.byId.get("d1")?.isDone).toBeUndefined();
    expect(next.done).toEqual({ count: 3, taskCount: 0 });
    expect(ids(known)).toEqual(["open", "d1", "d2"]);
  });
});
