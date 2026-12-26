import { createDrafts } from "@ai-leash/core/host";
import type { Attachment, HostError, Thread } from "@ai-leash/core/types";
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { createFakeHost } from "../testing";
import {
  type FileSource,
  fileSource,
  giveBack,
  uploadFile,
  useDraft,
  useMentionSearch,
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

const file = (name: string, text = "hello"): FileSource =>
  fileSource(new File([text], name));

const attachment = (id: string): Attachment => ({
  id,
  kind: "file",
  name: id,
  mime: "",
  size: 5,
});

const forgotten: HostError = { code: "not_found", message: "It's gone." };

it("sends a file in pieces, and from the start once it's forgotten", async () => {
  const size = 512 * 1024 + 3;
  let starts = 0;
  let isLost = true;
  const host = createFakeHost({
    "uploads.start": () => ({ uploadId: `u${++starts}` }),
    "uploads.piece": ({ offset }) => {
      if (offset === 0 || !isLost) return {};
      isLost = false;
      throw forgotten;
    },
    "uploads.finish": ({ uploadId }) => ({ attachment: attachment(uploadId) }),
  });
  const onProgress = vi.fn();
  const { signal } = new AbortController();
  const sent = uploadFile(host, file("a.bin", "x".repeat(size)), {
    signal,
    onProgress,
  });
  expect((await sent).id).toBe("u2");
  const pieces = host
    .askedFor("uploads.piece")
    .map((p) => [p.uploadId, p.offset, atob(p.data).length]);
  const half = 512 * 1024;
  expect(pieces).toEqual([
    ["u1", 0, half],
    ["u1", half, 3],
    ["u2", 0, half],
    ["u2", half, 3],
  ]);
  const told = onProgress.mock.calls.map(([progress]) => progress);
  expect(told).toEqual([0, half / size, 0, half / size, 1]);
});

it("sends files over, and calls off what isn't wanted", async () => {
  const finishing: { done: () => void; fail: (e: HostError) => void }[] = [];
  const host = createFakeHost({
    "uploads.start": ({ name }) => ({ uploadId: name }),
    "uploads.piece": () => ({}),
    "uploads.finish": ({ uploadId }) =>
      new Promise((resolve, fail) => {
        const done = () => resolve({ attachment: attachment(uploadId) });
        finishing.push({ done, fail });
      }),
    "uploads.discard": () => ({}),
  });
  const onAttached = vi.fn();
  const onError = vi.fn();
  const { seen, unmount } = await render(() =>
    useUploads(host, { onAttached, onError }),
  );
  const names = () => seen.current.uploads.map((u) => u.name);
  const asked = (n: number) =>
    act(() => vi.waitFor(() => expect(finishing).toHaveLength(n)));
  await act(async () =>
    seen.current.attach([file("a.png"), file("b.png"), file("c.png")]),
  );
  await asked(1);
  expect(names()).toEqual(["a.png", "b.png", "c.png"]);
  // The others wait for it.
  expect(host.askedFor("uploads.start")).toHaveLength(1);
  expect(seen.current.uploads.map((u) => u.progress)).toEqual([1, 0, 0]);

  await act(async () => finishing[0].done());
  expect(onAttached).toHaveBeenCalledWith(attachment("a.png"));
  await asked(2);
  const tooBig: HostError = { code: "failed", message: "It's too big." };
  await act(async () => finishing[1].fail(tooBig));
  expect(onError).toHaveBeenCalledWith("Couldn't attach b.png: It's too big.");
  expect(names()).toEqual(["c.png"]);

  // It got there all the same: nobody wants it any more.
  await asked(3);
  await act(async () => seen.current.cancel(seen.current.uploads[0].key));
  await act(async () => finishing[2].done());
  expect(host.askedFor("uploads.discard")).toEqual([
    { id: "b.png" },
    { id: "c.png" },
  ]);
  expect(onAttached).toHaveBeenCalledTimes(1);

  await act(async () => seen.current.attach([file("d.png"), file("e.png")]));
  await asked(4);
  await unmount();
  await act(async () => finishing[3].done());
  expect(host.askedFor("uploads.start")).toHaveLength(4);
});

it("keeps a draft, and gives back what wasn't sent", async () => {
  localStorage.clear();
  const host = createFakeHost();
  const drafts = createDrafts({
    host,
    storage: localStorage,
    prefix: "draft ",
    schedule: () => () => {},
  });
  const of = { threadId: "a" };
  const { seen, show } = await render(() => useDraft(drafts, of));
  expect(host.followers("draft", of).count()).toBe(1);
  const draft = { text: "From the desk", updatedAtMs: 5 };
  await act(async () => host.followers("draft", of).start({ draft }));
  expect(seen.current.text).toBe("From the desk");
  const unsent = { text: "Not sent", attachments: [attachment("f")] };
  await act(async () => giveBack(drafts, of, unsent));
  expect(seen.current).toEqual({
    text: "Not sent\n\nFrom the desk",
    attachments: unsent.attachments,
  });
  await show(() => useDraft(drafts, of, { isFollowed: false }));
  expect(host.followers("draft", of).count()).toBe(0);
  expect(seen.current.text).toContain("Not sent");
});

it("looks for what a mention may mean", async () => {
  vi.useFakeTimers();
  const thread = (id: string, title: string): Thread => ({
    id,
    title,
    state: "idle",
    updatedAt: 0,
  });
  const threads = [thread("t1", "Fix the login"), thread("t2", "Garden")];
  const host = createFakeHost({
    "composer.mentionable_files": ({ query }) => ({
      files: [{ path: `src/${query}.ts` }],
    }),
    "composer.mentionable_threads": () => ({ threads }),
  });
  const of = { threadId: "a" };
  const { seen, show } = await render(() => useMentionSearch(host, of, null));
  const type = async (query: string | null) => {
    await show(() => useMentionSearch(host, { ...of }, query));
    await act(() => vi.advanceTimersByTimeAsync(100));
  };
  const found = () => [
    ...seen.current.files.map((f) => f.path),
    ...seen.current.threads.map((t) => t.id),
  ];
  expect(found()).toEqual([]);
  await type("log");
  expect(found()).toEqual(["src/log.ts", "t1"]);
  expect(host.askedFor("composer.mentionable_files")).toEqual([
    { checkout: of, query: "log" },
  ]);
  await type("thread:gar");
  expect(found()).toEqual(["t2"]);
  expect(host.askedFor("composer.mentionable_files")).toHaveLength(1);
  expect(host.askedFor("composer.mentionable_threads")).toHaveLength(1);
  await type(null);
  expect(found()).toEqual([]);
});
