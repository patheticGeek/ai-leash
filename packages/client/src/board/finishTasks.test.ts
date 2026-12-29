import type { FinishConfirmation } from "@ai-leash/core/types";
import { expect, it } from "vitest";
import { createFakeHost } from "../testing";
import {
  finishTasks,
  pickedToFinish,
  type TaskToFinish,
  tasksToFinish,
} from "./index";

const task = (
  id: string,
  status: TaskToFinish["status"],
  more: Partial<TaskToFinish> = {},
): TaskToFinish => ({ id, number: 1, title: id, status, ...more });
const loss = (taskId: string): FinishConfirmation => ({
  taskId,
  taskNumber: 1,
  taskTitle: taskId,
  uncommitted: [" M a.ts"],
  unmergedCommits: [],
});

it("picks what's under way, but nothing that would lose work", async () => {
  const host = createFakeHost({
    "board.check_finish": () => ({ confirmations: [loss("b")] }),
  });
  const tasks = await tasksToFinish(host, [
    task("a", "review"),
    task("b", "review"),
    task("c", "todo"),
    task("d", "done"),
    task("e", "todo", { isLocked: true }),
  ]);
  expect(host.askedFor("board.check_finish")).toEqual([
    { taskIds: ["a", "b", "c", "e"] },
  ]);
  expect(pickedToFinish(tasks)).toEqual(["a", "e"]);
});

it("confirms only the losses that were shown, and tells of new ones", async () => {
  const host = createFakeHost({
    "board.finish_tasks": () => ({ confirmations: [loss("a")] }),
  });
  const tasks = [
    task("a", "review"),
    task("b", "review", { loss: loss("b") }),
    task("c", "review", { loss: loss("c") }),
  ];
  const left = await finishTasks(host, tasks, ["a", "b"]);
  expect(host.askedFor("board.finish_tasks")).toEqual([
    { taskIds: ["a", "b"], confirmedTaskIds: ["b"] },
  ]);
  expect(left).toEqual([{ ...tasks[0], loss: loss("a") }]);
  expect(await finishTasks(host, tasks, [])).toEqual([]);
});
