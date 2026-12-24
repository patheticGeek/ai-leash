import type { ClientMessage, HostMessage } from "@ai-leash/core/remote";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBrowserLink } from "./browserLink";
import { createHostClient, type HostClient, RemoteError } from "./hostClient";
import type { ComputerLink, HostLink, LinkState } from "./hostLink";

const thread = {
  id: "t1",
  title: "Fix the build",
  projectId: null,
  projectName: null,
  taskNumber: null,
  state: "idle" as const,
  runningSince: null,
  lastReplyAt: null,
  updatedAt: 1,
};

/** A computer that says only what the test has it say. */
function createFakeLink() {
  let computer = {
    id: "c1",
    name: "studio-laptop",
    phase: "connected",
    features: ["threads"],
  } as ComputerLink;
  const listeners = new Set<() => void>();
  const messageListeners = new Set<Parameters<HostLink["onMessage"]>[0]>();
  const sent: ClientMessage[] = [];
  const link: Partial<HostLink> = {
    getState: () => ({ computers: [computer] }) as LinkState,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onMessage: (listener) => {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    send: async (_computerId, message) => {
      if (computer.phase !== "connected") throw new Error("Not connected");
      sent.push(message);
    },
  };
  return {
    link: link as HostLink,
    /** What was sent since the last call. */
    take: () => sent.splice(0),
    say: (message: HostMessage, computerId = "c1") => {
      for (const listener of messageListeners) listener(computerId, message);
    },
    set: (changes: Partial<ComputerLink>) => {
      computer = { ...computer, ...changes };
      for (const listener of listeners) listener();
    },
  };
}

let fake: ReturnType<typeof createFakeLink>;
let client: HostClient;
const settled = () => vi.advanceTimersByTimeAsync(0);
const setHidden = (isHidden: boolean) => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(isHidden);
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  vi.useFakeTimers();
  fake = createFakeLink();
  client = createHostClient(fake.link);
});

