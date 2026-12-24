import type { HistoryPage } from "@ai-leash/core/host";
import type { PersistedMessage } from "@ai-leash/core/types";
import { expect, it, vi } from "vitest";
import { createFakeHost } from "../testing";
import { createThreadStreams, type ThreadStreamsOptions } from "./index";

const message = (id: number, role: string, content: string) =>
  ({
    id,
    role,
    content,
    toolCalls: null,
    createdAt: id,
    durationSeconds: null,
    fromThreadId: null,
    attachments: [],
    notice: null,
    turnReport: null,
  }) as unknown as PersistedMessage;
const ASKED = message(1, "user", "Fix it");
const REPLIED = message(2, "assistant", "Looking");
const FIXED = message(3, "assistant", "Fixed");

// Longer than a frame, and than the batch's fallback.
const settle = () => new Promise((r) => setTimeout(r, 130));

const idle: ThreadStreamsOptions = { isRunning: () => false };

type Streams = ReturnType<typeof createThreadStreams>;
const texts = (streams: Streams, id = "a") =>
  streams
    .getState(id)
    .entries.map((e) => (e.kind === "text" ? e.content : e.kind));

/** A read that waits for `answer`, for each call. */
function heldReads() {
  const reads: {
    answer: (messages: PersistedMessage[], before?: number) => void;
    fail: (why: string) => void;
  }[] = [];
  const loadHistory = () =>
    new Promise<HistoryPage>((resolve, fail) => {
      const answer = (messages: PersistedMessage[], before?: number) =>
        resolve({ messages, before });
      reads.push({ answer, fail });
    });
  return { reads, loadHistory };
}

it("loads the transcript and what the host keeps, then follows events", async () => {
  const host = createFakeHost({
    history: { a: [ASKED] },
    usage: { a: { promptTokens: 5, completionTokens: 1 } as never },
    rateLimits: { a: { armed: true } as never },
  });
  const streams = createThreadStreams(host, idle);
  const release = streams.retain("a", { start: true });
  expect(streams.getState("a").historyLoaded).toBe(false);
  await streams.whenListening("a");
  await settle();
  expect(streams.getState("a").historyLoaded).toBe(true);
  expect(streams.getState("a").usage?.prompt).toBe(5);
  expect(streams.getState("a").rateLimit).toEqual({ armed: true });

  const listener = vi.fn();
  const unsubscribe = streams.subscribe("a", listener);
  host.emit("a", { type: "chunk", payload: "Look" });
  host.emit("a", { type: "chunk", payload: "ing" });
  await settle();
  expect(texts(streams)).toEqual(["Fix it", "Looking"]);
  // Both in one frame.
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();

  release();
  await settle();
  expect(streams.has("a")).toBe(false);
  expect(host.listeners("a")).toBe(0);
});

it("reads a thread opened mid-turn again when the turn ends", async () => {
  const host = createFakeHost({ history: { a: [ASKED] } });
  const streams = createThreadStreams(host, { isRunning: () => true });
  const release = streams.retain("a", { start: true });
  await settle();
  // The start of the reply was before anything listened.
  host.emit("a", { type: "chunk", payload: "ing" });
  host.data.history.a = [ASKED, REPLIED];
  host.emit("a", { type: "done", payload: null });
  await settle();
  expect(texts(streams)).toEqual(["Fix it", "Looking"]);
  release();
});

it("says why the transcript couldn't be read, and reads it again", async () => {
  const { reads, loadHistory } = heldReads();
  const streams = createThreadStreams(
    createFakeHost({}, { loadHistory }),
    idle,
  );
  const release = streams.retain("a", { start: true });
  reads[0].fail("no connection");
  await settle();
  expect(streams.getState("a").historyError).toBe("no connection");
  streams.reloadHistory("a");
  expect(streams.getState("a").historyError).toBeNull();
  reads[1].answer([ASKED]);
  await settle();
  expect(texts(streams)).toEqual(["Fix it"]);
  release();
});

it("tells the app of a title", async () => {
  const host = createFakeHost();
  const onTitle = vi.fn();
  const streams = createThreadStreams(host, { ...idle, onTitle });
  const release = streams.retain("a", { start: true });
  host.emit("a", { type: "title", payload: "A bug" });
  host.emit("a", { type: "title", payload: null });
  expect(onTitle.mock.calls).toEqual([["a", "A bug"]]);
  release();
});

const SUB_AGENT = {
  type: "sub_agent_start",
  payload: {
    callId: "1",
    subThreadId: "sub",
    description: "Look",
    prompt: "Look around",
    model: "m",
    effort: null,
  },
} as const;

