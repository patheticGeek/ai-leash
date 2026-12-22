import { describe, expect, it } from "vitest";
import type { Task, TaskStatus } from "../types/board.ts";
import {
  columnTasks,
  effortForSize,
  placeTask,
  resolveAgent,
} from "./board.ts";

function task(id: string, status: TaskStatus, position: number): Task {
  return {
    id,
    projectId: "p",
    epicId: null,
    number: 1,
    title: id,
    description: "",
    status,
    priority: "medium",
    size: null,
    position,
    threadId: null,
    startedByProject: false,
    createdAt: 0,
    updatedAt: 0,
    startedAt: null,
    completedAt: null,
    agent: {},
  };
}

const TASKS = [
  task("b", "todo", 2048),
  task("a", "todo", 1024),
  task("c", "review", 1024),
];
const ids = (tasks: Task[], status: TaskStatus) =>
  columnTasks(tasks, status).map((t) => t.id);

describe("placeTask", () => {
  it("puts a card before another, in a column in position order", () => {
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
});

it("resolveAgent starts a task on its own settings, unset parts null", () => {
  expect(resolveAgent({ modelBackendId: "claude", effort: "high" })).toEqual({
    backendId: "claude",
    model: null,
    effort: "high",
    agentMode: null,
    permissionMode: null,
  });
});

it("effortForSize gives a bigger task more effort", () => {
  expect(effortForSize("s")).toBe("low");
  expect(effortForSize("m")).toBe("medium");
  expect(effortForSize("xl")).toBe("high");
  expect(effortForSize(null)).toBeNull();
});
