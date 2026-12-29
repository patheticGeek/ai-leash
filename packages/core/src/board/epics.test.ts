import { describe, expect, it } from "vitest";
import type { BoardEpic, BoardTask, TaskStatus } from "../types/index.ts";
import {
  epicProgress,
  epicState,
  pickableEpics,
  progressText,
  shownTasks,
} from "./epics.ts";

const epic = (id: string, rest: Partial<BoardEpic> = {}): BoardEpic => ({
  id,
  title: id,
  color: "#a855f7",
  ...rest,
});
const task = (id: string, status: TaskStatus, epicId?: string) =>
  ({ id, status, epicId }) as BoardTask;

describe("epicState", () => {
  it("is finished once it had tasks and none is open", () => {
    expect(epicState(epic("new"))).toBe("active");
    expect(epicState(epic("a", { openCount: 1, doneCount: 4 }))).toBe("active");
    expect(epicState(epic("a", { doneCount: 4 }))).toBe("finished");
    expect(epicState(epic("a", { droppedCount: 1 }))).toBe("finished");
    expect(epicState(epic("a", { doneCount: 4, isArchived: true }))).toBe(
      "parked",
    );
  });

  it("offers the active ones, and the one a task is in", () => {
    const epics = [epic("a"), epic("b", { doneCount: 1 }), epic("c")];
    const ids = (current?: string) =>
      pickableEpics(epics, current).map((e) => e.id);
    expect(ids()).toEqual(["a", "c"]);
    expect(ids("b")).toEqual(["a", "b", "c"]);
  });
});

it("leaves out the unfinished tasks of a parked epic", () => {
  const board = {
    epics: [epic("a"), epic("p", { isArchived: true })],
    tasks: [
      task("1", "todo", "a"),
      task("2", "review", "p"),
      task("3", "done", "p"),
      task("4", "backlog"),
    ],
  };
  expect(shownTasks(board).map((t) => t.id)).toEqual(["1", "3", "4"]);
  expect(shownTasks(null)).toEqual([]);
});

describe("epicProgress", () => {
  const tasks = [
    task("1", "todo", "a"),
    task("2", "review", "a"),
    task("3", "in_progress", "a"),
    task("4", "done", "a"),
    task("5", "review", "b"),
  ];

  it("counts what's open from the board, and what's done from the epic", () => {
    const progress = epicProgress(
      epic("a", { openCount: 3, doneCount: 11, droppedCount: 2 }),
      tasks,
    );
    expect(progress.total).toBe(14);
    expect(progressText(progress)).toBe(
      "1 in progress · 1 in review · 1 to do · 11 done · 2 dropped",
    );
  });

  it("knows of open tasks a board that's cut short leaves out", () => {
    const progress = epicProgress(epic("a", { openCount: 5 }), tasks);
    expect(progress.waiting).toBe(3);
  });

  it("has words for an epic without tasks", () => {
    expect(progressText(epicProgress(epic("c"), tasks))).toBe("No tasks yet");
  });
});
