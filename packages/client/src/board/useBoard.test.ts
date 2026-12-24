import type { ProjectBoard } from "@ai-leash/core/host";
import type { Task } from "@ai-leash/core/types";
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { createFakeHost } from "../testing";
import { type BoardState, useBoard } from "./index";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const task = (number: number, status: Task["status"] = "todo"): Task => ({
  id: `k${number}`,
  projectId: "p",
  epicId: null,
  number,
  title: `Task ${number}`,
  description: "",
  status,
  priority: "medium",
  size: null,
  position: number * 1024,
  threadId: null,
  startedByProject: false,
  createdAt: 0,
  updatedAt: 0,
  startedAt: null,
  completedAt: null,
  agent: {},
});

const boardOf = (...tasks: Task[]): ProjectBoard => ({
  tasks,
  epics: [],
  doneCount: 0,
  parallelMainCheckoutTasks: false,
});

async function render(use: () => BoardState) {
  const seen = {} as { current: BoardState };
  function Probe({ run }: { run: () => BoardState }) {
    const value = run();
    useEffect(() => {
      seen.current = value;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const show = (next: () => BoardState) =>
    act(async () => root.render(createElement(Probe, { run: next })));
  await show(use);
  /** In their order, with their column. */
  const cards = () =>
    [...(seen.current.board?.tasks ?? [])]
      .sort((a, b) => a.position - b.position)
      .map((t) => `${t.number} ${t.status}`);
  return { seen, show, cards };
}

it("keeps a project's board as the host has it", async () => {
  const host = createFakeHost({ boards: { p: boardOf(task(1)) } });
  const { cards, show, seen } = await render(() => useBoard(host, "p"));
  expect(cards()).toEqual(["1 todo"]);
  await act(async () => host.board.updateTask("k1", { status: "review" }));
  expect(cards()).toEqual(["1 review"]);
  // Changed while there was no connection.
  host.data.boards.p = boardOf(task(2));
  await act(async () => host.miss());
  expect(cards()).toEqual(["2 todo"]);
  // Another's is never shown for this one's.
  await show(() => useBoard(host, "q"));
  expect(cards()).toEqual([]);
  await show(() => useBoard(host, null));
  expect(seen.current.board).toBeNull();
});

it("shows a card in its new place at once, and back if that fails", async () => {
  let settle: { done: () => void; fail: (e: Error) => void } | undefined;
  const get = vi.fn(async () => boardOf(task(1), task(2)));
  const moveTask = () =>
    new Promise<void>((done, fail) => {
      settle = { done, fail };
    });
  const host = createFakeHost({}, {}, {}, { get, moveTask });
  const { cards, seen } = await render(() => useBoard(host, "p"));
  let moved: Promise<unknown> = Promise.resolve();
  await act(async () => {
    moved = seen.current.moveTask("k2", "todo", "k1").catch((e) => e);
  });
  expect(cards()).toEqual(["2 todo", "1 todo"]);
  // What the host said before it had the move doesn't put it back.
  await act(async () => seen.current.reload());
  expect(cards()).toEqual(["2 todo", "1 todo"]);
  // Nor is there anyone to ask by the time it fails.
  get.mockRejectedValue(new Error("No connection"));
  await act(async () => settle?.fail(new Error("It's gone")));
  expect(await moved).toEqual(new Error("It's gone"));
  expect(cards()).toEqual(["1 todo", "2 todo"]);
  expect(seen.current.error).toBe("No connection");

  get.mockResolvedValue(boardOf(task(2)));
  await act(async () => seen.current.reload());
  expect(cards()).toEqual(["2 todo"]);
  expect(seen.current.error).toBeNull();
});
