import { createThreadStreams } from "@ai-leash/client/threads";
import type { RemoteThread, TranscriptItem } from "@ai-leash/core/remote";
import { expect, it, vi } from "vitest";
import { type HostClient, RemoteError } from "../link/hostClient";
import { createFakeTransport } from "./fakeTransport";
import { createRemoteHost } from "./remoteHost";
import { createClientTransport } from "./remoteTransport";

const thread: RemoteThread = {
  id: "a",
  title: "Fix the build",
  projectId: "p",
  projectName: "studio",
  taskNumber: 12,
  state: "running",
  runningSince: 1,
  lastReplyAt: null,
  updatedAt: 2,
};
const lists = () => ({
  threads: [thread],
  projects: [{ id: "p", name: "studio", lastOpenedAt: 3 }],
});

const user = (id: number, text: string): TranscriptItem => ({
  type: "user",
  id,
  at: id,
  text,
});
const reply = (id: number, text: string): TranscriptItem => ({
  type: "reply",
  id,
  at: id,
  text,
});

it("asks the computer, and passes on what it refuses", async () => {
  const get = vi.fn((_params: { threadId: string }) => ({ thread }));
  const { transport } = createFakeTransport({ "threads.get": get });
  const { threads } = createRemoteHost(transport, lists);
  const summary = { id: "a", projectRoot: "p", taskNumber: 12 };
  expect(await threads.list()).toMatchObject([summary]);
  expect(await threads.listProjects()).toMatchObject([
    { rootPath: "p", name: "studio" },
  ]);
  expect(await threads.get("a")).toMatchObject(summary);
  expect(get).toHaveBeenCalledWith({ threadId: "a" });
  const refuse = (code: string) =>
    get.mockImplementationOnce(() => {
      throw { code, message: "No" };
    });
  refuse("not_found");
  expect(await threads.get("gone")).toBeNull();
  refuse("not_allowed");
  await expect(threads.get("a")).rejects.toMatchObject({ code: "not_allowed" });
  await expect(threads.loadHistory("a")).rejects.toThrow("Unknown method");
});

it("reads how full the context is and the limit it waits on", async () => {
  const { transport } = createFakeTransport({
    "threads.status": () => ({
      usage: { promptTokens: 5 },
      rateLimit: { message: "Slow down", resetsAt: 60, resumes: true },
    }),
  });
  const { threads } = createRemoteHost(transport, lists);
  expect(await threads.getContextUsage("a")).toMatchObject({ promptTokens: 5 });
  expect(await threads.getRateLimitResume("a")).toEqual({
    message: "Slow down",
    resetAt: 60_000,
    armed: true,
  });
});

it("passes on the events asked for, less those it doesn't know", () => {
  const { transport, emit, subscribed } = createFakeTransport({});
  const { threads } = createRemoteHost(transport, lists);
  const onEvent = vi.fn();
  const onReplaced = vi.fn();
  const all = threads.subscribe("a", { onEvent, onReplaced });
  const some = threads.subscribe("a", { types: ["done"], onEvent });
  emit("thread:a", { type: "text", text: "Hello" });
  emit("thread:a", { type: "from_a_newer_computer" } as never);
  expect(onEvent.mock.calls).toEqual([[{ type: "chunk", payload: "Hello" }]]);
  emit("thread:a", { type: "history_changed" });
  expect(onReplaced).toHaveBeenCalledTimes(1);
  all.close();
  some.close();
  expect(subscribed()).toEqual([]);
});

// The transcript both apps share, over the phone's connection.
it("keeps a thread's transcript over a lost connection", async () => {
  let items = [user(3, "Fix it")];
  const { transport, emit, reconnect, subscribed } = createFakeTransport({
    "threads.history": ({ before }) =>
      before === undefined
        ? { items, before: 3 }
        : { items: [user(1, "Hello"), reply(2, "Hi")] },
    "threads.status": () => ({}),
  });
  const streams = createThreadStreams(createRemoteHost(transport, lists), {
    isRunning: () => true,
    keepsLateHistory: true,
  });
  const texts = () =>
    streams
      .getState("a")
      .entries.map((e) => (e.kind === "text" ? e.content : e.kind));

  const release = streams.retain("a", { start: true });
  await vi.waitFor(() => expect(texts()).toEqual(["Fix it"]));
  emit("thread:a", { type: "text", text: "Look" });
  await vi.waitFor(() => expect(texts()).toEqual(["Fix it", "Look"]));
  streams.loadOlder("a");
  const older = ["Hello", "Hi"];
  await vi.waitFor(() => expect(texts()).toEqual([...older, "Fix it", "Look"]));
  expect(streams.getState("a").hasOlder).toBe(false);

  items = [...items, reply(4, "Looking")];
  reconnect();
  await vi.waitFor(() =>
    expect(texts()).toEqual([...older, "Fix it", "Looking"]),
  );

  release();
  await vi.waitFor(() => expect(subscribed()).toEqual([]));
});

it("tells the first start of a subscription from the ones after it", async () => {
  let listener: Parameters<HostClient["subscribe"]>[2] = { onEvent: () => {} };
  const close = vi.fn();
  const client = {
    subscribe: (_id: string, _topic: string, l: typeof listener) => {
      listener = l;
      return close;
    },
  } as unknown as HostClient;
  const transport = createClientTransport(client, "c1");
  const onMissed = vi.fn();
  const first = transport.subscribe("thread:a", () => {}, onMissed);
  listener.onStart?.();
  await first.ready;
  expect(onMissed).not.toHaveBeenCalled();
  listener.onStart?.();
  expect(onMissed).toHaveBeenCalledTimes(1);
  first.close();
  expect(close).toHaveBeenCalled();

  // Refused, until a later connection takes it.
  const refused = transport.subscribe("thread:a", () => {}, onMissed);
  listener.onError?.(new RemoteError("unsupported", "Update AI Leash"));
  await expect(refused.ready).rejects.toThrow("Update AI Leash");
  listener.onStart?.();
  expect(onMissed).toHaveBeenCalledTimes(2);
});
