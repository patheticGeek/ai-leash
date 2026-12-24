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

it("starts the thread's stream, follows it, and lets go of it", async () => {
  let seen: { error: string | null; field: string | null } | undefined;
  function Probe({
    streams,
    threadId,
  }: {
    streams: ThreadStreams;
    threadId: string | null;
  }) {
    const field = useThreadStreamField(streams, threadId, "error");
    const { error } = useThreadStream(streams, threadId);
    useEffect(() => {
      seen = { error, field };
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
  const options = { isRunning: () => false };
  const deskStreams = createThreadStreams(desk, options);
  const laptopStreams = createThreadStreams(laptop, options);

  // A new thread: nothing to listen to.
  await show(deskStreams, null);
  expect(seen).toEqual({ error: null, field: null });

  await show(deskStreams, "a");
  await act(async () => desk.emit("a", { type: "error", payload: "boom" }));
  expect(seen).toEqual({ error: "boom", field: "boom" });

  await show(laptopStreams, "a");
  expect(seen).toEqual({ error: null, field: null });
  expect(desk.listeners("a")).toBe(0);
  expect(laptop.listeners("a")).toBe(1);

  await act(async () => root.unmount());
  expect(laptop.listeners("a")).toBe(0);
});
