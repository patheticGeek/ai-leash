import type { SubAgent, Thread } from "@ai-leash/core/types";
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import { createFakeHost, type FakeHost } from "../testing";
import {
  createTopicStore,
  PROJECTS,
  SUB_AGENTS,
  THREADS,
  type Told,
  type TopicStore,
  useTopic,
} from "./index";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

let host: FakeHost;
let store: TopicStore;

beforeEach(() => {
  host = createFakeHost();
  store = createTopicStore(host);
});

const agent = (id: string, changes: Partial<SubAgent> = {}): SubAgent => ({
  id,
  ownerThreadId: "t",
  description: id,
  state: "running",
  model: "opus",
  startedAt: 1,
  ...changes,
});
const thread = (id: string, changes: Partial<Thread> = {}): Thread => ({
  id,
  state: "idle",
  updatedAt: 1,
  ...changes,
});
const list = (...threads: Thread[]) => ({
  threads,
  done: { count: 0, taskCount: 0 },
  homePath: "/home/demo",
});
const tick = () => new Promise((r) => setTimeout(r, 0));

it("follows a topic once for all who show it, and keeps what it said", async () => {
  const t = { threadId: "t" };
  const followers = host.followers("sub_agents", t);
  const releases = [store.hold(SUB_AGENTS, t), store.hold(SUB_AGENTS, t)];
  expect(followers.count()).toBe(1);
  expect(store.read(SUB_AGENTS, t)).toEqual({});
  followers.start({ subAgents: [agent("a")] });
  followers.tell(
    { type: "changed", subAgents: [agent("a", { state: "finished" })] },
    { type: "unknown" },
  );
  expect(store.read(SUB_AGENTS, t).value?.[0].state).toBe("finished");

  releases[0]();
  await tick();
  expect(followers.count()).toBe(1);
  // On to another screen that shows it too.
  releases[1]();
  const next = store.hold(SUB_AGENTS, t);
  await tick();
  expect(host.timesFollowed("sub_agents")).toBe(1);
  next();
  await tick();
  expect(followers.count()).toBe(0);
  expect(store.read(SUB_AGENTS, t).value).toHaveLength(1);
});

it("says why a topic isn't told, and asks again", () => {
  store.hold(PROJECTS, {});
  const followers = host.followers("projects", {});
  followers.end({ code: "failed", message: "No disk" });
  expect(store.read(PROJECTS, {}).error?.message).toBe("No disk");
  store.retry(PROJECTS, {});
  expect(store.read(PROJECTS, {})).toEqual({});
  followers.start({ projects: [] });
  expect(store.read(PROJECTS, {})).toEqual({ value: [] });
});

it("keeps the threads, with what else was answered of them", () => {
  const change = vi.fn((known) => known);
  store.update(THREADS, {}, change);
  expect(change).not.toHaveBeenCalled();
  store.hold(THREADS, {});
  const followers = host.followers("threads", {});
  followers.start(list(thread("a"), thread("b")));
  followers.tell(
    { type: "changed", thread: thread("a", { title: "Fix the build" }) },
    { type: "removed", threadId: "b" },
  );
  store.update(THREADS, {}, (known) => ({ ...known, nextCursor: "2" }));
  const { value } = store.read(THREADS, {});
  expect([...(value?.byId.values() ?? [])].map((t) => t.title)).toEqual([
    "Fix the build",
  ]);
  expect(value?.nextCursor).toBe("2");
});

it("is followed by what shows it", async () => {
  let told: Told<SubAgent[]> = {};
  function Probe({ threadId }: { threadId: string | null }) {
    const seen = useTopic(store, SUB_AGENTS, threadId ? { threadId } : null);
    useEffect(() => {
      told = seen;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const show = (threadId: string | null) =>
    act(async () => root.render(createElement(Probe, { threadId })));
  await show("t");
  const followers = host.followers("sub_agents", { threadId: "t" });
  await act(async () => followers.start({ subAgents: [agent("a")] }));
  expect(told.value).toHaveLength(1);
  // The same ones: it goes on.
  await show("t");
  expect(host.timesFollowed("sub_agents")).toBe(1);
  await show(null);
  expect(told.value).toBeUndefined();
  expect(followers.count()).toBe(0);
  await act(async () => root.unmount());
});
