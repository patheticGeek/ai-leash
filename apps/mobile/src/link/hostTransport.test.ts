import type { FromHost, ThreadItem, ToHost } from "@ai-leash/core/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ComputerHost, createComputerHosts } from "./computerHosts";
import type { ComputerLink, HostLink, LinkState } from "./hostLink";

/** A computer that says only what the test has it say. */
function createFakeLink() {
  let computer = {
    id: "c1",
    name: "studio-laptop",
    phase: "connected",
    methods: ["threads.rename", "threads.page"],
    topics: ["thread"],
  } as ComputerLink;
  const listeners = new Set<() => void>();
  const hearing = new Set<Parameters<HostLink["onMessage"]>[0]>();
  const sent: ToHost[] = [];
  const written: string[] = [];
  const link: Partial<HostLink> = {
    getState: () => ({ computers: [computer] }) as LinkState,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onMessage: (listener) => {
      hearing.add(listener);
      return () => hearing.delete(listener);
    },
    readKept: async () => null,
    writeKept: async (_computerId, name) => void written.push(name),
    send: async (_computerId, message) => {
      if (computer.phase !== "connected") throw new Error("Not connected");
      sent.push(message as ToHost);
    },
  };
  const set = (changes: Partial<ComputerLink>) => {
    computer = { ...computer, ...changes };
    for (const listener of listeners) listener();
  };
  return {
    link: link as HostLink,
    /** What was written to the cache since the last call. */
    kept: () => written.splice(0),
    /** What was sent since the last call. */
    take: () => sent.splice(0),
    say: (message: FromHost, computerId = "c1") => {
      for (const listener of hearing) listener(computerId, message);
    },
    set,
    lose: () => set({ phase: "retrying" }),
    reconnect: () => set({ phase: "connected" }),
  };
}

let fake: ReturnType<typeof createFakeLink>;
let computer: ComputerHost;

const settled = () => vi.advanceTimersByTimeAsync(0);
const minutes = (n: number) => vi.advanceTimersByTimeAsync(n * 60_000);
const setHidden = (isHidden: boolean) => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(isHidden);
  document.dispatchEvent(new Event("visibilitychange"));
};

/** The one message sent since the last look. */
function only<T extends ToHost["type"]>(type: T) {
  const messages = fake.take();
  expect(messages).toHaveLength(1);
  const [message] = messages;
  if (message.type !== type) throw new Error(`Not a ${type}`);
  return message as ToHost & { type: T };
}

beforeEach(() => {
  vi.useFakeTimers();
  fake = createFakeLink();
  computer = createComputerHosts(fake.link)("c1");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a request", () => {
  const rename = (title = "New", signal?: AbortSignal) =>
    computer.host.request("threads.rename", { threadId: "t1", title }, signal);

  it("gets its own answer, whichever comes first", async () => {
    const answers = [rename("A"), rename("B")];
    const [a, b] = fake.take() as (ToHost & { type: "request" })[];
    expect(a.params).toEqual({ threadId: "t1", title: "A" });
    fake.say({ type: "response", id: b.id, result: { of: "B" } });
    // Another computer's, and one for the app's other page.
    fake.say({ type: "response", id: a.id, result: { of: "X" } }, "c2");
    fake.say({ type: "response", id: "x-1", result: { of: "X" } });
    fake.say({ type: "response", id: a.id, result: { of: "A" } });
    expect(await Promise.all(answers)).toEqual([{ of: "A" }, { of: "B" }]);
  });

  it("fails with what the computer says", async () => {
    const asked = rename();
    const error = { code: "not_found", message: "It's gone." } as const;
    fake.say({ type: "response", id: only("request").id, error });
    await expect(asked).rejects.toMatchObject(error);
  });

  it("isn't sent when it can't be answered", async () => {
    // Less than 1 MiB, but Android writes each slash as two bytes.
    await expect(rename("/".repeat(600_000))).rejects.toMatchObject({
      code: "invalid_params",
    });
    fake.set({ methods: ["threads.page"] });
    await expect(rename()).rejects.toMatchObject({
      code: "unknown_method",
      message: "Update AI Leash on studio-laptop to do this.",
    });
    fake.set({ methods: null });
    await expect(rename()).rejects.toMatchObject({ code: "unknown_method" });
    fake.lose();
    await expect(rename()).rejects.toMatchObject({ code: "not_connected" });
    expect(fake.take()).toEqual([]);
  });

  it("waits as long as the computer takes", async () => {
    const asked = rename();
    const { id } = only("request");
    await minutes(10);
    fake.say({ type: "response", id, result: {} });
    await expect(asked).resolves.toEqual({});
  });

  it("is asked again by the same id once the connection is back", async () => {
    const asked = rename();
    const first = only("request");
    fake.lose();
    await vi.advanceTimersByTimeAsync(30_000);
    fake.reconnect();
    expect(only("request")).toEqual(first);
    fake.say({ type: "response", id: first.id, result: {} });
    await expect(asked).resolves.toEqual({});
    // It's over.
    fake.lose();
    fake.reconnect();
    expect(fake.take()).toEqual([]);
  });

  it("is given up when the connection stays away", async () => {
    const lost = { code: "no_answer" };
    const late = expect(rename()).rejects.toMatchObject(lost);
    fake.lose();
    await minutes(1);
    await late;

    fake.reconnect();
    const removed = expect(rename()).rejects.toMatchObject(lost);
    fake.set({ phase: "off" });
    await removed;
  });

  it("isn't asked again when the computer may have forgotten it", async () => {
    const asked = expect(rename()).rejects.toMatchObject({ code: "no_answer" });
    fake.take();
    await minutes(5);
    fake.lose();
    fake.reconnect();
    await asked;
    expect(fake.take()).toEqual([]);

    // The phone slept: the clock went on, its timers didn't.
    const next = expect(rename()).rejects.toMatchObject({ code: "no_answer" });
    fake.take();
    fake.lose();
    vi.setSystemTime(Date.now() + 2 * 60_000);
    fake.reconnect();
    await next;
    expect(fake.take()).toEqual([]);
  });

  it("is forgotten when it's told to stop", async () => {
    const controller = new AbortController();
    const reason = new Error("Never mind");
    const asked = expect(rename("A", controller.signal)).rejects.toBe(reason);
    fake.take();
    controller.abort(reason);
    await asked;
    fake.lose();
    fake.reconnect();
    expect(fake.take()).toEqual([]);
  });
});

