import type {
  ThreadError,
  ThreadEvent,
  ThreadItem,
  ThreadPage,
  ThreadSnapshot,
} from "@ai-leash/core/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeHost, type FakeHost } from "../testing";
import {
  createThreadStreams,
  type KeptCopy,
  type ThreadStreams,
} from "./threadStreams";

let host: FakeHost;
let streams: ThreadStreams;
const page = vi.fn<() => Promise<ThreadPage>>();

beforeEach(() => {
  page.mockReset();
  host = createFakeHost({ "threads.page": page });
  streams = createThreadStreams(host);
});

const said = (messageId: number, text: string): ThreadItem => ({
  type: "reply",
  id: { messageId, part: 0 },
  at: messageId,
  text,
});
const followers = (threadId: string) => host.followers("thread", { threadId });
const tellState = (id: string, state: Partial<ThreadSnapshot> = {}) =>
  followers(id).start({ items: [], info: {}, ...state });
const tell = (id: string, ...events: ThreadEvent[]) =>
  followers(id).tell(...events);
const texts = (id: string) =>
  streams.getState(id).entries.map((e) => ("content" in e ? e.content : ""));
const tick = () => new Promise((r) => setTimeout(r, 0));

function open(id: string, state: Partial<ThreadSnapshot> = {}) {
  const release = streams.retain(id, { start: true });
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
    const letGo = streams.retain("b", { start: false });
    expect(followers("b").count()).toBe(0);
    const release = open("b", { items: [said(1, "Hello")] });
    release();
    await tick();
    expect(texts("b")).toEqual(["Hello"]);
    // Shown again: it goes on from there.
    const again = streams.retain("b", { start: true });
    expect(host.timesFollowed("thread")).toBe(1);
    again();
    letGo();
    await tick();
    expect(streams.peek("b")).toBeNull();
    expect(followers("b").count()).toBe(0);
  });

  it("isn't loaded until the host has told of it", () => {
    const release = streams.retain("c", { start: true });
    expect(streams.getState("c").isLoaded).toBe(false);
    tellState("c");
    expect(streams.getState("c").isLoaded).toBe(true);
    release();
  });

  it("shows a new thread's first message until the host has it", () => {
    streams.startNew("d");
    streams.setPending("d", {
      clientId: "x",
      text: "Hi",
      attachments: [],
      time: 0,
    });
    expect(streams.getState("d").isLoaded).toBe(true);
    const release = open("d");
    expect(texts("d")).toEqual(["Hi"]);
    const [{ id }] = streams.getState("d").entries;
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
    expect(streams.getState("d").entries.map((e) => e.id)).toEqual([id]);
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
    expect(host.timesFollowed("thread")).toBe(2);
    expect(texts("e")).toEqual(["Hello"]);
    tellState("e", { items: [said(1, "Hello all!")] });
    expect(texts("e")).toEqual(["Hello all!"]);
    release();
  });

  it("says why the host doesn't tell, and asks again", () => {
    const release = streams.retain("f", { start: true });
    followers("f").end({ code: "failed", message: "No disk" });
    expect(streams.getState("f")).toMatchObject({
      isLoaded: true,
      loadError: "No disk",
    });
    streams.reload("f");
    expect(streams.getState("f").isLoaded).toBe(false);
    tellState("f", { items: [said(1, "Hello")] });
    expect(streams.getState("f").loadError).toBeNull();
    release();
  });

  it("loads a page at a time", async () => {
    const release = open("g", { items: [said(3, "c")], nextCursor: "3" });
    page.mockRejectedValueOnce(new Error("Offline"));
    await streams.loadOlder("g");
    expect(streams.getState("g")).toMatchObject({
      isLoadingOlder: false,
      olderError: "Offline",
    });
    page.mockResolvedValueOnce({ items: [said(2, "b")], nextCursor: "2" });
    const loading = streams.loadOlder("g");
    // Already on its way.
    void streams.loadOlder("g");
    await loading;
    const asked = { threadId: "g", cursor: "3" };
    expect(host.askedFor("threads.page")).toEqual([asked, asked]);
    expect(texts("g")).toEqual(["b", "c"]);
    release();
  });

  it("keeps what it's told while a page is on its way", async () => {
    const release = open("p", { items: [said(3, "c")], nextCursor: "3" });
    let answer = (_: ThreadPage) => {};
    const onItsWay = () =>
      page.mockReturnValueOnce(new Promise((r) => (answer = r)));
    onItsWay();
    const loading = streams.loadOlder("p");
    tell("p", { type: "item", item: said(2, "Newer") });
    answer({ items: [said(1, "a"), said(2, "b")], nextCursor: "1" });
    await loading;
    expect(texts("p")).toEqual(["a", "Newer", "c"]);
    // Message 1 is gone, which only the whole thread says.
    onItsWay();
    const next = streams.loadOlder("p");
    tellState("p", { items: [said(3, "c")], nextCursor: "1" });
    answer({ items: [said(0, "gone")] });
    await next;
    expect(texts("p")).not.toContain("gone");
    expect(streams.getState("p")).toMatchObject({
      isLoadingOlder: false,
      nextCursor: "1",
    });
    release();
  });

  it("gets all of a thread", async () => {
    const all = streams.loadWhole("h");
    tellState("h", { items: [said(3, "c")], nextCursor: "3" });
    page.mockResolvedValueOnce({ items: [said(2, "b")], nextCursor: "2" });
    page.mockResolvedValueOnce({ items: [said(1, "a")] });
    expect((await all).map((item) => item.id.messageId)).toEqual([1, 2, 3]);
  });

  it("is held for whoever shows what was loaded ahead", async () => {
    vi.useFakeTimers();
    const loading = streams.load("i");
    tellState("i", { items: [said(1, "Hello")] });
    await loading;
    const release = streams.retain("i", { start: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(texts("i")).toEqual(["Hello"]);
    expect(host.timesFollowed("thread")).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(streams.peek("i")).toBeNull();
    vi.useRealTimers();
  });
});

