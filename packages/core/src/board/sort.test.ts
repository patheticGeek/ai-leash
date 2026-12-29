import { expect, it } from "vitest";
import type { BoardTask } from "../types/index.ts";
import { isTaskSort, sortTasks, type TaskSort } from "./sort.ts";

const task = (number: number, createdAt: number, updatedAt: number) =>
  ({ number, createdAt, updatedAt }) as BoardTask;

// Two made in the same second go by their number.
const TASKS = [task(2, 5, 9), task(3, 5, 6), task(1, 1, 7)];

it.each<[TaskSort, number[]]>([
  ["manual", [2, 3, 1]],
  ["created-desc", [3, 2, 1]],
  ["created-asc", [1, 2, 3]],
  ["updated-desc", [2, 1, 3]],
  ["updated-asc", [3, 1, 2]],
])("sorts tasks by %s", (sort, numbers) => {
  expect(sortTasks(TASKS, sort).map((t) => t.number)).toEqual(numbers);
});

it("knows a stored sort from anything else", () => {
  expect(isTaskSort("updated-asc")).toBe(true);
  expect(isTaskSort("size")).toBe(false);
  expect(isTaskSort(undefined)).toBe(false);
});