describe("a topic", () => {
  const handlers = {
    onState: vi.fn(),
    onEvents: vi.fn(),
    onError: vi.fn(),
  };
  const follow = () =>
    computer.host.subscribe("thread", { threadId: "t1" }, handlers);
  const state = { items: [], info: {} };

  beforeEach(() => void vi.clearAllMocks());

  it("is followed until it's told to stop", async () => {
    const stop = follow();
    const { id, topic, params } = only("subscribe");
    expect({ topic, params }).toEqual({
      topic: "thread",
      params: { threadId: "t1" },
    });
    fake.say({ type: "event", id, state });
    fake.say({ type: "event", id, events: [{ type: "info", info: {} }] });
    expect(handlers.onState).toHaveBeenCalledWith(state);
    await vi.advanceTimersToNextFrame();
    expect(handlers.onEvents).toHaveBeenCalledTimes(1);
    stop();
    await settled();
    expect(only("unsubscribe").id).toBe(id);
    fake.say({ type: "event", id, state });
    expect(handlers.onState).toHaveBeenCalledTimes(1);
  });

  const info = (n: number) => ({ type: "info" as const, info: { n } });

  it("hands on what came within a frame at once", async () => {
    follow();
    const { id } = only("subscribe");
    fake.say({ type: "event", id, events: [info(1)] });
    fake.say({ type: "event", id, events: [info(2)] });
    expect(handlers.onEvents).not.toHaveBeenCalled();
    await vi.advanceTimersToNextFrame();
    expect(handlers.onEvents).toHaveBeenCalledExactlyOnceWith([
      info(1),
      info(2),
    ]);
  });

  it("hands on the events before whatever came after them", async () => {
    follow();
    const { id } = only("subscribe");
    const asked = computer.host.request("threads.rename", {
      threadId: "t1",
      title: "New",
    });
    const request = only("request");
    fake.say({ type: "event", id, events: [info(1)] });
    fake.say({ type: "response", id: request.id, result: {} });
    expect(handlers.onEvents).toHaveBeenCalledExactlyOnceWith([info(1)]);
    await asked;
    fake.say({ type: "event", id, events: [info(2)] });
    fake.lose();
    expect(handlers.onEvents).toHaveBeenLastCalledWith([info(2)]);
  });

  it("is followed anew on the next connection", () => {
    fake.lose();
    follow();
    expect(fake.take()).toEqual([]);
    fake.reconnect();
    const first = only("subscribe");
    fake.lose();
    fake.reconnect();
    const second = only("subscribe");
    expect(second.id).not.toBe(first.id);
    fake.say({ type: "event", id: first.id, state });
    expect(handlers.onState).not.toHaveBeenCalled();
    fake.say({ type: "event", id: second.id, state });
    expect(handlers.onState).toHaveBeenCalledTimes(1);
  });

  it("rests while the page is hidden", async () => {
    follow();
    const { id } = only("subscribe");
    setHidden(true);
    await settled();
    expect(only("unsubscribe").id).toBe(id);
    fake.lose();
    fake.reconnect();
    expect(fake.take()).toEqual([]);
    setHidden(false);
    expect(only("subscribe").id).not.toBe(id);
  });

  it("ends when the computer says so, or hasn't got it", async () => {
    follow();
    const error = { code: "not_allowed", message: "No." } as const;
    fake.say({ type: "event", id: only("subscribe").id, error });
    expect(handlers.onError).toHaveBeenCalledWith(
      expect.objectContaining(error),
    );
    // Not again on this connection.
    fake.set({});
    setHidden(true);
    setHidden(false);
    await settled();
    expect(fake.take()).toEqual([]);

    fake.set({ topics: [] });
    follow();
    expect(handlers.onError).toHaveBeenCalledTimes(1);
    await settled();
    expect(handlers.onError).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: "unknown_topic" }),
    );
  });
});

