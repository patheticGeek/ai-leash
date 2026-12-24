import { createThreadStreams } from "@ai-leash/client/threads";
import { expect, it, vi } from "vitest";
import { createFakeTransport } from "./fakeTransport";
import { createRemoteHost } from "./remoteHost";

const row = (id: number, role: string, content: string) => ({
  id,
  role,
  content,
  toolCalls: null,
  createdAt: id,
  durationSeconds: null,
  attachments: [],
});

it("asks the computer, and passes on what it refuses", async () => {
  const get = vi.fn((_params: object): object => ({ thread: { id: "a" } }));
  const { transport } = createFakeTransport({
    "threads.list": () => ({ threads: [{ id: "a" }] }),
    "threads.get": get,
  });
  const { threads } = createRemoteHost(transport);
  expect(await threads.list()).toEqual([{ id: "a" }]);
  expect(await threads.get("a")).toEqual({ id: "a" });
  expect(get).toHaveBeenCalledWith({ threadId: "a" });
  const refuse = (code: string) =>
    get.mockImplementationOnce(() => {
      throw { code, message: "No" };
    });
  refuse("not_found");
  expect(await threads.get("gone")).toBeNull();
  refuse("not_allowed");
  await expect(threads.get("a")).rejects.toMatchObject({ code: "not_allowed" });
  await expect(threads.listProjects()).rejects.toThrow("Unknown method");
});

it("passes on the events asked for, less those it doesn't know", () => {
  const { transport, emit, subscribed } = createFakeTransport({});
  const { threads } = createRemoteHost(transport);
  const onEvent = vi.fn();
  const all = threads.subscribe("a", { onEvent });
  const some = threads.subscribe("a", { types: ["done"], onEvent });
  emit("thread:a", { type: "chunk", payload: "Hello" });
  emit("thread:a", { type: "from_a_newer_computer", payload: 1 });
  expect(onEvent.mock.calls).toEqual([[{ type: "chunk", payload: "Hello" }]]);
  all.close();
  some.close();
  expect(subscribed()).toEqual([]);
});

// The transcript both apps share, over the phone's connection.
it("keeps a thread's transcript over a lost connection", async () => {
  let history = [row(1, "user", "Fix it")];
  const { transport, emit, reconnect, subscribed } = createFakeTransport({
    "threads.load_history": () => ({ messages: history }),
    "threads.get_context_usage": () => ({ usage: null }),
    "threads.get_rate_limit_resume": () => ({ rateLimit: null }),
  });
  const streams = createThreadStreams(createRemoteHost(transport), {
    isRunning: () => true,
    keepsLateHistory: true,
  });
  const texts = () =>
    streams
      .getState("a")
      .entries.map((e) => (e.kind === "text" ? e.content : e.kind));

  const release = streams.retain("a", { start: true });
  await vi.waitFor(() => expect(texts()).toEqual(["Fix it"]));
  emit("thread:a", { type: "chunk", payload: "Look" });
  await vi.waitFor(() => expect(texts()).toEqual(["Fix it", "Look"]));

  history = [...history, row(2, "assistant", "Looking")];
  reconnect();
  await vi.waitFor(() => expect(texts()).toEqual(["Fix it", "Looking"]));

  release();
  await vi.waitFor(() => expect(subscribed()).toEqual([]));
});