afterEach(() => {
  client.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a request", () => {
  const get = (options?: Parameters<HostClient["request"]>[3]) =>
    client.request("c1", "threads.get", { threadId: "t1" }, options);
  /** Its id, once it's sent. */
  const idOf = (message: ClientMessage | undefined) => {
    if (message?.type !== "request") throw new Error("Not a request");
    return message.id;
  };

  it("gets the answer to it, whichever comes first", async () => {
    const [first, second] = [get(), get()];
    const [a, b] = fake.take().map(idOf);
    const result = (title: string) => ({ thread: { ...thread, title } });
    fake.say({ type: "response", id: b, result: result("B") });
    // Another computer's, and one for the app's other page.
    fake.say({ type: "response", id: a, result: result("X") }, "c2");
    fake.say({ type: "response", id: "x-0", result: result("X") });
    fake.say({ type: "response", id: a, result: result("A") });
    expect((await first).thread.title).toBe("A");
    expect((await second).thread.title).toBe("B");
  });

  it("fails with what the computer says", async () => {
    const asked = get();
    const [id] = fake.take().map(idOf);
    const error = { code: "not_found", message: "Gone" } as const;
    fake.say({ type: "response", id, error });
    await expect(asked).rejects.toMatchObject(error);

    const unreadable = get();
    const [next] = fake.take().map(idOf);
    fake.say({ type: "response", id: next, result: {} });
    await expect(unreadable).rejects.toMatchObject({ code: "failed" });
  });

  it("isn't sent when it can't be answered", async () => {
    fake.set({ features: ["projects"] });
    await expect(get()).rejects.toMatchObject({ code: "unsupported" });
    fake.set({ features: null });
    await expect(get()).rejects.toMatchObject({ code: "unsupported" });
    fake.set({ features: ["threads"] });
    // Two bytes each.
    const threadId = "é".repeat(600_000);
    const long = client.request("c1", "threads.get", { threadId });
    await expect(long).rejects.toMatchObject({ code: "too_large" });
    fake.set({ phase: "retrying" });
    await expect(get()).rejects.toMatchObject({ code: "not_connected" });
    const reason = new Error("Never mind");
    const signal = AbortSignal.abort(reason);
    await expect(get({ signal })).rejects.toBe(reason);
    expect(fake.take()).toEqual([]);
  });

  it("stops waiting on time, when told to and with the connection", async () => {
    const late = expect(get({ timeoutMs: 1000 })).rejects.toMatchObject({
      code: "timeout",
    });
    await vi.advanceTimersByTimeAsync(1000);
    await late;

    const controller = new AbortController();
    const cancelled = get({ signal: controller.signal });
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });

    const lost = get();
    fake.set({ phase: "retrying" });
    await expect(lost).rejects.toBeInstanceOf(RemoteError);
    await expect(lost).rejects.toMatchObject({ code: "connection_lost" });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("a subscription", () => {
  const topic = "thread:t1";
  const subscribe = { type: "subscribe", topic };
  const unsubscribe = { type: "unsubscribe", topic };
  const event: HostMessage = {
    type: "event",
    topic,
    payload: { type: "thread", thread },
  };
  const listener = () => ({
    onEvent: vi.fn(),
    onStart: vi.fn(),
    onError: vi.fn(),
  });

  it("is one for all who follow the same", async () => {
    const [a, b] = [listener(), listener()];
    const stopA = client.subscribe("c1", topic, a);
    await settled();
    const stopB = client.subscribe("c1", topic, b);
    await settled();
    expect(fake.take()).toEqual([subscribe]);
    expect([a.onStart, b.onStart].map((f) => f.mock.calls.length)).toEqual([
      1, 1,
    ]);
    fake.say(event);
    fake.say(event, "c2");
    fake.say({ ...event, payload: "nothing" });
    expect(a.onEvent.mock.calls).toEqual([[{ type: "thread", thread }]]);
    stopA();
    fake.say(event);
    await settled();
    expect(fake.take()).toEqual([]);
    expect(b.onEvent).toHaveBeenCalledTimes(2);
    stopB();
    stopB();
    await settled();
    expect(fake.take()).toEqual([unsubscribe]);
  });

  it("starts over after a reconnect and when it fell behind", async () => {
    const a = listener();
    fake.set({ phase: "connecting" });
    client.subscribe("c1", topic, a);
    await settled();
    expect(fake.take()).toEqual([]);
    for (const starts of [1, 2]) {
      fake.set({ phase: "connected" });
      await settled();
      expect(fake.take()).toEqual([subscribe]);
      expect(a.onStart).toHaveBeenCalledTimes(starts);
      fake.set({ phase: "retrying" });
    }
    fake.set({ phase: "connected" });
    await settled();
    fake.take();
    const error = { code: "lagged", message: "" } as const;
    fake.say({ type: "unsubscribed", topic, error });
    await settled();
    expect(fake.take()).toEqual([subscribe]);
    expect(a.onStart).toHaveBeenCalledTimes(4);
    expect(a.onError).not.toHaveBeenCalled();
  });

  it("rests while nobody looks", async () => {
    const a = listener();
    client.subscribe("c1", topic, a);
    setHidden(true);
    fake.set({ phase: "retrying" });
    fake.set({ phase: "connected" });
    await settled();
    fake.take();
    fake.say(event);
    expect(a.onEvent).not.toHaveBeenCalled();
    setHidden(false);
    await settled();
    expect(fake.take()).toEqual([subscribe]);
    setHidden(true);
    await settled();
    expect(fake.take()).toEqual([unsubscribe]);
  });

  it("says when it can't be, until the next connection", async () => {
    const [a, b] = [listener(), listener()];
    client.subscribe("c1", topic, a);
    await settled();
    const error = { code: "not_allowed", message: "No" } as const;
    fake.say({ type: "unsubscribed", topic, error });
    expect(a.onError.mock.calls[0][0]).toMatchObject(error);
    fake.take();
    fake.set({ name: "studio" });
    await settled();
    expect(fake.take()).toEqual([]);

    fake.set({ phase: "retrying" });
    fake.set({ phase: "connected", features: null });
    expect(a.onError.mock.calls[1][0]).toMatchObject({ code: "unsupported" });
    client.subscribe("c1", topic, b);
    expect(b.onError).toHaveBeenCalledTimes(1);
    await settled();
    expect(fake.take()).toEqual([]);
  });
});

it("asks and follows the demo", async () => {
  const link = createBrowserLink();
  const demo = createHostClient(link);
  const get = (threadId: string) =>
    demo.request("demo", "threads.get", { threadId });
  await link.connectDemo();
  await settled();
  const { thread } = await get("demo-checkout");
  expect(thread.title).toBe("Speed up the checkout page");
  await expect(get("gone")).rejects.toMatchObject({ code: "not_found" });
  const unknown = { type: "request", id: "x", method: "x.y", params: {} };
  const heard = vi.fn();
  link.onMessage(heard);
  await link.send("demo", unknown as ClientMessage);
  expect(heard.mock.calls[0][1].error.code).toBe("unknown_method");

  const onEvent = vi.fn();
  const onStart = vi.fn();
  demo.subscribe("demo", "thread:demo-checkout", { onEvent, onStart });
  await settled();
  expect(onStart).toHaveBeenCalledTimes(1);
  await link.runDemoEvent("permission_answered" as "finished", 0);
  await settled();
  expect(onEvent.mock.calls.map(([event]) => event)).toEqual([
    { type: "thread", thread: (await get("demo-checkout")).thread },
    { type: "done" },
  ]);
  await link.runDemoEvent("drop", 0);
  await vi.advanceTimersByTimeAsync(2000);
  expect(onStart).toHaveBeenCalledTimes(2);
  demo.close();
});
