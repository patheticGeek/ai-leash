import { describe, expect, it } from "vitest";
import type { BoardTask, TaskStatus } from "../types/index.ts";
import { columnTasks, effortForSize, placeTask } from "./board.ts";

const task = (id: string, status: TaskStatus): BoardTask => ({
  id,
  number: 1,
  title: id,
  status,
  priority: "medium",
  createdAt: 0,
  updatedAt: 0,
});

const TASKS = [task("a", "todo"), task("c", "review"), task("b", "todo")];
const ids = (tasks: BoardTask[], status: TaskStatus) =>
  columnTasks(tasks, status).map((t) => t.id);

describe("placeTask", () => {
  it("puts a card before another, in a column in the board's order", () => {
    expect(ids(TASKS, "todo")).toEqual(["a", "b"]);
    const moved = placeTask(TASKS, "c", "todo", "b");
    expect(ids(moved, "todo")).toEqual(["a", "c", "b"]);
    expect(ids(moved, "review")).toEqual([]);
  });

  it("puts it at the end, at the start, and in an empty column", () => {
    expect(ids(placeTask(TASKS, "c", "todo", null), "todo")).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(ids(placeTask(TASKS, "b", "todo", "a"), "todo")).toEqual(["b", "a"]);
    expect(ids(placeTask(TASKS, "a", "done", null), "done")).toEqual(["a"]);
  });

  it("leaves the board alone for a task that's gone", () => {
    expect(placeTask(TASKS, "gone", "todo", null)).toEqual(TASKS);
  });
});

it("effortForSize gives a bigger task more effort", () => {
  expect(effortForSize("s")).toBe("low");
  expect(effortForSize("m")).toBe("medium");
  expect(effortForSize("xl")).toBe("high");
  expect(effortForSize(undefined)).toBeUndefined();
});