describe("the error banners", () => {
  const errors = (id: string) =>
    streams.getState(id).errors.map((e) => e.message);
  const info = (id: string, ...errors: ThreadError[]) =>
    tell(id, { type: "info", info: errors.length > 0 ? { errors } : {} });
  const lost = (id: number) => ({ id, message: "Model not found" });

  it("follow the host's errors, and don't bring back one that's dismissed", () => {
    const release = open("j");
    info("j", lost(1));
    expect(errors("j")).toEqual(["Model not found"]);
    streams.dismissErrors("j");
    info("j", lost(1));
    expect(errors("j")).toEqual([]);
    info("j");
    expect(errors("j")).toEqual([]);
    release();
  });

  it("show the same error again each time it happens", () => {
    const release = open("m");
    info("m", lost(1));
    const [first] = streams.getState("m").errors;
    streams.dismissErrors("m", first.id);
    expect(errors("m")).toEqual([]);
    // Nothing was told in between: it never went away.
    info("m", lost(2));
    const [second] = streams.getState("m").errors;
    expect(second.message).toBe(first.message);
    expect(second.id).not.toBe(first.id);
    release();
  });

  it("show all that went wrong, each to dismiss on its own", () => {
    const release = open("n");
    const effort = { id: 1, message: "Failed to set effort", isNotice: true };
    info("n", effort, lost(2));
    streams.setError("n", "Couldn't attach x.png");
    const all = [effort.message, "Model not found", "Couldn't attach x.png"];
    expect(errors("n")).toEqual(all);
    streams.dismissErrors("n", "2");
    expect(errors("n")).toEqual([all[0], all[2]]);
    streams.dismissErrors("n");
    info("n", effort, lost(2), lost(3));
    expect(errors("n")).toEqual(["Model not found"]);
    release();
  });

  it("keep the app's own when the host's is over", () => {
    const release = open("k", { info: { errors: [lost(1)] } });
    streams.setError("k", "Couldn't attach x.png");
    info("k");
    expect(errors("k")).toEqual(["Couldn't attach x.png"]);
    streams.setError("k", null);
    expect(errors("k")).toEqual([]);
    release();
  });

  it("say once why a turn failed that the app waited for", () => {
    const release = open("o");
    streams.setError("o", "Model not found");
    info("o", lost(1));
    expect(errors("o")).toEqual(["Model not found"]);
    streams.dismissErrors("o");
    expect(errors("o")).toEqual([]);
    release();
  });
});

describe("threadStreams that keep threads", () => {
  const kept = new Map<string, KeptCopy>();

  beforeEach(() => {
    kept.clear();
    vi.spyOn(Date, "now").mockReturnValue(1000);
    streams = createThreadStreams(host, {
      read: async (id) => kept.get(id) ?? null,
      write: (id, copy) => void kept.set(id, copy),
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const more: ThreadEvent = {
    type: "text",
    itemId: { messageId: 1, part: 0 },
    at: 5,
    text: ", world",
  };

  it("keeps one as it's told, then as it's left", async () => {
    const release = open("a", {
      items: [said(1, "Hello")],
      info: { runningSince: 7 },
    });
    expect(kept.get("a")).toMatchObject({ keptAt: 1000, info: {} });
    tell("a", more);
    vi.mocked(Date.now).mockReturnValue(2000);
    release();
    await tick();
    expect(kept.get("a")).toMatchObject({
      keptAt: 2000,
      items: [said(1, "Hello, world")],
    });
    expect(kept.get("a")?.info.runningSince).toBeUndefined();
  });

  it("keeps the open ones once nothing more is told of them", async () => {
    const release = open("a", { items: [said(1, "Hello")] });
    tell("a", more);
    vi.mocked(Date.now).mockReturnValue(2000);
    streams.keep();
    expect(streams.getState("a").keptAt).toBe(2000);
    expect(kept.get("a")?.items).toEqual([said(1, "Hello, world")]);

    // It's no newer than that until it's told again.
    vi.mocked(Date.now).mockReturnValue(3000);
    streams.keep();
    release();
    await tick();
    expect(kept.get("a")?.keptAt).toBe(2000);
  });

  it("shows the copy until the host tells", async () => {
    kept.set("a", {
      keptAt: 500,
      items: [said(1, "Hello")],
      nextCursor: "1",
      plans: { todo: null, proposal: null },
      info: {},
    });
    const release = streams.retain("a", { start: true });
    await tick();
    expect(texts("a")).toEqual(["Hello"]);
    expect(streams.getState("a")).toMatchObject({
      isLoaded: true,
      keptAt: 500,
      nextCursor: "1",
    });
    // Nothing came of it, so there's nothing to keep.
    streams.keep();
    expect(kept.get("a")?.keptAt).toBe(500);

    tellState("a", { items: [said(1, "Hello, world")] });
    expect(texts("a")).toEqual(["Hello, world"]);
    release();
  });

  it("leaves what the host told when the copy comes later", async () => {
    kept.set("a", {
      keptAt: 500,
      items: [said(1, "Old")],
      nextCursor: null,
      plans: { todo: null, proposal: null },
      info: {},
    });
    const release = open("a", { items: [said(2, "New")] });
    await tick();
    expect(texts("a")).toEqual(["New"]);
    release();
  });
});
