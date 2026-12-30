import type { BoardTask } from "../types/index.ts";

// The orders a board's columns can show their tasks in. Manual is the board's
// own, which dragging a card changes.
export const TASK_SORTS = [
  { value: "manual", label: "Manual order" },
  { value: "created-desc", label: "Newest first" },
  { value: "created-asc", label: "Oldest first" },
  { value: "updated-desc", label: "Recently updated" },
  { value: "updated-asc", label: "Longest untouched" },
] as const;

export type TaskSort = (typeof TASK_SORTS)[number]["value"];

/** A board's until another is chosen, in the settings or for that board. */
export const DEFAULT_TASK_SORT: TaskSort = "created-desc";

export const isTaskSort = (value: unknown): value is TaskSort =>
  TASK_SORTS.some((sort) => sort.value === value);

const BY = {
  "created-desc": (a, b) => b.createdAt - a.createdAt || b.number - a.number,
  "created-asc": (a, b) => a.createdAt - b.createdAt || a.number - b.number,
  "updated-desc": (a, b) => b.updatedAt - a.updatedAt || b.number - a.number,
  "updated-asc": (a, b) => a.updatedAt - b.updatedAt || a.number - b.number,
} satisfies Record<
  Exclude<TaskSort, "manual">,
  (a: BoardTask, b: BoardTask) => number
>;

export const sortTasks = (
  tasks: readonly BoardTask[],
  sort: TaskSort,
): BoardTask[] => (sort === "manual" ? [...tasks] : tasks.toSorted(BY[sort]));
