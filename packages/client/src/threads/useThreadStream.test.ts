import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { createFakeHost } from "../testing";
import {
  createThreadStreams,
  type ThreadStreams,
  useThreadStream,
  useThreadStreamField,
} from "./index";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

it("follows the thread, and lets go of it", async () => {
  let seen: { error: string | null; field: string | null } | undefined;
  function Probe({
    streams,
    threadId,
  }: {
    streams: ThreadStreams;
    threadId: string | null;
  }) {
    const field = useThreadStreamField(streams, threadId, "loadError");
    const { loadError } = useThreadStream(streams, threadId);
    useEffect(() => {
      seen = { error: loadError, field };
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const show = (streams: ThreadStreams, threadId: string | null) =>
    act(async () => {
      root.render(createElement(Probe, { streams, threadId }));
    });

  // Two computers, with a thread of the same id each.
  const [desk, laptop] = [createFakeHost(), createFakeHost()];
  const [deskStreams, laptopStreams] = [desk, laptop].map((h) =>
    createThreadStreams(h),
  );
  const [onDesk, onLaptop] = [desk, laptop].map((host) =>
    host.followers("thread", { threadId: "a" }),
  );

  // A new thread: nothing to follow.
  await show(deskStreams, null);
  expect(seen).toEqual({ error: null, field: null });

  await show(deskStreams, "a");
  await act(async () => onDesk.end({ code: "not_found", message: "Gone" }));
  expect(seen).toEqual({ error: "Gone", field: "Gone" });
  await act(async () => deskStreams.reload("a"));
  expect(onDesk.count()).toBe(1);

  await show(laptopStreams, "a");
  expect(seen).toEqual({ error: null, field: null });
  expect(onDesk.count()).toBe(0);
  expect(onLaptop.count()).toBe(1);

  await act(async () => root.unmount());
  expect(onLaptop.count()).toBe(0);
});
