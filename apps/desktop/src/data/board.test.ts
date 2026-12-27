import type { Board, BoardTask } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { askedFor, request, tell, tellAnew } from "../lib/fakeHost";

vi.mock("../lib/host", () => import("../lib/fakeHost"));

const { followBoard, loadTask, moveTask } = await import("./board");
const { qk } = await import("./keys");
const { queryClient } = await import("../lib/queryClient");

const task = (id: string, more: Partial<BoardTask> = {}): BoardTask => ({
  id,
  number: 1,
  title: id,
  status: "todo",
  priority: "medium",
  createdAt: 1,
  updatedAt: 1,
  ...more,
});
const board = (...tasks: BoardTask[]): Board => ({
  tasks,
  epics: [],
  doneCount: 0,
});
const shown = () => queryClient.getQueryData<Board>(qk.board("p", false));
const cards = () => shown()?.tasks.map((t) => [t.id, t.status]);

beforeEach(() => {
  queryClient.clear();
  request.mockReset().mockResolvedValue({});
  tellAnew("board", board(task("a"), task("b")));
  followBoard("p", false);
});

describe("a card that's moved", () => {
  const toReview = { status: "review", beforeId: null, epicId: "e" } as const;

  it("is in its place at once, and it's one change", async () => {
    const moved = moveTask("p", "a", toReview);
    expect(cards()).toEqual([
      ["b", "todo"],
      ["a", "review"],
    ]);
    expect(shown()?.tasks[1]?.epicId).toBe("e");
    await moved;
    expect(askedFor("board.update_task")).toEqual([
      { taskId: "a", status: "review", beforeTaskId: null, epicId: "e" },
    ]);
  });

  it("goes back if the host refuses", async () => {
    request.mockRejectedValueOnce(new Error("no"));
    await expect(moveTask("p", "a", toReview)).rejects.toThrow("no");
    expect(cards()).toEqual([
      ["a", "todo"],
      ["b", "todo"],
    ]);
  });

  it("stays as the host told of it since", async () => {
    request.mockImplementationOnce(async () => {
      tell("board", { type: "changed", board: board(task("b")) });
      throw new Error("gone");
    });
    await expect(moveTask("p", "a", toReview)).rejects.toThrow("gone");
    expect(cards()).toEqual([["b", "todo"]]);
  });
});

it("a task is out of date once its board changed", async () => {
  request.mockResolvedValue({ task: task("a", { description: "one" }) });
  expect((await loadTask("a")).description).toBe("one");
  const isOld = () =>
    queryClient.getQueryState(qk.task("a"))?.isInvalidated ?? false;
  expect(isOld()).toBe(false);
  tell("board", { type: "changed", board: board(task("a")) });
  expect(isOld()).toBe(true);
});
