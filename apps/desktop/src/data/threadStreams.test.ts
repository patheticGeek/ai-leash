import type { TopicHandlers } from "@ai-leash/core/host";
import type {
  ThreadError,
  ThreadEvent,
  ThreadItem,
  ThreadPage,
  ThreadSnapshot,
} from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The host, faked: what it says goes to whoever follows the thread.
type Handlers = TopicHandlers<ThreadSnapshot, ThreadEvent>;
const followers = new Map<string, Handlers>();
const subscribed = vi.fn();
const request = vi.fn<() => Promise<ThreadPage>>();
vi.mock("../lib/host", () => ({
  host: {
    request: (...args: []) => request(...args),
    subscribe: (_: string, p: { threadId: string }, handlers: Handlers) => {
      subscribed(p.threadId);
      followers.set(p.threadId, handlers);
      return () => {
        if (followers.get(p.threadId) === handlers) {
          followers.delete(p.threadId);
        }
      };
    },
  },
}));
vi.mock("../lib/useTauriEvent", () => ({
  subscribeTauriEvent: () => () => {},
}));
vi.mock("./threads", () => ({ patchThread: vi.fn() }));

const {
  addPendingMessage,
  dismissThreadErrors,
  loadOlderItems,
  loadThreadStream,
  peekThreadStream,
  reloadThread,
  retainThreadStream,
  setThreadStreamError,
  startNewThreadStream,
  threadStreamState,
  wholeThread,
} = await import("./threadStreams");

const said = (messageId: number, text: string): ThreadItem => ({
  type: "reply",
  id: { messageId, part: 0 },
  at: messageId,
  text,
});
const tellState = (id: string, state: Partial<ThreadSnapshot> = {}) =>
  followers.get(id)?.onState({ items: [], info: {}, ...state });
const tell = (id: string, ...events: ThreadEvent[]) =>
  followers.get(id)?.onEvents(events);
const texts = (id: string) =>
  threadStreamState(id).entries.map((e) => ("content" in e ? e.content : ""));
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.clearAllMocks();
  request.mockReset();
});

// Each test has a thread of its own, held until it's over.
function open(id: string, state: Partial<ThreadSnapshot> = {}) {
  const release = retainThreadStream(id, { start: true });
  tellState(id, state);
  return release;
}