it("follows a sub-agent only for an app that takes its transcript", async () => {
  const host = createFakeHost();
  const without = createThreadStreams(host, idle);
  const releaseWithout = without.retain("a", { start: true });
  host.emit("a", SUB_AGENT);
  expect(host.listeners("sub")).toBe(0);
  releaseWithout();
  await settle();

  let entries: unknown[] = [];
  const streams = createThreadStreams(host, {
    ...idle,
    onSubAgentEntries: (_, update) => {
      entries = update(entries as never);
    },
  });
  const release = streams.retain("a", { start: true });
  host.emit("a", SUB_AGENT);
  expect(streams.isSubAgentFollowed("sub")).toBe(true);
  host.emit("sub", { type: "chunk", payload: "Found it" });
  // Not part of its transcript.
  host.emit("sub", { type: "error", payload: "boom" });
  expect(entries).toMatchObject([
    { content: "Look around" },
    { content: "Found it" },
  ]);

  // What it said while the connection was gone comes from its saved copy.
  host.data.history.sub = [ASKED, REPLIED, FIXED];
  host.miss();
  await settle();
  expect(entries).toMatchObject([
    { content: "Fix it" },
    { content: "Looking" },
    { content: "Fixed" },
  ]);
  release();
  await settle();
  expect(streams.isSubAgentFollowed("sub")).toBe(false);
  expect(host.listeners("sub")).toBe(0);
});

it("drops a transcript that comes after live events, unless told to keep it", async () => {
  for (const keepsLateHistory of [false, true]) {
    const { reads, loadHistory } = heldReads();
    const host = createFakeHost({}, { loadHistory });
    const streams = createThreadStreams(host, { ...idle, keepsLateHistory });
    const release = streams.retain("a", { start: true });
    host.emit("a", { type: "chunk", payload: "Looking" });
    await settle();
    reads[0].answer([ASKED]);
    await settle();
    expect(texts(streams)).toEqual(
      keepsLateHistory ? ["Fix it", "Looking"] : ["Looking"],
    );
    // The two can overlap, so the turn's end reads it all once more.
    host.emit("a", { type: "done", payload: null });
    expect(reads).toHaveLength(keepsLateHistory ? 2 : 1);
    release();
  }
});

it("keeps live events still waiting for their frame below a late transcript", async () => {
  const { reads, loadHistory } = heldReads();
  const host = createFakeHost({}, { loadHistory });
  const streams = createThreadStreams(host, {
    ...idle,
    keepsLateHistory: true,
  });
  const release = streams.retain("a", { start: true });
  host.emit("a", { type: "chunk", payload: "Looking" });
  await vi.waitFor(() => expect(reads).toHaveLength(1));
  reads[0].answer([ASKED]);
  await settle();
  expect(texts(streams)).toEqual(["Fix it", "Looking"]);
  release();
});

it("reads everything again after a lost connection, and at the turn's end", async () => {
  const host = createFakeHost({ history: { a: [ASKED] } });
  const streams = createThreadStreams(host, idle);
  const release = streams.retain("a", { start: true });
  await settle();
  host.data.history.a = [ASKED, REPLIED];
  host.data.usage.a = { promptTokens: 9, completionTokens: 1 } as never;
  host.data.rateLimits.a = { armed: false } as never;
  host.miss();
  await settle();
  expect(texts(streams)).toEqual(["Fix it", "Looking"]);
  expect(streams.getState("a").usage?.prompt).toBe(9);
  expect(streams.getState("a").rateLimit).toEqual({ armed: false });

  host.data.history.a = [ASKED, REPLIED, FIXED];
  host.emit("a", { type: "done", payload: null });
  await settle();
  expect(texts(streams)).toEqual(["Fix it", "Looking", "Fixed"]);

  // A limit that went away meanwhile goes here too.
  host.data.rateLimits = {};
  host.miss();
  await settle();
  expect(streams.getState("a").rateLimit).toBeNull();
  release();
});

it("shows a thread opened without a connection once there is one", async () => {
  const { reads, loadHistory } = heldReads();
  const host = createFakeHost({}, { loadHistory });
  const streams = createThreadStreams(host, idle);
  const release = streams.retain("a", { start: true });
  reads[0].fail("no connection");
  await settle();
  host.miss();
  reads[1].answer([ASKED]);
  await settle();
  expect(streams.getState("a").historyError).toBeNull();
  expect(texts(streams)).toEqual(["Fix it"]);
  release();
});

it("takes the newest of the reads under way, whichever ends first", async () => {
  const { reads, loadHistory } = heldReads();
  const host = createFakeHost({}, { loadHistory });
  const streams = createThreadStreams(host, {
    ...idle,
    keepsLateHistory: true,
  });
  const release = streams.retain("a", { start: true });
  await vi.waitFor(() => expect(reads).toHaveLength(1));
  host.miss();
  host.miss();
  reads[2].answer([ASKED, REPLIED, FIXED]);
  await settle();
  expect(streams.getState("a").historyLoaded).toBe(true);
  reads[1].answer([ASKED, REPLIED]);
  reads[0].answer([ASKED]);
  await settle();
  expect(texts(streams)).toEqual(["Fix it", "Looking", "Fixed"]);
  release();
});

