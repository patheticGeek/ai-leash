import { sortTasks, type TaskSort } from "@ai-leash/core/board";
import type { BoardEpic, BoardTask } from "@ai-leash/core/types";
import { expect, it } from "vitest";
import { ALL_EPICS, epicLanes, NO_EPIC } from "./boardEpics";

const epic = (id: string, more: Partial<BoardEpic> = {}) =>
  ({ id, title: id, openCount: 1, ...more }) as BoardEpic;
const task = (
  number: number,
  epicId: string | undefined,
  createdAt: number,
  updatedAt: number,
) => ({ number, epicId, createdAt, updatedAt }) as BoardTask;

const EPICS = [
  epic("empty"),
  epic("a"),
  epic("b"),
  epic("parked", { isArchived: true }),
];
const TASKS = [
  task(1, "a", 1, 9),
  task(2, "a", 4, 4),
  task(3, "b", 5, 5),
  task(4, "parked", 8, 10),
  task(5, undefined, 9, 11),
];

it.each<[TaskSort, string[]]>([
  ["manual", ["empty", "a", "b"]],
  ["created-desc", ["b", "a", "empty"]],
  ["created-asc", ["a", "b", "empty"]],
  ["updated-desc", ["a", "b", "empty"]],
  ["updated-asc", ["a", "b", "empty"]],
])("orders the epics by their first task, sorted by %s", (sort, keys) => {
  const lanes = epicLanes(EPICS, sortTasks(TASKS, sort), ALL_EPICS, sort);
  // Those off the board, then the tasks with none, stay last.
  expect(lanes.map((lane) => lane.key)).toEqual([...keys, "parked", NO_EPIC]);
});
