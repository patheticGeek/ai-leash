import { EMPTY_REMOTE_STATE, type RemoteThread } from "@ai-leash/core/remote";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";
import { useDoneThreads } from "./useDoneThreads";

const thread = (n: number): RemoteThread => ({
  id: `t${n}`,
  title: `Thread ${n}`,
  projectId: null,
  projectName: null,
  taskNumber: null,
  state: "idle",
  runningSince: null,
  lastReplyAt: null,
  updatedAt: -n,
  isDone: true,
});

type Options = Parameters<typeof useDoneThreads>[2];

// A computer that gives at most 4 at once, whatever is asked for.
let all: RemoteThread[];
let version: string;
const loadDone = vi.fn<ThreadHost["loadDone"]>();
const host = { loadDone } as unknown as ThreadHost;
let seen: ReturnType<typeof useDoneThreads>;
let root: Root;

const useSeen = ({
  link,
  options,
}: {
  link: ComputerLink;
  options: Options;
}) => {
  seen = useDoneThreads(host, link, options);
  return null;
};

const show = (options: Options, changes: Partial<ComputerLink> = {}) =>
  act(async () => {
    const link = {
      ...EMPTY_REMOTE_STATE,
      id: "c1",
      phase: "connected",
      done: { count: all.length, taskCount: 0, version },
      ...changes,
    } as ComputerLink;
    root.render(createElement(useSeen, { link, options }));
  });
const ids = () => seen.threads.map((t) => t.id);
const asked = () => loadDone.mock.calls.map(([params]) => params);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  all = Array.from({ length: 10 }, (_, i) => thread(i));
  version = "a";
  loadDone.mockReset();
  loadDone.mockImplementation(async ({ before, limit = 100 }) => {
    const from = all.findIndex((t) => t.id === before?.id) + 1;
    const threads = all.slice(from, from + Math.min(limit, 4));
    const last = threads.at(-1);
    const isMore = last !== undefined && last !== all.at(-1);
    return {
      threads,
      ...(isMore ? { before: { updatedAt: last.updatedAt, id: last.id } } : {}),
    };
  });
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("loads the first ones once they're looked at, and a page at a time", async () => {
  await show({ isOn: false, first: 3 });
  expect(loadDone).not.toHaveBeenCalled();
  await show({ isOn: true, first: 3 });
  expect(ids()).toEqual(["t0", "t1", "t2"]);
  expect(seen).toMatchObject({ hasMore: true, isLoading: false });

  await act(async () => seen.loadMore());
  expect(ids()).toHaveLength(7);
  await act(async () => seen.loadMore());
  expect(ids()).toHaveLength(10);
  expect(seen.hasMore).toBe(false);
  expect(asked()).toEqual([
    { limit: 3 },
    { before: { updatedAt: -2, id: "t2" } },
    { before: { updatedAt: -6, id: "t6" } },
  ]);
});

it("reads as many again when one is different", async () => {
  await show({ isOn: true, first: 3 });
  await act(async () => seen.loadMore());
  all = all.slice(1);
  version = "b";
  await show({ isOn: true, first: 3 });
  // Two pages, as the computer only gives 4.
  expect(ids()).toEqual(["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"]);
  expect(asked().slice(2)).toEqual([
    { limit: 7 },
    { before: { updatedAt: -4, id: "t4" } },
  ]);
  all = [];
  version = "";
  await show({ isOn: true, first: 3 });
  expect(ids()).toEqual([]);
});

it("loads all that a search finds", async () => {
  await show({ isOn: true, query: "thread" });
  expect(ids()).toHaveLength(10);
  expect(asked().every((params) => params.query === "thread")).toBe(true);
});

it("tries again when told to, or once it's connected again", async () => {
  loadDone.mockRejectedValueOnce(new Error("Too slow"));
  await show({ isOn: true, first: 3 });
  expect(seen).toMatchObject({ error: "Too slow", isLoading: false });
  expect(loadDone).toHaveBeenCalledTimes(1);
  await act(async () => seen.loadMore());
  expect(seen.error).toBeNull();
  expect(ids()).toHaveLength(3);

  await show({ isOn: true, first: 3, withoutTasks: true }, { phase: "off" });
  expect(loadDone).toHaveBeenCalledTimes(2);
  await show({ isOn: true, first: 3, withoutTasks: true });
  expect(asked().at(-1)).toEqual({ limit: 3, withoutTasks: true });
});

it("leaves a computer alone that has none, or doesn't say", async () => {
  await show({ isOn: true, first: 3 }, { done: null });
  await show(
    { isOn: true, first: 3 },
    { done: { count: 0, taskCount: 0, version: "" } },
  );
  expect(loadDone).not.toHaveBeenCalled();
  expect(seen).toMatchObject({ isLoading: false, hasMore: false });
});