// A host over the network, a page at a time.
const remote: ThreadStreamsOptions = { ...idle, keepsLateHistory: true };
const thread = (length: number) =>
  Array.from({ length }, (_, n) =>
    message(n + 1, n % 2 ? "assistant" : "user", `${n + 1}`),
  );

it("puts older pages before what's there, until there are no more", async () => {
  const history = thread(5);
  const host = createFakeHost({ history: { a: history }, pageSize: 2 });
  const streams = createThreadStreams(host, remote);
  const release = streams.retain("a", { start: true });
  await settle();
  expect(texts(streams)).toEqual(["4", "5"]);
  expect(streams.getState("a")).toMatchObject({
    hasOlder: true,
    olderCount: 0,
  });

  streams.loadOlder("a");
  // Once at a time.
  streams.loadOlder("a");
  expect(streams.getState("a").isLoadingOlder).toBe(true);
  host.emit("a", { type: "status", payload: "meanwhile" });
  await settle();
  expect(texts(streams)).toEqual(["2", "3", "4", "5", "status"]);
  expect(streams.getState("a")).toMatchObject({
    hasOlder: true,
    olderCount: 2,
    isLoadingOlder: false,
  });

  // The end is read again, and what's older stays where it is.
  history.push(message(6, "assistant", "6"));
  host.emit("a", { type: "done", payload: null });
  await settle();
  expect(texts(streams)).toEqual(["2", "3", "4", "5", "6"]);
  expect(streams.getState("a").olderCount).toBe(2);
  streams.loadOlder("a");
  await settle();
  expect(texts(streams)).toEqual(["1", "2", "3", "4", "5", "6"]);
  expect(streams.getState("a")).toMatchObject({
    hasOlder: false,
    olderCount: 3,
  });
  streams.loadOlder("a");
  expect(streams.getState("a").isLoadingOlder).toBe(false);

  // More came than a page holds: with a hole before it, it's shown alone.
  history.push(...thread(10).slice(6));
  host.miss();
  await settle();
  expect(texts(streams)).toEqual(["9", "10"]);
  expect(streams.getState("a")).toMatchObject({
    hasOlder: true,
    olderCount: 0,
  });
  release();
});

it("says why an older page couldn't be read, and tries again", async () => {
  const { reads, loadHistory } = heldReads();
  const host = createFakeHost({}, { loadHistory });
  const streams = createThreadStreams(host, remote);
  const release = streams.retain("a", { start: true });
  await vi.waitFor(() => expect(reads).toHaveLength(1));
  reads[0].answer([REPLIED], 2);
  await settle();
  streams.loadOlder("a");
  reads[1].fail("no connection");
  await settle();
  expect(streams.getState("a").olderError).toBe("no connection");
  streams.loadOlder("a");
  expect(streams.getState("a").olderError).toBeNull();
  reads[2].answer([ASKED]);
  await settle();
  expect(texts(streams)).toEqual(["Fix it", "Looking"]);
  release();
});

it("plays what came during a read on it, once", async () => {
  const { reads, loadHistory } = heldReads();
  const host = createFakeHost({}, { loadHistory });
  const streams = createThreadStreams(host, remote);
  const release = streams.retain("a", { start: true });
  await vi.waitFor(() => expect(reads).toHaveLength(1));
  for (const payload of ["Loo", "king", " around"])
    host.emit("a", { type: "chunk", payload });
  reads[0].answer([ASKED, REPLIED]);
  await settle();
  expect(texts(streams)).toEqual(["Fix it", "Looking around"]);
  host.emit("a", { type: "chunk", payload: "." });
  await settle();
  expect(texts(streams)).toEqual(["Fix it", "Looking around."]);
  release();
});

it("starts over with a thread that was cleared", async () => {
  const host = createFakeHost({ history: { a: thread(4) }, pageSize: 2 });
  const streams = createThreadStreams(host, remote);
  const release = streams.retain("a", { start: true });
  await settle();
  streams.loadOlder("a");
  await settle();
  host.data.history.a = [];
  host.replace("a");
  await settle();
  expect(streams.getState("a")).toMatchObject({
    entries: [],
    historyLoaded: true,
    hasOlder: false,
    olderCount: 0,
  });
  release();
});

it("says why a thread it can't follow can't be read", async () => {
  const host = createFakeHost(
    {},
    {
      loadHistory: () => Promise.reject(new Error("Update the computer.")),
      subscribe: () => ({
        ready: Promise.reject(new Error("Update the computer.")),
        close: () => {},
      }),
    },
  );
  const streams = createThreadStreams(host, remote);
  const release = streams.retain("a", { start: true });
  await settle();
  expect(streams.getState("a").historyError).toBe("Update the computer.");
  release();
});
