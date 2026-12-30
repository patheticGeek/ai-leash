import type { Thread, ThreadList } from "@ai-leash/core/types";
import { knownThreads, listedThreads } from "@ai-leash/core/workspace";
import { expect, it, vi } from "vitest";
import { createFakeHost } from "../testing";
import { createThreadLoader } from "./index";

const done = (id: string, updatedAt: number): Thread => ({
  id,
  state: "idle",
  isDone: true,
  updatedAt,
});
const list = (threads: Thread[], nextCursor?: string): ThreadList => ({
  threads,
  done: { count: 4, taskCount: 0 },
  homePath: "",
  nextCursor,
});

// Of four done threads the host told of one.
function setUp(answers: Parameters<typeof createFakeHost>[0]) {
  let known = knownThreads(list([done("a", 9)], "1"));
  const loader = createThreadLoader(createFakeHost(answers), {
    read: () => known,
    update: (change) => {
      known = change(known);
    },
  });
  return {
    loader,
    tellAnew: (told: ThreadList) => {
      known = knownThreads(told, known);
    },
    listed: () => listedThreads(known).map((t) => t.id),
    isKnown: (id: string) => known.byId.has(id),
  };
}

it("loads the next page that has something to show", async () => {
  const pages: Record<string, ThreadList> = {
    1: list([done("b", 8)], "2"),
    2: list([done("c", 7)], "3"),
    3: list([done("d", 6)]),
  };
  const ask = vi.fn(({ cursor = "" }) => pages[cursor]);
  const { loader, listed } = setUp({ "threads.list": ask });
  await loader.loadDone((t) => t.id === "c");
  expect(listed()).toEqual(["a", "b", "c"]);
  await loader.loadDone(() => true);
  await loader.loadDone(() => true);
  expect(listed()).toEqual(["a", "b", "c", "d"]);
  expect(ask).toHaveBeenCalledTimes(3);
});

it("asks again for a page once one didn't come", async () => {
  const ask = vi.fn(() => list([done("b", 8)]));
  ask.mockImplementationOnce(() => {
    throw { code: "failed", message: "It took too long." };
  });
  const { loader, listed } = setUp({ "threads.list": ask });
  await expect(loader.loadDone(() => true)).rejects.toThrow("too long");
  await loader.loadDone(() => true);
  expect(listed()).toEqual(["a", "b"]);
});

it("knows what a search found, which leaves no gap in the list", async () => {
  const { loader, listed, isKnown } = setUp({
    "threads.search": ({ query, cursor }) =>
      cursor
        ? { threads: [done("d", 6)] }
        : { threads: [done(query, 8)], nextCursor: "1" },
  });
  expect(await loader.search("b")).toEqual(["b", "d"]);
  expect(isKnown("d")).toBe(true);
  expect(listed()).toEqual(["a"]);
});

it("searches again when all was told meanwhile", async () => {
  let asked = 0;
  const { loader, tellAnew } = setUp({
    "threads.search": () => {
      if (asked++ > 0) return { threads: [] };
      tellAnew(list([]));
      return { threads: [done("gone", 8)] };
    },
  });
  expect(await loader.search("gone")).toEqual([]);
});