it("follows again what the computer couldn't tell, once it's back", () => {
  const { streams } = computer;
  streams.retain("t1", { start: true });
  const error = { code: "failed", message: "No." } as const;
  fake.say({ type: "event", id: only("subscribe").id, error });
  expect(streams.getState("t1").loadError).not.toBeNull();
  fake.lose();
  fake.reconnect();
  const state = { items: [], info: {} };
  fake.say({ type: "event", id: only("subscribe").id, state });
  expect(streams.getState("t1").loadError).toBeNull();
});

it("keeps a copy of an open thread as it's left to itself", async () => {
  const release = computer.streams.retain("t1", { start: true });
  const state = { items: [], info: {} };
  fake.say({ type: "event", id: only("subscribe").id, state });
  await settled();
  expect(fake.kept()).toEqual(["thread-t1"]);
  setHidden(true);
  await settled();
  expect(fake.kept()).toEqual(["thread-t1"]);
  // Nothing was told of it since.
  fake.lose();
  await settled();
  expect(fake.kept()).toEqual([]);

  setHidden(false);
  fake.reconnect();
  const sent = fake.take().findLast((m) => m.type === "subscribe");
  fake.say({ type: "event", id: (sent as { id: string }).id, state });
  await settled();
  fake.kept();
  fake.lose();
  await settled();
  expect(fake.kept()).toEqual(["thread-t1"]);
  release();
});

it("keeps a thread as the computer tells it, over connections", async () => {
  const { streams } = computer;
  const said = (messageId: number, text: string): ThreadItem => ({
    type: "reply",
    id: { messageId, part: 0 },
    at: messageId,
    text,
  });
  const texts = () =>
    streams
      .getState("t1")
      .entries.map((e) => ("content" in e ? e.content : ""));
  const tell = (id: string, at: number, text: string) =>
    fake.say({
      type: "event",
      id,
      events: [{ type: "text", itemId: { messageId: 2, part: 0 }, at, text }],
    });

  const release = streams.retain("t1", { start: true });
  const first = only("subscribe").id;
  const state = { items: [said(2, "Hello")], info: {}, nextCursor: "2" };
  fake.say({ type: "event", id: first, state });
  tell(first, 5, ", world");
  await vi.advanceTimersToNextFrame();
  expect(texts()).toEqual(["Hello, world"]);

  const loading = streams.loadOlder("t1");
  const { id, method } = only("request");
  expect(method).toBe("threads.page");
  const result = { items: [said(1, "Hi")] };
  fake.say({ type: "response", id, result });
  await loading;
  expect(texts()).toEqual(["Hi", "Hello, world"]);

  // It went on meanwhile, and is told anew; what was read before stays.
  fake.lose();
  fake.reconnect();
  const second = only("subscribe").id;
  const now = { ...state, items: [said(2, "Hello, world. Bye")] };
  fake.say({ type: "event", id: second, state: now });
  expect(texts()).toEqual(["Hi", "Hello, world. Bye"]);

  // Something is missing: it asks for all of it.
  tell(second, 99, "!");
  await vi.advanceTimersToNextFrame();
  await settled();
  expect(fake.take().map((m) => m.type)).toEqual(["subscribe", "unsubscribe"]);
  release();
});
