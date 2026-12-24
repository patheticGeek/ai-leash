import type { FileSource, HostApi } from "@ai-leash/core/host";
import type { Attachment } from "@ai-leash/core/types";
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { createFakeHost } from "../testing";
import {
  fileSource,
  type Upload,
  useMentionSearch,
  useQueue,
  useUploads,
} from "./index";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
afterEach(() => vi.useRealTimers());

/** What a hook gives, as it changes. */
async function render<T>(use: () => T) {
  const seen = {} as { current: T };
  function Probe({ run }: { run: () => T }) {
    const value = run();
    useEffect(() => {
      seen.current = value;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const show = (next: () => T) =>
    act(async () => root.render(createElement(Probe, { run: next })));
  await show(use);
  return { seen, show, unmount: () => act(async () => root.unmount()) };
}

const queued = (id: number, text: string) => ({
  id,
  text,
  attachments: [],
  error: null,
});

it("keeps a thread's queue as the host has it", async () => {
  const host = createFakeHost({ queues: { a: [queued(1, "First")] } });
  const { seen, show } = await render(() => useQueue(host, "a"));
  const texts = () => seen.current.map((m) => m.text);
  expect(texts()).toEqual(["First"]);
  await act(async () => host.setQueue("a", [queued(2, "Second")]));
  expect(texts()).toEqual(["Second"]);
  // Changed while there was no connection.
  host.data.queues.a = [];
  await act(async () => host.miss());
  expect(texts()).toEqual([]);
  await show(() => useQueue(host, "a", { isOn: false }));
  await act(async () => host.setQueue("a", [queued(3, "Third")]));
  expect(texts()).toEqual([]);
});

it("doesn't let a slow list undo what came since", async () => {
  let answer: (messages: ReturnType<typeof queued>[]) => void = () => {};
  const host = createFakeHost(
    {},
    {},
    { listQueue: () => new Promise((resolve) => (answer = resolve)) },
  );
  const { seen } = await render(() => useQueue(host, "a"));
  await act(async () => host.setQueue("a", [queued(2, "New")]));
  await act(async () => answer([queued(1, "Old")]));
  expect(seen.current.map((m) => m.text)).toEqual(["New"]);
});

const file = (name: string): FileSource =>
  fileSource(new File(["hello"], name));

it("sends files over, and calls off what isn't wanted", async () => {
  const running: {
    name: string;
    done: (a: Attachment) => void;
    fail: (e: Error) => void;
    progress: (n: number) => void;
    signal: { readonly aborted: boolean };
  }[] = [];
  const discardAttachment = vi.fn(async () => {});
  const attach: HostApi["compose"]["attach"] = (source, options) =>
    new Promise((done, fail) => {
      running.push({
        name: source.name,
        done,
        fail,
        progress: options?.onProgress ?? (() => {}),
        signal: options?.signal ?? { aborted: false },
      });
    });
  const { compose } = createFakeHost({}, {}, { attach, discardAttachment });
  const onAttached = vi.fn();
  const onError = vi.fn();
  const { seen, unmount } = await render(() =>
    useUploads(compose, { onAttached, onError }),
  );
  const names = () => seen.current.uploads.map((u: Upload) => u.name);
  await act(async () =>
    seen.current.attach([file("a.png"), file("b.png"), file("c.png")]),
  );
  expect(names()).toEqual(["a.png", "b.png", "c.png"]);
  await act(async () => running[0].progress(0.5));
  expect(seen.current.uploads[0].progress).toBe(0.5);

  await act(async () => running[0].done({ id: "a" } as Attachment));
  expect(onAttached).toHaveBeenCalledWith({ id: "a" });
  await act(async () => running[1].fail(new Error("It's too big.")));
  expect(onError).toHaveBeenCalledWith("Couldn't attach b.png: It's too big.");
  expect(names()).toEqual(["c.png"]);

  // It got there all the same: nobody wants it any more.
  await act(async () => seen.current.cancel(seen.current.uploads[0].key));
  expect(running[2].signal.aborted).toBe(true);
  await act(async () => running[2].done({ id: "c" } as Attachment));
  expect(discardAttachment).toHaveBeenCalledWith("c");
  expect(onAttached).toHaveBeenCalledTimes(1);

  await act(async () => seen.current.attach([file("d.png")]));
  await unmount();
  expect(running[3].signal.aborted).toBe(true);
});

it("reads a file in parts", async () => {
  const source = file("a.txt");
  expect(source).toMatchObject({ name: "a.txt", size: 5 });
  const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  expect(text(await source.read(0, 2))).toBe("he");
  expect(text(await source.read(2, 5))).toBe("llo");
});

it("looks for what a mention may mean", async () => {
  vi.useFakeTimers();
  const thread = (id: string, title: string) => ({
    id,
    title,
    taskNumber: null,
    role: null,
  });
  const searchFiles = vi.fn(async (query: string) => [
    { path: `src/${query}.ts`, isDir: false },
  ]);
  const threads = [thread("t1", "Fix the login"), thread("t2", "Garden")];
  const host = createFakeHost(
    {},
    {},
    { searchFiles, listMentionThreads: async () => threads },
  );
  const { seen, show } = await render(() => useMentionSearch(host, "a", null));
  const type = async (query: string | null) => {
    await show(() => useMentionSearch(host, "a", query));
    await act(() => vi.advanceTimersByTimeAsync(100));
  };
  const found = () => [
    ...seen.current.files.map((f) => f.path),
    ...seen.current.threads.map((t) => t.id),
  ];
  expect(found()).toEqual([]);
  await type("log");
  expect(found()).toEqual(["src/log.ts", "t1"]);
  expect(searchFiles).toHaveBeenCalledWith("log", {
    threadId: "a",
    checkoutPath: null,
  });
  await type("thread:gar");
  expect(found()).toEqual(["t2"]);
  expect(searchFiles).toHaveBeenCalledTimes(1);
  await type(null);
  expect(found()).toEqual([]);
});

it("looks for it in the place of a thread that isn't sent yet", async () => {
  vi.useFakeTimers();
  const host = createFakeHost();
  const searchFiles = vi.spyOn(host.newThread, "searchFiles");
  const listThreads = vi.spyOn(host.newThread, "listMentionThreads");
  const place = { projectRoot: "p1", worktreePath: null };
  const { show } = await render(() => useMentionSearch(host, place, "log"));
  await act(() => vi.advanceTimersByTimeAsync(100));
  // Said again, it's the same place.
  await show(() => useMentionSearch(host, { ...place }, "log"));
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(searchFiles.mock.calls).toEqual([["log", place]]);
  expect(listThreads.mock.calls).toEqual([["p1"]]);
  await show(() =>
    useMentionSearch(host, { ...place, projectRoot: null }, "l"),
  );
  expect(listThreads).toHaveBeenLastCalledWith(null);
});