describe("threadStreams", () => {
  it("keeps taking a reply with no component subscribed", () => {
    const release = open("a", { items: [said(1, "Hello")] });
    tell("a", {
      type: "text",
      itemId: { messageId: 1, part: 0 },
      at: 5,
      text: ", world",
    });
    expect(texts("a")).toEqual(["Hello, world"]);
    release();
  });

  it("stays open while a keeper holds it, and goes with the last hold", async () => {
    const letGo = retainThreadStream("b", { start: false });
    expect(followers.has("b")).toBe(false);
    const release = open("b", { items: [said(1, "Hello")] });
    release();
    await tick();
    expect(texts("b")).toEqual(["Hello"]);
    // Shown again: it goes on from there.
    const again = retainThreadStream("b", { start: true });
    expect(subscribed).toHaveBeenCalledTimes(1);
    again();
    letGo();
    await tick();
    expect(peekThreadStream("b")).toBeNull();
    expect(followers.has("b")).toBe(false);
  });

  it("isn't loaded until the host has told of it", () => {
    const release = retainThreadStream("c", { start: true });
    expect(threadStreamState("c").isLoaded).toBe(false);
    tellState("c");
    expect(threadStreamState("c").isLoaded).toBe(true);
    release();
  });

  it("shows a new thread's first message until the host has it", () => {
    startNewThreadStream("d");
    addPendingMessage("d", {
      clientId: "x",
      text: "Hi",
      attachments: [],
      time: 0,
    });
    expect(threadStreamState("d").isLoaded).toBe(true);
    const release = open("d");
    expect(texts("d")).toEqual(["Hi"]);
    const [{ id }] = threadStreamState("d").entries;
    tell("d", {
      type: "item",
      item: {
        type: "user",
        id: { messageId: 1, part: 0 },
        at: 1,
        text: "Hi",
        clientId: "x",
      },
    });
    expect(threadStreamState("d").entries.map((e) => e.id)).toEqual([id]);
    release();
  });

  it("has the thread told anew when some of it is missing", () => {
    const release = open("e", { items: [said(1, "Hello")] });
    tell("e", {
      type: "text",
      itemId: { messageId: 1, part: 0 },
      at: 9,
      text: "!",
    });
    expect(subscribed).toHaveBeenCalledTimes(2);
    expect(texts("e")).toEqual(["Hello"]);
    tellState("e", { items: [said(1, "Hello all!")] });
    expect(texts("e")).toEqual(["Hello all!"]);
    release();
  });

  it("says why the host doesn't tell, and asks again", () => {
    const release = retainThreadStream("f", { start: true });
    followers.get("f")?.onError?.("No disk" as never);
    expect(threadStreamState("f")).toMatchObject({
      isLoaded: true,
      loadError: "No disk",
    });
    reloadThread("f");
    expect(threadStreamState("f").isLoaded).toBe(false);
    tellState("f", { items: [said(1, "Hello")] });
    expect(threadStreamState("f").loadError).toBeNull();
    release();
  });

  it("loads a page at a time", async () => {
    const release = open("g", { items: [said(3, "c")], nextCursor: "3" });
    request.mockRejectedValueOnce("Offline");
    await loadOlderItems("g");
    expect(threadStreamState("g")).toMatchObject({
      isLoadingOlder: false,
      olderError: "Offline",
    });
    request.mockResolvedValueOnce({ items: [said(2, "b")], nextCursor: "2" });
    const loading = loadOlderItems("g");
    // Already on its way.
    void loadOlderItems("g");
    await loading;
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith("threads.page", {
      threadId: "g",
      cursor: "3",
    });
    expect(texts("g")).toEqual(["b", "c"]);
    release();
  });

  it("keeps what it's told while a page is on its way", async () => {
    const release = open("p", { items: [said(3, "c")], nextCursor: "3" });
    let answer = (_: ThreadPage) => {};
    const onItsWay = () =>
      request.mockReturnValueOnce(new Promise((r) => (answer = r)));
    onItsWay();
    const loading = loadOlderItems("p");
    tell("p", { type: "item", item: said(2, "Newer") });
    answer({ items: [said(1, "a"), said(2, "b")], nextCursor: "1" });
    await loading;
    expect(texts("p")).toEqual(["a", "Newer", "c"]);
    // Message 1 is gone, which only the whole thread says.
    onItsWay();
    const next = loadOlderItems("p");
    tellState("p", { items: [said(3, "c")], nextCursor: "1" });
    answer({ items: [said(0, "gone")] });
    await next;
    expect(texts("p")).not.toContain("gone");
    expect(threadStreamState("p")).toMatchObject({
      isLoadingOlder: false,
      nextCursor: "1",
    });
    release();
  });

  it("gets all of a thread", async () => {
    const all = wholeThread("h");
    tellState("h", { items: [said(3, "c")], nextCursor: "3" });
    request.mockResolvedValueOnce({ items: [said(2, "b")], nextCursor: "2" });
    request.mockResolvedValueOnce({ items: [said(1, "a")] });
    expect((await all).map((item) => item.id.messageId)).toEqual([1, 2, 3]);
  });

  it("is held for whoever shows what was loaded ahead", async () => {
    vi.useFakeTimers();
    const loading = loadThreadStream("i");
    tellState("i", { items: [said(1, "Hello")] });
    await loading;
    const release = retainThreadStream("i", { start: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(texts("i")).toEqual(["Hello"]);
    expect(subscribed).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(peekThreadStream("i")).toBeNull();
    vi.useRealTimers();
  });
});

describe("the error banners", () => {
  const errors = (id: string) =>
    threadStreamState(id).errors.map((e) => e.message);
  const info = (id: string, ...errors: ThreadError[]) =>
    tell(id, { type: "info", info: errors.length > 0 ? { errors } : {} });
  const lost = (id: number) => ({ id, message: "Model not found" });

  it("follow the host's errors, and don't bring back one that's dismissed", () => {
    const release = open("j");
    info("j", lost(1));
    expect(errors("j")).toEqual(["Model not found"]);
    dismissThreadErrors("j");
    info("j", lost(1));
    expect(errors("j")).toEqual([]);
    info("j");
    expect(errors("j")).toEqual([]);
    release();
  });

  it("show the same error again each time it happens", () => {
    const release = open("m");
    info("m", lost(1));
    const [first] = threadStreamState("m").errors;
    dismissThreadErrors("m", first.id);
    expect(errors("m")).toEqual([]);
    // Nothing was told in between: it never went away.
    info("m", lost(2));
    const [second] = threadStreamState("m").errors;
    expect(second.message).toBe(first.message);
    expect(second.id).not.toBe(first.id);
    release();
  });

  it("show all that went wrong, each to dismiss on its own", () => {
    const release = open("n");
    const effort = { id: 1, message: "Failed to set effort", isNotice: true };
    info("n", effort, lost(2));
    setThreadStreamError("n", "Couldn't attach x.png");
    const all = [effort.message, "Model not found", "Couldn't attach x.png"];
    expect(errors("n")).toEqual(all);
    dismissThreadErrors("n", "2");
    expect(errors("n")).toEqual([all[0], all[2]]);
    dismissThreadErrors("n");
    info("n", effort, lost(2), lost(3));
    expect(errors("n")).toEqual(["Model not found"]);
    release();
  });

  it("keep the window's own when the host's is over", () => {
    const release = open("k", { info: { errors: [lost(1)] } });
    setThreadStreamError("k", "Couldn't attach x.png");
    info("k");
    expect(errors("k")).toEqual(["Couldn't attach x.png"]);
    setThreadStreamError("k", null);
    expect(errors("k")).toEqual([]);
    release();
  });

  it("say once why a turn failed that the window waited for", () => {
    const release = open("o");
    setThreadStreamError("o", "Model not found");
    info("o", lost(1));
    expect(errors("o")).toEqual(["Model not found"]);
    dismissThreadErrors("o");
    expect(errors("o")).toEqual([]);
    release();
  });
});
